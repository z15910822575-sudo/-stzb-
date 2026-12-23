'use strict';
// Exercise 71/72, the 90005 updates and a fresh 99991 in an isolated copy.
const fs = require('fs'), os = require('os'), path = require('path'), Module = require('module');
const assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-skill-transfer-'));
try {
  fs.cpSync(path.join(root, 'lib'), path.join(tmp, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'data'));
  fs.cpSync(path.join(root, 'data', 'seasons'), path.join(tmp, 'data', 'seasons'), { recursive: true });
  // 仅复制静态配置，测试存档独立生成。
  const configs = ['hero_cfg', 'hero_skills', 'hero_star', 'hero_type_cfg', 'hero_exp_need',
    'skill_table', 'skill_research', 'skill_protocol', 'custom_heroes', 'world_event_tags',
    'alliance-city-production', 'battle_skill_rules', 'card_pack', 'city_defenders',
    'city_siege_config', 'garrison_city_cfg', 'economy_market', 'fort_levels', 'fort_native',
    'land_defenders', 'login_rewards', 'nation_strategy_config', 'policy_cfg', 'recruit_timing',
    'renown_native', 'skill_periodic', 'tianxia_cfg', 'power_value', 'hero_achieve_cfg', 'taishi_s1', 'taishi_camps_s1', 'taishi_native_armies', 'taishi_army_profiles'];
  for (const name of configs) {
    const src = path.join(root, 'data', name + '.json');
    if (fs.existsSync(src)) fs.copyFileSync(src, path.join(tmp, 'data', name + '.json'));
  }
  // 加载协议模块直接引用的静态配置，避免新增配置使隔离测试缺文件。
  const runtime = new Set(['characters', 'lands', 'battles', 'accounts', 'sessions', 'servers']);
  for (const file of fs.readdirSync(path.join(root, 'lib')).filter(x => x.endsWith('.js'))) {
    const source = fs.readFileSync(path.join(root, 'lib', file), 'utf8');
    for (const match of source.matchAll(/require\(['"]\.\.\/data\/([a-zA-Z0-9_]+)\.json['"]\)/g)) {
      if (runtime.has(match[1])) continue;
      const name = match[1] + '.json', from = path.join(root, 'data', name);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(tmp, 'data', name));
    }
  }
  fs.copyFileSync(path.join(root, 'data', 'table_schema_99991.txt'), path.join(tmp, 'data', 'table_schema_99991.txt'));
  fs.writeFileSync(path.join(tmp, 'data', 'characters.json'), '{}');
  const world = require(path.join(tmp, 'lib', 'world'));
  const schema = require(path.join(tmp, 'lib', 'schema99991'));
  const file = path.join(tmp, 'lib', 'tcp.js');
  const tcp = new Module(file, module);
  tcp.filename = file;
  tcp.paths = Module._nodeModulePaths(path.dirname(file));
  tcp._compile(fs.readFileSync(file, 'utf8') + '\nmodule.exports.testHandlers = gameHandlers;', file);
  const uid = 987654, sid = require(path.join(tmp, 'lib', 'servers')).list()[0]?.id || 1, skill = 200220;
  const main = id => world.heroInitialSkills(id);
  const c = {
    userid: uid, serverId: sid, name: 'test', cityWid: 3870472,
    res: { skill: 10000 }, armies: [], builds: [],
    heroes: [
      { id: 800001, heroId: 100582, level: 30, skills: [...main(100582), { id: skill, level: 5 }] },
      { id: 800002, heroId: 100001, level: 30, skills: main(100001), awakeState: 1 },
      { id: 800003, heroId: 100013, level: 1, skills: main(100013) },
    ],
    researchedSkills: { '200228': { num: 1, progress: 20 } },
  };
  world.upsertCharacter(c);
  const handlers = tcp.exports.testHandlers({ sdkuid: uid, serverId: sid, cfg: {}, localPort: 58209 });
  const cols = schema.tableColumns('Tb_user_skill');
  function libraryRow() {
    return schema.groups({ char: c, serverId: sid })[0].find(e => e[0] === 'Tb_user_skill')[1]
      .find(row => row[cols.indexOf('skill_id')] === skill);
  }
  function checkLibrary(holder) {
    const row = libraryRow();
    assert(row);
    assert.equal(row[3], holder ? String(holder) : '');
    assert.equal(row[4], holder ? 1 : 0);
    assert.equal(row[6], 100);
  }
  function ops(result) { return result.pushes[0][1]; }
  function libraryUpdate(result, holder) {
    const op = ops(result).find(x => x[1] === 'Tb_user_skill');
    assert(op, 'missing library push');
    assert.equal(op[2][1], world.researchedSkillUid(skill));
    assert.equal(op[2][3], holder ? String(holder) : '');
    assert.equal(op[2][5], holder ? 1 : 0);
  }
  checkLibrary(800001);
  const before = c.res.skill;
  let r = handlers[98]([800002, skill, 2, 800001, 0]);
  assert.equal(r.reply[0], 98);
  assert.equal(c.heroes[0].skills.some(s => s.id === skill), false);
  assert.equal(c.heroes[1].skills[1].id, skill);
  assert.equal(c.heroes[1].skills[1].level, 1);
  const costs = require(path.join(tmp, 'data', 'skill_protocol.json')).reinforceCostByQuality['5'];
  const quality = world.skillQuality(skill);
  const invested = (require(path.join(tmp, 'data', 'skill_protocol.json')).reinforceCostByQuality[String(quality)] || costs)
    .slice(0, 4).reduce((a, b) => a + b, 0);
  assert.equal(c.res.skill, before + Math.floor(invested * 0.8));
  assert(ops(r).some(x => x[1] === 'Tb_hero' && x[2][1] === 800001));
  libraryUpdate(r, 800002);
  checkLibrary(800002);
  r = handlers[72]([800002, skill]);
  libraryUpdate(r, 0);
  checkLibrary(0);
  r = handlers[71]([800003, skill, 2]);
  libraryUpdate(r, 800003);
  checkLibrary(800003);
  assert.equal(world.learnSkill(uid, sid, 800003, 200228, 3).error, 'slot_locked');
  assert.equal(world.learnSkill(uid, sid, 800001, skill, 2).error, 'skill_limit_reached');
  // Keep the third slot in place when the second is forgotten.
  c.researchedSkills['200228'].progress = 100;
  assert.equal(world.learnSkill(uid, sid, 800002, 200228, 2).ok, true);
  c.heroes[1].skills[0].level = 10;
  assert.equal(world.transferSkill(uid, sid, 800002, skill, 3, 800003).ok, true);
  assert.equal(world.forgetSkill(uid, sid, 800002, 200228).ok, true);
  assert.equal(c.heroes[1].skills[1].id, 0);
  assert.equal(c.heroes[1].skills[2].id, skill);
  assert.equal(world.heroSkillString(c.heroes[1]).includes('0,0;'), true);
  // 原服配置分别允许 1、2、3、5 人携带，未研究满时先开放 1 次。
  for (const [skillId, limit] of [[200220, 1], [200109, 2], [200097, 3], [200140, 5]]) {
    const testUid = 990000 + limit;
    const heroes = Array.from({ length: 7 }, (_, i) => ({
      id: 810000 + i, heroId: 100001, level: 30, awakeState: 1, skills: main(100001)
    }));
    const sample = { userid: testUid, serverId: sid, cityWid: 3870472, name: 'limit-test',
      res: { skill: 10000 }, heroes, armies: [], builds: [],
      researchedSkills: { [skillId]: { num: 1, progress: 20 } } };
    world.upsertCharacter(sample);
    assert.equal(world.learnSkill(testUid, sid, heroes[0].id, skillId, 2).ok, true);
    assert.equal(world.learnSkill(testUid, sid, heroes[1].id, skillId, 2).error, 'skill_limit_reached');
    sample.researchedSkills[skillId].progress = 100;
    for (let i = 1; i < limit; i++) {
      if (i === 1) {
        const response = tcp.exports.testHandlers({ sdkuid: testUid, cfg: {}, localPort: 58209 })[71]([heroes[i].id, skillId, 2]);
        assert(response.pushes, '第二位携带者应有成功推送');
        const op = response.pushes[0][1].find(x => x[1] === 'Tb_user_skill');
        assert.equal(op[2][3], heroes.slice(0, 2).map(h => h.id).join(','));
        assert.equal(op[2][5], 2);
      } else assert.equal(world.learnSkill(testUid, sid, heroes[i].id, skillId, 2).ok, true);
    }
    assert.equal(world.learnSkill(testUid, sid, heroes[limit].id, skillId, 2).error, 'skill_limit_reached');
    let entry = world.skillLibrary(sample).get(skillId);
    assert.equal(entry.learnedNum, limit);
    assert.equal(entry.learnedHero, heroes.slice(0, limit).map(h => h.id).join(','));
    assert.equal(world.transferSkill(testUid, sid, heroes[limit].id, skillId, 2, heroes[0].id).ok, true);
    entry = world.skillLibrary(sample).get(skillId);
    assert.equal(entry.learnedNum, limit);
    assert(!entry.holders.includes(heroes[0].id));
    assert(entry.holders.includes(heroes[limit].id));
    assert.equal(world.forgetSkill(testUid, sid, heroes[limit].id, skillId).ok, true);
    assert.equal(world.skillLibrary(sample).get(skillId).learnedNum, limit - 1);
    const before = JSON.stringify(sample.heroes);
    assert.equal(world.transferSkill(testUid, sid, heroes[limit].id, skillId, 2, 123).error, 'skill_not_learned');
    assert.equal(JSON.stringify(sample.heroes), before);
  }
  const research = { userid: 991000, serverId: sid, cityWid: 3870472, name: 'research-test',
    res: { skill: 10000 }, armies: [], builds: [], heroes: [
      { id: 820001, heroId: 100001 }, { id: 820002, heroId: 100001 }
    ] };
  world.upsertCharacter(research);
  assert.equal(world.researchSkill(991000, sid, 820001, 200109).ok, true);
  assert.equal(world.researchSkill(991000, sid, 820002, 200109).error, 'max_research');
  assert(research.heroes.some(h => h.id === 820002), '重复研究不得消耗素材');
  console.log('PASS skill transfer, forget, library pushes, reload rows, refund and slots');
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
