'use strict';
const assert = require('assert/strict');
const world = require('../lib/world');

for (const count of [0, 1, 3]) {
  const heroes = Array.from({ length: count }, (_, i) => ({
    id: -i - 1, heroId: 100750 + i, pos: ['base', 'middle', 'front'][i],
    level: 20, hp: 1000, after: 500,
  }));
  const report = world.battleReportOf({
    id: 1, time: 1, wid: 5150816, level: 1, win: true,
    heroSnapshot: [{ id: 1, heroId: 100741, level: 10, hp: 1000 }],
    defenderSnapshot: [heroes], pvp: { defenderUid: 2 }, pvpCombat: true,
  }, null);
  const advance = report.defend_advance.split(';').filter(Boolean);
  const typeAdvance = report.defend_hero_type_advance.split(',').filter(Boolean);
  assert.equal(advance.length, 4, '守方进阶必须包含四个槽位');
  assert(advance.every(s => s.split(',').length === 6));
  assert.equal(typeAdvance.length, 4, '守方兵种进阶必须包含四个槽位');
  for (const key of ['attack_all_hero_info', 'defend_all_hero_info']) {
    const slots = report[key].split(';').filter(Boolean);
    const expected = key === 'attack_all_hero_info' || count === 0 ? 4 : 3;
    assert.equal(slots.length, expected, key + ' 位置数量错误');
    assert(slots.every(s => s.split(',').length === 5));
    if (expected === 4) assert.equal(slots[3], '0,0,0,0,0');
  }
}
// 城池无驻军时仍可能有防守方战报记录，旧档中的敌方阵容为空。
const emptyCity = world.battleReportOf({
  id: 2, time: 1, wid: 5150816, level: 1, win: true, defenderView: true,
  heroSnapshot: [{ id: 1, heroId: 100741, level: 10, hp: 1000 }],
  attackerSnapshot: [{ id: 1, heroId: 100741, level: 10, hp: 1000 }],
  defenderSnapshot: [], pvp: { city: true, defenderUid: 2 }, pvpCombat: false,
  enemy: { heroes: [], lineups: [] },
}, null);
assert.equal(emptyCity.defend_base_heroid, 0);
assert.deepEqual(emptyCity.defend_all_hero_info.split(';').filter(Boolean),
  Array(4).fill('0,0,0,0,0'));
assert.deepEqual(emptyCity.defend_advance.split(';').filter(Boolean),
  Array(4).fill('0,0,0,0,0,0'));
assert.deepEqual(emptyCity.defend_hero_type_advance.split(',').filter(Boolean),
  Array(4).fill('0'));
console.log('PASS 战报正常阵容与空守军兜底格式');
