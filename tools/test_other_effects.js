/* other 类战法效果单测：544 连击 / 551 反击 / 702·752 预备控制 / 131 发动率
 * 全部使用线上真实挂载的战法 id（200019 / 200084 / 200220 / 200648 / 200031 / 200955）
 */
const assert = require('assert');
const B = require('../lib/battle');
const TABLE = require('../data/skill_table.json');

console.log('== other 类战法效果 ==');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + ' → ' + e.message); }
}

const origRandom = Math.random;
const allTrigger = () => { Math.random = () => 0; };
function seq(values) {
  let i = 0;
  Math.random = () => values[Math.min(i++, values.length - 1)];
}
function hero(skillId) {
  // heroId 固定、id=0 表示无战法，避免空 skills 触发散列 fallback
  return { id: skillId || 1, heroId: 100, level: 10, pos: 'front', hp: 3000,
           skills: [{ id: skillId || 0 }] };
}
function side(skillId) { return B.sideStats([hero(skillId)], 0, 100); }
function sideWith(...ids) {
  return B.sideStats(ids.map((id, i) => Object.assign(hero(id), { id: i + 1 })), 0, 100);
}

try {
  t('544 连击（红颜铁骑 200019）：每回合两次普攻', () => {
    allTrigger();
    const r = B.simulate(side(200019), side(0), { maxRounds: 1 });
    assert.strictEqual(r.roundsLog[0].hitsA.length, 2,
      '出手数=' + r.roundsLog[0].hitsA.length);
    const base = B.simulate(side(0), side(0), { maxRounds: 1 });
    assert.strictEqual(base.roundsLog[0].hitsA.length, 1);
  });

  t('551 反击（战伤无畏 200084）：受普攻瞬间反打来源', () => {
    allTrigger();
    const r = B.simulate(side(0), side(200084), { maxRounds: 1 });
    const counters = r.roundsLog[0].hitsA.filter((h) => h.counter);
    assert.strictEqual(counters.length, 1, '反击数=' + counters.length);
    assert.ok(counters[0].dmg > 0, '反击伤害=' + counters[0].dmg);
  });

  t('反击不递归：反击记录不会再触发对方反击', () => {
    allTrigger();
    const r = B.simulate(side(200084), side(200084), { maxRounds: 1 });
    const cs = r.roundsLog[0].hitsA.filter((h) => h.counter).length
             + r.roundsLog[0].hitsB.filter((h) => h.counter).length;
    assert.ok(cs <= 2, '反击总数=' + cs);
  });

  t('752 预备怯战（白衣渡江 200648）：施加当回合就禁普攻', () => {
    allTrigger();
    const r = B.simulate(side(200648), side(200023), { maxRounds: 1 });
    assert.ok(TABLE[200648].effects.some((e) => e.eid === 752), '配置含 752');
    assert.strictEqual(r.roundsLog[0].hitsB.length, 0,
      '敌方首回合出手=' + r.roundsLog[0].hitsB.length);
  });

  t('普通 552 怯战（钝兵挫锐 200658）：延后一回合才生效', () => {
    allTrigger();
    const r = B.simulate(side(200658), side(200023), { maxRounds: 2 });
    assert.ok(r.roundsLog[0].hitsB.length > 0, '首回合仍出手');
    assert.strictEqual(r.roundsLog[1].hitsB.length, 0,
      '次回合出手=' + r.roundsLog[1].hitsB.length);
  });

  t('702 预备犹豫（反计之策 200220）：映射为 noActive', () => {
    allTrigger();
    const r = B.rollSkills(side(200220), 1);
    assert.ok(TABLE[200220].effects.some((e) => e.eid === 702), '配置含 702');
    assert.ok(r.controlKinds.has('noActive'), 'controlKinds=' + [...r.controlKinds]);
    assert.ok(r.instantKinds.has('noActive'), 'instantKinds=' + [...r.instantKinds]);
  });

  t('131 发动率提高（动如雷震 200955）：己方 0.4 概率战法在低随机数下发动', () => {
    // 131 是「使我军群体」效果，必须和受益战法放在同一方。
    // 调用顺序：131 预扫描 → 200955 自身 → 200029
    seq([0, 0, 0.5]);
    const boosted = B.simulate(sideWith(200955, 200029), side(0), { maxRounds: 1 });
    assert.ok(boosted.roundsLog[0].skA.includes('强势'),
      '加成后发动=' + boosted.roundsLog[0].skA);
    // 基准：不带 200955，200029 概率 0.4，随机数 0.5 → 不发动
    seq([0.5]);
    const base = B.simulate(sideWith(0, 200029), side(0), { maxRounds: 1 });
    assert.strictEqual(base.roundsLog[0].skA.length, 0,
      '基准发动=' + base.roundsLog[0].skA);
  });

  t('98/99 兵种相克：确认线上战法 0 次挂载且 counterMul 已覆盖', () => {
    const chars = require('../data/characters.json');
    let n = 0;
    for (const c of Object.values(chars)) for (const h of c.heroes || []) {
      for (const s of h.skills || []) if ([590001, 290001].includes(s.id || s)) n++;
    }
    assert.strictEqual(n, 0, '挂载数=' + n);
    assert.ok(Math.abs(B.counterMul(['步'], ['弓']) - 1) > 0.01,
      '克制系数=' + B.counterMul(['步'], ['弓']));
  });
} finally {
  Math.random = origRandom;
}

console.log(`结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
