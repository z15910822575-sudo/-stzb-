'use strict';
/**
 * 游戏数值配置（后台可改，改完立即生效）
 *
 *   data/game_config.json
 *     landWeights    各州优先级的土地等级权重（下标 0 = Lv.1）
 *     landDefender   各地块等级的守军（数组 = 每队兵力）
 *     city           城池守军 / 耐久 / 兵力倍率
 *     battle         战斗公式系数
 */

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'game_config.json');

const DEFAULT = {
  landWeights: {
    3: [0, 0, 0, 0, 10, 0, 25, 25, 40],
    2: [0, 0, 0, 10, 20, 25, 20, 15, 10],
    1: [10, 10, 10, 15, 20, 15, 10, 7, 3],
  },
  landDefender: {
    1: [100], 2: [700], 3: [2100], 4: [6000], 5: [10800],
    6: [19800, 19800], 7: [25200, 25200], 8: [36000, 36000], 9: [54000, 54000],
  },
  city: {
    levelToLandLevel: { 1: 4, 2: 5, 3: 6, 4: 7, 5: 8, 6: 9, 7: 9, 8: 9, 9: 9, 10: 9 },
    troopMul: 1,
    cityGuard: { 3: 1200, 4: 1200, 5: 3000, 6: 4500, 7: 6000, 8: 7500, 9: 9000, 10: 12000 },
    cityTroop: { 3: 15000, 4: 22500, 5: 30000, 6: 37500, 7: 45000, 8: 60000, 9: 75000, 10: 90000 },
    cityWaves: 2,
  },
  // 伤兵口径（2026-12-03）：伤害瞬间 5% 死兵 / 95% 伤兵；回合末存量 ×0.87；
  // 阵亡清算 ×0.6。实际计算在 lib/battle.js 里用常量，这里保持配置口径一致。
  battle: { damageK: 0.18, maxRounds: 8,
            woundedDeadRate: 0.05, woundedRate: 0.95,
            woundedDecay: 0.87, deathWoundedRate: 0.6,
            woundedRateAlive: 0.95, woundedRateWipe: 0.6 },
  // ⚠️ 邮件附件用的是**资源域 id（客户端 tb_cfg_res）**，不是道具域（tb_cfg_item）。
  // 铁证：原服 204 回包 [450791352, '恭喜同盟首次占领濮阳,这是您的30000虎符奖励', '98,30000;', …]
  //   正文说"30000虎符"，附件串就是 98 —— 所以 98=虎符、99=玉符。
  // 2026-12-03 从客户端 dump 的 tb_cfg_res 全量表（docs: data/client_item_cfg.json 同源）：
  //   1木 2石 3铁 4粮 5铜钱 7武将经验 10预备兵 11名望 12经验书 18战法经验
  //   23武勋 27荣誉 33五铢 58功勋 96四通玉符 97将令 98虎符 99玉符
  // 旧映射 {10木,11石,12铁,18粮,98铜钱} 整体错位，已核对客户端表后纠正。
  mailItems: {
    1: 'wood', 2: 'stone', 3: 'iron', 4: 'food', 5: 'money',
    18: 'skill', 33: 'wu_zhu', 58: 'gong_xun',
    98: 'hufu', 99: 'yufu',
  },
};

let cache = null;
let version = 0;   // 每次保存 +1，用于让上层清缓存

function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = {
      landWeights: raw.landWeights || DEFAULT.landWeights,
      landDefender: raw.landDefender || DEFAULT.landDefender,
      city: Object.assign({}, DEFAULT.city, raw.city || {}),
      battle: Object.assign({}, DEFAULT.battle, raw.battle || {}),
      mailItems: Object.assign({}, DEFAULT.mailItems, raw.mailItems || {}),
    };
  } catch (e) {
    cache = JSON.parse(JSON.stringify(DEFAULT));
  }
  return cache;
}

function save(cfg) {
  const clean = {
    landWeights: cfg.landWeights,
    landDefender: cfg.landDefender,
    city: cfg.city,
    battle: cfg.battle,
    mailItems: cfg.mailItems,
  };
  fs.writeFileSync(FILE, JSON.stringify(clean, null, 2), 'utf8');
  cache = null;          // 下次读取重新加载
  version += 1;          // 通知上层清缓存
  return load();
}

/** 校验：权重必须是 9 个非负数且和 > 0 */
function validate(cfg) {
  const errs = [];
  for (const p of ['1', '2', '3']) {
    const w = (cfg.landWeights || {})[p];
    if (!Array.isArray(w) || w.length !== 9) { errs.push(`priority ${p} 的权重必须是 9 个数`); continue; }
    if (w.some((x) => Number(x) < 0)) errs.push(`priority ${p} 不能有负数`);
    if (w.reduce((a, b) => a + Number(b), 0) <= 0) errs.push(`priority ${p} 权重和必须大于 0`);
  }
  for (let lv = 1; lv <= 10; lv++) {
    const v = Number(((cfg.city || {}).levelToLandLevel || {})[String(lv)]);
    if (!(v >= 1 && v <= 9)) errs.push(`城池 ${lv} 级对应的土地等级必须在 1~9`);
  }
  for (let lv = 1; lv <= 9; lv++) {
    const d = (cfg.landDefender || {})[String(lv)];
    if (!Array.isArray(d) || !d.length) { errs.push(`Lv.${lv} 守军至少要有 1 队`); continue; }
    if (d.some((x) => Number(x) <= 0)) errs.push(`Lv.${lv} 守军必须大于 0`);
  }
  return errs;
}

/** 土地等级权重（按州优先级） */
function weightsOf(priority) {
  const c = load();
  return c.landWeights[String(priority)] || c.landWeights['1'] || DEFAULT.landWeights[1];
}

/** 某等级的守军队列 */
function defenderOf(level) {
  const c = load();
  const lv = Math.max(1, Math.min(9, Number(level) || 1));
  return c.landDefender[String(lv)] || c.landDefender['1'] || [100];
}

/** 城池等级：param 末两位（洛阳 10110 → 10 级），没有则按耐久推 */
const DUR_TO_LEVEL = { 200: 1, 500: 2, 600: 2, 800: 3, 1000: 3, 1200: 4, 20000: 5, 30000: 6, 45000: 7, 60000: 8, 120000: 9, 200000: 10 };

function cityLevel(city) {
  const nativeParam = Number(city && city.param);
  if (require('../data/city_defenders.json').params[String(nativeParam)]) return nativeParam % 100;
  // 优先按耐久判等级（营垒/码头的 param 不符合等级规律，如 250003）
  const d = Number(city && city.durability_max) || 0;
  if (DUR_TO_LEVEL[d]) return DUR_TO_LEVEL[d];
  // 耐久不在表里时退回 param 末两位（如洛阳 10110 → 10）
  const p = Number(city && city.param) || 0;
  const lv = p % 100;
  return (lv >= 1 && lv <= 10) ? lv : 1;
}

/** 城池守军与实际战斗共用官方NPC参数表。 */
function cityDefender(city) {
  return cityBattleWaves(city);
}

/** 队数、武将等级、兵力和战法均来自客户端原始表；不追加虚构波次。 */
function cityBattleWaves(city) {
  return require('./city-defenders').defender(city);
}

/** 邮件物品 id → 资源名 */
function mailItemMap() {
  return load().mailItems || DEFAULT.mailItems;
}

/** 配置版本号（保存一次 +1） */
function configVersion() { return version; }

/** 外部直接改写 json 文件后，用它清缓存强制重载（配置中心保存时调用） */
function reload() { cache = null; version += 1; return load(); }

function battleCfg() {
  return load().battle;
}

module.exports = { load, save, reload, validate, weightsOf, defenderOf, cityLevel, cityDefender, cityBattleWaves, battleCfg, mailItemMap, configVersion, FILE, DEFAULT };
