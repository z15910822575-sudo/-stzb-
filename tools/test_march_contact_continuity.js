'use strict';
const assert = require('assert');
const world = require('../lib/world');
const char = { userid: 42, heroes: [] };
const army = { armyId: 123, front: 0, middle: 0, base: 0 };
const march = { id: 456, armyId: 123, userid: 42, lastWid: 10001, targetWid: 10002,
  beginTime: 100, endTime: 200, marchType: 1 };
const row = world.marchSceneRow(march, char, army);
assert.strictEqual(row[5], 205, 'outbound map model survives native expiry during settlement');
assert.strictEqual(world.marchRowOf(march)[15], 200, 'authoritative arrival is unchanged');
assert.strictEqual(march.endTime, 200, 'scene serialization must not mutate the march');
assert.strictEqual(world.marchSceneRow({...march, marchType: 2}, char, army)[5], 200);
assert.strictEqual(world.marchSceneRow({...march, marchType: 3}, char, army)[5], 200);
assert.strictEqual(world.marchSceneRow({...march, transfer: true}, char, army)[5], 200);
assert.strictEqual(world.marchSceneRow(march, char, army, 7)[5], 200);
const stay = {...army, state: world.ARMY_STATE.STAY, resideWid: 10002};
const scene = world.sceneChange(10002, 42, 1, {noLand:true, char,
  marchCleared:[123], stayArmies:[{army:stay,char}]});
assert.strictEqual(scene[6][123][0], 25);
assert.strictEqual(scene[6][123][5], 0, 'stationary model has no expiry');
console.log('March contact scene continuity verified');
