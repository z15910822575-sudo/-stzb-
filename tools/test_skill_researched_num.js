#!/usr/bin/env node
/**
 * Tb_user_skill.researched_num 回归测试（2026-12-25）
 * 官方口径：战法图标右下角显示「当前可学习数/可学习总数」；未研究完成(进度<100)只开放 1 次，
 * 研究到 100% 后开放 tb_cfg_skill_research.research_num 次（如 连战=2、疾战=1）。
 * 之前服务端 researched_num 恒为 1，100% 研究的 2 次战法只能显示 1 次。
 */
const assert = require('assert');
const w = require('../lib/world');

const lib = (c) => w.skillLibrary(c);

// 研究满 100% 的 2 次战法：researched_num = 2
let e = lib({ researchedSkills: { '200223': { num: 1, progress: 100 } }, heroes: [] }).get(200223);
assert.strictEqual(e.num, 2, '连战 100% 应为 2 次');
assert.strictEqual(e.progress, 100);

// 未研究满：仍只开放 1 次
e = lib({ researchedSkills: { '200223': { num: 1, progress: 70 } }, heroes: [] }).get(200223);
assert.strictEqual(e.num, 1, '连战 70% 应为 1 次');

// 无研究记录但已有人携带（老存档）：按 100% 处理
e = lib({ researchedSkills: {}, heroes: [{ id: 11, heroId: 100023, skills: [{ id: 200223, level: 1 }] }] }).get(200223);
assert.strictEqual(e.num, 2);
assert.strictEqual(e.learnedNum, 1);
assert.strictEqual(e.learnedHero, '11');

// 只有 1 次的战法始终 1
e = lib({ researchedSkills: { '200122': { num: 1, progress: 100 } }, heroes: [] }).get(200122);
assert.strictEqual(e.num, 1, '水淹七军 100% 应为 1 次');

// 学习上限与 researched_num 一致
assert.strictEqual(w.skillLearnLimit(200223, 100), 2);
assert.strictEqual(w.skillLearnLimit(200223, 70), 1);
assert.strictEqual(w.skillLearnLimit(200122, 100), 1);

console.log('test_skill_researched_num OK');
process.exit(0);
