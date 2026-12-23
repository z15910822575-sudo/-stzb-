'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-hero-feature-'));
try {
  for (const n of ['lib', 'data']) fs.cpSync(path.join(root, n), path.join(tmp, n), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data', 'characters.json'), '{}');
  const w = require(path.join(tmp, 'lib/world'));
  const t = require(path.join(tmp, 'lib/hero-type'));
  const s = require(path.join(tmp, 'lib/schema99991'));
  const uid = 998877662, sid = 9993;
  const { char } = w.ensureCharacter(uid, sid, '特性测试');
  char.heroes = []; char.armies = [];
  const hero = w.addHero(uid, sid, 100023, { level: 30, deferSave: true }).hero;
  const cfg = require(path.join(tmp, 'data/hero_cfg.json'));
  const stars = require(path.join(tmp, 'data/hero_star.json'));
  const materialId = Object.keys(cfg).find(id => Number(stars[id]) === 3 && w.isRealHero(id));
  const cards = Array.from({ length: 10 }, () => w.addHero(uid, sid, Number(materialId), { deferSave: true }).hero.id);
  w.ensureRes(char).skill = 2000; w.saveChars();

  // 未转兵种不能学特性
  assert.equal(t.learn(uid, sid, hero.id, 3303).ok, false);
  assert.equal(t.unlock(uid, sid, hero.id, 1342, cards).ok, true);
  assert.equal(t.change(uid, sid, hero.id, 13).ok, true);
  // 官方占位
  assert.equal(hero.heroTypeFeatures, '13,0,0;');
  assert.ok(!hero.heroFeatures);

  // 619：学完 = 状态 1（已激活）
  const r = t.learn(uid, sid, hero.id, 3303);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(hero.heroTypeFeatures, '13,3303,1;');
  assert.equal(hero.heroFeatures, '3303,1;');
  assert.equal(t.learn(uid, sid, hero.id, 3303).ok, false);

  // 616：确认 → 状态 2
  assert.equal(t.activate(uid, sid, hero.id, 3303).ok, true);
  assert.equal(hero.heroTypeFeatures, '13,3303,2;');
  assert.equal(hero.heroFeatures, '3303,2;');

  // 第二个特性可学；第三个超槽
  assert.equal(t.learn(uid, sid, hero.id, 3304).ok, true);
  assert.equal(hero.heroTypeFeatures, '13,3303,2;13,3304,1;');
  assert.equal(t.learn(uid, sid, hero.id, 3305).ok, false);

  // 617 取消确认 → 1；618 移除
  assert.equal(t.deactivate(uid, sid, hero.id, 3304).ok, true);
  assert.equal(hero.heroFeatures, '3303,2;3304,1;');
  assert.equal(t.removeFeature(uid, sid, hero.id, 3304).ok, true);
  assert.equal(hero.heroTypeFeatures, '13,3303,2;');
  assert.equal(hero.heroFeatures, '3303,2;');

  const table = JSON.parse(s.build({ char, serverId: sid }))[4][0];
  const row = table.find(e => e[0] === 'Tb_hero')[1][0];
  const cols = s.tableColumns('Tb_hero');
  assert.equal(row[cols.indexOf('hero_type_feature')], '13,3303,2;');
  assert.equal(row[cols.indexOf('hero_features')], '3303,2;');
  assert.equal(row[cols.indexOf('hero_features_total_count')], 0);
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'data/characters.json'), 'utf8'));
  assert(JSON.stringify(saved).includes('"heroTypeFeatures":"13,3303,2;"'));
  console.log('Hero features (official 619->1, 616->2, 617, 618) all passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
