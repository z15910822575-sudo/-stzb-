#!/usr/bin/env node
/**
 * 战法等级成长单测（2026-12-08）
 * 硬证据：tb_cfg_skill.probability_init→max、tb_cfg_skill_detail.prob_init_param→max_param
 */
const assert = require('assert');
const B = require('../lib/battle');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓', name); }
  catch (e) { fail++; console.log('  ✗', name, '\n    ', e.message); }
}

function hero(id, level) {
  return { id: 1, heroId: 100, level: 10, pos: 'front', hp: 3000, skills: [{ id, level }] };
}
function side(id, level) { return B.sideStats([hero(id, level)], 0, 100); }
/** 固定随机数返回同一个值，测发动阈值 */
function rollAt(id, level, rnd) {
  const orig = Math.random;
  Math.random = () => rnd;
  try { return B.rollSkills(side(id, level), 1); }
  finally { Math.random = orig; }
}

console.log('== 战法等级成长 ==');

t('发动率成长：200955 动如雷震 1级20% → 10级35%', () => {
  assert.strictEqual(B.skillById(200955, 1).prob, 0.2);
  assert.strictEqual(B.skillById(200955, 10).prob, 0.35);
});

t('发动率成长：200658 钝兵挫锐 1级25% → 10级30%', () => {
  assert.strictEqual(B.skillById(200658, 1).prob, 0.25);
  assert.strictEqual(B.skillById(200658, 10).prob, 0.3);
});

t('发动率中途线性：200955 5级 = 26.67%（分母9）', () => {
  const expected = 0.2 + (0.35 - 0.2) * 4 / 9;
  assert.ok(Math.abs(B.skillById(200955, 5).prob - expected) < 1e-9,
    '实际 ' + B.skillById(200955, 5).prob + ' 期望 ' + expected);
});

t('无成长战法：200012 辕门射戟 1级/10级都是35%', () => {
  assert.strictEqual(B.skillById(200012, 1).prob, 0.35);
  assert.strictEqual(B.skillById(200012, 10).prob, 0.35);
});

t('★ 无成长战法伤害不变：200012 两级 dmgBonus 相同', () => {
  assert.strictEqual(rollAt(200012, 1, 0.2).dmgBonus, rollAt(200012, 10, 0.2).dmgBonus);
});

t('★ 实战发动差异：random=0.25 时 200955 只有10级发动', () => {
  assert.strictEqual(rollAt(200955, 1, 0.25).triggered.length, 0, '1级不应发动');
  assert.strictEqual(rollAt(200955, 10, 0.25).triggered.length, 1, '10级应发动');
});

t('★ level<=1 兜底：0级/负级都按1级处理', () => {
  assert.strictEqual(B.skillById(200955, 0).prob, 0.2);
  assert.strictEqual(B.skillById(200955, -5).prob, 0.2);
});

t('★ 超过满级按10级：11级/99级不突破 probMax', () => {
  assert.strictEqual(B.skillById(200955, 11).prob, 0.35);
  assert.strictEqual(B.skillById(200955, 99).prob, 0.35);
});

t('控制概率成长参数已生成：200046 修罗姬返怯战 50%→75%', () => {
  const g = B.skillById(200046, 1).growth[552];
  assert.ok(g, '缺 eid552 成长参数');
  assert.strictEqual(g.prob, 0.5);
  assert.strictEqual(B.skillById(200046, 10).growth[552].prob, 0.75);
});

t('★ 1级控制保持必定触发（不引入原服概率，避免破坏旧战斗）', () => {
  // 200046 1级 eid552 概率 0.5，但 1级应走旧逻辑（战法发动即控制）
  const r1 = rollAt(200046, 1, 0.01);
  assert.ok(r1.controlKinds.has('noAttack'), '1级应必定施加 noAttack');
});

t('heroStats 透传 skillLevel', () => {
  assert.strictEqual(hero(200955, 7).id, 1);
  const s = B.sideStats([hero(200955, 7)], 0, 100);
  assert.strictEqual(s.heroes[0].skillLevel, 7);
});

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
