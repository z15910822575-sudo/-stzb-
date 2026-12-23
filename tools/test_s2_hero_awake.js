'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-s2-awake-'));
try {
  fs.cpSync(root + '/lib', tmp + '/lib', { recursive: true });
  fs.mkdirSync(tmp + '/data');
  fs.cpSync(root + '/data/seasons', tmp + '/data/seasons', { recursive: true });
  const configs = new Set(['hero_cfg', 'hero_star', 'hero_skills', 'skill_table', 'skill_research',
    'skill_protocol', 'hero_exp_need']);
  for (const file of fs.readdirSync(root + '/lib').filter(x => x.endsWith('.js'))) {
    const source = fs.readFileSync(root + '/lib/' + file, 'utf8');
    for (const match of source.matchAll(/require\(['"]\.\.\/data\/([a-zA-Z0-9_]+)\.json['"]\)/g))
      if (!['characters', 'lands', 'battles', 'accounts', 'sessions', 'servers'].includes(match[1])) configs.add(match[1]);
  }
  for (const name of configs) {
    const from = root + '/data/' + name + '.json';
    if (fs.existsSync(from)) fs.copyFileSync(from, tmp + '/data/' + name + '.json');
  }
  fs.writeFileSync(tmp + '/data/characters.json', '{}');
  fs.writeFileSync(tmp + '/data/servers.json', JSON.stringify([
    { id: 1, name: 'S1', season: 's1', status: 'smooth' },
    { id: 2, name: 'S2', season: 's2', status: 'smooth' },
  ]));
  const w = require(tmp + '/lib/world');
  const main = w.heroMainSkill(100001);
  assert(main);
  function setup(serverId) {
    const hero = { id: 11, heroId: 100001, level: 1, armyId: 0, awakeState: 0,
      hp: 0, skills: [{ id: main, level: 1 }] };
    const c = { userid: 100, serverId, cityWid: 5750816, heroes: [hero,
      { id: 12, heroId: 100001, level: 1, armyId: 0, skills: [] },
      { id: 13, heroId: 100001, level: 1, armyId: 0, skills: [] },
    ], armies: [], marches: [], res: { skill: 100000 },
    researchedSkills: { 200228: { num: 1, progress: 100 } } };
    w.upsertCharacter(c);
    return { c, hero };
  }
  const s1 = setup(1);
  assert.equal(w.awakeSkill(100, 1, 11, [12, 13]).error, 'hero_level_too_low');
  assert.equal(s1.c.heroes.length, 3);
  s1.hero.level = 20;
  s1.hero.skills.push({ id: 200228, level: 10 });
  assert.equal(w.awakeSkill(100, 1, 11, [12, 13]).error, 'skill_level_too_low');
  const s2 = setup(2);
  assert.equal(w.awakeSkill(100, 2, 11, [12]).error, 'not_enough_material');
  assert.equal(s2.c.heroes.length, 3);
  const awake = w.awakeSkill(100, 2, 11, [12, 13]);
  assert(awake.ok, awake.error);
  assert.equal(s2.hero.awakeState, 1);
  assert.deepEqual(s2.c.heroes.map(h => h.id), [11]);
  assert.equal(w.awakeSkill(100, 2, 11, [12, 13]).error, 'already_awake');
  assert.equal(w.learnSkill(100, 2, 11, 200228, 3).error, 'third_hero_level_too_low');
  s2.hero.level = 20;
  s2.hero.skills.push({ id: 200020, level: 10 });
  assert.equal(w.learnSkill(100, 2, 11, 200228, 3).error, 'third_main_skill_level_too_low');
  s2.hero.skills[0].level = 10;
  const learned = w.learnSkill(100, 2, 11, 200228, 3);
  assert(learned.ok, learned.error);
  assert.equal(s2.hero.skills[2].id, 200228);
  console.log('S1/S2 awakening and third skill tests passed');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
