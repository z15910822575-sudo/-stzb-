'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const FILE = path.join(__dirname, '..', 'data', 'tcp_session_state.json');
const TABLES = ['Tb_user','Tb_user_res','Tb_user_city','Tb_build_effect_city','Tb_user_build','Tb_army','Tb_hero','Tb_hero_temp','Tb_real_march','Tb_real_march_path','Tb_battle_report_attack','Tb_battle_report_defend','Tb_world_city','Tb_task','Tb_task_completed','Tb_user_renown_task','Tb_user_renown_task_condition','Tb_user_stuff','Tb_user_stuff_temp_one','Tb_mail_receive','Tb_mail_send','Tb_user_map_event']; // 巡察表暂停：Tb_user_daily_task_level/Tb_user_daily_task
const MAX_IDS = 20000;
const indexes = new WeakMap();
let state, revision = 0, dirty = false, timer = null, writing = false;
function validRowId(name, id, uid) {
  if ((typeof id !== 'number' && typeof id !== 'string') ||
      !/^\d+$/.test(String(id))) return false;
  const n = Number(id);
  return Number.isSafeInteger(n) && n > 0 && (name !== 'Tb_user' || n === Number(uid));
}

function load() {
  if (state) return state;
  const cached = require('./db-state').get(FILE);
  if (cached !== undefined) state = cached;
  else {
    try { state = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
    catch { state = { tokens: {}, seen: {} }; }
  }
  state.tokens ||= {};
  state.seen ||= {};
  return state;
}
function changed() {
  revision++;
  dirty = true;
}
let lastMysqlAt = 0;
const SEEN_DEBOUNCE_MS = 3000;   // 去重缓存 seen 降频：3s 防抖合并高频变更
const SEEN_MYSQL_INTERVAL = 30000; // MySQL 大文档最多 30s 同步一次（本地镜像仍异步及时写；seen 仅作重连增量裁剪，少量重发 op=1 幂等安全）

function saveSync() {
  if (!dirty) return;
  const json = JSON.stringify(load());
  fs.writeFileSync(FILE + '.tmp', json);
  fs.renameSync(FILE + '.tmp', FILE);
  dirty = false;
  lastMysqlAt = Date.now();
  require('./db-state').setJson(FILE, json);
}
function scheduleSave(delay = SEEN_DEBOUNCE_MS) {
  if (timer || writing || !dirty) return;
  timer = setTimeout(() => {
    timer = null;
    if (!dirty) return;
    const version = revision;
    let data;
    try { data = JSON.stringify(load()); }
    catch { scheduleSave(2000); return; }
    writing = true;
    const tmp = FILE + '.async.tmp';
    fs.writeFile(tmp, data, err => {
      if (!err && version === revision) {
        try {
          fs.renameSync(tmp, FILE);
          dirty = false;
          const now = Date.now();
          if (now - lastMysqlAt >= SEEN_MYSQL_INTERVAL) {
            lastMysqlAt = now;
            require('./db-state').setJson(FILE, data);
          }
        } catch { /* retry the latest revision */ }
      }
      writing = false;
      if (dirty) scheduleSave(delay);
    });
  }, delay);
}
process.once('exit', () => { try { saveSync(); } catch {} });

const digest = t => crypto.createHash('sha256').update(String(t).slice(0, 28)).digest('hex');
function bind(token, uid, serverId) {
  if (!token || String(token).length < 16 || !Number(uid)) return;
  const s = load(), key = digest(token), old = s.tokens[key];
  const now = Math.floor(Date.now() / 1000), sid = Number(serverId) || 0;
  if (old && (old.ambiguous || Number(old.uid) !== Number(uid))) {
    s.tokens[key] = { ambiguous: true, uid: 0, serverId: 0, expires: now + 604800 };
  } else {
    if (old && Number(old.uid) === Number(uid) && Number(old.serverId) === sid && old.expires > now + 518400) return;
    s.tokens[key] = { uid: Number(uid), serverId: sid, expires: now + 604800 };
  }
  changed();
  // Authentication mappings must be durable before the login response.
  saveSync();
}
function find(token, serverId) {
  if (!token || String(token).length < 16) return null;
  const rec = load().tokens[digest(token)];
  if (!rec || rec.ambiguous || rec.expires < Math.floor(Date.now() / 1000) ||
      (rec.serverId && Number(rec.serverId) !== Number(serverId))) return null;
  return rec;
}
function remember(uid, sid, payload) {
  if (!Number(uid) || !payload || typeof payload[Symbol.iterator] !== 'function' || typeof payload === 'string') return;
  const all = load(), key = uid + ':' + sid, s = all.seen[key] || {};
  let updated = false;
  const heads = new Map();
  for (const op of payload) {
    if (!Array.isArray(op) || !TABLES.includes(op[1])) continue;
    let id;
    if (op[0] === 1 && Array.isArray(op[2])) id = op[2][0];
    else if (op[0] === 2 && Array.isArray(op[2])) {
      for (let i = 0; i + 1 < op[2].length; i += 2)
        if (op[2][i] === 0) { id = op[2][i + 1]; break; }
    }
    else if (op[0] === 3) id = op[2];
    if (!validRowId(op[1], id, uid)) continue;
    const ids = s[op[1]] ||= [];
    let index = indexes.get(ids);
    if (!index) { index = new Set(ids.map(String)); indexes.set(ids, index); }
    const normalized = String(id);
    if (index.has(normalized)) continue;
    ids.push(id);
    index.add(normalized);
    let head = heads.get(ids) || 0;
    if (ids.length - head > MAX_IDS) {
      index.delete(String(ids[head++]));
      heads.set(ids, head);
    }
    updated = true;
  }
  for (const [ids, head] of heads) ids.splice(0, head);
  if (updated) {
    all.seen[key] = s;
    changed();
    scheduleSave();
  }
}
function snapshot(uid, sid, tables) {
  const seen = load().seen[uid + ':' + sid] || {}, ops = [];
  for (const name of TABLES) {
    if (!Array.isArray(tables[name])) continue;
    const ids = new Set(tables[name].map(row => String(row[0])));
    for (const id of seen[name] || [])
      if (validRowId(name, id, uid) && !ids.has(String(id))) ops.push([3, name, Number(id)]);
    for (const row of tables[name]) {
      ops.push([1, name, row]);
      // Existing map icons listen for updates to is_finish. Re-emit that
      // notification after restoring the row on a resumed connection.
      if (name === 'Tb_user_map_event') {
        const columns = require('./schema99991').tableColumns(name);
        if (Number(row[columns.indexOf('is_finish')]) === 1) {
          ops.push(require('./map-events').finishUpdate(row[0], row[columns.indexOf('end_time')]));
        }
      }
    }
  }
  return ops;
}
module.exports = { bind, find, remember, snapshot, TABLES };

// 账号转移时立即撤销所有持久化 TCP 登录票据映射。
module.exports.revokeUid = function(uid) {
  const s = load(), removed = [];
  for (const [key, row] of Object.entries(s.tokens)) {
    if (Number(row.uid) === Number(uid)) { removed.push([key, row]); delete s.tokens[key]; }
  }
  if (!removed.length) return;
  changed();
  try { saveSync(); } catch (e) {
    for (const [key, row] of removed) s.tokens[key] = row;
    changed(); throw e;
  }
};
