/* 战法效果层单测：伤害加成 / debuff / 控制细分 / 免疫
 * 用真实战法 id（来自 data/skill_table.json），不造假的 effects。
 */
const assert = require('assert');
const B = require('../lib/battle');
const TABLE = require('../data/skill_table.json');

console.log('== 战法效果层 ==');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + ' → ' + e.message); }
}

// 固定随机数：所有战法必定发动，目标选择也确定
const origRandom = Math.random;
Math.random = () => 0;

function hero(skillId, pos = 'front', hp = 3000) {
  // heroId 固定 → 两边基础属性一致；id=0 是客户端「无战法」，避免空数组触发散列 fallback
  return {
    id: skillId || 1, heroId: 100, level: 10,
    pos, hp, skills: [{ id: skillId || 0 }],
  };
}
function side(skillId) { return B.sideStats([hero(skillId)], 0, 100); }

try {
  t('战法数据表已接入：6553 条，不是常量表里的 5 条', () => {
    assert.ok(Object.keys(TABLE).length > 6000, '表条数');
    assert.ok(B.skillById(200012).effects.length > 0, '辕门射戟有真实 effects');
  });

  t('控制 eid 细分映射正确（原服 eid）', () => {
    assert.strictEqual(B.CONTROL_OF[501], 'full');
    assert.strictEqual(B.CONTROL_OF[901], 'full');
    assert.strictEqual(B.CONTROL_OF[502], 'noActive');
    assert.strictEqual(B.CONTROL_OF[902], 'noActive');
    assert.strictEqual(B.CONTROL_OF[552], 'noAttack');
    assert.strictEqual(B.CONTROL_OF[952], 'noAttack');
  });

  t('rollSkills 算出伤害加成：辕门射戟两条 301 → dmgBonus > 0', () => {
    const s = side(200012);
    const r = B.rollSkills(s, 1);
    assert.ok(r.dmgBonus > 0, 'dmgBonus=' + r.dmgBonus);
    assert.ok(r.dmgBonus <= 2, '未超上限');
  });

  t('★ 伤害加成真的进入结算：带伤害战法的一方打出更多伤害', () => {
    const withSkill = B.simulate(side(200012), side(0), { maxRounds: 1 });
    const noSkill = B.simulate(side(0), side(0), { maxRounds: 1 });
    assert.ok(withSkill.bLoss > noSkill.bLoss * 1.5,
      `战法 ${withSkill.bLoss} vs 无战法 ${noSkill.bLoss}`);
  });

  t('rollSkills 汇总 debuff：魏武之世 201-204 → 攻防谋速全降', () => {
    const r = B.rollSkills(side(200023), 1);
    for (const k of ['atk', 'def', 'int', 'spd']) {
      assert.ok(r.debuff[k] < 0, k + '=' + r.debuff[k]);
    }
  });

  t('debuff 进入结算：魏武之世降防后敌方掉血更多', () => {
    const withDeb = B.simulate(side(200023), side(0), { maxRounds: 1 });
    const base = B.simulate(side(0), side(0), { maxRounds: 1 });
    assert.ok(withDeb.bLoss > base.bLoss, `降防 ${withDeb.bLoss} vs 基准 ${base.bLoss}`);
  });

  t('强势 502 犹豫 → noActive；玄武洰流 552 怯战 → noAttack', () => {
    const a = B.rollSkills(side(200029), 1);
    const b = B.rollSkills(side(200031), 1);
    assert.ok(a.controlKinds.has('noActive'), '强势 noActive');
    assert.ok(b.controlKinds.has('noAttack'), '玄武洰流 noAttack');
  });

  t('犹豫让对方下一回合不能发动主动战法', () => {
    const A = side(200029);
    const Bside = side(200023);   // active prob=1，无 noActive 时必发动
    const r = B.simulate(A, Bside, { maxRounds: 2 });
    assert.ok(r.roundsLog.length >= 2, '打满两回合');
    // 第 2 回合 B 的战法被 502 压制，triggered 应为空
    assert.strictEqual(r.roundsLog[1].skB.length, 0,
      '第2回合 skB=' + JSON.stringify(r.roundsLog[1].skB));
  });

  t('594 免疫怯战：被动战法也被 preparePhase 收集', () => {
    const s = side(200025);
    const mods = B.preparePhase(s);
    assert.ok(mods.immune.some((x) => String(x).includes('怯战')),
      'immune=' + JSON.stringify(mods.immune));
    B.applyMods(s, mods);
    assert.ok(B.isImmuneTo(s, '怯战'), 'isImmuneTo');
  });

  t('免疫怯战挡住 552：带免疫的一方第 2 回合仍能出手', () => {
    const A = side(200031);         // 552 怯战
    const Bside = side(200025);     // 594 免疫怯战
    const r = B.simulate(A, Bside, { maxRounds: 2 });
    assert.ok(r.roundsLog[1].hitsB.length > 0,
      '第2回合 B 出手数=' + r.roundsLog[1].hitsB.length);
  });

  t('未免疫方被 552 怯战：第 2 回合不能普攻', () => {
    const A = side(200031);
    const Bside = side(0);
    const r = B.simulate(A, Bside, { maxRounds: 2 });
    assert.ok(r.roundsLog[1].hitsB.length === 0,
      '第2回合 B 出手数=' + r.roundsLog[1].hitsB.length);
  });
} finally {
  Math.random = origRandom;
}

console.log(`结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
