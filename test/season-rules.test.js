'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../lib/season-rules');
const entry = require('../lib/season-entry');
const maps = require('../lib/season-map-rules');
const land = require('../lib/land-defenders');
const cities = require('../lib/city-defenders');
const packs = require('../lib/card-pack-seasons');
const servers = require('../lib/servers');

test('shared defaults and season overrides retain classic behavior', () => {
  const s1 = rules.rulesFor({season:'s1'}), s2 = rules.rulesFor({season:'s2'});
  assert.equal(s1.freeCreation, true);
  assert.equal(s2.freeCreation, false);
  assert.equal(s1.earlyAwakening, false);
  assert.equal(s2.earlyAwakening, true);
  assert.equal(s1.inheritSkillMode, 'transfer');
  assert.equal(s2.inheritSkillMode, 'reset_source');
  assert.equal(s1.settlementDelivery, 's2');
  assert.equal(s2.settlementDelivery, 'current');
  assert.equal(rules.nextSeason('s1'), 's2');
  assert.equal(rules.nextSeason('s2'), 's3');
  assert.equal(rules.nextSeason('conquest'), 'conquest');
  assert.equal(rules.nextSeason('unknown'), null);
  assert.equal(rules.rulesFor({season:'unknown'}).freeCreation, false);
  assert.equal(entry.visible({season:'s2'}, {}), false);
  assert.equal(entry.visible({season:'s2'}, {createTime:1}), true);
  assert.equal(entry.canCreate({season:'s2'}, true), true);
  assert.equal(packs.classicSeasonNumber({season:'s2'}), 2);
  assert.equal(packs.classicServerListConfigId({season:'s1'}, 2300), 2300);
  assert.equal(packs.classicServerListConfigId({season:'s2'}, 2300), 2);
  assert.ok(Object.isFrozen(s1));
});

test('map profiles remain isolated by server and preserve native wave totals', () => {
  const original = servers.get;
  servers.get = id => ({101:{season:'s1'}, 202:{season:'s2'}})[Number(id)] || null;
  try {
    assert.equal(maps.mapProfile(101), 's1');
    assert.equal(maps.mapProfile(202), 's2');
    assert.equal(maps.landWaves(6, 101), null);
    assert.deepEqual(maps.landWaves(6, 202), [19800,19800]);
    const team = land.lineup(12345,6,1,19800,202);
    assert.equal(team.heroes.reduce((n,h)=>n+h.hp,0),19800);
    const data = require('../data/seasons/s2/defenders.json');
    for (const [wid, o] of Object.entries(data.cityOverrides)) {
      const city = {wid:Number(wid),city_type:8,param:o.originalParam};
      assert.equal(maps.cityFor(city,101),city);
      const seasonal = maps.cityFor(city,202);
      assert.equal(seasonal.param,o.param);
      const d = cities.defender(seasonal,202);
      assert.equal(d.waves.length, data.params[String(o.param)].count);
    }
  } finally { servers.get = original; }
});
