'use strict';
/**
 * 战报持久化：线上（真实 data/）以 MySQL battle_reports 为权威源。
 * - 单条写入：storeBattle/patchBattle 更新内存 meta + LRU 正文，并追加本地 WAL (battles.json.log)
 *   后异步按战报 ID 单行 UPSERT；全部确认成功才清空 WAL（崩溃/MySQL 故障时启动回放）。
 * - 列表：list() 走 (userid, server_id, time, id) 索引分页查询，只取 meta（不含正文大字段）。
 * - 正文：getBody/getBodies 按需读取单行 body，LRU 缓存最近 80 条。
 * - 测试/临时 data 目录仍走原 JSON + journal 文件模式，避免污染线上 MySQL。
 */
const fs = require('fs');
const path = require('path');
const { Worker, MessageChannel, receiveMessageOnPort } = require('worker_threads');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PROD_DATA_DIR = '/www/wwwroot/stzb-mock/data';
const USE_MYSQL = DATA_DIR === PROD_DATA_DIR && process.env.STZB_BATTLE_STORE !== 'file';
const BATTLE_FILE = path.join(DATA_DIR, 'battles.json');
const BATTLE_JOURNAL = BATTLE_FILE + '.log';
const LRU_MAX = 80;
const HEAVY_KEYS = new Set([
  'rounds', 'preBattle', 'preBattleInfo', 'detail', 'wounded', 'dead', 'lossWounded',
  'recover', 'supply', 'expGains', 'heroes', 'enemy', 'defenderStates', 'remainingEnemy',
  'attackerSnapshot', 'waves',
]);

let metaCache = new Map();
let bodyLru = new Map();
let fileCache = null;
let initialized = false;
let initInfo = null;
let lastId = 0;

let worker = null, port = null;
const waitBuf = new Int32Array(new SharedArrayBuffer(4));
let seq = 0, pendingWrites = 0, syncId = 0, journalDirty = false, journalFailed = false;

function initWorker() {
  if (worker && port) return;
  const ch = new MessageChannel();
  port = ch.port1;
  if (port.unref) port.unref();
  worker = new Worker(path.join(__dirname, 'battle-store-worker.js'), {
    workerData: { port: ch.port2 }, transferList: [ch.port2],
  });
  worker.unref();
  worker.on('error', (e) => console.error('[BATTLE_DB] worker 错误：' + e.message));
  worker.on('exit', () => { worker = null; port = null; });
}
function handleMsg(msg) {
  if (!msg) return null;
  if (msg.type === 'ack') {
    if (pendingWrites > 0) pendingWrites--;
    if (!msg.ok) {
      journalFailed = true;
      console.error('[BATTLE_DB] 单条写入失败（WAL 保留，重启回放）：' + (msg.error || 'unknown'));
    }
    if (pendingWrites === 0 && journalDirty && !journalFailed) {
      try { fs.writeFileSync(BATTLE_JOURNAL, '', 'utf8'); journalDirty = false; } catch (_) {}
    }
    return null;
  }
  return msg;
}
function pollOnce() {
  let m, got = null;
  while ((m = receiveMessageOnPort(port))) {
    const out = handleMsg(m.message);
    if (out && out.type === 'res' && out.id === syncId) got = out;
  }
  return got;
}
function syncQuery(sql, params = [], timeoutMs = 5000) {
  initWorker();
  const id = ++seq; syncId = id;
  port.postMessage({ id, sql, params, async: false });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = pollOnce();
    if (res) {
      if (!res.ok) throw new Error(res.error || 'mysql error');
      return res.rows || [];
    }
    Atomics.wait(waitBuf, 0, 0, 1);
  }
  throw new Error('battle-store mysql sync timeout');
}
function postAsync(sql, params) {
  initWorker();
  pendingWrites++;
  port.postMessage({ id: ++seq, sql, params, async: true });
}
function drainWrites(timeoutMs = 3000) {
  if (!port || pendingWrites <= 0) return;
  const deadline = Date.now() + timeoutMs;
  while (pendingWrites > 0 && Date.now() < deadline) {
    pollOnce();
    if (pendingWrites > 0) Atomics.wait(waitBuf, 0, 0, 1);
  }
}

function metaOf(b) {
  const m = {};
  for (const k of Object.keys(b)) if (!HEAVY_KEYS.has(k)) m[k] = b[k];
  m.read = Number(b.read) === 1 ? 1 : 0;
  m.red_dot_read = Number(b.red_dot_read) === 1 ? 1 : 0;
  return m;
}
function appendWal(b) {
  try {
    fs.appendFileSync(BATTLE_JOURNAL, JSON.stringify(b) + '\n', 'utf8');
    journalDirty = true;
    return true;
  } catch (e) { console.error('[BATTLE_DB] WAL 写入失败：' + e.message); return false; }
}
function upsertParams(b, metaObj) {
  const metaStr = metaObj ? JSON.stringify(metaObj) : JSON.stringify(metaOf(b));
  return [Number(b.id), Number(b.userid) || 0, Number(b.serverId || b.pvp?.serverId) || 0,
    Number(b.time) || 0, Number(b.joinId) || 0, b.defenderView ? 1 : 0, b.npcSiege ? 1 : 0,
    Number(b.read) === 1 ? 1 : 0, Number(b.red_dot_read) === 1 ? 1 : 0,
    metaStr, JSON.stringify(b)];
}
const UPSERT_SQL = `INSERT INTO battle_reports
  (id,userid,server_id,time,join_id,defender_view,npc_siege,read_flag,red_dot_read,meta,body)
 VALUES (?,?,?,?,?,?,?,?,?,?,?) AS new
 ON DUPLICATE KEY UPDATE
   userid=new.userid, server_id=new.server_id, time=new.time, join_id=new.join_id,
   defender_view=new.defender_view, npc_siege=new.npc_siege,
   read_flag=new.read_flag, red_dot_read=new.red_dot_read, meta=new.meta, body=new.body`;

function replayWalMysql() {
  if (!fs.existsSync(BATTLE_JOURNAL)) return 0;
  let lines;
  try { lines = fs.readFileSync(BATTLE_JOURNAL, 'utf8').split('\n'); } catch (_) { return 0; }
  let n = 0;
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const x = JSON.parse(line);
      if (!x || !x.id) continue;
      if (x.__patch) continue; // 新代码 WAL 只写完整战报，旧 __patch 行由迁移脚本处理
      const m = metaOf(x); metaCache.set(Number(x.id), m);
      syncQuery(UPSERT_SQL, upsertParams(x, m)); n++;
      lastId = Math.max(lastId, Number(x.id) || 0);
    } catch (e) { console.error('[BATTLE_DB] WAL 回放跳过坏行：' + e.message); }
  }
  try { fs.writeFileSync(BATTLE_JOURNAL, '', 'utf8'); } catch (_) {}
  journalDirty = false; journalFailed = false;
  return n;
}

// ---------- 文件模式（测试/临时目录） ----------
function loadFileMode() {
  if (fileCache) return fileCache;
  if (!fs.existsSync(BATTLE_FILE) && fs.existsSync(BATTLE_FILE + '.prev')) {
    try { fs.renameSync(BATTLE_FILE + '.prev', BATTLE_FILE); } catch (_) {}
  }
  try { fileCache = JSON.parse(fs.readFileSync(BATTLE_FILE, 'utf8')); }
  catch (_) { fileCache = {}; }
  try {
    if (fs.existsSync(BATTLE_JOURNAL)) {
      for (const line of fs.readFileSync(BATTLE_JOURNAL, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const x = JSON.parse(line);
          if (!x || !x.id) continue;
          if (x.__patch) { if (fileCache[String(x.id)]) Object.assign(fileCache[String(x.id)], x); }
          else fileCache[String(x.id)] = x;
        } catch (_) {}
      }
    }
  } catch (_) {}
  metaCache = new Map();
  for (const [k, v] of Object.entries(fileCache)) {
    if (v && v.id) { metaCache.set(Number(v.id), v); lastId = Math.max(lastId, Number(v.id) || 0); }
  }
  return fileCache;
}

function ensureMysqlSchema() {
  syncQuery(`CREATE TABLE IF NOT EXISTS battle_reports (
    id BIGINT UNSIGNED NOT NULL,
    userid BIGINT UNSIGNED NOT NULL,
    server_id INT UNSIGNED NOT NULL DEFAULT 0,
    time BIGINT UNSIGNED NOT NULL DEFAULT 0,
    join_id BIGINT UNSIGNED NOT NULL DEFAULT 0,
    defender_view TINYINT UNSIGNED NOT NULL DEFAULT 0,
    npc_siege TINYINT UNSIGNED NOT NULL DEFAULT 0,
    read_flag TINYINT UNSIGNED NOT NULL DEFAULT 0,
    red_dot_read TINYINT UNSIGNED NOT NULL DEFAULT 0,
    meta LONGTEXT NOT NULL,
    body LONGTEXT NOT NULL,
    updated_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3) ON UPDATE CURRENT_TIMESTAMP(3),
    PRIMARY KEY (id),
    KEY idx_battle_user_time (userid, server_id, time, id),
    KEY idx_battle_user_read (userid, server_id, read_flag, red_dot_read),
    KEY idx_battle_server_time (server_id, time, id)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
function rowToMeta(r) {
  let m = {};
  try { m = typeof r.meta === 'string' ? JSON.parse(r.meta) : (r.meta || {}); } catch (_) { m = {}; }
  m.id = Number(r.id); m.userid = Number(r.userid); m.serverId = Number(r.server_id);
  m.time = Number(r.time); m.joinId = Number(r.join_id);
  m.defenderView = !!Number(r.defender_view); m.npcSiege = !!Number(r.npc_siege);
  m.read = Number(r.read_flag) === 1 ? 1 : 0;
  m.red_dot_read = Number(r.red_dot_read) === 1 ? 1 : 0;
  return m;
}
function init() {
  if (initialized) return initInfo;
  initialized = true;
  if (!USE_MYSQL) {
    loadFileMode();
    initInfo = { mode: 'file', count: metaCache.size };
    return initInfo;
  }
  ensureMysqlSchema();
  const rows = syncQuery(
    `SELECT id,userid,server_id,time,join_id,defender_view,npc_siege,read_flag,red_dot_read,meta
     FROM battle_reports`, []);
  metaCache = new Map();
  for (const r of rows) {
    const m = rowToMeta(r);
    metaCache.set(m.id, m);
    if (m.id > lastId) lastId = m.id;
  }
  const replayed = replayWalMysql();
  initInfo = { mode: 'mysql', count: metaCache.size, replayed };
  return initInfo;
}
function mode() { return USE_MYSQL ? 'mysql' : 'file'; }
function getLastId() { init(); return lastId; }
function setLastId(n) { if (Number(n) > lastId) lastId = Number(n); }
function allMetas() { init(); return metaCache; }
function getMeta(id) {
  init();
  const n = Number(id);
  if (!Number.isFinite(n)) return null;
  if (metaCache.has(n)) return metaCache.get(n);
  if (!USE_MYSQL) return fileCache && fileCache[String(n)] || null;
  const rows = syncQuery(
    `SELECT id,userid,server_id,time,join_id,defender_view,npc_siege,read_flag,red_dot_read,meta
     FROM battle_reports WHERE id=?`, [n]);
  if (!rows.length) return null;
  const m = rowToMeta(rows[0]); metaCache.set(n, m); return m;
}
function lruSet(id, b) {
  bodyLru.delete(id); bodyLru.set(id, b);
  while (bodyLru.size > LRU_MAX) bodyLru.delete(bodyLru.keys().next().value);
}
function getBody(id) {
  init();
  const n = Number(id);
  if (!Number.isFinite(n)) return null;
  if (!metaCache.has(n)) return null;
  if (!USE_MYSQL) return (fileCache && fileCache[String(n)]) || null;
  if (bodyLru.has(n)) { const b = bodyLru.get(n); bodyLru.delete(n); bodyLru.set(n, b); return b; }
  const rows = syncQuery('SELECT body FROM battle_reports WHERE id=?', [n]);
  if (!rows.length) return null;
  let b; try { b = JSON.parse(rows[0].body); } catch (_) { return null; }
  if (b) lruSet(n, b);
  return b;
}
function getBodies(ids) {
  init();
  const list = Array.from(new Set((ids || []).map(Number).filter(n => Number.isFinite(n) && n > 0)));
  const out = new Map();
  if (!USE_MYSQL) {
    for (const id of list) if (fileCache && fileCache[String(id)]) out.set(id, fileCache[String(id)]);
    return out;
  }
  const miss = [];
  for (const id of list) {
    if (!metaCache.has(id)) continue;
    if (bodyLru.has(id)) out.set(id, bodyLru.get(id)); else miss.push(id);
  }
  if (miss.length) {
    const ph = miss.map(() => '?').join(',');
    const rows = syncQuery(`SELECT id,body FROM battle_reports WHERE id IN (${ph})`, miss);
    for (const r of rows) {
      try { const b = JSON.parse(r.body); if (b) { bodyLru.set(Number(r.id), b); out.set(Number(r.id), b); } } catch (_) {}
    }
    while (bodyLru.size > LRU_MAX) bodyLru.delete(bodyLru.keys().next().value);
  }
  return out;
}
function list(userid, limit = 20, serverId = 0, offset = 0) {
  init();
  const uid = Number(userid), sid = Number(serverId) || 0;
  const lim = Math.max(1, Math.min(500, Number(limit) || 20));
  const off = Math.max(0, Number(offset) || 0);
  if (!USE_MYSQL) {
    return Object.values(fileCache || {})
      .filter(x => Number(x.userid) === uid &&
        (!sid || !(Number(x.serverId || x.pvp?.serverId)) || Number(x.serverId || x.pvp?.serverId) === sid))
      .sort((a, b) => Number(b.time) - Number(a.time) || Number(b.id) - Number(a.id))
      .slice(off, off + lim);
  }
  drainWrites(2000); // 保证刚产生未确认的战报也能在分页列表里看到
  let sql = `SELECT id,userid,server_id,time,join_id,defender_view,npc_siege,read_flag,red_dot_read,meta
    FROM battle_reports WHERE userid=?`;
  const params = [uid];
  if (sid) { sql += ' AND (server_id=? OR server_id=0)'; params.push(sid); }
  sql += ' ORDER BY time DESC, id DESC LIMIT ? OFFSET ?';
  params.push(lim, off);
  return syncQuery(sql, params).map(rowToMeta);
}
function put(b, opts = {}) {
  if (!b || !b.id) return false;
  init();
  const id = Number(b.id);
  if (!opts.skipJournal) lastId = Math.max(lastId, id);
  if (!USE_MYSQL) {
    fileCache = fileCache || {};
    fileCache[String(id)] = b;
    metaCache.set(id, b);
    if (!opts.skipJournal) {
      try { fs.appendFileSync(BATTLE_JOURNAL, JSON.stringify(b) + '\n', 'utf8'); } catch (_) {}
    }
    return true;
  }
  const metaObj = metaOf(b);
  metaCache.set(id, JSON.parse(JSON.stringify(metaObj)));
  lruSet(id, b);
  if (!opts.skipJournal) appendWal(b);
  try {
    postAsync(UPSERT_SQL, upsertParams(b, metaObj));
    return true;
  } catch (e) {
    console.error('[BATTLE_DB] 提交单条写入失败，WAL 保留：' + e.message);
    journalFailed = true;
    return false;
  }
}
function markAllRead(userid, serverId = 0) {
  init();
  const uid = Number(userid), sid = Number(serverId) || 0;
  if (!USE_MYSQL) {
    let changed = 0;
    for (const b of Object.values(fileCache || {})) {
      if (Number(b.userid) !== uid) continue;
      if (sid && Number(b.serverId || b.pvp?.serverId) && Number(b.serverId || b.pvp?.serverId) !== sid) continue;
      if (Number(b.read) === 1 && Number(b.red_dot_read) === 1) continue;
      b.read = 1; b.red_dot_read = 1; changed++;
      try { fs.appendFileSync(BATTLE_JOURNAL, JSON.stringify({ __patch: 1, id: b.id, read: 1, red_dot_read: 1 }) + '\n', 'utf8'); } catch (_) {}
    }
    return changed;
  }
  drainWrites(2000);
  let sql = `SELECT id FROM battle_reports WHERE userid=? AND (read_flag<>1 OR red_dot_read<>1)`;
  const params = [uid];
  if (sid) { sql += ' AND (server_id=? OR server_id=0)'; params.push(sid); }
  const rows = syncQuery(sql, params);
  if (!rows.length) return 0;
  let upd = `UPDATE battle_reports SET read_flag=1, red_dot_read=1,
      meta=JSON_SET(meta, '$.read', 1, '$.red_dot_read', 1)
    WHERE userid=? AND (read_flag<>1 OR red_dot_read<>1)`;
  const up = [uid];
  if (sid) { upd += ' AND (server_id=? OR server_id=0)'; up.push(sid); }
  syncQuery(upd, up);
  for (const r of rows) {
    const m = metaCache.get(Number(r.id));
    if (m) { m.read = 1; m.red_dot_read = 1; }
  }
  return rows.length;
}
function deleteIds(ids) {
  init();
  const list = Array.from(new Set((ids || []).map(Number).filter(n => Number.isFinite(n) && n > 0)));
  if (!list.length) return 0;
  for (const id of list) {
    metaCache.delete(id);
    bodyLru.delete(id);
    if (!USE_MYSQL && fileCache) delete fileCache[String(id)];
  }
  if (!USE_MYSQL) {
    try { fs.writeFileSync(BATTLE_FILE, JSON.stringify(fileCache || {}), 'utf8'); } catch (_) {}
    return list.length;
  }
  drainWrites(1000);
  for (let i = 0; i < list.length; i += 200) {
    const chunk = list.slice(i, i + 200);
    const ph = chunk.map(() => '?').join(',');
    try { syncQuery(`DELETE FROM battle_reports WHERE id IN (${ph})`, chunk); }
    catch (e) { console.error('[BATTLE_DB] 删除旧战报失败：' + e.message); }
  }
  return list.length;
}
function flush() {
  init();
  if (USE_MYSQL) drainWrites(2500);
  return Promise.resolve();
}

module.exports = {
  init, mode, getLastId, setLastId, allMetas, getMeta, getBody, getBodies,
  list, put, markAllRead, deleteIds, flush,
};
