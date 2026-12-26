'use strict';
// 官方 Tb_cfg_hero.hero_type_availible 跨兵系武将兵种解锁/转换/特性学习回归：
// 5★黄盖 100783 步兵官方可解锁死士31与长枪22；老版5★黄盖 100587 (2,12,32) 仍不可解锁死士。
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-cross-type-'));
try {
  for (const n of ['lib', 'data', 'config']) fs.cpSync(path.join(root, n), path.join(tmp, n), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data', 'characters.json'), '{}');
  const w = require(path.join(tmp, 'lib/world'));
  const t = require(path.join(tmp, 'lib/hero-type'));
  const uid = 998877663, sid = 9996;
  const { char } = w.ensureCharacter(uid, sid, '跨系兵种测试');
  char.heroes = []; char.armies = [];
  w.ensureRes(char).skill = 5000;

  const hg = w.addHero(uid, sid, 100783, { level: 30, deferSave: true }).hero;
  const mat = w.addHero(uid, sid, 100023, { level: 5, deferSave: true }).hero; // 5星骑兵卡做材料，验证1张5星不限系别
  const un = t.unlock(uid, sid, hg.id, 3141, [mat.id]);
  assert.equal(un.ok, true, '100783 unlock 死士31: ' + JSON.stringify(un));
  assert.equal(t.unlock(uid, sid, hg.id, 3141, [mat.id]).ok, false); // 材料已消耗且已解锁

  const ch = t.change(uid, sid, hg.id, 31);
  assert.equal(ch.ok, true, '100783 change 死士31: ' + JSON.stringify(ch));
  assert.equal(Number(hg.heroType), 31);
  assert.equal(Number(hg.heroTypeEffect), 1);
  assert.equal(t.change(uid, sid, hg.id, 2).ok, true, '转回步兵');
  assert.equal(t.change(uid, sid, hg.id, 31).ok, true, '再转死士');

  const ln = t.learn(uid, sid, hg.id, 31, 0, 3104); // 地利
  assert.equal(ln.ok, true, '死士31 学特性地利: ' + JSON.stringify(ln));

  // 老版黄盖 100587 官方列表 (2,12,32) 不含死士，必须仍然拒绝
  const hgOld = w.addHero(uid, sid, 100587, { level: 30, deferSave: true }).hero;
  const mat2 = w.addHero(uid, sid, 100023, { level: 5, deferSave: true }).hero;
  const unOld = t.unlock(uid, sid, hgOld.id, 3141, [mat2.id]);
  assert.equal(unOld.ok, false);
  assert.equal(unOld.error, '该兵种不可解锁');
  console.log('Cross-family hero type unlock/change/learn checks passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
