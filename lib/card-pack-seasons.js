'use strict';
// 未确认适用范围的卡包保留原来的开放范围，交由运营归类。
const DEFAULT_SCOPES = {
  101:'all', 801:'all', 1910:'all',
  281:'s1', 901:'s1', 902:'s1', 903:'s1', 904:'s1', 905:'s1',
};
const SCOPES = ['s1','all','unclassified'];
const seasonRules = require('./season-rules');
const { SEASONS } = seasonRules;
function scopeFor(id, value = {}) {
  const explicit = value.scopes?.[id];
  if (SCOPES.includes(explicit)) return explicit;
  const previous = value.categories?.[id];
  if (previous === 's1') return 's1';
  if (previous === 'common') return 'all';
  if (previous === 'conquest' || previous === 'unclassified') return 'unclassified';
  return DEFAULT_SCOPES[id] || 'unclassified';
}
function categoryFor(id) { return scopeFor(id); }
function seasonFor(server) {
  return seasonRules.seasonId(server);
}
// The classic client uses the final digit of cfg_db_id for its season.
// Keep the existing wire value for seasons whose templates are not supported here.
function classicSeasonNumber(server) {
  return seasonRules.rulesFor(server).classicSeasonNumber;
}
function classicServerListConfigId(server, previousValue) {
  return seasonRules.rulesFor(server).serverListConfigId ?? previousValue;
}
function pendingAvailability(id, value = {}) {
  const saved = value.legacyAvailability?.[id];
  if (saved && typeof saved.s1 === 'boolean' && typeof saved.other === 'boolean') return saved;
  if (value.seasonIds && Array.isArray(value.seasonIds.s1) && Array.isArray(value.seasonIds.conquest)) {
    return {s1:value.seasonIds.s1.map(Number).includes(Number(id)), other:value.seasonIds.conquest.map(Number).includes(Number(id))};
  }
  return {s1:true, other:true};
}
function resolvePackIds(value, season) {
  const ids = Array.isArray(value?.ids) ? value.ids.map(Number) : [];
  if (!season) return ids;
  const isS1 = season === 's1';
  return ids.filter(id => {
    const scope = scopeFor(id, value);
    if (scope === 'all') return true;
    if (scope === 's1') return isS1;
    const prior = pendingAvailability(id, value);
    return isS1 ? prior.s1 : prior.other;
  });
}
module.exports = { DEFAULT_SCOPES, SCOPES, SEASONS, scopeFor, categoryFor, seasonFor, classicSeasonNumber, classicServerListConfigId, pendingAvailability, resolvePackIds };
