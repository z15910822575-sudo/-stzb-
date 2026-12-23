'use strict';
// 内政政策剩余接入：3003 视野 / 3012 预警 / 2029 驻守速度 / 5023 士气 / 5026 要塞参军名额
const assert = require('assert/strict');
const e = require('../lib/policy-effects');
const p = require('../lib/policy');
const cfg = require('../data/policy_cfg.json');
const val = id => { const d = cfg.details[id], v = Number(String(d.values).split(',')[0]); return d.calc === 2 ? v / 10000 : v / (Number(d.showUnit) || 1); };
const card = (id, feature, wid = 0, state = 2) => ({ id, policyFeature: feature, policyState: state, policyLevel: 1, policyWid: wid });

const city = 5000500, fortWid = 5200500;
const c = {
  cityWid: city, subcities: [], cityType: 1, forts: [{ wid: fortWid, type: '要塞', cityType: 4, endTime: 0, configId: 0 }],
  builds: [{ cityWid: fortWid, buildId: 11, level: 2, state: 0 }], systemPolicies: {}, heroes: [], res: {},
};

// 3003 视野
c.heroes = [card(1, 110164), card(2, 110022, fortWid), card(3, 310003, city), card(4, 310017, fortWid), card(5, 310032, fortWid), card(6, 314008)];
const subWid = 5100500, garrisonWid = 5300500;
assert.equal(e.visionBonus(c, '主城', city), val(1101640) + val(3100030));
assert.equal(e.visionBonus(c, '分城', subWid), val(1101640));
assert.equal(e.visionBonus(c, '戍城', garrisonWid), val(1101640));
assert.equal(e.visionBonus(c, '要塞', fortWid), val(1100221) + val(3100171) + val(3100320));
assert.equal(e.visionBonus(c, '要塞', city), 0);
assert.equal(e.visionBonus(c, '主城', city), val(1101640) + val(3100030)); // 3140080 无塔楼不生效
c.builds.push({ cityWid: city, buildId: 83, level: 1, state: 0 });
assert.equal(e.visionBonus(c, '主城', city), val(1101640) + val(3100030) + val(3140080));
c.builds.pop();
// 未委任（policyState=1）不生效
c.heroes[0].policyState = 1;
assert.equal(e.visionBonus(c, '主城', city), val(3100030));
c.heroes[0].policyState = 2;

// 3012 预警
c.heroes = [card(11, 110164), card(12, 310003, city), card(13, 310017, fortWid)];
assert.equal(e.warningBonus(c, '主城', city), val(1101641) + val(3100032));
assert.equal(e.warningBonus(c, '分城', subWid), val(1101641));
assert.equal(e.warningBonus(c, '要塞', fortWid), val(3100170));
assert.equal(e.warningBonus(c, '要塞', city), 0);

// 2029 驻守行军速度
const origFriendly = e.friendlyStructureAt, origCounty = e.countyHeldByOwnUnion;
e.friendlyStructureAt = () => true;
const army = { armyId: city * 10 + 1, front: 21, resideWid: city };
const garrison = { cityWid: city, subcities: [], forts: [], systemPolicies: {}, heroes: [card(21, 110182, city), { ...card(22, 210001), armyId: army.armyId }], armies: [army] };
const fast = e.movementSpeed(garrison, army, 100, 'garrison', 6000500);
assert(Math.abs(fast - 100 * (1 + val(1101820))) < 1e-6, '1101820 ratio ' + fast);
assert.equal(e.movementSpeed(garrison, army, 100, '', 6000500), 100, '普通行军不享受驻守加成');
// 主城参军未委任到主城时不生效
garrison.heroes[0].policyWid = 0;
assert.equal(e.movementSpeed(garrison, army, 100, 'garrison', 6000500), 100);
// 军事设施参军：部队归属据点 = 委任据点
const fortArmy = { armyId: fortWid * 10 + 1, front: 23, resideWid: fortWid };
const g2 = { cityWid: city, subcities: [], forts: [{ wid: fortWid, type: '要塞', endTime: 0 }], systemPolicies: {}, heroes: [card(23, 110284, fortWid), { ...card(25, 210001), armyId: fortArmy.armyId }], armies: [fortArmy] };
const fast2 = e.movementSpeed(g2, fortArmy, 100, 'garrison', 6000500);
assert(Math.abs(fast2 - (100 + val(1102840))) < 1e-6, '1102840 flat ' + fast2);
assert.equal(e.movementSpeed(g2, fortArmy, 100, '', 6000500), 100);
// 县内同盟占领城池（2140551）
const g3Army = { armyId: city * 10 + 2, front: 24, resideWid: city };
const g3 = { cityWid: city, subcities: [], forts: [], systemPolicies: {}, heroes: [card(24, 214055), { ...card(26, 210001), armyId: g3Army.armyId }], armies: [g3Army] };
e.countyHeldByOwnUnion = () => false;
assert.equal(e.movementSpeed(g3, g3Army, 100, 'garrison', 6000500), 100);
e.countyHeldByOwnUnion = () => true;
assert(Math.abs(e.movementSpeed(g3, g3Army, 100, 'garrison', 6000500) - 100 * (1 + val(2140551))) < 1e-6);
e.friendlyStructureAt = origFriendly; e.countyHeldByOwnUnion = origCounty;

// 5023 士气 buff（需 1140440 + 1140441）
const world = require('../lib/world');
const origSave = world.saveChars, origTick = world.tickRes;
world.saveChars = () => {}; world.tickRes = () => {};
const mc = { cityWid: city, subcities: [], forts: [], systemPolicies: {}, heroes: [card(31, 114044)], res: {} };
const marmy = { armyId: city * 10 + 3, front: 31, resideWid: city };
mc.heroes.push({ id: 32, heroId: 100001 });
mc.armies = [marmy];
const nowT = Math.floor(Date.now() / 1000);
assert.equal(e.grantMoraleBuff(mc, marmy, 1999, nowT), false);
assert.equal(e.moraleBuffActive(mc, marmy, nowT + 1), false);
assert.equal(e.grantMoraleBuff(mc, marmy, 2000, nowT), true);
assert.equal(e.moraleBuffActive(mc, marmy, nowT + 1), true);
assert.equal(e.moraleBuffActive(mc, marmy, nowT + 1801), false);
assert.equal(e.grantMoraleBuff(mc, marmy, 5000, nowT), true);
assert.equal(e.combatMorale(mc, marmy, 0, 100, true), 100 + e.moraleBuffAmount(mc));
assert.equal(e.combatMorale(mc, marmy, 0, 100, false), 100, '防守不享受出征士气 buff');
mc.heroes[0].policyState = 0;
assert.equal(e.combatMorale(mc, marmy, 0, 100, true), 100);

// 5026 要塞 2/4 级额外参军
const ac = {
  cityWid: city, subcities: [], cityType: 1,
  forts: [{ wid: fortWid, type: '要塞', cityType: 4, endTime: 0, configId: 0 }],
  builds: [{ cityWid: fortWid, buildId: 11, level: 1, state: 0 }],
  systemPolicies: {},
  heroes: [card(41, 114357), card(42, 110022, 0, 1), card(43, 310017, 0, 1), card(44, 310032, 0, 1)],
  res: {},
};
assert.equal(e.advisorSlotCount(ac, fortWid), 1, 'Lv1 仅 1 名');
ac.builds[0].level = 2;
assert.equal(e.advisorSlotCount(ac, fortWid), 2);
ac.builds[0].level = 4;
assert.equal(e.advisorSlotCount(ac, fortWid), 3);
assert(!p.appoint(ac, 42, fortWid).error);
assert(!p.appoint(ac, 43, fortWid).error);
assert(!p.appoint(ac, 44, fortWid).error, '第 3 个参军在 Lv4 要塞生效');
ac.heroes.push(card(45, 214055, 0, 1));
// 找一个要塞类型(4)的其它政策验证第 4 个被拦截
const extra = Object.entries(cfg.policies).find(([id, q]) => String(q.cityTypes).split(',').includes('4') && ![110022, 310017, 310032].includes(Number(id)));
if (extra) {
  ac.heroes.push(card(46, Number(extra[0]), 0, 1));
  assert.equal(p.appoint(ac, 46, fortWid).error, '该城邑已有文臣');
}
ac.heroes[0].policyState = 0; // 都统军务未施政时不增加名额
assert.equal(e.advisorSlotCount(ac, fortWid), 1);
world.saveChars = origSave; world.tickRes = origTick;

console.log('PASS inner policy: vision, warning, garrison speed, morale buff, extra advisor slots');