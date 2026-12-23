'use strict';
const assert = require('assert');
const mini = require('../lib/minimap');
const events = require('../lib/map-events');
const chars = [
  {userid: 1, cityWid: 10001, unionId: 10, name: '甲'},
  {userid: 2, cityWid: 20001, unionId: 10, name: '乙'},
  {userid: 3, cityWid: 30001, unionId: 20, name: '丙'},
  {userid: 4, cityWid: 40001, unionId: 0, name: '丁'},
];
const world = {mapCityState: () => ({}), mapCities: () => [],
  getCharacter: id => chars.find(c => c.userid === id), listCharacters: () => chars};
const region = mini.regionInfo(12, world, null, 1, 1);
assert.deepStrictEqual(region[2], {10001: 1, 20001: 2, 30001: 4, 40001: 4});
assert.deepStrictEqual(region[4], [[10001, 1, '甲', 0], [20001, 1, '乙', 0]]);
// 互换观察者，确认在野玩家不会因双方同盟 ID 均为 0 而变蓝。
const wildViewer = mini.regionInfo(12, world, null, 1, 4);
assert.deepStrictEqual(wildViewer[2], {10001: 4, 20001: 4, 30001: 4, 40001: 1});
assert.deepStrictEqual(wildViewer[4], []);
const otherUnion = mini.regionInfo(12, world, null, 1, 3);
assert.deepStrictEqual(otherUnion[2], {10001: 4, 20001: 4, 30001: 1, 40001: 4});
assert.deepStrictEqual(otherUnion[4], [[30001, 1, '丙', 0]]);
assert.deepStrictEqual(mini.regionInfo(0, world), mini.emptyRegionInfo());
const now = Math.floor(Date.now()/1000);
const rows = events.battleEvents([{id: 1, serverId: 1, wid: 10001, time: now,
  userid: 1, myPower: 10000, enemyPower: 10000}], 1, now, () => chars[0]);
assert.strictEqual(rows.length, 1);
const row = rows[0], special = JSON.parse(row[6]), tag = JSON.parse(row[11]);
assert.strictEqual(row.length, 15);
assert.strictEqual(special.union_id, 10);
assert.deepStrictEqual(special.partake_union, []);
assert.deepStrictEqual(special.partake_clan, []);
assert.strictEqual(typeof row[7], 'number');
for (const k of ['scale','situation','user_count','personal']) assert(Array.isArray(tag[k]));
assert.strictEqual(tag.scale[0], row[2]);
console.log('World map and native event contracts verified');
