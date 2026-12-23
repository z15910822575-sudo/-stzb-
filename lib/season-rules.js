'use strict';

// Shared rules are defaults. Season overrides are loaded at process start.
const config = require('../config/season-rules.json');
const SEASONS = Object.freeze(Object.keys(config.seasons));
const hasSeason = id => Object.prototype.hasOwnProperty.call(config.seasons, id);
for (const id of SEASONS) {
  const r = { ...config.defaults, ...config.seasons[id] };
  if (r.nextSeason !== null && !hasSeason(r.nextSeason)) throw new Error('Invalid next season: ' + id);
  if (!['transfer', 'reset_source'].includes(r.inheritSkillMode) ||
      !['fixed', 'native'].includes(r.cityRecovery) ||
      !Array.isArray(r.taishiCampServerIds)) throw new Error('Invalid season rules: ' + id);
}
const freezeRules = r => Object.freeze({
  ...r, taishiCampServerIds: Object.freeze([...r.taishiCampServerIds])
});
const profiles = new Map(SEASONS.map(id => [id, freezeRules({ ...config.defaults, ...config.seasons[id] })]));
const unknown = freezeRules(config.defaults);

function seasonId(server) { return server?.season || 's1'; }
function rulesFor(server) { return profiles.get(seasonId(server)) || unknown; }
function rulesForId(serverId) { return rulesFor(require('./servers').get(serverId)); }
function nextSeason(season) { return profiles.get(season)?.nextSeason || null; }

const CREATABLE_SEASONS = Object.freeze(SEASONS.filter(id => !config.seasons[id].legacy));
module.exports = { SEASONS, CREATABLE_SEASONS, seasonId, rulesFor, rulesForId, nextSeason };
