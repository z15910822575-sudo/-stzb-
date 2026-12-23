'use strict';
/**
 * 战况面板「事件」页的服务端数据
 *
 * 客户端登录帧 99991 的第 4 段（组数组）里，第 1 组就是事件列表，官方抓包：
 *   [1767776405,1767862805,"全服达成天下大势@权倾朝野@！",10,1,5]
 *   [1767438000,1768820400,"#欢迎来到#@《率土之滨》@#，…",1,1,1]
 * 每行 = [begin_time, end_time, 文本, 类型, 1, 5]；@…@ / #…# 为高亮标记。
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'world_events.json');
const MAX = 60;
const TIANXIA = 10; // 天下大势
const WELCOME = 1; // 欢迎语
const HOLD = 7 * 86400;

let state = null;
function blank() { return { v: 1, seq: 0, events: [] }; }
function load() {
  if (state) return state;
  try { state = Object.assign(blank(), JSON.parse(fs.readFileSync(FILE, 'utf8'))); }
  catch (e) { if (e.code !== 'ENOENT') throw e; state = blank(); }
  if (!Array.isArray(state.events)) state.events = [];
  return state;
}
function save() {
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(load()), 'utf8');
  fs.renameSync(FILE + '.tmp', FILE);
}
function now() { return Math.floor(Date.now() / 1000); }

/** 首府：州府或国都 */
function isStateCapital(city) {
  const desc = String((city && city.description) || '');
  return desc.includes('州州府') || desc.includes('国都');
}

/** 州府/国都被占领 → 该州达成天下大势「占领首府」。同一州只播一次。 */
function capitalCaptured(city, serverId) {
  if (!city || !isStateCapital(city)) return null;
  const wid = Number(city.wid) || 0;
  if (!wid) return null;
  const x = Math.floor(wid / 10000), y = wid % 10000;
  let region = '';
  try { region = String((require('./world').regionAt(x, y) || {}).name || ''); } catch (_) { region = ''; }
  if (!region) return null;
  return push(serverId, {
    key: 'capital:' + region,
    text: region + '达成天下大势@占领首府@！',
    type: TIANXIA, region, kind: '占领首府', wid,
  });
}

function push(serverId, e) {
  const sid = Number(serverId) || 1;
  const data = load();
  const key = sid + ':' + e.key;
  if (data.events.some((x) => x.key === key)) return null;
  const t = now();
  const row = {
    id: ++data.seq, sid, key, at: t, begin: t, end: t + HOLD,
    text: String(e.text || ''), type: Number(e.type) || TIANXIA,
    region: String(e.region || ''), kind: String(e.kind || ''), wid: Number(e.wid) || 0,
  };
  data.events.unshift(row);
  data.events = data.events.slice(0, MAX);
  save();
  return row;
}

/** 99991 登录帧「组1」：事件列表（最新在前） */
function loginRows(serverId, char) {
  const sid = Number(serverId) || 1;
  const createTime = Number(char && char.createTime) || now();
  const rows = [[createTime, createTime + 30 * 86400,
    '#欢迎来到#@《率土之滨》@#，您将在真实的三国世界里发展势力，请努力成为一方之主，成就自己的基业！#',
    WELCOME, 1, 1]];
  for (const e of load().events.filter((x) => Number(x.sid) === sid)) {
    rows.push([Number(e.begin), Number(e.end), String(e.text), Number(e.type) || TIANXIA, 1, 5]);
  }
  return rows;
}

module.exports = { capitalCaptured, isStateCapital, loginRows, list: loginRows };
