'use strict';
// 战报 MySQL 桥接 worker（纯异步非阻塞）：
// 1) 写任务（批量 UPSERT / 批量 DELETE / 批量标记已读）走严格串行的单写队列 writeChain；
// 2) 只读查询走独立 query 通道并发执行，绝不排在慢批大 UPSERT 后面；
// 3) 支持 database 由主线程下发，便于隔离压测使用独立测试库。

const { parentPort } = require('worker_threads');
const fs = require('fs');
const mysql = require('mysql2/promise');

function creds(databaseOverride) {
  const base = { host: '127.0.0.1', port: 3306, user: 'stzb', database: 'stzb' };
  try {
    const pass = fs.readFileSync('/root/.stzb-mysql-pass', 'utf8').trim();
    if (pass) base.password = pass;
  } catch (_) {}
  if (!base.password) {
    base.host = process.env.STZB_MYSQL_HOST || base.host;
    base.password = process.env.STZB_MYSQL_PASS || '';
  }
  if (databaseOverride) base.database = databaseOverride;
  return base;
}

let pool = null;
let curDb = null;
function pool_() {
  if (pool) return pool;
  pool = mysql.createPool({
    ...creds(curDb), waitForConnections: true, connectionLimit: 4, charset: 'utf8mb4',
    enableKeepAlive: true, decimalNumbers: true, allowPublicKeyRetrieval: true,
  });
  return pool;
}

let writeChain = Promise.resolve();
parentPort.on('message', (msg) => {
  if (!msg) return;
  if (msg.type === 'initDb') {
    curDb = msg.database || null;
    if (pool) { try { pool.end(); } catch (_) {} pool = null; }
    return;
  }
  if (msg.type === 'query') {
    // 只读查询独立并发，不占写链
    pool_().query(msg.sql, msg.params || [])
      .then(([rows]) => parentPort.postMessage({ type: 'queryRes', queryId: msg.queryId, ok: true, rows }))
      .catch((e) => parentPort.postMessage({ type: 'queryRes', queryId: msg.queryId, ok: false, error: String(e && e.message || e) }));
    return;
  }
  writeChain = writeChain.then(async () => {
    try {
      if (msg.type === 'execBatch') {
        // items: 预构造好的 [{ sql, params }]，全部在一个事务里串行执行
        const conn = await pool_().getConnection();
        try {
          await conn.beginTransaction();
          for (const it of msg.items || []) {
            await conn.query(it.sql, it.params || []);
          }
          await conn.commit();
          parentPort.postMessage({ type: 'writeAck', batchId: msg.batchId, ok: true });
        } catch (e) {
          try { await conn.rollback(); } catch (_) {}
          parentPort.postMessage({ type: 'writeAck', batchId: msg.batchId, ok: false, error: String(e && e.message || e) });
        } finally {
          conn.release();
        }
      } else if (msg.type === 'execOne') {
        await pool_().query(msg.sql, msg.params || []);
        parentPort.postMessage({ type: 'writeAck', batchId: msg.batchId, ok: true });
      }
    } catch (e) {
      parentPort.postMessage({ type: 'writeAck', batchId: msg.batchId, ok: false, error: String(e && e.message || e) });
    }
  });
});
