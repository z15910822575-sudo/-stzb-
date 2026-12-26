'use strict';
// 角色版本化快照存档 Worker：
// - 所有角色 JSON 字符串的比对（与已落库 _persistedData）与 MySQL 批量 UPSERT 都在本 Worker 线程完成；
// - 同一角色 latest-only 合并：缓冲中只保留最新 ver，已提交或正在提交的低版本绝不覆盖高版本；
// - 小批多行 UPSERT（受行数与 SQL 总字节双预算限制，远低于 max_allowed_packet），单事务提交后 ack 版本号。

const { parentPort } = require('worker_threads');
const mysql = require('mysql2/promise');

let pool = null;
let dbCreds = null;
const _persistedData = new Map();   // key -> 已落库确认成功的 data 字符串
const latestVer = new Map();        // key -> 已接收的最高快照版本号（保证旧快照不覆盖新快照）
const pending = new Map();          // key -> { key, ver, data, cols }
const writingKeys = new Set();      // 已从 pending 取出但事务结果尚未确认的角色

let draining = false;
let scheduledTimer = null;
let consecutiveErrors = 0;
let lastWriteAt = 0;
let hasSaveVerCol = false;

async function ensureSaveVerCol() {
  if (!pool) return false;
  try {
    const colSql = "SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA=DATABASE() AND TABLE_NAME='players' AND COLUMN_NAME='save_ver' LIMIT 1";
    const [before] = await pool.query(colSql);
    if (before && before.length) { hasSaveVerCol = true; return true; }
    try { await pool.query('ALTER TABLE players ADD COLUMN save_ver BIGINT UNSIGNED NOT NULL DEFAULT 0'); }
    catch (e2) {
      const [again] = await pool.query(colSql);
      if (!(again && again.length)) throw e2;
    }
    hasSaveVerCol = true;
  } catch (_) { hasSaveVerCol = false; }
  return hasSaveVerCol;
}

function playerUpsertSql(phCount, withVer) {
  if (!withVer) return `INSERT INTO players
           (userid, server_id, name, city_level, hufu, yufu, money, union_id, data)
         VALUES ${phCount} AS new
         ON DUPLICATE KEY UPDATE
           name=new.name, city_level=new.city_level, hufu=new.hufu,
           yufu=new.yufu, money=new.money, union_id=new.union_id, data=new.data`;
  return `INSERT INTO players
           (userid, server_id, name, city_level, hufu, yufu, money, union_id, data, save_ver)
         VALUES ${phCount} AS new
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

function colsFromDataAndMeta(key, data, meta) {
  // meta 包含除 data 外的 players 冗余列（主线程计算标量极廉价，无需在 worker 再 parse 一遍 JSON）
  return {
    userid: Number(meta.userid),
    server_id: Number(meta.server_id),
    name: String(meta.name || ''),
    city_level: Number(meta.city_level) || 0,
    hufu: Number(meta.hufu) || 0,
    yufu: Number(meta.yufu) || 0,
    money: Number(meta.money) || 0,
    union_id: Number(meta.union_id) || 0,
    data,
    save_ver: Number(meta.save_ver) || 0,
  };
}

async function writeBatch(items) {
  let conn = null;
  for (const it of items) writingKeys.add(it.key);
  try {
    conn = await pool.getConnection();
    await conn.beginTransaction();
    let slice = [], sliceBytes = 0;
    const flushSlice = async () => {
      if (!slice.length) return;
      const withVer = hasSaveVerCol;
      const placeholders = slice.map(() => withVer ? '(?,?,?,?,?,?,?,?,?,?)' : '(?,?,?,?,?,?,?,?,?)').join(',');
      const params = [];
      for (const s of slice) {
        const r = s.row;
        params.push(r.userid, r.server_id, r.name, r.city_level, r.hufu, r.yufu, r.money, r.union_id, r.data);
        if (withVer) params.push(Number(r.save_ver) || 0);
      }
      await conn.execute(playerUpsertSql(placeholders, withVer), params);
      slice = []; sliceBytes = 0;
    };
    for (const it of items) {
      const row = colsFromDataAndMeta(it.key, it.data, it.meta);
      const bytes = Buffer.byteLength(row.data);
      if (slice.length && (slice.length >= 20 || sliceBytes + bytes > 4 * 1024 * 1024)) await flushSlice();
      slice.push({ key: it.key, ver: it.ver, row });
      sliceBytes += bytes;
      if (bytes > 4 * 1024 * 1024) await flushSlice();
    }
    await flushSlice();
    await conn.commit();
    lastWriteAt = Date.now();
    consecutiveErrors = 0;
    const ackItems = [];
    for (const it of items) {
      // 基线代表刚确认的数据库状态，不代表最新内存状态。
      // 即使更新版本已排队，也要记录这次成功提交，再处理新版本。
      _persistedData.set(it.key, it.data);
      ackItems.push({ key: it.key, ver: it.ver });
    }
    parentPort.postMessage({ type: 'ack', items: ackItems });
  } catch (e) {
    try { if (conn) await conn.rollback(); } catch (_) {}
    consecutiveErrors++;
    for (const it of items) {
      // COMMIT 的响应可能丢失而事务实际成功，失败后不再信任旧基线。
      _persistedData.delete(it.key);
      if (latestVer.get(it.key) === it.ver && !pending.has(it.key)) {
        pending.set(it.key, it);
      }
    }
    parentPort.postMessage({ type: 'writeError', error: String(e.message || e), count: consecutiveErrors });
  } finally {
    for (const it of items) writingKeys.delete(it.key);
    if (conn) { try { conn.release(); } catch (_) {} }
  }
}

async function drain() {
  if (draining) return;
  draining = true;
  if (scheduledTimer) { clearTimeout(scheduledTimer); scheduledTimer = null; }
  try {
    while (pending.size) {
      // 按插入顺序取最多 40 行（内部 writeBatch 再按 4MB/20行 细分 SQL 事务片段）
      const batch = [];
      for (const [k, it] of pending) {
        batch.push(it);
        pending.delete(k);
        if (batch.length >= 40) break;
      }
      // 若取出的某 key 已被更新的 pending 覆盖（不可能同时存在，因为 map 唯一），或写入时已有更高版本在途：
      try { await writeBatch(batch); } catch (e) {
        consecutiveErrors++;
        for (const it of batch) if (!pending.has(it.key)) pending.set(it.key, it);
        try { parentPort.postMessage({ type: 'writeError', error: String((e && e.message) || e), count: consecutiveErrors }); } catch (_) {}
      }
      if (consecutiveErrors > 0) {
        // 写库异常：保留 pending 并退避重试，避免无脑空转
        const delay = Math.min(5000, 500 * Math.pow(2, consecutiveErrors - 1));
        setTimeout(() => drain().catch(() => {}), delay).unref();
        break;
      }
    }
  } finally {
    draining = false;
  }
}

function scheduleDrain() {
  if (draining || scheduledTimer) return;
  if (!pending.size) return;
  const since = Date.now() - lastWriteAt;
  const delay = pending.size >= 20 || since >= 30 ? 0 : Math.max(0, 30 - since);
  scheduledTimer = setTimeout(() => {
    scheduledTimer = null;
    drain().catch(() => {});
  }, delay);
}

parentPort.on('message', async (msg) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'init') {
    dbCreds = msg.creds;
    pool = mysql.createPool({
      ...dbCreds,
      waitForConnections: true,
      connectionLimit: 2,
      charset: 'utf8mb4',
      enableKeepAlive: true,
      allowPublicKeyRetrieval: true,
    });
    await ensureSaveVerCol();
    try { await pool.query('SELECT 1'); parentPort.postMessage({ type: 'ready' }); }
    catch (e) { parentPort.postMessage({ type: 'writeError', error: String(e.message || e), count: 99 }); }
    return;
  }
  if (msg.type === 'snapshot') {
    const { key, ver, data, meta } = msg;
    const prevVer = latestVer.get(key) || 0;
    if (ver < prevVer) {
      parentPort.postMessage({ type: 'ack', items: [{ key, ver }] });
      return;
    }
    latestVer.set(key, ver);
    // A 已落库、B 正在提交、又收到 A 时，不能把 A 当作已完成。
    // 只有不存在待写或在写事务，才能以确认基线安全去重。
    if (_persistedData.get(key) === data && !pending.has(key) && !writingKeys.has(key)) {
      parentPort.postMessage({ type: 'ack', items: [{ key, ver }] });
      return;
    }
    pending.set(key, { key, ver, data, meta });
    scheduleDrain();
    return;
  }
  if (msg.type === 'flush') {
    if (scheduledTimer) { clearTimeout(scheduledTimer); scheduledTimer = null; }
    await drain();
    parentPort.postMessage({ type: 'flushDone', id: msg.id, remaining: pending.size, draining });
  }
});
