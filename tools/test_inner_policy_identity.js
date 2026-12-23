'use strict';
const assert = require('assert/strict');
const world = require('../lib/world');
// 测试仅操作内存中的角色。
world.tickRes = () => {};
world.saveChars = () => {};
world.saveCharsSoon = () => {};
world.heroHpMax = () => 1000;
const policy = require('../lib/policy');
const schema = require('../lib/schema99991');
const recruitment = require('../lib/recruitment');
const city = 5750816;
const c = {
  userid: 1, serverId: 1, cityWid: city, systemPolicies: {},
  heroes: [
    { id: 1, heroId: 130618, hp: 400, armyId: city * 10 + 1 },
    { id: 2, heroId: 100685, hp: 500, armyId: city * 10 + 1 },
  ],
  armies: [{ armyId: city * 10 + 1, front: 1, middle: 2, base: 0, state: 0 }],
  builds: [], subcities: [], marches: [],
  res: { wood: 100000, iron: 100000, food: 100000, stone: 100000 },
};
assert.equal(policy.switchIdentity(c, 130618, 1).entry.heroid, 100618);
assert.deepEqual(schema.heroIdentityRow(c, c.heroIdentities['100618']).slice(0, 4), [100618, 1, 100618, 1]);
assert.equal(policy.switchIdentity(c, 100618, 1).error, '武将已处于该身份');
c.heroes[0].policyState = 2;
c.heroes[0].policyLevel = 1;
assert(policy.switchIdentity(c, 100618, 0).error);
assert.deepEqual(policy.production(c, { wood: 100, stone: 200, iron: 300, food: 400 }, {}),
  { wood: 2800, stone: 200, iron: 300, food: 400 });
c.heroes[0].policyLevel = 2;
assert.equal(policy.production(c, { wood: 100, stone: 200, iron: 300, food: 400 }, {}).wood, 3100);
assert.equal(policy.production(c, { wood: 100, stone: 100, iron: 300, food: 400 }, {}).wood, 100);
c.heroes[1].policyState = 2;
c.heroes[1].policyLevel = 2;
c.heroes[1].policyWid = city;
const mods = policy.recruitModifiers(c, c.heroes[0]);
assert(Math.abs(mods.time - 0.967 * 0.933) < 1e-9);
assert.equal(mods.cost, 0.933);
assert.equal(policy.recruitModifiers(c, c.heroes[1]).cost, 1);
assert.equal(policy.recruitCostString(c, c.heroes[0], '1,8000,3,11000,4,15000'), '1,7464,3,10263,4,13995');
const r = recruitment.recruit(c, [[1, 100]], {type: 0}, {
  hpMax: world.heroHpMax, unit: { wood: 8, iron: 11, food: 15 }, canUseCityReserve: () => false,
});
assert.equal(r.total, 100);
assert(Math.abs(c.res.wood - (100000 - Math.ceil(100 * 8 * 0.933))) < 1e-8);
recruitment.cancel(c, [1], {hpMax: world.heroHpMax});
assert(Math.abs(c.res.wood - 100000) < 1e-8);
c.heroes[0].policyState = 0;
assert.equal(policy.switchIdentity(c, 100618, 0).entry.identity, 0);
assert.equal(policy.identityEntries(c)[0].identity, 0);
assert.equal(policy.switchIdentity(c, 130618, 1).existed, true);
const rows = schema.tableIndex(c).Tb_hero_identity;
assert.deepEqual(rows.map(r => r.slice(0, 4)), [[100618, 1, 100618, 1]]);
console.log('PASS identity, login rows, policy production and recruitment discounts');
