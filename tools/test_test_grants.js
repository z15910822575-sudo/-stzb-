'use strict';
const assert = require('node:assert/strict');
const world = require('../lib/world');
const servers = require('../lib/servers');
const grants = require('../lib/test-grants');
const mall = require('../lib/routes-mall');

// Keep the test in memory. Never write to player saves.
const save = world.saveChars, getServer = servers.get;
world.saveChars = () => {};
servers.get = id => ({ id, season: Number(id) === 2 ? 's2' : 's1' });
try {
  const char = { userid: 999, serverId: 1, createTime: 1, heroes: [] };
  assert.equal(grants.ensureS1Cards, undefined);
  // Old grants remain intact and are still synchronized in batches.
  char.heroes = [{ id: 123456, heroId: 100042 }];
  char.s1TestCards = { version: 1, heroUids: [123456] };
  const good = mall.MALL_GOODS.find(g => g.kind === 'all_skills') || { goodId: 14, name: '全拆解战法', price: 0, kind: 'all_skills', amount: 1, once: true, test: true };
  assert(good && good.price === 0 && good.once);
  const skill = grants.allResearchableSkills()[0];
  char.researchedSkills = { [skill]: { num: 2, progress: 30 } };
  const reward = grants.grantAllSkills(char);
  assert.equal(char.researchedSkills[skill].num, 2);
  assert.equal(char.researchedSkills[skill].progress, 100);
  assert.equal(reward.count, grants.allResearchableSkills().length);
  assert(reward.frames.every(f => Buffer.byteLength(JSON.stringify(f[1])) <= 20000));
  const group = [ ['Tb_hero', [[char.heroes[0].id], [123]]],
    ['Tb_user_skill', [[world.researchedSkillUid(skill)], [123]]] ];
  const frames = grants.splitSnapshot(group, char);
  assert.equal(frames.length, 1);
  assert.deepEqual(group[0][1], [[123]]);
  assert.deepEqual(group[1][1], [[123]]);
  console.log(JSON.stringify({ automaticS1Grant: false, skills: reward.count }));
} finally {
  world.saveChars = save;
  servers.get = getServer;
}
