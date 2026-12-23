'use strict';
const assert = require('assert');
const weather = require('../lib/weather');
const world = require('../lib/world');
const fs = require('fs');
const path = require('path');
// 天气表的主键必须是郡县编号，不能直接使用图层编码。
const layer = fs.readFileSync(path.join(__dirname, '..', 'data/map/layers/junxian.bin'));
const expected = new Set(JSON.parse(fs.readFileSync(
  path.join(__dirname, '..', 'data/map_junxian.json'), 'utf8')).map(r => Number(r.id)).filter(n => n > 0));
for (let i = 0; i < 1001 * 1001; i++) {
  const bit = i * 12, j = bit >> 3;
  const raw = ((layer[j] | (layer[j+1] << 8) | (layer[j+2] << 16)) >>> (bit & 7)) & 0xfff;
  const id = (raw & 15) * 100 + ((raw >> 4) & 15);
  if (id) expected.add(id);
}
assert.deepStrictEqual(weather.junxianIds(), [...expected].sort((a,b) => a-b));
assert.deepStrictEqual(weather.rows().map(row => row[0]), weather.junxianIds());
for (const [x,y] of [[776,94],[447,181],[387,472],[500,501],[100,100],[1,1]]) {
  const wid = x * 10000 + y;
  const id = Number(world.junxianAt(x,y)?.junxian_id) || 0;
  assert.strictEqual(weather.countyAtWid(wid), id, 'county ' + wid);
  for (const time of [1700000000000, 1797850000000]) {
    assert.strictEqual(weather.weatherAtWid(wid,time), id ? weather.atJunxian(id,time) : 0, 'weather ' + wid);
  }
}
assert.strictEqual(weather.countyAtWid(0),0);
console.log('Weather county and historical lookup verified');
