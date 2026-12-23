'use strict';
// 部队粮草维持消耗系统测试（2026-12-22）
const assert = require('assert/strict');
const u = require('../lib/army-upkeep');
const pe = require('../lib/policy-effects');
const cfg = require('../data/policy_cfg.json');
const heroCfg = require('../data/hero_cfg.json');
const val = id => { const d = cfg.details[id], v = Number(String(d.values).split(',')[0]); return d.calc === 2 ? v / 10000 : v / (Number(d.showUnit) || 1); };

// 1) 兵种表：步兵/长枪/象兵/未知兜底
assert.deepEqual(u.troopCost(2), { wood: 0, iron: 0, food: 4 });
assert.deepEqual(u.troopCost(22), { wood: 4, iron: 4, food: 8 });
assert.deepEqual(u.troopCost(53), { wood: 5, iron: 7, food: 15 });
assert.deepEqual(u.troopCost(999), { wood: 0, iron: 0, food: 4 });

// 2) 每小时消耗：步兵 10000 兵 + 长枪 5000 兵
const guanyu = Object.values(heroCfg).find(x => x.name === '关羽');
const mk = (heroes, armies, extra = {}) => Object.assign({
  cityWid: 100, subcities: [], forts: [], systemPolicies: {}, res: {}, heroes, armies,
}, extra);
const c1 = mk(
  [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 1001 },
   { id: 2, heroId: 900002, heroType: 22, hp: 5000, armyId: 1001 }],
  [{ armyId: 1001, front: 1, middle: 2, base: 0 }]);
let need = u.hourlyNeed(c1);
assert(Math.abs(need.wood - 200) < 1e-6 && Math.abs(need.iron - 200) < 1e-6 && Math.abs(need.food - 800) < 1e-6, JSON.stringify(need));

// 3) 全局政策 210019（躬行节俭：维持消耗下降）按 amount 比例作用到木/铁/粮
c1.heroes.push({ id: 9, heroId: 900009, policyFeature: 210019, policyLevel: 1, policyState: 2, policyWid: 0 });
const r210019 = -val(2100190); // sign=1 → amount 为负
need = u.hourlyNeed(c1);
const g1 = 1 + r210019;
assert(Math.abs(need.wood - 200 * g1) < 1e-6 && Math.abs(need.food - 800 * g1) < 1e-6, JSON.stringify({ need, g1 }));
c1.heroes.pop();

// 4) 设施参军 110205（设施所属部队 -50%）：只对驻地=委任据点的部队生效
const cFort = mk(
  [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 6001 },
   { id: 5, heroId: 900005, policyFeature: 110205, policyLevel: 1, policyState: 2, policyWid: 600 }],
  [{ armyId: 6001, front: 1, resideWid: 600 }],
  { forts: [{ wid: 600, type: '要塞', endTime: 0 }] });
need = u.hourlyNeed(cFort);
const gF = 1 - val(1102050);
assert(Math.abs(need.food - 400 * gF) < 1e-6, JSON.stringify({ need, gF }));
// 驻地不在该要塞 → 不生效
const cFort2 = Object.assign({}, cFort, { armies: [{ armyId: 6001, front: 1, resideWid: 100 }] });
assert(Math.abs(u.hourlyNeed(cFort2).food - 400) < 1e-6);

// 5) 主城参军 112035 增加 +50%
const cMain = mk(
  [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 1001 },
   { id: 6, heroId: 900006, policyFeature: 112035, policyLevel: 1, policyState: 2, policyWid: 100 }],
  [{ armyId: 1001, front: 1, resideWid: 100 }]);
assert(Math.abs(u.hourlyNeed(cMain).food - 400 * (1 + val(1120351))) < 1e-6, '1120351 sign=2 增加 ' + val(1120351));

// 6) 坚守减粮 3140911（仅粮草；stub holdoutStatus=holding）
const siege = require('../lib/city-siege');
const origHold = siege.holdoutStatus;
siege.holdoutStatus = () => ({ state: 'holding' });
const cHold = mk(
  [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 1001 },
   { id: 7, heroId: 900007, policyFeature: 314091, policyLevel: 1, policyState: 2, policyWid: 0 }],
  [{ armyId: 1001, front: 1, resideWid: 100 }]);
need = u.hourlyNeed(cHold);
assert(Math.abs(need.wood - 0) < 1e-6 && Math.abs(need.food - 400 * (1 - val(3140911))) < 1e-6, JSON.stringify(need));
siege.holdoutStatus = () => ({ state: 'none' });
assert(Math.abs(u.hourlyNeed(cHold).food - 400) < 1e-6);
siege.holdoutStatus = origHold;

// 7) 五虎上将粮草减耗 2100121（主城/戍城参军 + 部队含关羽）
if (guanyu) {
  const cWuhu = mk(
    [{ id: 1, heroId: guanyu.id, heroType: 2, hp: 10000, armyId: 1001 },
     { id: 8, heroId: 900008, policyFeature: 210012, policyLevel: 1, policyState: 2, policyWid: 100 }],
    [{ armyId: 1001, front: 1, resideWid: 100 }]);
  need = u.hourlyNeed(cWuhu);
  assert(Math.abs(need.food - 400 * (1 - val(2100121))) < 1e-6, JSON.stringify({ need, v: val(2100121) }));
  const cNoWuhu = mk(
    [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 1001 },
     { id: 8, heroId: 900008, policyFeature: 210012, policyLevel: 1, policyState: 2, policyWid: 100 }],
    [{ armyId: 1001, front: 1, resideWid: 100 }]);
  assert(Math.abs(u.hourlyNeed(cNoWuhu).food - 400) < 1e-6);
}

// 8) 懒结算：一小时整扣、余数累计、资源不足扣到 0、首次调用不追溯
const now = Math.floor(Date.now() / 1000);
const c2 = mk(
  [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 1001 }],
  [{ armyId: 1001, front: 1, base: 0 }],
  { res: { wood: 10000, iron: 10000, food: 10000 } });
assert.equal(u.settleArmyUpkeep(c2, now), null, '首次只初始化 upkeepTime');
assert.equal(c2.upkeepTime, now);
assert.equal(u.settleArmyUpkeep(c2, now + 30), null, '不足一分钟不结算');
c2.upkeepTime = now - 3600;
const bill = u.settleArmyUpkeep(c2, now);
assert.equal(bill.wood, 0); assert.equal(bill.iron, 0); assert.equal(bill.food, 400);
assert.equal(c2.res.food, 9600);
assert.equal(c2.upkeepTime, now);
// 余数：半小时结算两次 = 200 粮
c2.upkeepTime = now - 1800;
const b1 = u.settleArmyUpkeep(c2, now);
c2.upkeepTime = now - 1800;
const b2 = u.settleArmyUpkeep(c2, now);
assert.equal(b1.food, 200); assert.equal(b2.food, 200); assert.equal(c2.res.food, 9200);
// 资源不足 → 只扣到 0，不负数
c2.res.food = 100; c2.upkeepTime = now - 3600;
const b3 = u.settleArmyUpkeep(c2, now);
assert.equal(b3.food, 100); assert.equal(c2.res.food, 0);

// 9) tickRes 已接线：调用后维持消耗会被结算
const world = require('../lib/world');
const origSave = world.saveCharsSoon;
let saved = 0; world.saveCharsSoon = () => { saved++; };
const c3 = {
  userid: 999001, serverId: 1, cityWid: 100, cityType: 1, createTime: now - 86400, resTime: now - 3600,
  heroes: [{ id: 1, heroId: 900001, heroType: 2, hp: 10000, armyId: 1001 }],
  armies: [{ armyId: 1001, front: 1 }], forts: [], subcities: [], builds: [], lands: [],
  res: { wood: 100000, stone: 100000, iron: 100000, food: 100000, woodMax: 1e7, stoneMax: 1e7, ironMax: 1e7, foodMax: 100000 },
  upkeepTime: now - 7200,
};
const resBefore = c3.res.food;
world.tickRes(c3, { persist: false });
assert(c3.upkeepTime >= now - 60, 'tickRes 应推进 upkeepTime: ' + c3.upkeepTime);
assert(Math.abs((resBefore - c3.res.food) - 800) <= 1, 'tickRes 应扣除 2 小时粮草维持 800，实际 ' + (resBefore - c3.res.food));
world.saveCharsSoon = origSave;

console.log('PASS army upkeep: 兵种表/每小时消耗/2013政策(全局/设施/主城/坚守/五虎)/懒结算/tickRes接线');