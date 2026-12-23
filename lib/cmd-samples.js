'use strict';
/**
 * 命令报文样本库
 *
 * 来源：4 小时真实会话日志（stzb_20261127_093414.log）里每条命令最后一次收发
 * 用途：未实现的命令按真实结构回包，避免客户端解析报错（空数组会 IndexError）
 *
 * 注意：样本里带原玩家数据，取用时会替换成当前账号
 */

const fs = require('fs');
const path = require('path');
const sanitize = require('./origin-sanitize');

const FILE = path.join(__dirname, '..', 'data', 'cmd_samples.json');

let cache = null;

function all() {
  if (cache) return cache;
  try {
    cache = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    cache = {};
  }
  return cache;
}

/**
 * ★ 清洗已统一交给 origin-sanitize（uid → 本地虚拟段、原服玩家名 → 空、
 *   时间戳 rebase 到当前）。这里**不再**把原服名字替换成当前玩家名：
 *   那会把 103 里 63 个「天神丨XX」全变成同一个人，比原样下发更误导。
 */
function get(cmd) {
  return sanitize.sample(cmd);
}

/** 取客户端发来的样本（调试用） */
function getSend(cmd) {
  const rec = all()[String(cmd)];
  if (!rec || rec.send == null) return null;
  return sanitize.scrubText(String(rec.send));
}

function has(cmd) {
  const rec = all()[String(cmd)];
  return !!(rec && rec.recv);
}

function reload() { cache = null; }

module.exports = { get, getSend, has, all, reload, FILE };
