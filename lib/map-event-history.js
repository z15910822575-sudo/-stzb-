'use strict';
// 大地图事件（3807）中无法从当前快照还原的历史事件：
// 立国 / 国家解体 / 全盟沦陷。只追加记录，读取时按 7 天窗口过滤，不影响已有数据。
const fs = require('fs');
const path = require('path');
const FILE = process.env.MAP_EVENT_HISTORY_FILE || path.join(__dirname, '..', 'data', 'map_event_history.json');
const KEEP_SECONDS = 14 * 86400;
let cache = null;

function nowSec() { return Math.floor(Date.now() / 1000); }
function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = { events: Array.isArray(raw.events) ? raw.events : [] };
  } catch (_) {
    cache = { events: [] };
  }
  return cache;
}
function save() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(cache));
  fs.renameSync(tmp, FILE);
}
function append(kind, key, data) {
  const db = load();
  if (db.events.some(e => e.key === key)) return false;
  const time = Number(data.time) || nowSec();
  const ev = { key, kind, time, ...data, time };
  db.events.push(ev);
  const cutoff = nowSec() - KEEP_SECONDS;
  db.events = db.events.filter(e => (Number(e.time) || 0) >= cutoff).slice(-500);
  save();
  return true;
}

function recordNationCreated(data) {
  const d = data || {};
  const sid = Number(d.sid) || 0, unionId = Number(d.unionId) || 0;
  const time = Number(d.time) || nowSec();
  return append('nation_created', `nation_created:${sid}:${unionId}:${time}`, {
    sid, unionId, unionName: String(d.unionName || ''), title: Number(d.title) || 1,
    color: Number(d.color) || 1, capitalWid: Number(d.capitalWid) || 0,
    leaderUid: Number(d.leaderUid) || 0, leaderName: String(d.leaderName || ''),
    time, end_time: 0,
  });
}

function recordNationDissolved(data) {
  const d = data || {};
  const sid = Number(d.sid) || 0, unionId = Number(d.unionId) || 0;
  const time = Number(d.time) || nowSec();
  const db = load();
  // 关闭该国家仍在进行中的“立国”事件，便于历史筛选按解体时间过期。
  let changed = false;
  for (const e of db.events) {
    if (e.kind === 'nation_created' && Number(e.sid) === sid && Number(e.unionId) === unionId && !Number(e.end_time)) {
      e.end_time = time; changed = true;
    }
  }
  if (changed) save();
  return append('nation_dissolved', `nation_dissolved:${sid}:${unionId}:${time}`, {
    sid, unionId, unionName: String(d.unionName || ''), title: Number(d.title) || 1,
    color: Number(d.color) || 1, capitalWid: Number(d.capitalWid) || 0,
    leaderUid: Number(d.leaderUid) || 0, leaderName: String(d.leaderName || ''),
    reason: String(d.reason || 'capital_lost'), time,
  });
}

function recordUnionFallen(data) {
  const d = data || {};
  const sid = Number(d.sid) || 0, unionId = Number(d.unionId) || 0;
  const time = Number(d.time) || nowSec();
  return append('union_fallen', `union_fallen:${sid}:${unionId}:${time}`, {
    sid, unionId, unionName: String(d.unionName || ''),
    leaderUid: Number(d.leaderUid) || 0, leaderName: String(d.leaderName || ''),
    attackerUid: Number(d.attackerUid) || 0, attackerName: String(d.attackerName || ''),
    joinedUnionId: Number(d.joinedUnionId) || 0, wid: Number(d.wid) || 0, time,
  });
}

function list(sid, since = 0) {
  const server = Number(sid) || 0;
  const from = Number(since) || 0;
  return load().events.filter(e => Number(e.sid) === server && (Number(e.time) || 0) >= from)
    .map(e => ({ ...e }));
}

module.exports = { FILE, recordNationCreated, recordNationDissolved, recordUnionFallen, list };
