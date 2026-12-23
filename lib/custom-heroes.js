'use strict';
const definition = require('../data/custom_heroes.json').yingzheng;
const heroId = definition.clientHeroId;
const skillId = definition.clientSkillId;
function isCustom(id) { return Number(id) === heroId; }
function stats(level = 1) {
  return Object.fromEntries(Object.entries(definition.base).map(([key, value]) =>
    [key, value + Math.max(0, Number(level) - 1) * definition.growth[key]]));
}
function heroConfig() {
  const row = Array(57).fill(0);
  Object.assign(row, { 0: heroId, 1: definition.name, 3: 5, 4: 4, 5: 35, 6: 1, 7: 3,
    8: 9000, 9: 11000, 10: 10000, 11: 1500, 12: 1200, 13: 180, 14: 280,
    15: 230, 16: 25, 17: 120, 18: skillId, 28: 0, 33: 1 });
  return { id: heroId, name: definition.name, f3: 5, f4: 4, f5: 35, f6: 1,
    atk: 9000, def: 11000, siege: 1200, spd: 15, range: 3, raw: row };
}
const skill = { id: skillId, name: '天下归一', type: 'command', quality: '6-红',
  typeText: '指挥', prob: 1, probMax: 1, distance: 5, prepare: 0,
  dmgRate: 0, buffValue: 0, healRate: 0, effects: [], kinds: [] };
module.exports = { definition, heroId, skillId, isCustom, stats, heroConfig, skill };
