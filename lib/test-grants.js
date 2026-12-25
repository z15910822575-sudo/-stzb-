'use strict';

// Test shop rewards and synchronization of previously issued cards.
const world = require('./world');
const custom = require('./custom-heroes');

// Previously granted S1 cards and purchased skills still sync in batches.
// No new S1 cards are issued on login or role creation.
function splitSnapshot(tableGroup, char) {
  if (!Array.isArray(tableGroup)) return [];
  const ids = new Set((char?.s1TestCards?.heroUids || []).map(Number));
  // Army rows in the login packet must already be able to resolve their heroes.
  for (const h of char?.heroes || []) if (Number(h.armyId) > 0) ids.delete(Number(h.id));
  for (const army of char?.armies || []) {
    for (const slot of ['front', 'middle', 'base', 'counsellor']) ids.delete(Number(army[slot]));
  }
  const skills = new Set((char?.allSkillsTestGrant?.ids || []).map(id => world.researchedSkillUid(id)));
  const ops = [];
  for (const entry of tableGroup) {
    if (!Array.isArray(entry) || !Array.isArray(entry[1])) continue;
    const keys = ['Tb_hero', 'Tb_hero_temp'].includes(entry[0]) ? ids
      : entry[0] === 'Tb_user_skill' ? skills : null;
    if (!keys?.size) continue;
    const kept = [];
    for (const row of entry[1]) {
      if (keys.has(Number(row[0]))) ops.push([1, entry[0], row]);
      else kept.push(row);
    }
    entry[1] = kept;
  }
  return batchOps(ops, 150);
}

// Distinct delays prevent the TCP layer from coalescing these into one frame.
function batchOps(ops, start = 150) {
  const frames = [];
  let batch = [], bytes = 2;
  function flush() {
    if (!batch.length) return;
    frames.push([90005, batch, start + frames.length * 80]);
    batch = []; bytes = 2;
  }
  for (const op of ops) {
    const size = Buffer.byteLength(JSON.stringify(op), 'utf8') + 1;
    if (batch.length && bytes + size > 20000) flush();
    batch.push(op); bytes += size;
  }
  flush();
  return frames;
}

function allResearchableSkills() {
  const heroes = require('../data/hero_cfg.json');
  const cfg = require('../data/skill_research.json');
  const skills = new Set();
  for (const id of Object.keys(heroes)) {
    if (!world.isRealHero(id) || custom.isCustom(id)) continue;
    const skill = world.heroMainSkill(id);
    if (skill && cfg[String(skill)] && Number(cfg[String(skill)].research_num) > 0) skills.add(skill);
  }
  return [...skills].sort((a, b) => a - b);
}

function grantAllSkills(char) {
  const schema = require('./schema99991');
  const before = world.skillLibrary(char);
  const research = world.ensureResearched(char);
  const ids = allResearchableSkills();
  if (!ids.length) throw new Error('可拆解战法配置为空');
  for (const id of ids) {
    const previous = research[String(id)] || {};
    research[String(id)] = { ...previous, num: Math.max(1, Number(previous.num) || 0), progress: 100 };
  }
  const library = world.skillLibrary(char);
  const ops = ids.map(id => {
    const entry = library.get(id);
    const row = schema.typedEconomyRow('Tb_user_skill', {
      skill_id_u: world.researchedSkillUid(id), skill_id: id, userid: char.userid,
      learned_hero: entry.learnedHero, learned_num: entry.learnedNum, researched_num: entry.num,
      research_progress: entry.progress, skill_type: 1, skill_state: 1,
    });
    return before.has(id) ? schema.updateRow('Tb_user_skill', row) : [1, 'Tb_user_skill', row];
  });
  char.allSkillsTestGrant = { ids };
  world.saveChars(char);
  return { count: ids.length, frames: batchOps(ops, 100) };
}

module.exports = { splitSnapshot, batchOps, allResearchableSkills, grantAllSkills };
