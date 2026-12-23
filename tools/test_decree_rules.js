'use strict';
const assert = require('assert/strict');
const worldPath = require.resolve('../lib/world');
let now = 1800000000;
const originalNow = Date.now;
Date.now = () => now * 1000;
const c = {userid: 1, cityWid: 10001, builds: [], subcities: [], res: {hufu: 1000}};
require.cache[worldPath] = {id: worldPath, filename: worldPath, loaded: true, exports: {
  getCharacter: () => c, ensureRes: () => c.res, saveChars: () => {}
}};
try {
  const farm = require('../lib/farm');
  const f = farm.ensureFarm(c, now);
  assert.equal(f.max, 30);
  assert.equal(f.cur, 20);
  now += 3599;
  assert.equal(farm.ensureFarm(c, now).cur, 20);
  now++;
  assert.equal(farm.ensureFarm(c, now).cur, 21);
  c.subcities = [{wid: 20001}, {wid: 30001, garrisonConfigId: 1}];
  c.builds = [
    {cityWid: 10001, buildId: 10, level: 8, state: 0},
    {cityWid: 20001, buildId: 12, level: 1, state: 0},
    {cityWid: 30001, buildId: 100, level: 1, previousLevel: 0, state: 1}
  ];
  assert.equal(farm.ensureFarm(c, now).max, 35);
  Object.assign(c.builds[2], {state: 0});
  assert.equal(farm.ensureFarm(c, now).max, 40);
  Object.assign(c.builds[1], {state: 1, previousLevel: 1, level: 2});
  assert.equal(farm.ensureFarm(c, now).max, 40);
  f.cur = 0;
  for (let i = 0; i < 3; i++) assert.equal(farm.buyDecree(1, 1).ok, true);
  assert.equal(f.cur, 9);
  assert.equal(c.res.hufu, 820);
  assert.equal(farm.buyDecree(1, 1).error, 'daily_limit');
  now = farm.ensureConsume(c).refreshTime;
  f.cur = 39;
  assert.equal(farm.buyDecree(1, 1).error, 'decree_capacity');
  assert.equal(c.res.hufu, 820);
  f.cur = 30;
  c.res.hufu = 59;
  assert.equal(farm.buyDecree(1, 1).error, 'hufu_not_enough');
  assert.equal(farm.ensureConsume(c).used, 0);
  c.subcities.pop();
  assert.equal(farm.ensureFarm(c, now).max, 35);
  console.log('PASS 政令上限、城池完工、自然恢复、购买、跨日与余额校验');
} finally { Date.now = originalNow; delete require.cache[worldPath]; }
