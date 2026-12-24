'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-hero-type-'));
try {
  for (const n of ['lib', 'data', 'config']) fs.cpSync(path.join(root, n), path.join(tmp, n), { recursive: true });
  fs.writeFileSync(path.join(tmp, 'data', 'characters.json'), '{}');
  const w = require(path.join(tmp, 'lib/world'));
  const t = require(path.join(tmp, 'lib/hero-type'));
  const s = require(path.join(tmp, 'lib/schema99991'));
  const uid = 998877661, sid = 9993;
  const { char } = w.ensureCharacter(uid, sid, '兵种测试');
  char.heroes = []; char.armies = [];
  const hero = w.addHero(uid, sid, 100023, { level: 30, deferSave: true }).hero;
  const advancedTarget = w.addHero(uid, sid, 100023, { level: 30, deferSave: true }).hero;
  const advancedMaterial = w.addHero(uid, sid, 100023, { level: 5, deferSave: true }).hero;
  advancedMaterial.advanceNum = 3;
  const unlockAdvanced = t.unlock(uid, sid, advancedTarget.id, 1341, [advancedMaterial.id]);
  assert.equal(unlockAdvanced.ok, true, 'an advanced card can be fed to troop unlock');
  const refund = char.heroes.find(h => Number(h.id) !== Number(hero.id) &&
    Number(h.id) !== Number(advancedTarget.id) && Number(h.heroId) === 100023);
  assert(refund, 'unused advancement copies return as a card');
  assert.equal(Number(refund.advanceNum), 2);
  assert.equal(Number(refund.level), 1);
  assert(unlockAdvanced.pushes.some(op => op[0] === 1 && op[1] === 'Tb_hero' &&
    Number(op[2][0]) === Number(refund.id)), 'refunded material is pushed to the client');
  assert.deepEqual(advancedTarget.resetMaterials.type, [100023]);
  char.heroes = [hero];
  const cfg = require(path.join(tmp, 'data/hero_cfg.json'));
  const troopFamily = value => Number(value) <= 3 ? Number(value) : Number(value) % 10;
  const targetFamily = troopFamily(cfg['100023'].f6);
  const materialId = Object.keys(cfg).find(id => Number(cfg[id].f4) === 3 && w.isRealHero(id) &&
    troopFamily(cfg[id].f6) === targetFamily);
  assert(materialId);
  const cards = Array.from({ length: 10 }, () => w.addHero(uid, sid, Number(materialId), { deferSave: true }).hero.id);
  w.ensureRes(char).skill = 2000;
  w.saveChars();
  assert.equal(t.change(uid, sid, hero.id, 13).ok, false);
  assert.equal(t.unlock(uid, sid, hero.id, 1342, cards.slice(1)).ok, false);
  assert.equal(char.heroes.length, 11);
  const wrongMaterialId = Object.keys(cfg).find(id => Number(cfg[id].f4) === 3 && w.isRealHero(id) &&
    troopFamily(cfg[id].f6) !== targetFamily);
  assert(wrongMaterialId);
  const wrongMaterial = w.addHero(uid, sid, Number(wrongMaterialId), { deferSave: true }).hero;
  const mixedMaterials = t.unlock(uid, sid, hero.id, 1342, [...cards.slice(0, 9), wrongMaterial.id]);
  assert.equal(mixedMaterials.ok, false);
  assert.equal(mixedMaterials.error, '材料兵种系别不符');
  char.heroes = char.heroes.filter(h => Number(h.id) !== Number(wrongMaterial.id));
  const unlockFourStar = t.unlock(uid, sid, hero.id, 1342, cards);
  assert.equal(unlockFourStar.ok, true, JSON.stringify(unlockFourStar));
  assert.equal(char.heroes.length, 1);
  assert.equal(t.unlock(uid, sid, hero.id, 1342, cards).ok, false);
  assert.equal(t.change(uid, sid, hero.id, 13).ok, true);
  assert.equal(char.res.skill, 1200);
  const table = JSON.parse(s.build({ char, serverId: sid }))[4][0];
  const row = table.find(e => e[0] === 'Tb_hero')[1][0];
  const cols = s.tableColumns('Tb_hero');
  assert.equal(row[cols.indexOf('hero_type')], 13);
  assert.equal(row[cols.indexOf('hero_type_ext')], '1342,');
  assert.equal(row[cols.indexOf('hero_type_availible')], '13,');
  const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'data/characters.json'), 'utf8'));
  assert(JSON.stringify(saved).includes('"heroType":13'));
  assert.equal(t.change(uid, sid, hero.id, 3).ok, true);
  assert.equal(char.res.skill, 1200);
  console.log('Hero type unlock, change, persistence and login checks passed');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
