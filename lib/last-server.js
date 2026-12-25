'use strict';
/**
 * 账号「上次成功进入的区服」。
 *
 * 20003 下发的默认选区以前恒为区服列表第一个（转季后是 2 区群雄逐鹿），
 * 玩家手动进了 3 区，退出重进又被带回 2 区 —— 表现为「自动登录进错区」。
 * 这里只记一条 uid → serverId，20003 与充值入口的默认值都优先用它。
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'account_last_server.json');
let map = null;
let timer = null;

function load() {
  if (map) return map;
  map = new Map();
  try {
    const o = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
    for (const [k, v] of Object.entries(o)) {
      const uid = String(Number(k) || 0);
      const sid = Number(v) || 0;
      if (uid !== '0' && sid) map.set(uid, sid);
    }
  } catch (e) { /* 首次运行没有文件 */ }
  return map;
}

function save() {
  if (timer) return;
  timer = setTimeout(() => {
    timer = null;
    try {
      const o = {};
      for (const [k, v] of load()) if (v) o[k] = v;
      fs.writeFileSync(FILE, JSON.stringify(o));
    } catch (e) { /* 落盘失败不影响登录 */ }
  }, 2000);
  if (timer.unref) timer.unref();
}

function get(uid) {
  return Number(load().get(String(Number(uid) || 0))) || 0;
}

function set(uid, sid) {
  const u = String(Number(uid) || 0);
  const s = Number(sid) || 0;
  if (u === '0' || !s) return;
  load().set(u, s);
  save();
}

module.exports = { get, set };
