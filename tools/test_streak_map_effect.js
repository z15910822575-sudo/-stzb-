'use strict';
const assert = require('assert');
const { effectArray, mapScene } = require('../lib/streak-map-effect');
const char = { userid: 123, name: '李云长', unionId: 42, force: 100, cityWid: 10001,
  headIcon: 10001601, headFrame: '0,0', winningStreakFacade: '101636',
  heroes: [{ id: 101, heroId: 100001, hp: 900 }, { id: 102, heroId: 100002, hp: 800 }],
  marches: [] };
const army = { armyId: 9, base: 101, middle: 102, front: 0, state: 5, resideWid: 20002 };
const info = { serverId: 1, wid: 20002, count: 3 };
const original = JSON.stringify({ char, army });
let called = '';
const world = {
  staySceneRow(c, a, w) { called = 'stay'; assert.equal(w, 20002); return Array(31).fill(''); },
  marchSceneRow(m, c, a) { called = 'march'; return Array(31).fill(''); },
  sceneChange(w, uid, level, opts) {
    assert.equal(w, 20002); assert.equal(uid, 123); assert.equal(opts.noLand, true);
    return Array.from({ length: 31 }, () => ({}));
  },
};
const scene = mapScene(world, info, char, army);
assert.equal(called, 'stay');
assert.deepEqual(Object.keys(scene[6]), ['9']);
const e = JSON.parse(scene[6][9][18]);
assert.equal(e.length, 17);
assert.deepEqual(e.slice(0, 1), [123]);
assert.ok(Math.abs(e[1] - Math.floor(Date.now()/1000)) < 3);
assert.deepEqual(e.slice(2), [20002, '李云长', 42, 100, 101636, 3,
  0, 100001, 0, 100002, 0, 0, [], 10001601, '0,0']);
// 客户端按类型位读取后面的武将编号。
assert.deepEqual([8, 10, 12].filter(i => e[i] === 0 && e[i+1] > 0).map(i => e[i+1]), [100001, 100002]);
assert.equal(JSON.stringify({ char, army }), original);
char.marches.push({ armyId: 9 });
mapScene(world, info, char, army);
assert.equal(called, 'march');
assert.deepEqual(effectArray(info, { userid: 1 }, { base: 0 }).slice(8, 14), [0,0,0,0,0,0]);
console.log('streak map effect tests passed');
// Exercise the production scene encoders with an isolated character.
const realWorld = require('../lib/world');
const actual = mapScene(realWorld, info, { ...char, marches: [] }, army);
assert.equal(actual.length, 31);
assert.equal(actual[6][9][1], 123);
assert.equal(actual[6][9][0], 25); // ArmyState.STAY，24 为溃堤
assert.equal(JSON.parse(actual[6][9][18])[7], 3);
assert.deepEqual(actual[0], {});
console.log('production scene encoder tests passed');
