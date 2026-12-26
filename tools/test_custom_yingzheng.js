'use strict';
const assert = require('assert/strict');
const { config, createYingzheng, Trial } = require('../lib/custom-hero-trial');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log('PASS ' + name); }
function hero(id, pos = 'front') {
  return { id, name: id, pos, troops: 10000, maxTroops: 10000,
    wounded: 0, atk: 100, def: 100, spd: 50, range: 5, skills: [] };
}
function setup() { return new Trial([hero('ally'), createYingzheng(), hero('base', 'base')],
  [hero('enemy'), hero('enemy2', 'middle'), hero('enemy3', 'base')], { random: () => 0 }); }
test('群、五星、3.5统率，速度明显低于其他属性', () => {
  const y = createYingzheng();
  assert.equal(config.faction, '群'); assert.equal(config.stars, 5); assert.equal(config.cost, 3.5);
  assert.ok(y.spd < y.atk / 3); assert.ok(y.def > y.int && y.int > y.atk);
});
test('主动/追击最低35%，其他保底取最大、不相加；控制不被保底解除', () => {
  const t = setup(), h = t.sides[0][0];
  h.probMultiplier = 0;
  for (const type of ['active', 'pursuit']) assert.equal(t.probability(0, h, { type, prob: 0.1 }), 0.35);
  h.probabilityFloor = 0.4;
  assert.equal(t.probability(0, h, { type: 'active', prob: 0.1 }), 0.4);
  h.control = { hesitant: true, disarmed: true };
  assert.equal(t.canUse(0, h, 'active'), false); assert.equal(t.canUse(0, h, 'pursuit'), false);
});
test('每名友军各一次首次伤害减30%，第二次不减', () => {
  const t = setup(), enemy = t.sides[1][0];
  for (const h of t.sides[0]) {
    assert.equal(t.damage(1, enemy, h, 100, 'normal'), 70);
    assert.equal(t.damage(1, enemy, h, 100, 'normal'), 100);
  }
});
test('只计成功主动/追击，回合末叠层，六层封顶', () => {
  const t = setup(); t.round = 1;
  for (const type of ['command', 'passive', 'normal']) t.recordSuccess(1, type);
  t.endRound(); assert.equal(t.auras[0].stacks, 0);
  for (let i = 0; i < 3; i++) t.recordSuccess(1, 'active');
  assert.equal(t.auras[0].stacks, 0);
  t.endRound(); assert.equal(t.auras[0].stacks, 3);
  for (let i = 0; i < 9; i++) t.recordSuccess(1, 'pursuit');
  t.endRound(); assert.equal(t.auras[0].stacks, 6);
  t.endRound(); assert.equal(t.events.filter(e => e.type === '帝诏').length, 1);
});
test('失败和控制阻止的战法不叠层；多段只算一次发动', () => {
  const t = setup(), h = t.sides[1][0];
  t.random = () => 0.9;
  assert.equal(t.useSkill(1, h, { name: '失败', type: 'active', prob: 0.1 }), false);
  t.random = () => 0;
  t.useSkill(1, h, { name: '三段', type: 'active', prob: 1, hits: 3, rate: 0.01 });
  t.endRound(); assert.equal(t.auras[0].stacks, 1);
});
test('六层压主动/追击42%，不压普攻；友军所有伤害增30%', () => {
  const t = setup(); t.auras[0].stacks = 6;
  t.auras[0].firstHits = new Set(t.sides[0].map(h => h.id));
  assert.equal(t.damage(1, t.sides[1][0], t.sides[0][0], 1000, 'active'), 580);
  assert.equal(t.damage(1, t.sides[1][0], t.sides[0][0], 1000, 'normal'), 1000);
  assert.equal(t.damage(0, t.sides[0][0], t.sides[1][0], 1000, 'normal'), 1300);
});
test('帝诏减半非指挥概率；双方都有保底时最终不低于35%', () => {
  const t = setup(); t.auras[0].edict = true;
  const h = t.sides[1][0];
  assert.equal(t.probability(1, h, { type: 'active', prob: 0.4 }), 0.2);
  assert.equal(t.probability(1, h, { type: 'passive', prob: 0.8 }), 0.4);
  assert.equal(t.probability(1, h, { type: 'command', prob: 1 }), 1);
  t.auras[1].established = true;
  assert.equal(t.probability(1, h, { type: 'active', prob: 0.4 }), 0.35);
});
test('秦律相对穿透30%减伤，恢复衰减亦可穿透，但不穿禁疗', () => {
  const t = setup(); t.auras[0].edict = true;
  t.sides[1][0].damageReduction = 0.5;
  assert.equal(t.damage(0, t.sides[0][0], t.sides[1][0], 1000, 'active'), 650);
  const h = t.sides[0][0]; h.troops = 5000; h.wounded = 5000; h.healReduction = 0.5;
  assert.equal(t.heal(0, h, 1000), 650);
  h.noHeal = true; assert.equal(t.heal(0, h, 1000), 0);
});
test('洞察只给嬴政；指挥不受控制；阵亡立刻撤掉动态效果', () => {
  const t = setup(), y = t.auras[0].owner;
  y.control = { confused: true, disarmed: true };
  assert.equal(t.canUse(0, y, 'command'), true);
  t.auras[0].stacks = 6; t.auras[0].edict = true;
  assert.equal(t.insight(0, y), true); assert.equal(t.insight(0, t.sides[0][0]), false);
  assert.equal(t.canUse(0, y, 'normal'), true);
  t.damage(1, t.sides[1][0], y, 1000000, 'normal');
  assert.equal(t.auras[0].stacks, 0); assert.equal(t.auras[0].edict, false);
  assert.equal(t.insight(0, y), false);
  assert.equal(t.probability(1, t.sides[1][0], { type: 'active', prob: 0.4 }), 0.4);
});
test('阵亡后不复叠；死亡来源不跨战斗，未携带嬴政无增益', () => {
  const t = setup(); t.auras[0].owner.troops = 0;
  t.recordSuccess(1, 'active'); t.endRound(); assert.equal(t.auras[0].stacks, 0);
  const next = setup(); assert.equal(next.auras[0].stacks, 0); assert.equal(next.auras[0].edict, false);
  const plain = new Trial([hero('a', 'base')], [hero('b', 'base')]);
  assert.equal(plain.damage(0, plain.sides[0][0], plain.sides[1][0], 100, 'normal'), 100);
});
test('完整八回合实际发动、叠层和帝诏事件可追溯', () => {
  const t = setup();
  for (const h of t.sides[1]) h.skills = [{ name: '训练主动', type: 'active', prob: 1, rate: 0.01 },
    { name: '训练追击', type: 'pursuit', prob: 1, rate: 0.01 }];
  const result = t.run();
  assert.equal(result.rounds, 8); assert.equal(result.auras[0].stacks, 6);
  assert.equal(result.events.find(e => e.type === '帝诏').round, 1);
});

test('战法等级成长：1级保持原值，10级发动保底44%、首伤减48%、六层减伤69%/增伤57%、穿透48%', () => {
  const setupLv = lv => {
    const y = createYingzheng(); y.skillLevel = lv;
    return new Trial([hero('ally'), y, hero('base', 'base')],
      [hero('enemy'), hero('enemy2', 'middle'), hero('enemy3', 'base')], { random: () => 0 });
  };
  const t10 = setupLv(10);
  const h = t10.sides[0][0];
  h.probMultiplier = 0;
  assert.ok(Math.abs(t10.probability(0, h, { type: 'active', prob: 0.1 }) - 0.44) < 1e-9);
  assert.ok(Math.abs(t10.probability(0, h, { type: 'pursuit', prob: 0.1 }) - 0.44) < 1e-9);

  const first = setupLv(10);
  const attacker = first.sides[1][0];
  assert.equal(first.damage(1, first.sides[1][0], first.sides[0][0], 100, 'normal'), 52);
  assert.equal(first.damage(1, first.sides[1][0], first.sides[0][0], 100, 'normal'), 100);
  first.sides[1][0].troops = 10000;

  const stacks = setupLv(10); stacks.auras[0].stacks = 6;
  stacks.auras[0].firstHits = new Set(stacks.sides[0].map(x => x.id));
  assert.ok(Math.abs(stacks.damage(1, stacks.sides[1][0], stacks.sides[0][0], 1000, 'active') - 310) <= 1);
  assert.ok(Math.abs(stacks.damage(0, stacks.sides[0][0], stacks.sides[1][0], 1000, 'normal') - 1570) <= 1);

  const pierce = setupLv(10); pierce.auras[0].edict = true;
  const target = pierce.sides[1][0]; target.damageReduction = 0.5;
  assert.ok(Math.abs(pierce.damage(0, pierce.sides[0][0], target, 1000, 'active') - 740) <= 1);
  const ally = pierce.sides[0][0]; ally.troops = 5000; ally.wounded = 5000; ally.healReduction = 0.5;
  assert.ok(Math.abs(pierce.heal(0, ally, 1000) - 740) <= 1);
});

console.log(`RESULT ${passed} passed`);
