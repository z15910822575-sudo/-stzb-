'use strict';
/**
 * 战报持久化（单写入队列 + 批量异步 WAL + 可靠落盘确认，主线程零同步自旋阻塞）：
 * 1) 所有写操作（upsert 战报 / delete 删除 / markAllRead 全读）按单调 _s 序号进入 WAL，
 *    批量合并后一次 writeSync + fsyncSync 落盘，然后才进入单写入队列发往 MySQL worker；
 * 2) Worker 内写事务严格串行 FIFO（按入队顺序 commit），MySQL 确认 ack 后按连续前缀推进已确认序号；
 *    WAL 回收采用「未确认行写 .tmp + fsync + rename 原子替换」，绝不盲目清空整个文件；
 * 3) 崩溃/重启启动时按 _s 顺序回放 WAL 中未确认记录（按 id 幂等 UPSERT / 删除 / 标记已读），
 *    只恢复 battle_reports 表数据，不重算任何战斗奖励；
 * 4) 同步查询接口（list/getMeta/getBody/getBodies）基于内存 metaCache + 正文 LRU（1024）+
 *    未落库确认正文保护 Map + 后台异步预取，绝不阻塞主线程。
 */
const fs = require('fs');
const path = require('path');
const { Worker } = require('worker_threads');

const DATA_DIR = path.resolve(__dirname, '..', 'data');
const PROD_DATA_DIR = '/www/wwwroot/stzb-mock/data';
const USE_MYSQL = DATA_DIR === PROD_DATA_DIR && process.env.STZB_BATTLE_STORE !== 'file';
const BATTLE_FILE = path.join(DATA_DIR, 'battles.json');
const BATTLE_JOURNAL = BATTLE_FILE + '.log';
const LRU_MAX = 1024;
const WAL_FLUSH_BATCH = 25;       // 每次 WAL 刷盘与批量写库行数上限
const WRITE_BATCH_MAX_BYTES = 4 * 1024 * 1024; // 单事务 SQL 参数总字节预算（4MB）
const HEAVY_KEYS = new Set([
  'rounds', 'preBattle', 'preBattleInfo', 'detail', 'wounded', 'dead', 'lossWounded',
  'recover', 'supply', 'expGains', 'heroes', 'enemy', 'defenderStates', 'remainingEnemy',
  'attackerSnapshot', 'waves',
]);

const metaCache = new Map();       // 保持同一 Map 引用，world.allMetas() 实时可见
const bodyLru = new Map();
const bodyVersions = new Map();    // id -> 本地最新版本号，防止异步预取旧正文覆盖新 put 正文
let fileCache = null;
let initialized = false;
let initInfo = null;
let lastId = 0;
let metaLoadedNotified = false;
const metaLoadedListeners = [];

// ---------- MySQL 异步通道与单写队列状态 ----------
let worker = null;
let querySeq = 0;
const pendingQueries = new Map();
let writeBatchSeq = 0;
let walSeq = 0;                   // 已分配的最大 WAL 序号
let lastConfirmedSeq = 0;         // 已连续确认到 MySQL 的最大序号（无空洞前缀）
const confirmedSeqs = new Set();  // 已确认但前面尚有未确认空洞的乱序 seq
const unconfirmedOps = new Map(); // seq -> WAL 行对象（用于 checkpoint 精确重写）
let walFd = null;
let writeQueue = [];              // 已落盘待写 MySQL 的操作批次
const inFlightWrites = new Map(); // writeBatchId -> job
let writePumpTimer = null;
let checkpointTimer = null;
let writeRetries = 0;
const unflushedBodies = new Map(); // id -> 已写 WAL 但尚未全部确认的战报正文（Map<seq, body> 计数）
const bodyUnflushedCounts = new Map(); // id -> 未确认写操作次数
let bootstrapped = false;
let replayCountAtInit = 0;

function onMetaLoaded(fn) {
  if (metaLoadedNotified) { try { fn(); } catch (_) {} return; }
  metaLoadedListeners.push(fn);
}

function credsDatabase() {
  return process.env.STRESS_MYSQL_DB || undefined;
}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(path.join(__dirname, 'battle-store-worker.js'), { unref: true });
  worker.on('message', handleWorkerMessage);
  worker.on('error', (e) => {
    console.error('[BATTLE_DB] worker 错误：' + e.message);
    const errMsg = String(e && e.message || e);
    for (const [qid, q] of pendingQueries) {
      pendingQueries.delete(qid);
      try { q.reject(new Error(errMsg)); } catch (_) {}
    }
  });
  worker.on('exit', (code) => {
    worker = null;
    if (code !== 0) {
      console.error('[BATTLE_DB] worker 异常退出 code=' + code + '，2秒后重启并保留写队列');
      // 重启前把在飞未确认批次放回队列头部并清空 inFlightWrites，避免死任务占满 4 个并发名额导致写队列永久停摆
      const lost = Array.from(inFlightWrites.values()).sort((a, b) => a.batchId - b.batchId);
      inFlightWrites.clear();
      if (lost.length) {
        writeQueue = lost.concat(writeQueue);
        scheduleWritePump(0);
      }
      setTimeout(() => { try { ensureWorker(); postDbInit(); pumpWriteQueue(); } catch (_) {} }, 2000).unref();
    }
  });
  postDbInit();
  return worker;
}
function postDbInit() {
  if (!worker) return;
  worker.postMessage({ type: 'initDb', database: credsDatabase() });
}

function postQuery(sql, params = []) {
  return new Promise((resolve, reject) => {
    const w = ensureWorker();
    const qid = ++querySeq;
    pendingQueries.set(qid, { resolve, reject });
    w.postMessage({ type: 'query', queryId: qid, sql, params });
  });
}

function handleWorkerMessage(msg) {
  if (!msg) return;
  if (msg.type === 'queryRes') {
    const q = pendingQueries.get(msg.queryId);
    if (q) {
      pendingQueries.delete(msg.queryId);
      if (msg.ok) q.resolve(msg.rows || []);
      else q.reject(new Error(msg.error || 'mysql query error'));
    }
    return;
  }
  if (msg.type === 'writeAck') {
    const job = inFlightWrites.get(msg.batchId);
    if (job) inFlightWrites.delete(msg.batchId);
    if (msg.ok) {
      writeRetries = 0;
      if (job) {
        for (const seq of job.seqs) confirmedSeqs.add(seq);
        advanceConfirmedPrefix();
      }
    } else {
      // 失败保留：未确认的 WAL 行不动，任务重新入队退避重试
      writeRetries++;
      console.error('[BATTLE_DB] 写库批次失败（WAL 保留，自动重试）：' + (msg.error || 'unknown'));
      if (job) writeQueue.unshift(job);
      scheduleWritePump(Math.min(5000, 200 * writeRetries));
      return;
    }
    maybeCheckpointWal();
    pumpWriteQueue();
  }
}

function advanceConfirmedPrefix() {
  while (confirmedSeqs.has(lastConfirmedSeq + 1)) {
    lastConfirmedSeq++;
    confirmedSeqs.delete(lastConfirmedSeq);
    unconfirmedOps.delete(lastConfirmedSeq);
  }
  for (const [id, list] of unflushedBodies) {
    const kept = list.filter(x => x.seq > lastConfirmedSeq);
    if (kept.length) unflushedBodies.set(id, kept);
    else unflushedBodies.delete(id);
  }
}

function upsertParams(b) {
  const metaObj = metaOf(b);
  const metaStr = JSON.stringify(metaObj);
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

// 把一组已落盘确认（或已验证 WAL 序号）的 op 合并为不超过预算的事务批
function buildExecBatch(ops) {
  const items = [];
  const seqs = [];
  const idsBySeq = new Map();
  let approxBytes = 0, consumed = 0;
  for (const op of ops) {
    let sql = null, params = [];
    if (op._b) {
      sql = UPSERT_SQL; params = upsertParams(op._b);
    } else if (op._del) {
      const ids = op._del;
      sql = `DELETE FROM battle_reports WHERE id IN (${ids.map(() => '?').join(',')})`;
      params = ids;
    } else if (op._mr) {
      let upd = `UPDATE battle_reports SET read_flag=1, red_dot_read=1,
          meta=JSON_SET(meta, '$.read', 1, '$.red_dot_read', 1)
        WHERE userid=? AND (read_flag<>1 OR red_dot_read<>1)`;
      const up = [op._mr.userid];
      if (op._mr.sid) { upd += ' AND (server_id=? OR server_id=0)'; up.push(op._mr.sid); }
      sql = upd; params = up;
    }
    if (!sql) { consumed++; continue; }
    const opBytes = params.reduce((s, p) => s + (typeof p === 'string' ? Buffer.byteLength(p, 'utf8') : 16), 0);
    // 超单批字节预算的剩余操作留给下一批消费，绝不 break 丢弃
    if (items.length && approxBytes + opBytes > WRITE_BATCH_MAX_BYTES) break;
    items.push({ sql, params });
    seqs.push(op._s);
    consumed++;
    idsBySeq.set(op._s, op._b ? [Number(op._b.id)] : (op._del || []));
    approxBytes += opBytes;
  }
  return { items, seqs, idsBySeq, consumed };
}

function enqueueOpsAfterWal(ops) {
  // ops 已按 _s 升序排列且已 fsync 到 WAL
  let curOps = [], curBytes = 0;
  const flushGroup = () => {
    if (!curOps.length) return;
    let rest = curOps;
    while (rest.length) {
      const batch = buildExecBatch(rest);
      if (batch.items.length) writeQueue.push({ batchId: ++writeBatchSeq, items: batch.items, seqs: batch.seqs, idsBySeq: batch.idsBySeq });
      if (batch.consumed <= 0) break;
      rest = rest.slice(batch.consumed);
    }
    curOps = []; curBytes = 0;
  };
  for (const op of ops) {
    const bSize = op._b ? JSON.stringify(op._b).length : 1024;
    if (curOps.length && (curOps.length >= WAL_FLUSH_BATCH || curBytes + bSize > WRITE_BATCH_MAX_BYTES)) flushGroup();
    curOps.push(op);
    curBytes += bSize;
  }
  flushGroup();
  scheduleWritePump(0);
}

function pumpWriteQueue() {
  if (!writeQueue.length) return;
  if (inFlightWrites.size >= 4) return; // 最多允许 4 批在飞（worker 内部仍严格串行执行）
  ensureWorker();
  syncWalBeforeDbWrite();
  const job = writeQueue.shift();
  inFlightWrites.set(job.batchId, job);
  worker.postMessage({ type: 'execBatch', batchId: job.batchId, items: job.items });
}
function scheduleWritePump(delayMs = 0) {
  if (writePumpTimer) return;
  writePumpTimer = setTimeout(() => { writePumpTimer = null; pumpWriteQueue(); }, delayMs);
  if (writePumpTimer.unref) writePumpTimer.unref();
}

let walSinceFsync = 0;
let lastFsyncAt = 0;
function ensureWalFd() {
  if (walFd != null) return walFd;
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}
  walFd = fs.openSync(BATTLE_JOURNAL, 'a');
  return walFd;
}
// 先日志后写库：单写队列即将向 MySQL 发送 SQL 前，统一把新写入的 WAL 批量 fsync 落盘确认
function syncWalBeforeDbWrite() {
  if (walFd == null) return;
  const now = Date.now();
  if (walSinceFsync > 0 || now - lastFsyncAt > 1000) {
    try { fs.fsyncSync(walFd); } catch (_) {}
    walSinceFsync = 0;
    lastFsyncAt = now;
  }
}
function appendWalOp(opFields) {
  const op = { _s: ++walSeq, ...opFields };
  walSeq = op._s;
  unconfirmedOps.set(op._s, op);
  if (op._b) registerUnflushedBody(op._s, op._b);
  const line = JSON.stringify(op) + '\n';
  try {
    const fd = ensureWalFd();
    // writeSync 到持久 fd（进入 OS 页缓存）：进程崩溃或 kill -9 也不会丢失已 put 的记录；
    // fsync 批量延后到写队列泵向 MySQL 发送前执行，避免每条 fsync 阻塞主线程。
    fs.writeSync(fd, line, null, 'utf8');
    walSinceFsync += line.length;
  } catch (e) { console.error('[BATTLE_DB] WAL 写入失败：' + e.message); }
  enqueueOpsAfterWal([op]);
}

// 原子 checkpoint：仅清理已连续确认前缀，把未确认行写 .tmp + fsync + rename 替换
let lastCheckpointSeq = 0;
function maybeCheckpointWal(force = false) {
  if (!USE_MYSQL) return;
  if (!force && lastConfirmedSeq - lastCheckpointSeq < 500) return;
  syncWalBeforeDbWrite();
  try {
    ensureWalFd();
    fs.fsyncSync(walFd);
    const raw = fs.existsSync(BATTLE_JOURNAL) ? fs.readFileSync(BATTLE_JOURNAL, 'utf8') : '';
    const keepLines = [];
    for (const line of raw.split('\n')) {
      if (!line.trim()) continue;
      try {
        const x = JSON.parse(line);
        if (x && typeof x._s === 'number') {
          if (x._s <= lastConfirmedSeq) continue; // 已确认行安全剔除
          keepLines.push(line);
        } else {
          keepLines.push(line); // 旧格式行不盲目丢弃（回放时已合并）
        }
      } catch (_) { keepLines.push(line); }
    }
    const tmp = BATTLE_JOURNAL + '.tmp';
    const tfd = fs.openSync(tmp, 'w');
    try {
      if (keepLines.length) {
        const body = keepLines.join('\n') + '\n';
        fs.writeSync(tfd, body, null, 'utf8');
      }
      fs.fsyncSync(tfd);
    } finally { fs.closeSync(tfd); }
    if (walFd != null) { try { fs.closeSync(walFd); } catch (_) {} walFd = null; }
    fs.renameSync(tmp, BATTLE_JOURNAL);
    ensureWalFd();
    lastCheckpointSeq = lastConfirmedSeq;
  } catch (e) { console.error('[BATTLE_DB] WAL checkpoint 失败：' + e.message); }
}

// 逻辑结算幂等键集合（区服:角色:行军ID:轮次）：WAL 或库中已存在该轮战报时，重启恢复不再重复生成/扣兵
const marchKeys = new Set();
const MAX_MARCH_KEYS = 300000;
function noteMarchKey(m) {
  if (!m || !m.marchKey) return;
  const k = String(m.marchKey);
  if (marchKeys.has(k)) return;
  marchKeys.add(k);
  if (marchKeys.size > MAX_MARCH_KEYS) {
    const it = marchKeys.values();
    for (let i = 0; i < 100000; i++) { const n = it.next(); if (n.done) break; marchKeys.delete(n.value); }
  }
}
function hasMarchKey(key) { return !!key && marchKeys.has(String(key)); }

function metaOf(b) {
  const m = {};
  for (const k of Object.keys(b)) if (!HEAVY_KEYS.has(k)) m[k] = b[k];
  m.read = Number(b.read) === 1 ? 1 : 0;
  m.red_dot_read = Number(b.red_dot_read) === 1 ? 1 : 0;
  return m;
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
function lruSet(id, b) {
  bodyLru.delete(id); bodyLru.set(id, b);
  while (bodyLru.size > LRU_MAX) bodyLru.delete(bodyLru.keys().next().value);
}

const CREATE_TABLE_SQL = `CREATE TABLE IF NOT EXISTS battle_reports (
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
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`;

// 启动异步引导：建表 -> 内存 WAL 刷盘 + WAL 未确认项按 _s 顺序回放（进同一单写队列）-> 拉取 DB meta 合并
async function bootstrapMysql() {
  ensureWorker();
  try {
    await postQuery(CREATE_TABLE_SQL, []);
  } catch (e) {
    console.error('[BATTLE_DB] 建表失败：' + e.message);
  }

  // 启动时已同步把旧 WAL 规整为连续 _s 序号并入队（见 normalizeWalOnInit），此处仅处理内存新刷入的 WAL
  // 异步拉取全量 meta  // 异步拉取全量 meta（不取正文大字段），只填补内存中尚不存在的 id
  try {
    const rows = await postQuery(
      `SELECT id,userid,server_id,time,join_id,defender_view,npc_siege,read_flag,red_dot_read,meta
       FROM battle_reports`, []);
    for (const r of rows) {
      const m = rowToMeta(r);
      if (!metaCache.has(m.id)) metaCache.set(m.id, m);
      noteMarchKey(m);
      if (m.id > lastId) lastId = m.id;
    }
    initInfo.count = metaCache.size;
    initInfo.replayed = replayCountAtInit;
  } catch (e) {
    console.error('[BATTLE_DB] 拉取战报 meta 失败：' + e.message);
  }

  bootstrapped = true;
  metaLoadedNotified = true;
  for (const fn of metaLoadedListeners.splice(0)) { try { fn(); } catch (_) {} }

  // 后台分批预热最近 200 份正文到 LRU，供登录红点/连胜播报立即命中（分批让出事件循环）
  const recentIds = Array.from(metaCache.keys()).sort((a, b) => b - a).slice(0, 200);
  for (let i = 0; i < recentIds.length; i += 25) {
    const batchIds = recentIds.slice(i, i + 25).filter(id => !bodyLru.has(id));
    if (batchIds.length) {
      try {
        const ph = batchIds.map(() => '?').join(',');
        const rs = await postQuery(`SELECT id,body FROM battle_reports WHERE id IN (${ph})`, batchIds);
        for (const r of rs) {
          const id = Number(r.id);
          if (bodyLru.has(id)) continue;
          try { const b = JSON.parse(r.body); if (b) lruSet(id, b); } catch (_) {}
        }
      } catch (_) {}
    }
    await new Promise(r => setImmediate(r));
  }
  checkpointTimer = setInterval(() => { try { maybeCheckpointWal(true); } catch (_) {} }, 15000);
  if (checkpointTimer.unref) checkpointTimer.unref();
}

function registerUnflushedBody(seq, b) {
  const id = Number(b.id);
  if (!id) return;
  const list = unflushedBodies.get(id) || [];
  list.push({ seq, b });
  unflushedBodies.set(id, list);
}
function getUnflushedBody(id) {
  const list = unflushedBodies.get(Number(id));
  if (list && list.length) return list[list.length - 1].b;
  return null;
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
  for (const [k, v] of Object.entries(fileCache)) {
    if (v && v.id) { metaCache.set(Number(v.id), v); lastId = Math.max(lastId, Number(v.id) || 0); noteMarchKey(v); }
  }
  return fileCache;
}

// 启动时一次性把旧 WAL（兼容新 {_s,_b/_del/_mr} 与旧裸战报/__patch 格式）规整为从 1 开始连续 _s，
// 原子重写 WAL 文件并 fsync 后，将这批已持久化的操作按序入单写队列回放。
function normalizeWalOnInit() {
  let parsed = [];
  try {
    if (fs.existsSync(BATTLE_JOURNAL)) {
      for (const line of fs.readFileSync(BATTLE_JOURNAL, 'utf8').split('\n')) {
        if (!line.trim()) continue;
        try {
          const x = JSON.parse(line);
          if (!x) continue;
          if (x._b || x._del || x._mr) {
            const op = {};
            if (x._b) op._b = x._b;
            if (x._del) op._del = x._del;
            if (x._mr) op._mr = x._mr;
            parsed.push(op);
          } else if (x.__patch) {
            // 旧标记已读补丁行：对应玩家全读语义接近，保守跳过避免误标（与旧 MySQL 回放一致）
            continue;
          } else if (x.id) {
            parsed.push({ _b: x });
          }
        } catch (_) {}
      }
    }
  } catch (e) { console.error('[BATTLE_DB] 读取旧 WAL 失败：' + e.message); }

  replayCountAtInit = parsed.length;
  walSeq = parsed.length;
  lastConfirmedSeq = 0; lastCheckpointSeq = 0;
  confirmedSeqs.clear(); unconfirmedOps.clear(); unflushedBodies.clear();
  for (let i = 0; i < parsed.length; i++) {
    const op = { _s: i + 1, ...parsed[i] };
    unconfirmedOps.set(op._s, op);
    if (op._b) registerUnflushedBody(op._s, op._b);
  }

  // 原子重写 WAL 为当前未确认的连续 _s 记录
  try {
    const lines = parsed.map((op, i) => JSON.stringify({ _s: i + 1, ...op }));
    const tmp = BATTLE_JOURNAL + '.init.tmp';
    const tfd = fs.openSync(tmp, 'w');
    try {
      if (lines.length) fs.writeSync(tfd, lines.join('\n') + '\n', null, 'utf8');
      fs.fsyncSync(tfd);
    } finally { fs.closeSync(tfd); }
    fs.renameSync(tmp, BATTLE_JOURNAL);
    ensureWalFd();
  } catch (e) { console.error('[BATTLE_DB] WAL 初始化重写失败：' + e.message); }

  // 已落盘序号确认前缀为 0，这些行已经写入磁盘 WAL，直接入写队列按序回放
  const allOps = Array.from(unconfirmedOps.values()).sort((a, b) => a._s - b._s);
  for (const op of allOps) {
    if (op._b) {
      const id = Number(op._b.id);
      metaCache.set(id, metaOf(op._b));
      noteMarchKey(op._b);
      lruSet(id, op._b);
      lastId = Math.max(lastId, id);
    }
  }
  enqueueOpsAfterWal(allOps);
}

function init() {
  if (initialized) return initInfo;
  initialized = true;
  if (!USE_MYSQL) {
    loadFileMode();
    initInfo = { mode: 'file', count: metaCache.size };
    return initInfo;
  }
  initInfo = { mode: 'mysql', count: metaCache.size, replayed: 0 };
  try { fs.mkdirSync(DATA_DIR, { recursive: true }); } catch (_) {}
  normalizeWalOnInit();
  ensureWorker();
  bootstrapMysql().catch(e => console.error('[BATTLE_DB] 初始化异常：' + e.message));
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
  return metaCache.get(n) || (fileCache && fileCache[String(n)]) || null;
}
function prefetchBodiesAsync(missIds) {
  if (!USE_MYSQL || !missIds.length) return;
  const chunk = missIds.slice(0, 50);
  const verSnapshot = new Map();
  for (const id of chunk) verSnapshot.set(id, bodyVersions.get(id) || 0);
  postQuery(`SELECT id,body FROM battle_reports WHERE id IN (${chunk.map(() => '?').join(',')})`, chunk)
    .then(rows => {
      for (const r of rows) {
        const id = Number(r.id);
        if ((bodyVersions.get(id) || 0) !== (verSnapshot.get(id) || 0)) continue; // 期间有新 put，不覆盖新正文
        if (bodyLru.has(id)) continue;
        try { const b = JSON.parse(r.body); if (b) lruSet(id, b); } catch (_) {}
      }
    }).catch(() => {});
}
function getBody(id) {
  init();
  const n = Number(id);
  if (!Number.isFinite(n)) return null;
  if (bodyLru.has(n)) { const b = bodyLru.get(n); bodyLru.delete(n); bodyLru.set(n, b); return b; }
  if (!USE_MYSQL) return (fileCache && fileCache[String(n)]) || null;
  const pending = getUnflushedBody(n);
  if (pending) { lruSet(n, pending); return pending; }
  if (!metaCache.has(n)) return null;
  prefetchBodiesAsync([n]);
  return null;
}
function getBodies(ids) {
  init();
  const list = Array.from(new Set((ids || []).map(Number).filter(n => Number.isFinite(n) && n > 0)));
  const out = new Map();
  const miss = [];
  for (const id of list) {
    if (bodyLru.has(id)) { out.set(id, bodyLru.get(id)); continue; }
    if (!USE_MYSQL) {
      if (fileCache && fileCache[String(id)]) out.set(id, fileCache[String(id)]);
      continue;
    }
    const pending = getUnflushedBody(id);
    if (pending) { out.set(id, pending); lruSet(id, pending); continue; }
    if (metaCache.has(id)) miss.push(id);
  }
  if (miss.length) prefetchBodiesAsync(miss);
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
  // 直接基于全量 metaCache 过滤分页（含尚未落库的内存新战报），零 SQL 同步等待
  const out = [];
  for (const m of metaCache.values()) {
    if (!m || Number(m.userid) !== uid) continue;
    const msid = Number(m.serverId) || 0;
    if (sid && msid && msid !== sid) continue;
    out.push(m);
  }
  out.sort((a, b) => Number(b.time) - Number(a.time) || Number(b.id) - Number(a.id));
  return out.slice(off, off + lim);
}
function put(b, opts = {}) {
  if (!b || !b.id) return false;
  init();
  const id = Number(b.id);
  lastId = Math.max(lastId, id);
  bodyVersions.set(id, (bodyVersions.get(id) || 0) + 1);
  if (!USE_MYSQL) {
    fileCache = fileCache || {};
    fileCache[String(id)] = b;
    metaCache.set(id, b);
    noteMarchKey(b);
    if (!opts.skipJournal) {
      try { fs.appendFileSync(BATTLE_JOURNAL, JSON.stringify(b) + '\n', 'utf8'); } catch (_) {}
    }
    return true;
  }
  const metaObj = metaOf(b);
  metaCache.set(id, JSON.parse(JSON.stringify(metaObj)));
  noteMarchKey(b);
  lruSet(id, b);
  if (!opts.skipJournal) {
    appendWalOp({ _b: b });
  } else {
    // 跳过 WAL 的内部调用同样走异步幂等写队列，避免直接 postAsync 逐条写
    writeQueue.push({ batchId: ++writeBatchSeq, items: [{ sql: UPSERT_SQL, params: upsertParams(b) }], seqs: [], idsBySeq: new Map() });
    scheduleWritePump(0);
  }
  return true;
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
  let changed = 0;
  for (const m of metaCache.values()) {
    if (!m || Number(m.userid) !== uid) continue;
    const msid = Number(m.serverId) || 0;
    if (sid && msid && msid !== sid) continue;
    if (Number(m.read) === 1 && Number(m.red_dot_read) === 1) continue;
    m.read = 1; m.red_dot_read = 1; changed++;
    // 若该 meta 正文还在未落库保护 Map 中，同步更新其 read 标志
    const listBodies = unflushedBodies.get(Number(m.id));
    if (listBodies) for (const item of listBodies) { item.b.read = 1; item.b.red_dot_read = 1; }
  }
  if (changed) appendWalOp({ _mr: { userid: uid, sid } });
  return changed;
}
function deleteIds(ids) {
  init();
  const listIds = Array.from(new Set((ids || []).map(Number).filter(n => Number.isFinite(n) && n > 0)));
  if (!listIds.length) return 0;
  for (const id of listIds) {
    metaCache.delete(id);
    bodyLru.delete(id);
    unflushedBodies.delete(id);
    if (!USE_MYSQL && fileCache) delete fileCache[String(id)];
  }
  if (!USE_MYSQL) {
    try { fs.writeFileSync(BATTLE_FILE, JSON.stringify(fileCache || {}), 'utf8'); } catch (_) {}
    return listIds.length;
  }
  for (let i = 0; i < listIds.length; i += 500) appendWalOp({ _del: listIds.slice(i, i + 500) });
  return listIds.length;
}
function flush(timeoutMs = 2500) {
  init();
  if (!USE_MYSQL) return Promise.resolve();
  if (walFd != null && walSinceFsync > 0) { try { fs.fsyncSync(walFd); walSinceFsync = 0; } catch (_) {} }
  return new Promise(resolve => {
    const deadline = Date.now() + timeoutMs;
    const check = () => {
      pumpWriteQueue();
      if ((!writeQueue.length && !inFlightWrites.size) || Date.now() >= deadline) {
        try { if (walFd != null) fs.fsyncSync(walFd); } catch (_) {}
        resolve();
        return;
      }
      setTimeout(check, 20);
    };
    check();
  });
}

module.exports = {
  init, mode, getLastId, setLastId, allMetas, getMeta, getBody, getBodies,
  list, put, markAllRead, deleteIds, flush, onMetaLoaded, hasMarchKey,
};
