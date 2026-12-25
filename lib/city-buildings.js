'use strict';
/**
 * 城内建筑效果统一口径（官方数值）。
 *
 * 只读 char 存档，不修改任何状态。
 * 所有等级都取「已完成等级」：施工中（state>0）取 previousLevel，不提前生效。
 *
 * 数值来源：
 *  - 官网《外王而内圣》(2015-10) 建筑截图：募兵所 10/10 征兵-70%、技:预备兵恢复时间-15%；
 *    预备役所 20/20 预备兵上限+9000、恢复时间-80%、技:-15%；仓库 20/20 上限+800000、技:税收+1000；
 *    武神巨像 5/5 受攻击伤害-20%、技:本城及城区待命/驻守部队攻击+10；沙盘阵图 受策略攻击-20%、谋略+10；
 *    城主府 8/8 耐久+1600、COST+8.5；校场 3/5 级各 +1 征兵队列；警戒所 满级守军武将兵力 1500；
 *    烽火台 满级预警+1200 秒；封禅台/社稷坛 各 +1 次扩建。
 *  - 大神《内政基础攻略2.0》(2022-01)：募兵所满级 ×0.3、点将台满级再 ×0.8（乘法叠加）；
 *    主城税收 =(5000+3000+1000)×1.8；扩建每次 +10%。
 *  - 官网 2025-11-26 更新预告：仓库容量新表（1 级 1 万 → 10 级 28 万 → 20 级 80 万）。
 *  - 大神《新版分城建设玩法指南》(2021-05)：技工所 1~5 级 +10/20/30/40/50%；钱庄按分城税收表反推 320/级。
 */

// 阵营编码（hero_cfg raw[3] / f3）：1 汉、2 魏、3 蜀、4 吴、5 群、6 晋
const CAMP_BUILD = { 1: 31, 2: 32, 3: 33, 4: 34, 5: 35, 6: 160 };
// 四大营：每级 +2（满 10 级 = +20）
const FOUR_CAMPS = { 51: 'atk', 52: 'def', 53: 'int', 54: 'spd' };
// 2025-11-26 后的仓库容量（主城 20 级；不含基础的 1 万）
const WAREHOUSE_CAP = [0, 10000, 40000, 70000, 100000, 130000, 160000, 190000, 220000,
  260000, 280000, 310000, 340000, 370000, 400000, 430000, 500000, 570000, 640000, 720000, 800000];

/** 城池列表（主城 + 分城 wid） */
function cityWids(c) {
  if (!c) return [];
  const main = Number(c.cityWid) || 0;
  const out = main ? [main] : [];
  for (const s of c.subcities || []) {
    const w = Number(s.wid) || 0;
    if (w && !out.includes(w)) out.push(w);
  }
  return out;
}

/** 某城某建筑的已完成等级（施工中取 previousLevel） */
function level(c, wid, id) {
  if (!c) return 0;
  const main = Number(c.cityWid) || 0;
  const w = Number(wid) || main;
  const bid = Number(id);
  let found = 0;
  for (const b of c.builds || []) {
    if (Number(b.buildId) !== bid) continue;
    const bw = Number(b.cityWid) || main;
    if (bw !== w) continue;
    const lv = Math.max(0, Number(Number(b.state) ? b.previousLevel : b.level) || 0);
    if (lv > found) found = lv;
  }
  return found;
}

/** 部队所属城池 wid（armyId = cityWid*10 + 序号） */
function armyCityWid(c, army) {
  const main = Number(c && c.cityWid) || 0;
  const aid = Number(army && army.armyId) || 0;
  const cw = Math.floor(aid / 10);
  if (!cw || cw === main) return main;
  return cityWids(c).includes(cw) ? cw : main;
}

function heroCamp(h) {
  const row = require('./hero-attributes').row(h || {}) || [];
  return Number(row[3]) || 0;
}
/** 全队同阵营返回该阵营，否则 0（点将台阵营加成的生效条件） */
function teamCamp(heroes) {
  const camps = (heroes || []).map(heroCamp).filter(Boolean);
  if (!camps.length) return 0;
  return camps.every((x) => x === camps[0]) ? camps[0] : 0;
}

/* ---------------- 四大营 51-54 ---------------- */
/** 四大营属性加成：每级 +2（满 10 级 +20） */
function fourCampAdd(c, wid) {
  const out = { atk: 0, def: 0, int: 0, spd: 0 };
  for (const id of Object.keys(FOUR_CAMPS)) out[FOUR_CAMPS[id]] += 2 * level(c, wid, id);
  return out;
}

/* ---------------- 点将台 31-35 / 160 ---------------- */
/** 点将台阵营加成：每级 +0.5%，满 10 级 +5% */
function campBonusPct(c, wid, camp) {
  const bid = CAMP_BUILD[Number(camp)];
  if (!bid) return 0;
  return Math.min(0.05, 0.005 * level(c, wid, bid));
}

/* ---------------- 募兵所 37 / 预备役所 36 ---------------- */
/** 募兵所：每级征兵时间 -7%（满 10 级 -70%） */
function recruitTimeMul(c, wid, camp) {
  let mul = 1 - 0.07 * Math.min(10, level(c, wid, 37));
  // 点将台满 10 级：该阵营武将征兵时间再 ×0.8（先募兵所、再点将台，乘法叠加）
  const bid = CAMP_BUILD[Number(camp)];
  if (bid && level(c, wid, bid) >= 10) mul *= 0.8;
  return Math.max(0.05, mul);
}

/** 预备役所：每级预备兵上限 +450（满 20 级 +9000） */
function reserveCapAdd(c, wid) {
  return 450 * Math.min(20, level(c, wid, 36));
}
/** 预备役所：每级预备兵恢复时间 -4%（满 20 级 -80%）；满级技 -15%；募兵所满级技 -15% */
function reserveRateMul(c, wid) {
  const lv36 = Math.min(20, level(c, wid, 36));
  const lv37 = Math.min(10, level(c, wid, 37));
  let mul = 1 / Math.max(0.05, 1 - 0.04 * lv36);
  if (lv36 >= 20) mul *= 1 / 0.85;
  if (lv37 >= 10) mul *= 1 / 0.85;
  return mul;
}

/* ---------------- 仓库 20 ---------------- */
function warehouseCapOfLevel(lv) {
  return WAREHOUSE_CAP[Math.max(0, Math.min(20, Number(lv) || 0))] || 0;
}
/** 单座城的仓库容量加成（主城 20 级、分城 10 级，含政策） */
function warehouseCapCity(c, w) {
  const main = Number(c.cityWid) || 0;
  const wid = Number(w) || main;
  const top = wid === main ? 20 : 10;
  const cap = warehouseCapOfLevel(Math.min(top, level(c, wid, 20)));
  return cap + require('./policy-effects').warehouseCapBonus(c, wid, cap);
}
/** 全势力仓库容量加成 = 主城 + 各分城仓库之和（分城仓库上限 10 级） */
function warehouseCapTotal(c) {
  let total = 0;
  for (const w of cityWids(c)) total += warehouseCapCity(c, w);
  return total;
}

/* ---------------- 扩建（城主府 10 / 封禅台 44 / 社稷坛 43） ---------------- */
function extensionMax(c) {
  const main = Number(c.cityWid) || 0;
  const hall = level(c, main, 10);
  let n = Math.max(0, hall - 2);
  if (level(c, main, 44) > 0) n += 1;   // 封禅台：额外 +1 次扩建
  if (level(c, main, 43) > 0) n += 1;   // 社稷坛：额外 +1 次扩建
  return Math.min(8, n);
}

/* ---------------- 校场 40：征兵队列 ---------------- */
/** 1 条基础队列；校场 3 级、5 级各 +1 */
function queues(c, wid) {
  const lv = Math.min(5, level(c, wid, 40));
  return 1 + (lv >= 3 ? 1 : 0) + (lv >= 5 ? 1 : 0);
}

/* ---------------- 技工所 82（分城）：本城资源产量 +10%/级 ---------------- */
function techWorkshopPct(c, wid) {
  return 0.10 * Math.min(5, level(c, wid, 82));
}

/* ---------------- 钱庄 81（分城）：税收 +320/级 ---------------- */
function bankTaxAdd(c, wid) {
  return 320 * Math.min(5, level(c, wid, 81));
}

/* ---------------- 酒馆 84（分城）：武将体力恢复速度 +10%/级 ---------------- */
function tavernRateMul(c, wid) {
  return 1 + 0.10 * Math.min(5, level(c, wid, 84));
}

/* ---------------- 塔楼 83（分城）：视野 +1 格/级 ---------------- */
function towerVisionAdd(c, wid) {
  return Math.min(5, level(c, wid, 83));
}

/* ---------------- 警戒所 66 / 守将府 67 / 烽火台 63 ---------------- */
/** 警戒所：守军每名武将兵力（主城 150/级 满 10 级 1500；分城 300/级 满 5 级 1500） */
function guardHp(c, wid) {
  const main = Number(wid) === Number(c.cityWid);
  const lv = Math.min(main ? 10 : 5, level(c, wid, 66));
  if (!lv) return 0;
  return (main ? 150 : 300) * lv + require('./policy-effects').guardHpBonus(c,wid);
}
/** 守将府：守军统率上限（6 + 1×等级：1 级 7、2 级 8、3 级 9） */
function guardCostCap(c, wid) {
  return 6 + Math.min(3, level(c, wid, 67));
}
/** 烽火台：预警时间（秒），每级 +240，满 5 级 +1200 */
function beaconSeconds(c, wid) {
  return 240 * Math.min(5, level(c, wid, 63));
}

/* ---------------- 战斗侧汇总 ---------------- */
/**
 * @param {object} c 角色
 * @param {number} wid 部队所属城池（四大营 / 点将台）
 * @param {object} opt { camp: 同阵营(0=混编), defending: 是否待命/驻守防守方, defenseWid: 被攻击的城池/城区归属 }
 */
function battleBonus(c, wid, opt = {}) {
  const camp = Number(opt.camp) || 0;
  const defending = !!opt.defending;
  const defenseWid = Number(opt.defenseWid) || Number(wid) || 0;
  const add = fourCampAdd(c, wid);
  // 满级激活：武神巨像(64) 攻击+10 / 沙盘阵图(65) 谋略+10 —— 只给本城及城区的待命/驻守部队
  if (defending) {
    if (level(c, defenseWid, 64) >= 5) add.atk += 10;
    if (level(c, defenseWid, 65) >= 5) add.int += 10;
  }
  const pct = camp ? campBonusPct(c, wid, camp) : 0;
  const effects = { ignoreCounterOnce: false, immuneFirstHit: false, insightFirstRound: false, spdFirstRound: false };
  if (level(c, wid, 51) >= 10) effects.ignoreCounterOnce = true;   // 尚武营：首次攻击无视兵种相克
  if (level(c, wid, 52) >= 10) effects.immuneFirstHit = true;      // 铁壁营：我军随机单体免疫首次受到的伤害
  if (level(c, wid, 53) >= 10) effects.insightFirstRound = true;   // 军机营：战斗开始首回合随机单体洞察
  if (level(c, wid, 54) >= 10) effects.spdFirstRound = true;       // 疾风营：战斗开始首回合我军全体速度 +10
  const reduction = { physical: 0, strategy: 0 };
  if (defending) {
    reduction.physical = 0.04 * Math.min(5, level(c, defenseWid, 64));  // 武神巨像：受攻击伤害 -4%/级
    reduction.strategy = 0.04 * Math.min(5, level(c, defenseWid, 65));  // 沙盘阵图：受策略攻击伤害 -4%/级
  }
  const any = add.atk || add.def || add.int || add.spd || pct || reduction.physical || reduction.strategy
    || effects.ignoreCounterOnce || effects.immuneFirstHit || effects.insightFirstRound || effects.spdFirstRound;
  if (!any) return null;
  const reportSources = [51,52,53,54].flatMap((id, index) => {
    const lv = Math.min(10, level(c, wid, id));
    return lv > 0 ? [295050 + index * 10 + lv] : [];
  });
  return { atk: add.atk, def: add.def, int: add.int, spd: add.spd, campPct: pct, effects, reduction, reportSources };
}

module.exports = {
  CAMP_BUILD, FOUR_CAMPS, WAREHOUSE_CAP,
  cityWids, level, armyCityWid, heroCamp, teamCamp,
  fourCampAdd, campBonusPct,
  recruitTimeMul, reserveCapAdd, reserveRateMul,
  warehouseCapOfLevel, warehouseCapCity, warehouseCapTotal,
  extensionMax, queues, techWorkshopPct, bankTaxAdd, tavernRateMul, towerVisionAdd,
  guardHp, guardCostCap, beaconSeconds,
  battleBonus,
};
