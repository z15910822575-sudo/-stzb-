'use strict';
/**
 * 道具白名单 —— 只有客户端 cfg（tb_cfg_goods / tb_cfg_item）里真实存在的
 * item_id 才允许写进 Tb_user_item。
 *
 * 为什么必须有这层闸门（2026-12-03 事故）：
 *   把 11041108 写进 Tb_user_item 后，客户端关闭 loading 时会遍历背包刷新国库红点，
 *   treasury_data_manager.getGoodsDataMap() 拿 item_id 查不到 cfg（cfgInfo=None），
 *   读 `.description` 直接抛 AttributeError，于是 loading 层永远关不掉，
 *   表象是「卡在刚进游戏页面、UI 出不来」，还会伴随 4968 无限重发（假象）。
 *
 * 数据文件：data/item_whitelist.json  { "<item_id>": "<名字>" }
 * 权威来源：data/client_item_cfg.json —— 2026-12-03 从客户端内存里 dump 出来的
 *   CfgData.tb_cfg_item 全量 110 条（含 name / repo_type / stack_max），
 *   由热更探针 _gp_items() 写入手机 Documents/cfg_dump/ 后 adb 拉回。
 *
 * 两条硬规则：
 *   1. repo_type=0 才是背包道具，可以进 Tb_user_item。
 *   2. repo_type=2 是「货币」（虎符/普通玉符/四通玉符/铜币/武勋/荣誉/五铢/功勋/将令/
 *      贡献/名师积分/勤学积分/属性阅历/战法阅历 共 14 条），必须写 Tb_user 对应列，
 *      塞进背包虽然不崩，但界面显示不出来、也无法消耗。
 */

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'item_whitelist.json');

let cache = null;

function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const map = new Map();
    for (const k of Object.keys(raw || {})) {
      if (k.startsWith('_')) continue;          // _comment 之类
      const id = Number(k);
      if (!Number.isFinite(id) || id <= 0) continue;
      map.set(id, String(raw[k] || ''));
    }
    cache = map;
  } catch (e) {
    cache = new Map();
  }
  return cache;
}

/** 重新读盘（改了 json 不想重启时用） */
function reload() {
  cache = null;
  return load();
}

function isKnown(itemId) {
  return load().has(Number(itemId));
}

function nameOf(itemId) {
  return load().get(Number(itemId)) || '';
}

function ids() {
  return [...load().keys()];
}

/** 给 GM 接口做批量校验，返回未收录的 id 列表 */
function unknown(list) {
  const bad = [];
  for (const it of list || []) {
    const iid = Number(Array.isArray(it) ? it[0] : it);
    if (iid > 0 && !isKnown(iid)) bad.push(iid);
  }
  return bad;
}

module.exports = { isKnown, nameOf, ids, unknown, reload, FILE };
