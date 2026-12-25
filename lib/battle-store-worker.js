'use strict';
// 战报 MySQL 桥接 worker：查询/写入按消息顺序串行执行。
// 同步读（列表/按需正文）用 MessagePort + Atomics.wait；战报写入走异步单行 UPSERT + 主线程 WAL。
const { workerData } = require('worker_threads');
const port = workerData && workerData.port;
const fs = require('fs');
const mysql = require('mysql2/promise');

function creds() {
  try {
    const pass = fs.readFileSync('/root/.stzb-mysql-pass', 'utf8').trim();
    if (pass) return { host: '127.0.0.1', port: 3306, user: 'stzb', password: pass, database: 'stzb' };
  } catch (_) {}
  return {
    host: process.env.STZB_MYSQL_HOST || '127.0.0.1',
    user: 'stzb',
    password: process.env.STZB_MYSQL_PASS || '',
    database: 'stzb',
  };
}
let pool = null;
function pool_() {
  if (pool) return pool;
  pool = mysql.createPool({
    ...creds(), waitForConnections: true, connectionLimit: 2, charset: 'utf8mb4',
    enableKeepAlive: true, decimalNumbers: true, allowPublicKeyRetrieval: true,
  });
  return pool;
}
let chain = Promise.resolve();
port.on('message', (msg) => {
  chain = chain.then(() => run(msg)).catch((e) => console.error('[BATTLE_WORKER] ' + (e && e.message || e)));
});
async function run(msg) {
  const id = msg && msg.id;
  try {
    const [rows] = await pool_().query(msg.sql, msg.params || []);
    port.postMessage({ type: msg.async ? 'ack' : 'res', id, ok: true, rows });
  } catch (e) {
    port.postMessage({ type: msg.async ? 'ack' : 'res', id, ok: false, error: e && e.message ? e.message : String(e) });
  }
}
