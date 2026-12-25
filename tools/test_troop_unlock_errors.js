'use strict';
// 兵种解锁错误提示拆分回归：系别不符与已解锁给不同提示，已解锁提示改用兵种转换。
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-troop-msg-'));
try {
  for (const n of ['lib', 'data', 'config']) fs.cpSync(path.join(root, n), path.join(tmp, n), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data', 'characters.json'), '{}');
  const w = require(path.join(tmp, 'lib/world'));
  const t = require(path.join(tmp, 'lib/hero-type'));
  const cfg = require(path.join(tmp, 'data/hero_cfg.json'));
  const rules = require(path.join(tmp, 'data/hero_type_cfg.json'));
  const uid = 998877662, sid = 9994;
  const { char } = w.ensureCharacter(uid, sid, '兵种提示测试');
  char.heroes = []; char.armies = [];
  const hero = w.addHero(uid, sid, 100023, { level: 30, deferSave: true }).hero;
  const baseType = Number(cfg['100023'].f6) <= 3 ? Number(cfg['100023'].f6) : Number(cfg['100023'].f6) % 10;
  const sameTarget = [11,12,13,21,22,23,31,32,33,41,42,43,51,52,53,61,62].find(x => x % 10 === baseType && rules.types[String(x)]);
  const otherTarget = [11,12,13,21,22,23,31,32,33,41,42,43,51,52,53,61,62].find(x => x % 10 !== baseType && rules.types[String(x)]);
  const ruleId = [sameTarget * 100 + 41, sameTarget * 100 + 42, otherTarget * 100 + 41, otherTarget * 100 + 42].find(id => rules.unlocks[String(id)]);
  assert(ruleId && rules.unlocks[String(ruleId)].count === 1, 'need 1-card rule');
  const material = w.addHero(uid, sid, 100023, { level: 5, deferSave: true }).hero;
  if (Number(cfg['100023'].f4) !== 4) throw new Error('fixture must be 5-star quality');
  const wrong = t.unlock(uid, sid, hero.id, otherTarget * 100 + 41, [material.id]);
  assert.equal(wrong.ok, false);
  assert.equal(wrong.error, '该兵种不可解锁');
  const ok = t.unlock(uid, sid, hero.id, sameTarget * 100 + 41, [material.id]);
  assert.equal(ok.ok, true, JSON.stringify(ok));
  const again = w.addHero(uid, sid, 100023, { level: 5, deferSave: true }).hero;
  const dup = t.unlock(uid, sid, hero.id, sameTarget * 100 + 41, [again.id]);
  assert.equal(dup.ok, false);
  assert.equal(dup.error, '该兵种已解锁，请直接转换兵种');
  console.log('Troop unlock error messages passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
