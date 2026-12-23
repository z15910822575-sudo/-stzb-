'use strict';
/**
 * 城池守军（方案B：原服三层模型）单测
 *  - 洛阳 10 级国都：城防队 12000 + 城区守军 90000×2 = 192000，3 波
 *  - 各级城池守军按配置映射
 *  - 城池守军阵容可被战斗引擎消化
 *  - 普通地块守军不受影响（隔离性）
 *  - 确定性（同 wid 两次结果一致）
 */
const assert = require('assert/strict');
const W = require('../lib/world');
const GC = require('../lib/game-config');
const battle = require('../lib/battle');

let pass = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ok  ' + name); }
  catch (e) { console.error('  FAIL ' + name + ': ' + e.message); process.exitCode = 1; }
}

// 洛阳城池档案（与 mapCities 中一致）
const LUOYANG = 5010501;

console.log('== 城池守军模型 ==');
t('洛阳 cityLevel=10', () => {
  const city = W.mapCities().find((c) => Number(c.wid) === LUOYANG);
  assert.ok(city, '洛阳应在 mapCities 中');
  assert.equal(GC.cityLevel(city), 10);
});

t('洛阳守军：城防12000 + 城区90000×2 = 192000，3 波', () => {
  const e = W.defenderOf(LUOYANG, 1);
  assert.equal(e.isCity, true);
  assert.equal(e.cityName, '洛阳');
  assert.equal(e.level, 10, '战报等级应取城池等级10，而非地块等级1');
  assert.deepEqual(e.waves, [12000, 90000, 90000]);
  assert.equal(e.soldiers, 192000);
  assert.equal(e.maxWave, 90000);
  assert.equal(e.lineups.length, 3);
});

t('城池守军阵容按土地模板生成且可被战斗引擎消化', () => {
  const e = W.defenderOf(LUOYANG, 1);
  for (const lineup of e.lineups) {
    assert.ok(lineup.heroes.length >= 1, '每波至少 1 名武将');
    const side = battle.sideStats(lineup.heroes, 0, 100);
    assert.ok(side.troops > 0, '阵容兵力应>0');
    for (const h of lineup.heroes) assert.ok(h.heroId > 0 && h.level >= 1 && h.skills);
  }
  // 第一波城防队兵力 = 12000
  assert.equal(battle.sideStats(e.lineups[0].heroes, 0, 100).troops, 12000);
  // 第二波城区守军 = 90000
  assert.equal(battle.sideStats(e.lineups[1].heroes, 0, 100).troops, 90000);
});

t('各级城池守军按配置映射（城防队 + 单队×2）', () => {
  const cases = [
    { lv: 10, guard: 12000, troop: 90000, total: 192000 },
    { lv: 9, guard: 9000, troop: 75000, total: 159000 },
    { lv: 7, guard: 6000, troop: 45000, total: 96000 },
    { lv: 6, guard: 4500, troop: 37500, total: 79500 },
    { lv: 5, guard: 3000, troop: 30000, total: 63000 },
  ];
  for (const c of cases) {
    const r = GC.cityBattleWaves({ param: 10000 + c.lv, durability_max: 0 });
    assert.equal(r.level, c.lv, `lv${c.lv} 城池等级`);
    assert.deepEqual(r.waves, [c.guard, c.troop, c.troop], `lv${c.lv} 波次`);
    assert.equal(r.soldiers, c.total, `lv${c.lv} 总兵力`);
  }
});

t('普通地块守军不受影响（隔离性）', () => {
  const e = W.defenderOf(6290185, 7); // 7 级地，非城池
  assert.equal(e.isCity, undefined);
  assert.equal(e.level, 7);
  assert.deepEqual(e.waves, [25200, 25200]);
  assert.equal(e.soldiers, 50400);
});

t('城池守军确定性（同 wid 两次一致）', () => {
  const a = W.defenderOf(LUOYANG, 1);
  const b = W.defenderOf(LUOYANG, 1);
  assert.deepEqual(a.waves, b.waves);
  assert.deepEqual(a.armyIds, b.armyIds);
  assert.deepEqual(a.heroes, b.heroes);
});

t('城池守军远强于旧 1 级野地守军（回归铁证）', () => {
  const city = W.defenderOf(LUOYANG, 1);
  const oldWild = W.defenderOf(LUOYANG + 20000, 1); // 任意非城池 1 级地
  assert.equal(city.soldiers, 192000);
  assert.ok(city.soldiers >= oldWild.soldiers * 100, '城池守军应远大于 1 级野地');
});

console.log(`\n通过 ${pass} 项` + (process.exitCode ? '，存在失败' : '，全部成功'));
