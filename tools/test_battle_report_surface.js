'use strict';
const assert = require('assert/strict');
const world = require('../lib/world');

// 新战报快照带 dynamicIcon：优先使用快照记录，之后换皮肤不影响历史战报。
const snap = world.reportSurfaceStrings(
  [{ id: 767751, heroId: 100027, dynamicIcon: 110167 }, { id: 2, heroId: 100023, dynamicIcon: 0 }, null],
  [{ id: 3, heroId: 100271 }, { id: 4, heroId: 100767 }, null],
  { heroes: [{ id: 767751, dynamicIcon: 999999 }] },
);
assert.equal(snap.attackerSurface, '0,0,0;100027,110167,0;100023,0,0;0,0,0;');
assert.equal(snap.defenderSurface, '0,0,0;100767,0,0;100271,0,0;0,0,0;');
assert.equal(snap.attackAllSurface, '0,0;100027,110167;100023,0;0,0;');
assert.equal(snap.defendAllSurface, '0,0;100271,0;100767,0;0,0;');

// 旧战报快照没有 dynamicIcon：按英雄 UID 从角色当前队伍兜底，已有战报也能显示皮肤。
const old = world.reportSurfaceStrings(
  [{ id: 767751, heroId: 100027 }, null, null],
  [],
  { heroes: [{ id: 767751, dynamicIcon: 110167 }] },
);
assert.equal(old.attackerSurface, '0,0,0;100027,110167,0;0,0,0;0,0,0;');
assert.equal(old.attackAllSurface, '0,0;100027,110167;0,0;0,0;');

// 无角色数据（如分享战报）时不抛错，皮肤回退 0。
const anonymous = world.reportSurfaceStrings([{ id: 767751, heroId: 100027 }], [], null);
assert.equal(anonymous.attackerSurface, '0,0,0;100027,0,0;0,0,0;0,0,0;');

console.log('PASS battle report surface strings: snapshot priority, old-save fallback, anonymous safety');
