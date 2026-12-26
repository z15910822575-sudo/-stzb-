'use strict';

/**
 * MySQL 权威存储抽象。
 *
 * 游戏逻辑只通过这里的 load/save 读写持久化数据：
 *   - players 表      → 角色主存档（world.js 的 chars）
 *   - collections 表  → 文档型状态（mail/chat/battles/lands 等）
 *
 * 设计约束：
 *   1. 连接是惰性建立的，MySQL 不可用时绝不抛异常到游戏层，只回退文件并记日志；
 *   2. 写入是异步 best-effort，内存对象才是当次请求内的即时真相；
 *   3. 连接失败后进入 30 秒退避，避免每次存档都去撞一个已经挂掉的 MySQL。
 */

const mysql = require('mysql2/promise');
const fs = require('fs');

let pool = null;
let downUntil = 0;           // 退避截止时间戳（ms）
const DOWN_BACKOFF_MS = 30000;

function creds() {
  try {
    const pass = fs.readFileSync('/root/.stzb-mysql-pass', 'utf8').trim();
    if (pass) {
      return { host: '127.0.0.1', port: 3306, user: 'stzb', password: pass, database: 'stzb' };
    }
  } catch (_) { /* 退回环境变量 */ }
  return {
    host: process.env.STZB_MYSQL_HOST || '127.0.0.1',
    user: 'stzb',
    password: process.env.STZB_MYSQL_PASS || '',
    database: 'stzb',
  };
}

function pool_() {
  if (pool) return pool;
  pool = mysql.createPool({
    ...creds(),
    waitForConnections: true,
    connectionLimit: 4,
    charset: 'utf8mb4',
    enableKeepAlive: true,
    decimalNumbers: true,
    // 本机 127.0.0.1 无网络路径暴露，允许 caching_sha2_password 取公钥
    allowPublicKeyRetrieval: true,
  });
  return pool;
}

async function tryOnce() {
  if (Date.now() < downUntil) return false;
  try {
    await pool_().query('SELECT 1');
    downUntil = 0;
    return true;
  } catch (e) {
    downUntil = Date.now() + DOWN_BACKOFF_MS;
    return false;
  }
}

async function healthy() {
  return tryOnce();
}
function isDown() {
  return !pool || Date.now() < downUntil;
}

function jsonOrObj(v) {
  if (v == null) return v;
  return typeof v === 'string' ? JSON.parse(v) : v;
}

// 从角色对象提取 players 表冗余列（含城主府等级 = 主城 buildId 10 的已完成等级）
let _lastStamp = 0;
let _maxDbSaveVer = 0;
function nextSaveStamp(minAfter = 0) {
  const now = Date.now() * 1000;
  const floor = Math.max(Number(minAfter) || 0, _maxDbSaveVer);
  _lastStamp = Math.max(now, _lastStamp + 1, floor + 1);
  return _lastStamp;
}
function getMaxDbSaveVer() { return _maxDbSaveVer; }
function colsFromChar(userid, serverId, c, saveVer) {
  const cityWid = Number(c.cityWid) || 0;
  let cityLevel = 0;
  for (const b of c.builds || []) {
    if (Number(b.buildId) !== 10) continue;
    if (b.cityWid && Number(b.cityWid) !== cityWid) continue;
    const lv = Math.max(0, Number(Number(b.state) ? b.previousLevel : b.level) || 0);
    if (lv > cityLevel) cityLevel = lv;
  }
  return {
    userid: Number(userid),
    server_id: Number(serverId),
    name: String(c.name || ''),
    city_level: cityLevel,
    hufu: Number((c.res || {}).hufu) || 0,
    yufu: Number((c.res || {}).yufu) || 0,
    money: Number((c.res || {}).money) || 0,
    union_id: Number(c.unionId) || 0,
    data: JSON.stringify(c),
    save_ver: Number(saveVer) > 0 ? Math.trunc(Number(saveVer)) : nextSaveStamp(),
  };
}

// 乐观版本保护：低 save_ver 的迟到快照（Worker 与直连切换时）不得覆盖已写入的高版本数据。
// 注意 MySQL ON DUPLICATE KEY UPDATE 从左到右求值，save_ver 放在最后一项更新，保证前面 IF 读到旧值。
function playerUpsertSql(hasVerCol) {
  if (!hasVerCol) return `
  INSERT INTO players
    (userid, server_id, name, city_level, hufu, yufu, money, union_id, data)
  VALUES (?,?,?,?,?,?,?,?,?) AS new
  ON DUPLICATE KEY UPDATE
    name=new.name, city_level=new.city_level, hufu=new.hufu,
    yufu=new.yufu, money=new.money, union_id=new.union_id, data=new.data`;
  return `
  INSERT INTO players
    (userid, server_id, name, city_level, hufu, yufu, money, union_id, data, save_ver)
  VALUES (?,?,?,?,?,?,?,?,?,?) AS new
  ON DUPLICATE KEY UPDATE
    name=IF(new.save_ver>=players.save_ver,new.name,players.name),
    city_level=IF(new.save_ver>=players.save_ver,new.city_level,players.city_level),
    hufu=IF(new.save_ver>=players.save_ver,new.hufu,players.hufu),
    yufu=IF(new.save_ver>=players.save_ver,new.yufu,players.yufu),
    money=IF(new.save_ver>=players.save_ver,new.money,players.money),
    union_id=IF(new.save_ver>=players.save_ver,new.union_id,players.union_id),
    data=IF(new.save_ver>=players.save_ver,new.data,players.data),
    save_ver=GREATEST(players.save_ver,new.save_ver)`;
}
let _saveVerColPromise = null;
function hasSaveVerCol() {
  if (!_saveVerColPromise) {
    _saveVerColPromise = (async () => {
      try {
        const colSql = "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='players' AND COLUMN_NAME='save_ver' LIMIT 1";
        const [before] = await pool_().query(colSql);
        if (before && before.length) return true;
        try { await pool_().query('ALTER TABLE players ADD COLUMN save_ver BIGINT UNSIGNED NOT NULL DEFAULT 0'); }
        catch (e2) {
          // 并发启动同时加列报 Duplicate column 时以实际列存在为准
          const [again] = await pool_().query(colSql);
          if (!(again && again.length)) throw e2;
        }
        return true;
      } catch (e) {
        console.error('[MYSQL] players.save_ver 版本列不可用，降级普通 UPSERT：' + e.message);
        _saveVerColPromise = null;
        return false;
      }
    })();
  }
  return _saveVerColPromise;
}

async function savePlayer(userid, serverId, c) {
  const r = colsFromChar(userid, serverId, c);
  const hasVer = await hasSaveVerCol();
  const params = [r.userid, r.server_id, r.name, r.city_level, r.hufu, r.yufu, r.money, r.union_id, r.data];
  if (hasVer) params.push(r.save_ver);
  await pool_().execute(playerUpsertSql(hasVer), params);
}

// 最近一次成功落库的每角色 data JSON：未变化的行跳过，避免每次全量重写 3MB+；
// 进程重启后为空 → 首次落库仍全量写入。
const _persistedData = new Map();

// 全量落库（一事务），等价于旧的整份 characters.json 覆盖写：
// 只写 data 有变化的角色，并按 50 行一批合并成一条多行 upsert（原为逐行 41 次往返）。
async function savePlayers(charsObj, onlyKeys = null, saveVerMap = null) {
  const hasVer = await hasSaveVerCol();
  const entries = [];
  const keys = Array.isArray(onlyKeys) ? onlyKeys : Object.keys(charsObj || {});
  for (const k of keys) {
    const c = charsObj && charsObj[k];
    if (!c || typeof c !== 'object') continue;
    const idx = String(k).split(':');
    const verIn = saveVerMap instanceof Map ? saveVerMap.get(String(k)) : (saveVerMap && saveVerMap[k]);
    const r = colsFromChar(Number(idx[0]), Number(idx[1]), c, verIn);
    const key = `${r.userid}:${r.server_id}`;
    if (_persistedData.get(key) === r.data) continue;
    entries.push({ key, r });
  }
  if (!entries.length) return;
  const conn = await pool_().getConnection();
  const CHUNK = 50;
  try {
    await conn.beginTransaction();
    const baseSql = playerUpsertSql(hasVer);
    for (let i = 0; i < entries.length; i += CHUNK) {
      const part = entries.slice(i, i + CHUNK);
      const values = part.map(() => hasVer ? '(?,?,?,?,?,?,?,?,?,?)' : '(?,?,?,?,?,?,?,?,?)').join(',');
      const params = [];
      for (const { r } of part) {
        params.push(r.userid, r.server_id, r.name, r.city_level, r.hufu, r.yufu, r.money, r.union_id, r.data);
        if (hasVer) params.push(r.save_ver);
      }
      const sql = baseSql.replace('VALUES (?,?,?,?,?,?,?,?,?,?)', 'VALUES ' + values).replace('VALUES (?,?,?,?,?,?,?,?,?)', 'VALUES ' + values);
      await conn.execute(sql, params);
    }
    await conn.commit();
    for (const { key, r } of entries) _persistedData.set(key, r.data);
  } catch (e) {
    try { await conn.rollback(); } catch (_) { /* 忽略 */ }
    throw e;
  } finally {
    conn.release();
  }
}

async function loadPlayers() {
  const [rows] = await pool_().query('SELECT userid, server_id, save_ver, data FROM players');
  const obj = {};
  for (const r of rows) {
    const sv = Number(r.save_ver) || 0;
    if (sv > _maxDbSaveVer) _maxDbSaveVer = sv;
    if (sv > _lastStamp) _lastStamp = sv;
    const key = `${Number(r.userid)}:${Number(r.server_id)}`;
    const parsed = jsonOrObj(r.data);
    obj[key] = parsed;
    // 以刚从 MySQL 读出的内容作为已持久化基线，避免加载后第一次存档又全量重写。
    try { _persistedData.set(key, typeof r.data === 'string' ? r.data : JSON.stringify(parsed)); } catch (_) {}
  }
  return obj;
}

async function maxUpdatedAt() {
  const [rows] = await pool_().query('SELECT MAX(updated_at) AS m FROM players');
  return (rows.length && rows[0].m) ? new Date(rows[0].m) : null;
}

async function loadCollection(name, docId = '') {
  const [rows] = await pool_().execute(
    'SELECT data FROM collections WHERE col_name=? AND doc_id=?',
    [name, docId],
  );
  return rows.length ? jsonOrObj(rows[0].data) : null;
}

async function saveCollection(name, data, docId = '') {
  await pool_().execute(
    `INSERT INTO collections (col_name, doc_id, data) VALUES (?,?,?) AS new
     ON DUPLICATE KEY UPDATE data=new.data`,
    [name, docId, JSON.stringify(data)],
  );
}

// 一次读回多个集合（doc_id=''）→ { [col_name]: { data, updatedAt } }
async function loadCollections(names) {
  const want = new Set(names || []);
  // 只查需要的集合：走主键前缀 (col_name, doc_id)，不再全表扫 collections（避免拖出无关大文档）。
  let sql = "SELECT col_name, data, updated_at FROM collections WHERE doc_id=''";
  const params = [];
  if (want.size) {
    sql += ` AND col_name IN (${Array.from(want).map(() => '?').join(',')})`;
    params.push(...want);
  }
  const [rows] = params.length ? await pool_().query(sql, params) : await pool_().query(sql);
  const out = {};
  for (const r of rows) {
    if (want.size && !want.has(r.col_name)) continue;
    out[r.col_name] = { data: jsonOrObj(r.data), updatedAt: new Date(r.updated_at).getTime() };
  }
  return out;
}

// collections 异步写队列：同一集合串行执行；全量保存覆盖之前未执行的快照，
// 局部 patch（JSON_SET/JSON_REMOVE）按序执行，避免整份大文档反复重写。
const _colQueues = new Map(); // name → { running: Promise|null, ops: Array<op> }

function jsonPathOfKey(k) {
  return '$."' + String(k).replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"';
}

async function applyCollectionPatch(name, op) {
  const sets = op.sets || {};
  const keys = Object.keys(sets);
  const removes = op.removes || [];
  if (!keys.length && !removes.length) return;
  let expr = 'data';
  const params = [];
  for (const k of keys) {
    expr = `JSON_SET(${expr}, ?, CAST(? AS JSON))`;
    params.push(jsonPathOfKey(k), JSON.stringify(sets[k]));
  }
  for (const k of removes) {
    expr = `JSON_REMOVE(${expr}, ?)`;
    params.push(jsonPathOfKey(k));
  }
  params.push(name);
  const [res] = await pool_().execute(
    `UPDATE collections SET data=${expr}, updated_at=CURRENT_TIMESTAMP WHERE col_name=? AND doc_id=''`,
    params,
  );
  if (!res || !res.affectedRows) throw new Error('collections 行不存在：' + name);
}

function enqueueCollectionOp(name, op) {
  let q = _colQueues.get(name);
  if (!q) { q = { running: null, ops: [] }; _colQueues.set(name, q); }
  if (op && op._resetQueue) q.ops.length = 0;
  if (op) delete op._resetQueue;
  q.ops.push(op);
  if (q.running) return q.running;
  q.running = (async () => {
    while (q.ops.length) {
      const cur = q.ops.shift();
      const ok = () => { if (typeof cur.onSuccess === 'function') { try { cur.onSuccess(); } catch (_) {} } };
      try {
        if (cur.type === 'patch') {
          await applyCollectionPatch(name, cur);
        } else {
          await pool_().execute(
            `INSERT INTO collections (col_name, doc_id, data) VALUES (?,?,?) AS new
             ON DUPLICATE KEY UPDATE data=new.data`,
            [name, '', cur.body],
          );
        }
        ok();
      } catch (e) {
        console.error('[MYSQL] collections 写入失败 ' + name + '：' + e.message);
        if (cur.type === 'patch' && typeof cur.fallbackFull === 'function') {
          try {
            const body = cur.fallbackFull();
            if (body) {
              await pool_().execute(
                `INSERT INTO collections (col_name, doc_id, data) VALUES (?,?,?) AS new
                 ON DUPLICATE KEY UPDATE data=new.data`,
                [name, '', typeof body === 'string' ? body : JSON.stringify(body)],
              );
              ok();
              continue;
            }
          } catch (e2) { console.error('[MYSQL] collections 回退全量写失败 ' + name + '：' + e2.message); }
        }
        if (typeof cur.onFail === 'function') { try { cur.onFail(e); } catch (_) {} }
      }
    }
    q.running = null;
  })();
  return q.running;
}

function queueCollectionSave(name, value, opts = {}) {
  let payload;
  if (typeof value === 'string') payload = value;
  else {
    try { payload = JSON.stringify(value); } catch (e) {
      console.error('[MYSQL] collections 序列化失败 ' + name + '：' + e.message);
      return Promise.resolve();
    }
  }
  // 全量快照包含调用时刻的全部状态，可覆盖队列里尚未执行的旧快照/局部补丁。
  return enqueueCollectionOp(name, { type: 'full', body: payload, _resetQueue: true, onFail: opts.onFail, onSuccess: opts.onSuccess });
}

function queueCollectionPatch(name, sets, removes, opts = {}) {
  const hasSet = sets && Object.keys(sets).length > 0;
  const hasDel = Array.isArray(removes) && removes.length > 0;
  if (!hasSet && !hasDel) return Promise.resolve();
  return enqueueCollectionOp(name, {
    type: 'patch', sets: sets || {}, removes: removes || [],
    fallbackFull: opts.fallbackFull, onFail: opts.onFail, onSuccess: opts.onSuccess,
  });
}

function flushCollections() {
  const waits = [];
  for (const q of _colQueues.values()) if (q.running) waits.push(q.running);
  return Promise.all(waits);
}

module.exports = {
  healthy, savePlayer, savePlayers, loadPlayers, maxUpdatedAt, creds, nextSaveStamp, getMaxDbSaveVer,
  loadCollection, saveCollection, loadCollections, queueCollectionSave, queueCollectionPatch, flushCollections, isDown,
  _reset: () => { pool = null; downUntil = 0; },
};
