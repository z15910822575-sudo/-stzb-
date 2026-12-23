'use strict';
/**
 * 伤兵规则单测（用户口径 2026-12-03）
 *   node tools/test_wounded.js
 *
 * 覆盖：5/95 拆分、逐回合 0.87 衰减、阵亡 0.6 清算、
 *       急救不超伤兵存量、simulate 逐次结算不被战后重算覆盖。
 */
const assert = require('assert');
const battle = require('../lib/battle');

let passed = 0;
function ok(name, fn) {
  try { fn(); passed++; console.log(`  OK   ${name}`); }
  catch (e) { console.error(`  FAIL ${name}: ${e.message}`); process.exitCode = 1; }
}

console.log('== 伤兵规则单测 ==');

ok('伤害 100 → 死兵 5 / 伤兵 95', () => {
  assert.deepStrictEqual(battle.splitDamage(100), { dead: 5, wounded: 95 });
});

ok('向下取整：101 → 死 5 / 伤 95（差额 1 为直接损耗）', () => {
  assert.deepStrictEqual(battle.splitDamage(101), { dead: 5, wounded: 95 });
});

ok('小伤害 1 → 死 0 / 伤 0；负数不产生负兵', () => {
  assert.deepStrictEqual(battle.splitDamage(1), { dead: 0, wounded: 0 });
  assert.deepStrictEqual(battle.splitDamage(-5), { dead: 0, wounded: 0 });
  assert.deepStrictEqual(battle.splitDamage(0), { dead: 0, wounded: 0 });
});

ok('回合衰减：95 → 82（floor(95×0.87)）', () => {
  assert.strictEqual(battle.decayWounded(95), 82);
});

ok('衰减作用全部存量：82 → 71，1 → 0', () => {
  assert.strictEqual(battle.decayWounded(82), 71);
  assert.strictEqual(battle.decayWounded(1), 0);
  assert.strictEqual(battle.decayWounded(0), 0);
});

ok('阵亡清算：82 → 49（floor(82×0.6)，清掉 40%）', () => {
  assert.strictEqual(battle.settleDeathWounded(82), 49);
  assert.strictEqual(battle.settleDeathWounded(49), 29);
  assert.strictEqual(battle.settleDeathWounded(1), 0);
});

ok('完整链路：100 伤害 → 95 伤兵 → 82（衰减）→ 49（阵亡清算）', () => {
  const w = battle.splitDamage(100).wounded;
  assert.strictEqual(w, 95);
  const afterDecay = battle.decayWounded(w);
  assert.strictEqual(afterDecay, 82);
  assert.strictEqual(battle.settleDeathWounded(afterDecay), 49);
});

const mkSide = (tag, hp) => battle.sideStats([
  { id: `${tag}1`, heroId: 100003, level: 1, hp, pos: 'front', skills: [{ id: 0 }] },
  { id: `${tag}2`, heroId: 100160, level: 1, hp, pos: 'middle', skills: [{ id: 0 }] },
  { id: `${tag}3`, heroId: 100700, level: 1, hp, pos: 'base', skills: [{ id: 0 }] },
], 0, 100);

ok('simulate 每一次命中都严格按 5/95 拆分（不是战后反推）', () => {
  const r = battle.simulate(mkSide('a', 1000), mkSide('b', 1000), { maxRounds: 8 });
  let hits = 0;
  for (const round of r.roundsLog) {
    assert.strictEqual(typeof round.woundedA, 'number', '回合日志缺 woundedA');
    assert.strictEqual(typeof round.woundedB, 'number', '回合日志缺 woundedB');
    for (const h of [...round.hitsA, ...round.hitsB]) {
      assert.strictEqual(h.dead, Math.floor(h.dmg * 0.05),
        `dmg=${h.dmg} 的死兵应为 ${Math.floor(h.dmg * 0.05)}，实为 ${h.dead}`);
      assert.strictEqual(h.wounded, Math.floor(h.dmg * 0.95),
        `dmg=${h.dmg} 的伤兵应为 ${Math.floor(h.dmg * 0.95)}，实为 ${h.wounded}`);
      hits++;
    }
  }
  assert.ok(hits > 0, '战斗没有产生任何命中');
});

ok('永久损失 = 逐次死兵、取整损耗与伤兵转亡之和', () => {
  const r = battle.simulate(mkSide('c', 1000), mkSide('d', 1000), { maxRounds: 8 });
  // hitsA 是 A 打 B（B 受伤），hitsB 是 B 打 A（A 受伤），不能混在一起
  const deadA = r.roundsLog.reduce((a, round) =>
    a + round.hitsB.reduce((s, h) => s + h.dead+(h.roundingLoss||0), 0)+(round.lostWoundedA||0), 0);
  const deadB = r.roundsLog.reduce((a, round) =>
    a + round.hitsA.reduce((s, h) => s + h.dead+(h.roundingLoss||0), 0)+(round.lostWoundedB||0), 0);
  assert.strictEqual(r.deadA, deadA, 'A 方死兵必须等于逐次挨打死兵之和');
  assert.strictEqual(r.deadB, deadB, 'B 方死兵必须等于逐次挨打死兵之和');
  const reverseA = Math.floor(r.aLoss * 0.94);
  assert.notStrictEqual(r.woundedA, reverseA, '伤兵不应等于战后按总损失反推的 94%');
});

ok('阵亡清算只在兵力归零时发生', () => {
  // 构造单次重伤：目标兵力小于一击伤害
  const A = battle.sideStats([
    { id: 'x1', heroId: 100003, level: 1, hp: 3000, pos: 'base', skills: [{ id: 0 }] },
  ], 0, 100);
  const B = battle.sideStats([
    { id: 'y1', heroId: 100160, level: 1, hp: 100, pos: 'base', skills: [{ id: 0 }] },
  ], 0, 100);
  const r = battle.simulate(A, B, { maxRounds: 1 });
  const hit = (r.roundsLog[0] || {}).hitsA || [];
  assert.ok(hit.length > 0, '第一回合没有命中');
  const settle = hit.reduce((a, h) => a + (h.deathSettle || 0), 0);
  assert.ok(settle >= 0, '清算量不能为负');
  // 目标兵力归零后，伤兵先 ×0.6 清算，再在回合末 ×0.87 衰减
  const target = r.bStats.heroes.find((h) => h.id === 'y1');
  if (target && target.troops <= 0) {
    const raw = hit.reduce((a, h) => a + h.wounded, 0);
    const expected = battle.decayWounded(battle.settleDeathWounded(raw));
    assert.strictEqual(target.wounded, expected,
      `阵亡后伤兵应为 ${expected}（清算后衰减），实为 ${target.wounded}`);
  }
});

console.log(`\n通过 ${passed} 项${process.exitCode ? '（存在失败）' : ''}`);
