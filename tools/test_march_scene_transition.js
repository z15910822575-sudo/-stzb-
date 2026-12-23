'use strict';
const assert = require('assert');
const world = require('../lib/world');
const notice = require('../lib/land-battle-notice');
const army = { armyId: 123, front: 0, middle: 0, base: 0 };
const march = { id: 456, armyId: 123, userid: 42, lastWid: 10001, targetWid: 10002,
  beginTime: 100, endTime: 200 };
const char = { userid: 42, heroes: [] };
const scene = world.sceneChange(10002, 0, 1, { noLand: true, marchCleared: [123],
  marches: [{ march, army }], char });
assert.strictEqual(scene[6][123][0], 1, 'new march replaces clear marker in the same frame');
assert.strictEqual(scene[6][123][3], 10002);
assert.strictEqual(world.sceneChange(10002, 0, 1, { noLand: true, marchCleared: [123] })[6][123][0], 0);
assert.strictEqual(notice.build({win: false}, {id: 1}, 123, 4, 10002), null);
assert.deepStrictEqual(JSON.parse(notice.build({win: true, landCaptured: true}, {id: 1}, 123, 4, 10002)[1][1]),
  [123, 4, 2, 10002]);
console.log('March scene transition and occupation notice verified');
