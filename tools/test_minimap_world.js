'use strict';
const assert = require('assert');
const fs = require('fs');
const { worldCityRows } = require('../lib/minimap');

const world = {
  mapCities: () => [
    { wid: 10001, city_type: 8, param: 10110, name: '甲' },
    { wid: 20001, city_type: 8, param: 20110, name: '乙' },
    { wid: 30001, city_type: 8, param: 30110, name: '丙' },
    { wid: 40001, city_type: 8, param: 170405, name: '沃土' },
    { wid: 50001, city_type: 7, param: 10110, name: '城区' },
  ],
  mapCityState: sid => sid === 1
    ? { 10001: { union_id: 1002, owner: 42 }, 20001: { union_id: 1003, owner: 43 } }
    : {},
};
assert.deepStrictEqual(worldCityRows(world, 1), {
  10001: [1002, '甲', 0, 0, 42, ''],
  20001: [1003, '乙', 0, 0, 43, ''],
  30001: [0, '丙', 0, 0, 0, ''],
});
assert.strictEqual(worldCityRows(world, 2)[10001][0], 0);
// Compare the set of NPC centers with the captured official 261 response.
const cities = Object.values(JSON.parse(fs.readFileSync('data/map/template/city.json')));
const capture = JSON.parse(JSON.parse(fs.readFileSync('data/cmd_samples.json'))['261'].recv)[0];
const rows = worldCityRows({ mapCities: () => cities, mapCityState: () => ({}) });
const npcKeys = Object.keys(capture).filter(w => cities.some(c => Number(c.wid) === Number(w)));
assert.deepStrictEqual(Object.keys(rows).sort(), npcKeys.sort());
console.log('Mini-map world rows and captured city centers verified:', npcKeys.length);
