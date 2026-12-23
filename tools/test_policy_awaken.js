'use strict';
const assert = require('assert/strict');
const w = require('../lib/world');
w.saveChars = w.saveCharsSoon = w.tickRes = () => {};
const p = require('../lib/policy');
const s = require('../lib/schema99991');
const c = {
  userid: 1, serverId: 1, cityWid: 5750816, renownCur: 800000,
  heroIdentities: {100016: {heroid: 100016, identity: 1}},
  heroes: [
    {id: 609852, heroId: 100016, level: 1, policyState: 2, policyLevel: 1},
    {id: 305322, heroId: 100017, level: 1},
    {id: 564570, heroId: 100017, level: 1}
  ],
  armies: [], builds: [], subcities: [], marches: [],
  res: {policy: 5, policyRenown: 800000, wood: 1000, stone: 1000, iron: 1000, food: 1000}
};
assert(p.upgrade(c, 609852).error);
assert(p.awaken(c, 1, 609852, [305322, 305322]).error);
assert.equal(c.heroes.length, 3);
c.heroes[1].armyId = 1;
assert(p.awaken(c, 1, 609852, [305322, 564570]).error);
delete c.heroes[1].armyId;
const r = p.awaken(c, 1, 609852, [305322, 564570]);
assert(!r.error, r.error);
assert.deepEqual(r.removed, [305322, 564570]);
assert.equal(c.heroes.length, 1);
assert.equal(c.heroes[0].policyAwaken, 1);
assert(p.awaken(c, 1, 609852, [305322, 564570]).error);
assert(!p.upgrade(c, 609852).error);
assert.equal(c.heroes[0].policyLevel, 2);
assert.equal(c.res.policy, 4);
const row = s.heroRows(c, c.heroes)[0];
assert.equal(row[s.tableColumns('Tb_hero').indexOf('policy_awake_state')], 1);
console.log('PASS policy awakening, materials, upgrade and login state');
