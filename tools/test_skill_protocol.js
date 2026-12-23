'use strict';
/**
 * 战法协议单测（71 学习 / 70 强化 / 72 遗忘 / 73 觉醒）
 *
 * 硬证据（战法串列22、经验列91、格式 'id,level;'）来自 8.3.8 原服会话日志：
 *   71 [4698089,200228,2] → Tb_hero 列22='200020,1;200228,1;'
 *   70 [4698089,200020]   → 列22 等级+1，扣 Tb_user_res 列91
 * 消耗数值来自 data/skill_protocol.json（源自 tb_cfg_skill_level.json）。
 *
 * 跑法：node tools/test_skill_protocol.js
 */
const assert = require('assert');
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const CHARS = path.join(ROOT, 'data', 'characters.json');
const w = require('../lib/world');
const schema = require('../lib/schema99991');

const charBackup = fs.readFileSync(CHARS);
let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass += 1; console.log(`  ✓ ${name}`); }
  catch (e) { fail += 1; console.log(`  ✗ ${name}\n      ${e.message}`); }
}

const all = JSON.parse(charBackup.toString());
const key = Object.keys(all)[0];
const c0 = all[key];
const UID = Number(c0.userid);
const SID = Number(c0.serverId);
const HERO = c0.heroes[0].id;
const cfg = require('../data/skill_protocol.json');

console.log('== 战法协议（学习/强化/遗忘/觉醒）==\n');

function fresh() {
  const j = JSON.parse(charBackup.toString());
  fs.writeFileSync(CHARS, JSON.stringify(j));
  w.reset();
  w.resetSkillProtoCfg();
  return w.getCharacter(UID, SID);
}
function giveExp(c, n) { c.res = c.res || {}; c.res.skill = n; w.saveChars && w.saveChars(); }

t('品质档解析：200020=6(红)、200228=4(紫)，无配置为 0', () => {
  assert.strictEqual(w.skillQuality(200020), 6);
  assert.strictEqual(w.skillQuality(200228), 4);
  assert.strictEqual(w.skillQuality(999999), 0);
});

t('战法串格式：heroSkillString 输出 id,level; 与原服一致', () => {
  const h = { skills: [{ id: 200020, level: 2 }, { id: 200228, level: 1 }] };
  assert.strictEqual(w.heroSkillString(h), '200020,2;200228,1;');
});

t('71 学习成功：列22 战法串 + 免费学习 + 槽位', () => {
  fresh();
  const cost = cfg.learnCostByQuality['4'];
  const c = w.getCharacter(UID, SID);
  c.res = c.res || {}; c.res.skill = cost + 500;
  const h0 = c.heroes[0];
  h0.skills = w.heroInitialSkills(h0.heroId);
  c.researchedSkills = { '200228': { num: 1, progress: 100 } };
  w.saveChars && w.saveChars();
  const r = w.learnSkill(UID, SID, HERO, 200228, 2);
  assert.ok(r.ok, '学习应成功: ' + r.error);
  assert.strictEqual(r.skillString, w.heroMainSkill(h0.heroId) + ',1;200228,1;');
  assert.strictEqual(r.cost, cost);
  assert.strictEqual(r.skillExp, 500);
  assert.strictEqual(r.slot, 2);
  assert.strictEqual(w.getCharacter(UID, SID).heroes[0].skills[1].id, 200228);
});

t('71 学习校验：未研习 / 已学 / 战法不存在 / 槽位满', () => {
  fresh();
  const c = w.getCharacter(UID, SID);
  c.res = c.res || {}; c.res.skill = 0;
  const h = c.heroes[0];
  h.skills = w.heroInitialSkills(h.heroId);
  c.researchedSkills = {};
  w.saveChars && w.saveChars();
  assert.strictEqual(w.learnSkill(UID, SID, HERO, 200228, 2).error, 'skill_not_unlocked');
  c.researchedSkills['200228'] = { num: 1, progress: 100 };
  c.researchedSkills['200020'] = { num: 1, progress: 100 };
  c.res.skill = 10000;
  w.saveChars && w.saveChars();
  assert.strictEqual(w.learnSkill(UID, SID, HERO, 200228, 2).ok, true);
  assert.strictEqual(w.learnSkill(UID, SID, HERO, 200228, 2).error, 'already_learned');
  assert.strictEqual(w.learnSkill(UID, SID, HERO, 999999, 2).error, 'skill_not_found');
  c.heroes[0].skills = [{ id: 1, level: 1 }, { id: 2, level: 1 }, { id: 3, level: 1 }];
  w.saveChars && w.saveChars();
  assert.strictEqual(w.learnSkill(UID, SID, HERO, 200020, 4).error, 'slots_full');
});

t('70 强化成功：等级+1、扣经验递增、战法串等级同步', () => {
  fresh();
  const c = w.getCharacter(UID, SID);
  c.res = c.res || {}; c.res.skill = 50000;
  c.heroes[0].skills = [{ id: 200020, level: 1 }];
  w.saveChars && w.saveChars();
  const cost1 = cfg.reinforceCostByQuality['6'][0];
  const r1 = w.reinforceSkill(UID, SID, HERO, 200020);
  assert.ok(r1.ok, r1.error);
  assert.strictEqual(r1.level, 2);
  assert.strictEqual(r1.cost, cost1);
  assert.strictEqual(r1.skillString, '200020,2;');
  assert.strictEqual(r1.skillExp, 50000 - cost1);
  // 第二次强化，消耗递增（原服 640→691）
  const cost2 = cfg.reinforceCostByQuality['6'][1];
  const r2 = w.reinforceSkill(UID, SID, HERO, 200020);
  assert.ok(r2.ok, r2.error);
  assert.strictEqual(r2.level, 3);
  assert.strictEqual(r2.cost, cost2);
  assert.ok(cost2 > cost1, '强化消耗应递增');
});

t('70 强化校验：未学习 / 满级 / 经验不足', () => {
  fresh();
  const c = w.getCharacter(UID, SID);
  c.res = c.res || {}; c.res.skill = 0;
  c.heroes[0].skills = [];
  w.saveChars && w.saveChars();
  assert.strictEqual(w.reinforceSkill(UID, SID, HERO, 200020).error, 'skill_not_learned');
  c.res.skill = 999999;
  c.heroes[0].skills = [{ id: 200020, level: cfg.maxLevel }];
  w.saveChars && w.saveChars();
  assert.strictEqual(w.reinforceSkill(UID, SID, HERO, 200020).error, 'max_level');
  c.heroes[0].skills = [{ id: 200020, level: 1 }];
  c.res.skill = 0;
  w.saveChars && w.saveChars();
  assert.strictEqual(w.reinforceSkill(UID, SID, HERO, 200020).error, 'not_enough_exp');
});

t('72 遗忘：移除战法、退还80%强化经验、战法串更新', () => {
  fresh();
  const c = w.getCharacter(UID, SID);
  c.res = c.res || {}; c.res.skill = 1000;
  const main = w.heroInitialSkills(c.heroes[0].heroId);
  c.heroes[0].skills = [...main, { id: 200228, level: 2 }];
  w.saveChars && w.saveChars();
  const r = w.forgetSkill(UID, SID, HERO, 200228);
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.skillString, main.map(s => s.id + ',' + s.level + ';').join(''));
  const expectedRefund = Math.floor(cfg.reinforceCostByQuality['4'][0] * cfg.forgetRefundRate);
  assert.strictEqual(r.refund, expectedRefund);
  assert.strictEqual(r.skillExp, 1000 + expectedRefund);
  assert.strictEqual(w.forgetSkill(UID, SID, HERO, 200228).error, 'skill_not_learned');
});

// 觉醒用：目标 20 级 + 主战法 10 级 + 2 张 4 星素材卡（100001 在 hero_star.json 里是 4 星）
function setupAwake() {
  const c = fresh();
  const h = c.heroes[0];
  h.heroId = 100001;                       // 4 星
  h.level = cfg.awakeHeroLevel || 20;
  h.skills = [{ id: 200020, level: cfg.awakeSkillLevel || 10 }];
  h.awakeState = 0;
  h.armyId = 0;
  // 追加 2 张同星级(4星)素材卡 + 1 张 5 星卡（用于错星测试）
  const m1 = { id: 900001, heroId: 100001, level: 1, armyId: 0, skills: [], awakeState: 0 };
  const m2 = { id: 900002, heroId: 100001, level: 1, armyId: 0, skills: [], awakeState: 0 };
  const m5 = { id: 900005, heroId: 100002, level: 1, armyId: 0, skills: [], awakeState: 0 };
  c.heroes.push(m1, m2, m5);
  w.saveChars && w.saveChars();
  return { c, h, m1, m2, m5 };
}

t('73 觉醒：原服报文 [heroUid,[素材卡uid,...]] 达标后 awake_state=1 且消耗素材卡', () => {
  const { c, h, m1, m2 } = setupAwake();
  const expBefore = (c.res && c.res.skill) || 0;
  // 客户端可能传 [m1,m2] 或 [[m1,m2]]，两种都应支持
  const r = w.awakeSkill(UID, SID, h.id, [[m1.id, m2.id]]);
  assert.ok(r.ok, r.error);
  assert.strictEqual(r.awakeState, 1);
  assert.deepStrictEqual(r.removed.sort(), [m1.id, m2.id].sort());
  const after = w.getCharacter(UID, SID);
  const ids = after.heroes.map((x) => Number(x.id));
  assert.ok(!ids.includes(Number(m1.id)) && !ids.includes(Number(m2.id)), '素材卡须从存档删除');
  assert.strictEqual(after.heroes.find((x) => Number(x.id) === Number(h.id)).awakeState, 1);
  assert.strictEqual(((after.res && after.res.skill) || 0), expBefore, '觉醒不扣战法经验');
});

t('73 觉醒校验：目标等级不足 / 主战法等级不足 / 素材不足 / 星级不符 / 素材已上阵 / 重复觉醒', () => {
  let s = setupAwake();
  s.h.level = (cfg.awakeHeroLevel || 20) - 1; w.saveChars && w.saveChars();
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [s.m1.id, s.m2.id]).error, 'hero_level_too_low');

  s = setupAwake();
  s.h.skills = [{ id: 200020, level: (cfg.awakeSkillLevel || 10) - 1 }]; w.saveChars && w.saveChars();
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [s.m1.id, s.m2.id]).error, 'skill_level_too_low');

  s = setupAwake();
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [s.m1.id]).error, 'not_enough_material');

  s = setupAwake();
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [s.m1.id, s.m5.id]).error, 'material_star_mismatch');

  s = setupAwake();
  s.m2.armyId = 12345; w.saveChars && w.saveChars();
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [s.m1.id, s.m2.id]).error, 'material_in_army');

  s = setupAwake();
  s.h.awakeState = 1; w.saveChars && w.saveChars();
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [s.m1.id, s.m2.id]).error, 'already_awake');
});

t('73 觉醒：素材卡 uid 不是战法 id——传战法 id 应报 material_not_found', () => {
  const s = setupAwake();
  // 旧错误实现会把 200020 当战法 id 并返回成功；正确实现应把它当素材卡 uid，找不到
  assert.strictEqual(w.awakeSkill(UID, SID, s.h.id, [200020, 200228]).error, 'material_not_found');
});

t('99991 下发：Tb_hero 列22=战法串、列24=awake_state，Tb_user_skill 无原服残留', () => {
  fresh();
  const c = w.getCharacter(UID, SID);
  c.heroes[0].skills = [{ id: 200020, level: 2 }];
  c.heroes[0].awakeState = 1;
  w.saveChars && w.saveChars();
  const p = JSON.parse(schema.build({ char: c, serverId: SID }));
  const g = p[4][0];
  const heroEntry = g.find((x) => x[0] === 'Tb_hero');
  const heroRow = heroEntry[1][0];
  const cols = schema.tableColumns('Tb_hero');
  assert.strictEqual(heroRow[cols.indexOf('skill')], '200020,2;');
  assert.strictEqual(heroRow[cols.indexOf('awake_state')], 1);
  const usEntry = g.find((x) => x[0] === 'Tb_user_skill');
  assert.ok(usEntry, 'Tb_user_skill 应由我们生成');
  const usStr = JSON.stringify(usEntry[1]);
  assert.ok(!usStr.includes('164773'), '不应含原服玩家 uid');
  const usCols = schema.tableColumns('Tb_user_skill');
  assert.ok(usEntry[1][0].length === usCols.length, '列数须对齐');
});

t('经验守恒：学习→强化→遗忘后 res.skill 为非负整数', () => {
  fresh();
  const c = w.getCharacter(UID, SID);
  c.res = c.res || {}; c.res.skill = 100000;
  c.heroes[0].skills = w.heroInitialSkills(c.heroes[0].heroId);
  c.researchedSkills = { '200228': { num: 1, progress: 100 } };
  w.saveChars && w.saveChars();
  w.learnSkill(UID, SID, HERO, 200228, 2);
  for (let i = 0; i < 3; i++) w.reinforceSkill(UID, SID, HERO, 200228);
  w.forgetSkill(UID, SID, HERO, 200228);
  const left = w.getCharacter(UID, SID).res.skill;
  assert.ok(Number.isInteger(left) && left >= 0, '经验应为非负整数，实际 ' + left);
});

/* 恢复存档 */
fs.writeFileSync(CHARS, charBackup);
console.log(`\n通过 ${pass} / 失败 ${fail}`);
process.exit(fail ? 1 : 0);
