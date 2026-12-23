'use strict';
const assert = require('assert/strict');
const battle = require('../lib/battle');
const custom = require('../lib/custom-heroes');
const world = require('../lib/world');
const { buildAdminRouter } = require('../lib/routes-admin');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }
test('客户端与服务端使用独立一致ID；战法锁定为指挥', () => {
  assert.equal(custom.heroId, 100999); assert.equal(custom.skillId, 599999);
  assert.equal(custom.heroConfig().raw[3], 5); assert.equal(custom.heroConfig().raw[5], 35);
  assert.equal(custom.heroConfig().raw[18], custom.skillId);
  assert.equal(battle.skillById(custom.skillId).type, 'command');
  assert.equal(world.skillName(custom.skillId), '天下归一');
  assert.equal(world.learnSkill(0, 1, 0, custom.skillId).error, 'innate_skill_only');
  assert.equal(world.forgetSkill(0, 1, 0, custom.skillId).error, 'innate_skill_locked');
});
test('正式战斗入口使用嬴政配置成长，不使用散列值', () => {
  const h = battle.heroStats({ id: 1, heroId: custom.heroId, level: 50, hp: 10000,
    skills: [{ id: custom.skillId, level: 1 }] });
  assert.equal(h.def, 247.2); assert.equal(h.spd, 27.25);
  assert.equal(h.range, 3); assert.equal(h.type, '步'); assert.equal(h.custom, 'yingzheng');
});
test('正式simulate通道触发伐诛与帝诏，并写入逐回合状态', () => {
  const make = (id, pos, heroId = 100, skill = 200108) => ({ id, heroId, pos, level: 50,
    hp: 100000, skills: [{ id: skill, level: 1 }] });
  const a = battle.sideStats([make(1, 'front'), make(2, 'middle', custom.heroId, custom.skillId), make(3, 'base')], 0, 100);
  const b = battle.sideStats([make(4, 'front'), make(5, 'middle'), make(6, 'base')], 0, 100);
  for (const h of [...a.heroes, ...b.heroes]) { h.def = 5000; h.atk = 10; h.range = 5; }
  const original = Math.random;
  try {
    Math.random = () => 0;
    const result = battle.simulate(a, b);
    const edict = result.imperialEvents.find(e => e.type === '帝诏');
    assert.ok(edict); assert.equal(edict.round, 2);
    assert.equal(result.roundsLog[1].imperial[0].stacks, 6);
    assert.equal(result.roundsLog[1].imperial[0].edict, true);
  } finally { Math.random = original; }
});
test('GM入口拒绝旧客户端、重复调用不重复发卡，测试不写真实存档', () => {
  const router = buildAdminRouter({});
  const handler = router.match('POST', '/api/gm/custom-hero').route.handler;
  const get = world.getCharacter, add = world.addHero;
  let stored = [], calls = 0;
  world.getCharacter = () => ({ heroes: stored });
  world.addHero = (uid, sid, hid) => {
    calls++; const hero = { id: 98765, heroId: hid, skills: [{ id: custom.skillId, level: 1 }] };
    stored.push(hero); return { hero };
  };
  const invoke = body => {
    let result;
    handler({ body, note() {}, json(data, status = 200) { result = { data, status }; } });
    return result;
  };
  try {
    assert.equal(invoke({ userid: 123 }).status, 400); assert.equal(calls, 0);
    assert.equal(invoke({ userid: 123, clientBuild: 'yingzheng-v1' }).data.hero.heroId, custom.heroId);
    assert.equal(invoke({ userid: 123, clientBuild: 'yingzheng-v1' }).data.existing, true);
    assert.equal(calls, 1);
  } finally { world.getCharacter = get; world.addHero = add; }
});
console.log(`RESULT ${passed} passed`);
