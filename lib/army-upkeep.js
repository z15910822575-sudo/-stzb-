'use strict';
// 部队维持消耗：所有己方部队按当前兵力与兵种，每 100 兵力每小时消耗 木/铁/粮。
// 懒结算：world.tickRes → settleArmyUpkeep(char, now)，按整分钟计费，小数部分存 char.upkeepRem。
// 政策 2013：entries(c,[2013]) 的 amount() 已带符号（sign=1 降低为负、sign=2 提升为正），
//   general 作用于木/铁/粮，foodOnly 只作用于粮草（坚守减耗、五虎上将减粮草）。
const fs = require('fs');
const path = require('path');
const CFG_FILE = path.join(__dirname, '..', 'data', 'army_upkeep.json');
const FALLBACK = {
  perSoldiers: 100,
  byTroop: { '1': { wood: 0, iron: 0, food: 4 }, '2': { wood: 0, iron: 0, food: 4 }, '3': { wood: 0, iron: 0, food: 6 } },
  fallbackByBase: { '1': { wood: 0, iron: 0, food: 4 }, '2': { wood: 0, iron: 0, food: 4 }, '3': { wood: 0, iron: 0, food: 6 } },
};
let cache = null, mtime = 0, checkedAt = 0;
function cfg() {
  const now = Date.now();
  if (cache && now - checkedAt < 1000) return cache;
  checkedAt = now;
  try {
    const st = fs.statSync(CFG_FILE);
    if (!cache || st.mtimeMs !== mtime) {
      cache = Object.assign({}, FALLBACK, JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')));
      mtime = st.mtimeMs;
    }
  } catch (e) {
    if (!cache) cache = FALLBACK;
  }
  return cache;
}
function troopCost(type) {
  const c = cfg();
  const t = c.byTroop[String(Number(type) || 0)];
  if (t) return t;
  const base = Number(type) > 3 ? Number(type) % 10 : Number(type) || 2;
  return (c.fallbackByBase && c.fallbackByBase[String(base)]) || c.byTroop['2'];
}
const WUHU = ['关羽', '张飞', '赵云', '马超', '黄忠'];

// 政策 2013 修正（按部队）
function policyMods(c, army, ctx) {
  const pe = require('./policy-effects');
  let general = 0, foodOnly = 0;
  const home = Number(ctx && ctx.wid) || 0;
  const atMain = home && home === Number(c.cityWid);
  const isFort = !!home && (c.forts || []).some(f => Number(f.wid) === home && !Number(f.endTime));
  const hasWuhu = (ctx && ctx.members || []).some(h => {
    const raw = pe.raw(h) || [];
    return WUHU.includes(String(raw[1] || ''));
  });
  let holding = false;
  try { holding = require('./city-siege').holdoutStatus(c).state === 'holding'; } catch (e) { /* keep false */ }
  for (const a of pe.entries(c, [2013])) {
    const id = a.d.id;
    if (id === 1102050) { // 军事设施参军：设施所属部队维持消耗降低
      if (!isFort || !a.wid || a.wid !== home) continue;
      general += pe.amount(c, a); continue;
    }
    if (id === 1120351) { // 主城参军：所属部队维持消耗增加
      if (!atMain || !a.wid || a.wid !== Number(c.cityWid)) continue;
      general += pe.amount(c, a); continue;
    }
    if (id === 2100121) { // 主城/戍城参军：部队含五虎上将 → 粮草消耗减少
      if (!hasWuhu || !a.wid || a.wid !== home) continue;
      foodOnly += pe.amount(c, a); continue;
    }
    if (id === 3140911) { // 坚守时维持粮草消耗减少
      if (!holding) continue;
      foodOnly += pe.amount(c, a); continue;
    }
    if (id === 2140643) continue; // “自施政起每日6点递增”依赖施政时间，暂未建模
    general += pe.amount(c, a);
  }
  return { general, foodOnly };
}

function armySoldiers(c, army) {
  const ids = ['front', 'middle', 'base'].map(k => Number(army && army[k])).filter(Boolean);
  const list = [];
  for (const id of ids) {
    const h = (c.heroes || []).find(x => Number(x.id) === id);
    if (!h) continue;
    const hp = Math.max(0, Number(h.hp) || 0);
    if (hp > 0) list.push({ h, hp });
  }
  return list;
}

// 每小时消耗（木/铁/粮，浮点）
function hourlyNeed(c) {
  const out = { wood: 0, iron: 0, food: 0 };
  if (!c || !Array.isArray(c.armies)) return out;
  const pe = require('./policy-effects');
  const heroCfg = require('../data/hero_cfg.json');
  const per = Number(cfg().perSoldiers) || 100;
  const heroTroopType = h => Number(h && h.heroType) || Number(heroCfg[String(h && h.heroId)]?.f6) || 1;
  for (const army of c.armies) {
    const list = armySoldiers(c, army);
    if (!list.length) continue;
    let wood = 0, iron = 0, food = 0;
    for (const { h, hp } of list) {
      const type = heroTroopType(h);
      const cost = troopCost(type);
      const n = hp / per;
      wood += n * (Number(cost.wood) || 0);
      iron += n * (Number(cost.iron) || 0);
      food += n * (Number(cost.food) || 0);
    }
    const ctx = pe.armyContext(c, (c.heroes || []).find(h => Number(h.armyId) === Number(army.armyId)));
    const mod = policyMods(c, army, ctx);
    const g = Math.max(0, 1 + mod.general);
    const gf = Math.max(0, 1 + mod.general + mod.foodOnly);
    out.wood += wood * g;
    out.iron += iron * g;
    out.food += food * gf;
  }
  return out;
}

// 按整分钟懒结算，返回本次实际扣除 {wood, iron, food}
function settleArmyUpkeep(c, nowSec) {
  if (!c) return null;
  const now = Math.floor(nowSec != null ? nowSec : Date.now() / 1000);
  const last = Number(c.upkeepTime) || now;
  const minutes = Math.floor((now - last) / 60);
  if (minutes <= 0) { if (!Number(c.upkeepTime)) c.upkeepTime = last; return null; }
  c.upkeepTime = last + minutes * 60;
  const rate = hourlyNeed(c);
  const rem = c.upkeepRem = Object.assign({ wood: 0, iron: 0, food: 0 }, c.upkeepRem || {});
  const res = c.res || (c.res = {});
  const bill = { wood: 0, iron: 0, food: 0 };
  for (const k of ['wood', 'iron', 'food']) {
    const total = (Number(rem[k]) || 0) + rate[k] * minutes / 60;
    const due = Math.floor(total + 1e-9);
    rem[k] = Math.max(0, total - due);
    const avail = Math.max(0, Number(res[k]) || 0);
    const paid = Math.min(avail, due);
    if (paid > 0) res[k] = avail - paid;
    bill[k] = paid;
  }
  return bill;
}

module.exports = { cfg, troopCost, policyMods, armySoldiers, hourlyNeed, settleArmyUpkeep, heroTroopType: h => Number(h && h.heroType) || Number(require('../data/hero_cfg.json')[String(h && h.heroId)]?.f6) || 1 };
