'use strict';
process.env.STZB_DISABLE_DB = '1';
const assert = require('assert');
const w = require('../lib/world');
const schema = require('../lib/schema99991');
const { parseHeroRewardId, HERO_REWARD_MAP } = require('../lib/task-hero-reward');

let pass = 0, fail = 0;
function t(name, fn) {
  try { fn(); pass++; console.log('  ✓ ' + name); }
  catch (e) { fail++; console.log('  ✗ ' + name + '\n      ' + (e.stack || e.message)); }
}

const SID = 9777;
function baseChar(uid) {
  const { char: c } = w.ensureCharacter(uid, SID, 'hero-reward-' + uid);
  c.tasks = {};
  c.taskRewardPending = [];
  const existingHeroIds = new Set(c.heroes.map((h) => Number(h.id)));
  return { c, existingHeroIds };
}

function addLands(uid, n, level) {
  const lo = w.lands(SID);
  const ids = [];
  for (let i = 0; i < n; i++) {
    const wid = 977700000 + uid % 10000 * 10 + i;
    lo[wid] = { wid, x: i, y: 2, level, owner: uid, serverId: SID };
    ids.push(wid);
  }
  return () => ids.forEach((wid) => delete lo[wid]);
}

function verifyGrant(uid, taskId, itemId, setup) {
  const { c, existingHeroIds } = baseChar(uid);
  c.tasks[taskId] = { progress: 0, state: 1, gotAward: 0, receiveTime: Math.floor(Date.now() / 1000) };
  if (setup) setup(c);
  const beforeCount = c.heroes.length;
  const r = w.awardTask(uid, SID, taskId);
  assert.strictEqual(r.ok, true, 'awardTask failed: ' + JSON.stringify({ error: r.error, state: r.state }));
  assert.strictEqual(r.heroRewards.length, 1, 'heroRewards length: ' + JSON.stringify(r.heroRewards));
  const expHeroId = HERO_REWARD_MAP[itemId];
  assert.strictEqual(r.heroRewards[0].heroId, expHeroId);
  assert.strictEqual(c.heroes.length, beforeCount + 1, 'hero not appended');
  const nh = c.heroes[c.heroes.length - 1];
  assert.strictEqual(Number(nh.heroId), expHeroId);
  assert.strictEqual(Number(nh.level), 1);
  assert.ok(!existingHeroIds.has(Number(nh.id)), 'instance id collided with existing');
  assert.ok(Array.isArray(nh.skills) && nh.skills.length > 0, 'initial skill missing');
  assert.ok(!c.taskRewardPending.some((p) => Number(p.itemId) === itemId), 'still in taskRewardPending');
  const ht = schema.heroRowsWithTemp(c, [nh]);
  assert.strictEqual(ht.heroRows.length, 1, 'Tb_hero row missing');
  assert.strictEqual(ht.heroTempRows.length, 1, 'Tb_hero_temp row missing');
  assert.strictEqual(Number(ht.heroRows[0][0]), Number(nh.id));
  const r2 = w.awardTask(uid, SID, taskId);
  assert.strictEqual(r2.ok, false);
  assert.strictEqual(c.heroes.length, beforeCount + 1);
}

t('白名单精确识别：三个武将奖励编码识别正确，其它编码不误识别', () => {
  assert.strictEqual(parseHeroRewardId(1000430308), 100043);
  assert.strictEqual(parseHeroRewardId(1000420308), 100042);
  assert.strictEqual(parseHeroRewardId(1000440508), 100044);
  assert.strictEqual(parseHeroRewardId(200187019), 0);
  assert.strictEqual(parseHeroRewardId(567), 0);
  assert.strictEqual(parseHeroRewardId(1000429999), 0);
});

t('任务 230010301 发孙坚(100043)：1 块 Lv.2 地条件满足后建卡入库、带自带战法、生成标准行', () => {
  const clean = addLands(981001, 1, 2);
  try { verifyGrant(981001, 230010301, 1000430308); } finally { clean(); }
});

t('任务 230010501 发曹操(100042)：8 块 Lv.2 地条件满足后建卡入库', () => {
  const clean = addLands(981002, 8, 2);
  try { verifyGrant(981002, 230010501, 1000420308); } finally { clean(); }
});

t('任务 230010705 发刘备(100044)：前锋营(buildId=42, Lv.1)条件满足后建卡入库', () => {
  verifyGrant(981003, 230010705, 1000440508, (c) => {
    c.builds = (c.builds || []).filter((b) => Number(b.buildId) !== 42);
    c.builds.push({ buildId: 42, level: 1, state: 0 });
  });
});

console.log(`结果：${pass} 通过，${fail} 失败`);
process.exit(fail ? 1 : 0);
