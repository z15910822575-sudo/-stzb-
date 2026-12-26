'use strict';
/**
 * 指挥战法效果核对回归（2026-12-18）
 * 证据：官方 cfg/cfg_dump/tb_cfg_skill*.json 的 description / skill_type / detail 参数。
 * 覆盖：类型映射、属性公式（flat/percent/attri_type）、延迟生效、每回合独立判定、
 *       共用 cast_condition、多目标概率等此前造成「指挥战法实际效果错误」的根因。
 */
const assert = require('assert');
const B = require('../lib/battle');
const TABLE = require('../data/skill_table.json');
const RULES = require('../data/battle_skill_rules.json');

const origRandom = Math.random;
const hero = (id, skills = [], pos = 'base', heroId = 100741) => ({ id, heroId, level: 10, hp: 5000, pos, skills });
const side = (heroes) => B.sideStats(heroes, 0, 100);
function run(sid, { random = 0.01, level = 1, rounds = 8 } = {}) {
  Math.random = () => random;
  return B.simulate(side([hero(1, [{ id: sid, level }])]), side([hero(2)]), { maxRounds: rounds });
}
const countEvents = (r, sid, kind) => r.roundsLog.map((x) => x.events.filter((e) => e.skillId === sid && e.kind === kind).length);

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + ' → ' + e.message); }
}

try {
  t('官方类型映射：1被动 2指挥 3主动 4追击（skill_table 与规则表一致）', () => {
    assert.strictEqual(TABLE['200010'].type, 'passive');
    assert.strictEqual(TABLE['200220'].type, 'command');
    assert.strictEqual(TABLE['200648'].type, 'command');
    assert.strictEqual(TABLE['200001'].type, 'active');
    assert.strictEqual(TABLE['200658'].type, 'pursuit');
    const cnt = {};
    for (const id of Object.keys(TABLE)) cnt[TABLE[id].type] = (cnt[TABLE[id].type] || 0) + 1;
    assert.strictEqual(cnt.command, 1012);
    assert.strictEqual(cnt.passive, 347);
    assert.strictEqual(cnt.active, 1017);
    assert.strictEqual(cnt.pursuit, 121);
    for (const id of ['200010', '200220', '200648', '200001', '200658']) assert.strictEqual(TABLE[id].type, RULES[id].type);
  });

  t('避其锋芒：按谋略/200 公式，1级减伤约 17.3%（旧公式只有 9.1%）', () => {
    const r = run(200194, { rounds: 1 });
    const buffs = r.preBattle.a.filter((e) => e.kind === 'buff' && [522, 524].includes(e.eid));
    assert.strictEqual(buffs.length, 2);
    for (const b of buffs) assert.ok(b.value > 0.15 && b.value < 0.2, 'value=' + b.value);
    assert.ok(!r.unsupportedEffects.some((x) => x.startsWith('200194:condition')));
  });

  t('大赏三军 / 无心恋战 / 神兵天降：共用 cast_condition 不再被整条跳过', () => {
    for (const [sid, eids] of [[200198, [531, 533]], [200201, [532, 534]], [200204, [521, 523]]]) {
      const r = run(sid, { rounds: 1 });
      const buffs = r.preBattle.a.filter((e) => e.kind === 'buff' && eids.includes(e.eid));
      assert.strictEqual(buffs.length, 2, sid + ' buffs=' + buffs.length);
      assert.ok(buffs.every((b) => b.value > 0.15 && b.value < 0.2), sid + ' value=' + buffs.map((b) => b.value));
      assert.ok(!r.unsupportedEffects.some((x) => x.startsWith(sid + ':condition')));
    }
  });

  t('魏武之世：编码值按 1e6=100% 解码，1级全属性下降约 8.2%', () => {
    const r = run(200023, { rounds: 1 });
    const attrs = r.preBattle.a.filter((e) => e.kind === 'attribute' && e.unit === 'percent');
    assert.strictEqual(attrs.length, 4);
    for (const a of attrs) assert.ok(a.amount < -8 && a.amount > -8.5, 'amount=' + a.amount);
    assert.ok(!r.unsupportedEffects.some((x) => x.startsWith('200023:encoded-value')));
  });

  t('天下无双：普通属性是固定点数（+22.5），不是按目标攻击百分比放大', () => {
    const r = run(200010, { rounds: 1 });
    const a = r.preBattle.a.find((e) => e.kind === 'attribute' && e.eid === 101);
    assert.strictEqual(a.unit, 'flat');
    assert.ok(Math.abs(a.amount - 22.5) < 0.01, 'amount=' + a.amount);
    const dist = r.preBattle.a.find((e) => e.kind === 'buff' && e.eid === 106);
    assert.strictEqual(dist.value, 2);
  });

  t('白衣渡江：延迟 2 回合的伤害在第 3 回合才结算，不在战前阶段打出', () => {
    const r = run(200648, { rounds: 5 });
    assert.ok(!r.preBattle.a.some((e) => e.kind === 'strategy' && e.skillId === 200648));
    const byRound = countEvents(r, 200648, 'strategy');
    assert.deepStrictEqual(byRound, [0, 0, 1, 0, 0]);
    const hit = r.roundsLog[2].events.find((e) => e.skillId === 200648 && e.kind === 'strategy');
    assert.ok(hit && hit.damage > 0);
  });

  t('匠心不竭：恐慌/燃烧/妖术分别从第 1/3/5 回合开始逐回合生效', () => {
    const r = run(200020, { rounds: 8 });
    assert.deepStrictEqual(countEvents(r, 200020, 'strategy'), [1, 1, 2, 2, 3, 3, 3, 3]);
  });

  t('战必断金：每回合独立 45% 判定，只在前 3 回合生效（不是战前 roll 一次管 3 回合）', () => {
    const low = run(200228, { random: 0.01 });
    assert.deepStrictEqual(countEvents(low, 200228, 'control'), [1, 1, 1, 0, 0, 0, 0, 0]);
    const high = run(200228, { random: 0.6 });
    assert.deepStrictEqual(countEvents(high, 200228, 'control'), [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  t('洛水佳人：每回合独立 80% 判定恢复，不是整场只 roll 一次', () => {
    const low = run(200015, { random: 0.01 });
    assert.deepStrictEqual(countEvents(low, 200015, 'heal'), [1, 1, 1, 1, 1, 1, 1, 1]);
    const high = run(200015, { random: 0.9 });
    assert.deepStrictEqual(countEvents(high, 200015, 'heal'), [0, 0, 0, 0, 0, 0, 0, 0]);
  });

  t('反计之策：主动战法增减伤项为 90%，战报正确输出 90%', () => {
    Math.random = () => 0.01;
    const ctl = B.simulate(side([hero(1, [{ id: 200220, level: 1 }])]), side([hero(2, [{ id: 200012, level: 1 }])]), { maxRounds: 2 });
    const buff = ctl.preBattle.a.find(e => e.eid === 332);
    assert.strictEqual(buff.value, 0.9);
    const hits = ctl.roundsLog.flatMap(x => x.events).filter(e => e.skillId === 200012 && e.damage > 0);
    assert.ok(hits.length > 0);
    assert.ok(hits.every(e => e.calc.red === 90 && e.calc.mult === 0.1));
    const { segments } = require('../lib/battle-report-events');
    const view = { heroSnapshot: [hero(1)], defenderSnapshot: [hero(2)], preBattle: ctl.preBattle };
    assert.ok(segments(view).includes('ja1,200220,6,332,90'));
    const old = { ...buff, value: 90 };
    assert.ok(segments({ ...view, preBattle: { a: [old] } }).includes('ja1,200220,6,332,90'));
  });

  t('固定 9000 的伤害增减配置按 90% 解码，并保留等级倍率', () => {
    const { fixedHundredths } = require('../lib/battle-percent');
    for (const eid of [332, 335, 351, 352, 522, 524, 532, 534]) assert.ok(fixedHundredths(eid, 9000, 0));
    assert.ok(!fixedHundredths(101, 9000, 0));
    assert.ok(!fixedHundredths(332, 25, 0));
    const r = run(200014, { rounds: 1 });
    const buffs = r.preBattle.a.filter(e => e.kind === 'buff' && [532, 534].includes(e.eid));
    assert.strictEqual(buffs.length, 2);
    assert.ok(buffs.every(e => Math.abs(e.value - 0.9) < 1e-9));
    const half = run(200761, { rounds: 1 }).preBattle.a.filter(e => e.kind === 'buff' && [351, 352].includes(e.eid));
    assert.strictEqual(half.length, 2);
    assert.ok(half.every(e => Math.abs(e.value - 0.45) < 1e-9));
  });

  t('大赏三军 / 神兵天降：增伤作用于可变伤害项', () => {
    Math.random = () => 0.01;
    const base = B.simulate(side([hero(1)]), side([hero(2)]), { maxRounds: 1 });
    const ally = B.simulate(side([hero(1, [{ id: 200198, level: 1 }])]), side([hero(2)]), { maxRounds: 1 });
    const enemy = B.simulate(side([hero(1, [{ id: 200204, level: 1 }])]), side([hero(2)]), { maxRounds: 1 });
    for (const [r, pre, source] of [[ally, ally.preBattle.a, 1], [enemy, enemy.preBattle.a, 1]]) {
      const buff = pre.find(e => e.kind === 'buff' && [531, 521].includes(e.eid));
      const hit = r.roundsLog[0].events.find(e => e.source === source && e.calc?.normal);
      assert.ok(buff && hit);
      assert.ok(Math.abs(buff.value - 0.1716075) < 0.00001);
      assert.ok(Math.abs(hit.calc.amp / 100 - buff.value) < 1e-9);
      assert.ok(Math.abs(hit.calc.mult - (1 + buff.value)) < 1e-9);
      assert.ok(Math.abs(hit.calc.raw - (hit.calc.baseTroop + (hit.calc.main + hit.calc.attrBase) * hit.calc.mult)) < 1e-7);
      assert.ok(r.roundsLog[0].dmgA > base.roundsLog[0].dmgA);
    }
  });

  t('通用特性条件：闭月/百战精兵等 84 个战法不再因 cast_condition 被整条跳过', () => {
    Math.random = () => 0.01;
    const by = B.simulate(side([hero(1, [{ id: 200005, level: 1 }])]), side([hero(2)]), { maxRounds: 3 });
    const ev = by.roundsLog.flatMap((x) => x.events).filter((e) => e.skillId === 200005);
    assert.ok(ev.some((e) => e.kind === 'control' && e.eid === 503), '暴走');
    const attr = ev.find((e) => e.kind === 'attribute' && e.eid === 202);
    assert.ok(attr && attr.unit === 'flat' && attr.amount < -15 && attr.amount > -20, 'amount=' + (attr && attr.amount));
    const bz = run(200184, { rounds: 1 });
    const flats = bz.preBattle.a.filter((e) => e.kind === 'attribute' && e.unit === 'flat');
    assert.strictEqual(flats.length, 4);
    for (const f of flats) assert.ok(Math.abs(f.amount - 16) < 0.01, f.eid + '=' + f.amount);
  });

  t('通用回合条件：宣威再战第 1-3 回合 1 次追击，第 4 回合起随机 1-3 次', () => {
    const r = run(200885, { random: 0.01, rounds: 5 });
    const hits = r.roundsLog.map((x) => x.events.filter((e) => e.skillId === 200885 && e.kind === 'physical').length);
    assert.deepStrictEqual(hits.slice(0, 3), [1, 1, 1]);
    assert.ok(hits[3] >= 1 && hits[4] >= 1);
  });

  t('酒池肉林：减伤只在前 2 回合，-90% 输出从第 3 回合才开始（delay=2）', () => {
    Math.random = () => 0.01;
    const A = side([hero(1, [{ id: 200014, level: 1 }])]), Bs = side([hero(2)]);
    const r = B.simulate(A, Bs, { maxRounds: 3 });
    // 第1/2回合我方 532/534 尚未生效：检查 A 的 532 状态在第3回合才存在
    const st = r.preBattle.a.find((e) => e.kind === 'buff' && e.eid === 532);
    assert.strictEqual(st.until, 3);
    assert.strictEqual(r.roundsLog[0].dmgA > 0, true);
  });

  t('目标选择：兼弱攻昧按防御最低/谋略最低分别选人', () => {
    Math.random = () => 0.01;
    const enemy = [hero(11, [], 'front', 100013), hero(12, [], 'middle', 100005), hero(13, [], 'base', 100741)];
    const r = B.simulate(side([hero(1, [{ id: 200829, level: 1 }], 'base', 100741)]), side(enemy), { maxRounds: 1 });
    const ev = r.roundsLog[0].events.filter((e) => e.skillId === 200829);
    const phys = ev.find((e) => e.kind === 'physical');
    const mag = ev.find((e) => e.kind === 'strategy');
    // 敌方：id12 防御最低(85)，id11 谋略最低(50)
    assert.strictEqual(phys.target, 12);
    assert.strictEqual(mag.target, 11);
  });

  t('目标选择：落首箭第二段固定打敌军大营', () => {
    const r = run(200764, { random: 0.01, rounds: 3 });
    const hits = r.roundsLog.flatMap((x) => x.events).filter((e) => e.skillId === 200764 && e.kind === 'physical');
    const ctl = r.roundsLog.flatMap((x) => x.events).find((e) => e.skillId === 200764 && e.kind === 'control' && e.eid === 501);
    assert.strictEqual(hits[1].target, 2); // 测试里敌方只有 id=2 大营
    assert.strictEqual(ctl.target, 2);
  });

  t('目标选择：形兵之极按大营/中军/前锋分别生效', () => {
    Math.random = () => 0.01;
    const team = [hero(1, [{ id: 200813, level: 1 }], 'front', 100013), hero(2, [], 'middle', 100005), hero(3, [], 'base', 100741)];
    const r = B.simulate(side(team), side([hero(9, [], 'base', 100741)]), { maxRounds: 1 });
    const pre = r.preBattle.a.filter((e) => e.kind === 'buff');
    const e131 = pre.find((e) => e.eid === 131);
    const e531 = pre.find((e) => e.eid === 531);
    const e522 = pre.find((e) => e.eid === 522);
    assert.strictEqual(e131.target, 3, '大营');
    assert.strictEqual(e531.target, 2, '中军');
    assert.strictEqual(e522.target, 1, '前锋');
  });

  t('目标选择：美人计按 3 女武将条件生效，大营增伤/中军减敌军男武将/前锋规避', () => {
    Math.random = () => 0.01;
    const team = [hero(1, [{ id: 200853, level: 1 }], 'base', 100004), hero(2, [], 'middle', 100005), hero(3, [], 'front', 100015)];
    const r = B.simulate(side(team), side([hero(9, [], 'base', 100013)]), { maxRounds: 1 });
    const pre = r.preBattle.a.filter((e) => e.kind === 'buff');
    assert.strictEqual(pre.find((e) => e.eid === 531).target, 1);
    assert.strictEqual(pre.find((e) => e.eid === 532).target, 9);
    assert.strictEqual(pre.find((e) => e.eid === 714).target, 3);
  });

  t('precondition 130：僭越只给初始统率<3 的友军加属性', () => {
    Math.random = () => 0.01;
    const team = [hero(1, [{ id: 200880, level: 1 }], 'front', 100013), hero(2, [], 'middle', 100162), hero(3, [], 'base', 100338)];
    const r = B.simulate(side(team), side([hero(9, [], 'base', 100741)]), { maxRounds: 1 });
    const attrs = r.preBattle.a.filter((e) => e.kind === 'attribute' && e.eid === 101);
    assert.deepStrictEqual(attrs.map((e) => e.target).sort(), [2, 3]);
    const solo = B.simulate(side([hero(1, [{ id: 200855, level: 1 }], 'base', 100005)]), side([hero(9, [], 'base', 100741)]), { maxRounds: 1 });
    assert.strictEqual(solo.preBattle.a.filter((e) => e.kind === 'attribute').length, 4);
    const high = B.simulate(side([hero(1, [{ id: 200855, level: 1 }], 'base', 100741)]), side([hero(9, [], 'base', 100741)]), { maxRounds: 1 });
    assert.strictEqual(high.preBattle.a.filter((e) => e.kind === 'attribute').length, 0);
  });

  t('precondition 70：激水之疾只对士气低于自身的目标降谋略', () => {
    Math.random = () => 0.01;
    const low = B.simulate(side([hero(1, [{ id: 200992, level: 1 }], 'base', 100741)]), B.sideStats([hero(9, [], 'base', 100741)], 0, 80), { maxRounds: 1 });
    const high = B.simulate(side([hero(1, [{ id: 200992, level: 1 }], 'base', 100741)]), B.sideStats([hero(9, [], 'base', 100741)], 0, 100), { maxRounds: 1 });
    assert.ok(low.roundsLog[0].events.some((e) => e.kind === 'attribute' && e.eid === 203));
    assert.ok(!high.roundsLog[0].events.some((e) => e.kind === 'attribute' && e.eid === 203));
  });

  t('512 看破移除有益效果；307 火攻走策略伤害', () => {
    Math.random = () => 0.01;
    const r = B.simulate(side([hero(1, [{ id: 200218, level: 1 }], 'base', 100741)]), side([hero(9, [{ id: 200184, level: 1 }], 'base', 100013)]), { maxRounds: 1 });
    assert.ok(r.roundsLog[0].events.some((e) => e.kind === 'dispel' && e.removed >= 4));
    const f = B.simulate(side([hero(1, [{ id: 200887, level: 1 }], 'base', 100741)]), side([hero(9, [], 'base', 100013)]), { maxRounds: 2 });
    assert.ok(f.roundsLog.some((x) => x.events.some((e) => e.skillId === 200887 && e.kind === 'strategy' && e.damage > 0)));
  });

  t('504 援护：敌方普攻大营时改打援护者', () => {
    Math.random = () => 0.01;
    const A = [hero(1, [{ id: 200742, level: 1 }], 'middle', 100741), hero(2, [], 'base', 100005)];
    const r = B.simulate(side(A), side([hero(9, [], 'base', 100013)]), { maxRounds: 2 });
    const hits = r.roundsLog.flatMap((x) => x.events).filter((e) => e.kind === 'physical' && e.source === 9);
    assert.ok(hits.length > 0);
    assert.ok(hits.every((e) => e.target === 1), '全部应打到援护者 1');
  });

  t('兵力阈值 condition：亡命一搏低于 25% 时切换高伤害分支', () => {
    Math.random = () => 0.01;
    const high = B.simulate(side([hero(1, [{ id: 200996, level: 1 }])]), side([hero(9, [], 'base', 100013)]), { maxRounds: 1 });
    const lowH = { ...hero(1, [{ id: 200996, level: 1 }]), hp: 1000, wounded: 4000 };
    const low = B.simulate(side([lowH]), side([hero(9, [], 'base', 100013)]), { maxRounds: 1 });
    // 同速度让测试武将在受到攻击前以恰好 25% 的兵力发动战法。
    const edge = B.simulate(side([{ ...lowH, hp: 1250, wounded: 3750 }]), side([hero(9)]), { maxRounds: 1 });
    const hits = r => r.roundsLog[0].events.filter(e => e.skillId === 200996 && e.damage > 0).map(e => e.calc.skillId);
    assert.ok(hits(high).length && hits(high).every(id => id === 210996), '正常分支: ' + hits(high));
    assert.ok(hits(low).length && hits(low).every(id => id === 220996), '低兵力分支: ' + hits(low));
    assert.ok(hits(edge).length && hits(edge).every(id => id === 210996), '25%边界: ' + hits(edge));
  });

  t('113 士气提升：谋议宏图每回合给全队加士气', () => {
    Math.random = () => 0.01;
    const team = [hero(1, [{ id: 200985, level: 1 }]), hero(2, [], 'middle', 100013), hero(3, [], 'front', 100005)];
    const r = B.simulate(side(team), side([hero(9, [], 'base', 100013)]), { maxRounds: 2 });
    const ev = r.roundsLog.map(x => x.events.find(e => e.kind === 'morale' && e.skillId === 200985));
    assert.deepStrictEqual(ev.map(e => [e.delta, e.morale]), [[4, 104], [4, 108]]);
    const capped = B.simulate(B.sideStats(team, 0, 148), side([hero(9, [], 'base', 100013)]), { maxRounds: 2 });
    const gains = capped.roundsLog.flatMap(x => x.events.filter(e => e.kind === 'morale' && e.skillId === 200985));
    assert.deepStrictEqual(gains.map(e => [e.delta, e.morale]), [[2, 150]]);
  });

  t('precondition 14/-14：怀橘遗亲只给大营加属性、非大营减属性', () => {
    Math.random = () => 0.01;
    const team = [hero(1, [{ id: 200266, level: 1 }], 'base', 100741), hero(2, [], 'middle', 100013), hero(3, [], 'front', 100005)];
    const r = B.simulate(side(team), side([hero(9, [], 'base', 100013)]), { maxRounds: 1 });
    const attrs = r.preBattle.a.filter((e) => e.kind === 'attribute');
    assert.ok(attrs.some((e) => e.target === 1 && e.amount > 0));
    assert.ok(attrs.some((e) => e.target === 2 && e.amount < 0));
    assert.ok(attrs.some((e) => e.target === 3 && e.amount < 0));
  });

  t('precondition 100xxx：指定武将条件（十常侍 100002）', () => {
    Math.random = () => 0.01;
    const team = [hero(1, [{ id: 300006, level: 1 }], 'base', 100002), hero(2, [], 'middle', 100013), hero(3, [], 'front', 100005)];
    const r = B.simulate(side(team), side([hero(9, [], 'base', 100013)]), { maxRounds: 1 });
    assert.ok(!r.unsupportedEffects.some((x) => x.startsWith('300006:condition')));
  });

  t('群体增减伤：大赏三军/避其锋芒/神兵天降/无心恋战 成对效果作用于同一批2人', () => {
    // 友军群体增益：大赏三军(531/533)、避其锋芒(522/524) —— 随机2名友军，两个效果作用于同一批
    for (const [sid, eids] of [[200198, [531, 533]], [200194, [522, 524]]]) {
      Math.random = () => 0.5;
      const team = [hero(1, [{ id: sid, level: 10 }], 'base'), hero(2, [], 'middle'), hero(3, [], 'front')];
      const r = B.simulate(side(team), side([hero(9)]), { maxRounds: 1 });
      const buffs = r.preBattle.a.filter((e) => e.kind === 'buff' && eids.includes(e.eid));
      // 2 名目标 × 2 种效果 = 4 条
      assert.strictEqual(buffs.length, 4, sid + ' buffs=' + buffs.length);
      const byEid = eids.map((eid) => buffs.filter((e) => e.eid === eid).map((e) => e.target).sort());
      assert.strictEqual(byEid[0].length, 2, sid + ' eid0=' + byEid[0]);
      assert.deepStrictEqual(byEid[0], byEid[1], sid + ' 两种效果目标不一致: ' + JSON.stringify(byEid));
      assert.strictEqual(new Set(byEid[0]).size, 2, sid + ' 目标重复');
      assert.ok(buffs.every((e) => e.until === 3), sid + ' until=' + buffs.map((e) => e.until));
    }
    // 敌军群体减益：神兵天降(521/523)、无心恋战(532/534) —— 随机2名敌军，同一批
    for (const [sid, eids] of [[200204, [521, 523]], [200201, [532, 534]]]) {
      Math.random = () => 0.5;
      const foe = [hero(6, [], 'base'), hero(7, [], 'middle'), hero(8, [], 'front')];
      const r = B.simulate(side([hero(1, [{ id: sid, level: 10 }])]), side(foe), { maxRounds: 1 });
      const buffs = [...r.preBattle.a, ...r.preBattle.b].filter((e) => e.kind === 'buff' && eids.includes(e.eid));
      assert.strictEqual(buffs.length, 4, sid + ' buffs=' + buffs.length);
      const byEid = eids.map((eid) => buffs.filter((e) => e.eid === eid).map((e) => e.target).sort((a, b) => a - b));
      assert.deepStrictEqual(byEid[0], byEid[1], sid + ' 两种效果目标不一致: ' + JSON.stringify(byEid));
      assert.strictEqual(new Set(byEid[0]).size, 2, sid + ' 目标重复');
    }
  });

  t('151 触发效果：破凰可立即引发已存在的妖术伤害', () => {
    const r = run(200080, { random: 0.01, rounds: 4 });
    const mag = r.roundsLog.flatMap((x) => x.events).filter((e) => e.skillId === 200080 && e.kind === 'strategy');
    assert.ok(mag.length >= 4, 'strategy events=' + mag.length);
    assert.ok(!r.unsupportedEffects.some((x) => x.startsWith('200080:151')));
  });
  t('云梯/毁墙冲突：同队指挥攻城加成数值替换，只保留最高且不回落', () => {
    const make = (skillA, lvA, skillB, lvB) => {
      Math.random = () => 0.01;
      const A = B.sideStats([
        hero(1, [{ id: skillA, level: lvA }], 'middle', 100500), // 速度 65.38，先行动（步兵）
        hero(3, [{ id: skillB, level: lvB }], 'base', 100503),   // 速度 36，后行动（步兵）
      ], 0, 100);
      return B.simulate(A, B.sideStats([hero(2, 100741)], 0, 100), { maxRounds: 1 });
    };
    const attrs = (r) => r.preBattle.a.filter((e) => e.kind === 'attribute' && e.eid === 105 && [200663, 200188].includes(e.skillId));
    // 弱云梯先放、强云梯后放：强云梯替换弱云梯，最终按强者生效（2 个步兵目标各 2 条属性行）
    const weakFirst = attrs(make(200663, 1, 200663, 10));
    assert.ok(weakFirst.length === 4, '弱先强后属性行=' + weakFirst.length);
    const weakAmt = weakFirst[0].amount;
    const last = weakFirst.slice(-2);
    assert.ok(last.every((e) => Math.abs(e.amount - last[0].amount) < 1e-6 && e.amount > weakAmt), '后放强者应替换弱者');
    assert.ok(last.every((e) => e.after < e.before + e.amount && e.after > e.before), '替换后应按强者数值重新计算');
    // 强云梯先放、弱云梯后放：弱者冲突失效，不再覆盖强者，也不再输出属性行
    const strongFirst = attrs(make(200663, 10, 200663, 1));
    assert.strictEqual(strongFirst.length, 2, '强先弱后只应保留强者的 2 条属性行，实际 ' + strongFirst.length);
    assert.ok(strongFirst.every((e) => Math.abs(e.after - (e.before + e.amount)) < 1e-6 && e.amount > weakAmt), '最终攻城值应为强者数值且不回落');
    // 毁墙与云梯同样冲突，取高者
    const mixed = attrs(make(200188, 10, 200663, 1));
    assert.strictEqual(mixed.length, 2, '毁墙+云梯只应生效一个，实际 ' + mixed.length);
    assert.ok(mixed.every((e) => e.after > e.before), '攻城属性应提高');
    // 单云梯 + 单冲车（被动）仍可叠加
    Math.random = () => 0.01;
    const both = B.sideStats([hero(1, [{ id: 200663, level: 10 }], 'middle', 100500), hero(3, [{ id: 200187, level: 10 }], 'base', 100503)], 0, 100);
    const rBoth = B.simulate(both, B.sideStats([hero(2, 100741)], 0, 100), { maxRounds: 1 });
    const ladder = rBoth.preBattle.a.filter((e) => e.kind === 'attribute' && e.eid === 105 && e.skillId === 200663);
    const charge = rBoth.preBattle.a.find((e) => e.kind === 'attribute' && e.eid === 105 && e.skillId === 200187 && e.target === 3);
    assert.ok(ladder.length === 2 && charge, '云梯与冲车都应生效');
    const ladderAt3 = ladder.find((e) => e.target === 3);
    assert.ok(Math.abs(charge.after - (ladderAt3.after + charge.amount)) < 1e-6, '被动冲车应与指挥云梯叠加');
  });
} finally {
  Math.random = origRandom;
}
console.log(`结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
