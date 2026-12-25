'use strict';
// Collection cards are exchanged first and then dismantled through normal skill research.
const catalogs = { s2: require('../data/seasons/s2/hero-exchanges.json').exchanges };
const byHero = new Map(Object.values(catalogs).flat().map(x => [x.heroId, x]));
const bySkill = new Map(Object.values(catalogs).flat().map(x => [x.skillId, x]));
const heroes = require('../data/hero_cfg.json');
const stars = require('../data/hero_star.json');
const seasonRules = require('./season-rules');

function catalog(serverId) {
  const key = seasonRules.rulesForId(serverId).collectionCatalog;
  return key ? catalogs[key] || [] : [];
}
function byHeroId(id) { return byHero.get(Number(id)); }
function bySkillId(id) { return bySkill.get(Number(id)); }
function matches(condition, hero) {
  const id = Number(hero.heroId), cfg = heroes[id];
  if (!cfg || !Number(stars[id])) return false;
  if (condition.heroId && id !== condition.heroId) return false;
  if (condition.quality.length && !condition.quality.includes(Number(stars[id]) - 2)) return false;
  if (condition.country.length && !condition.country.includes(Number(cfg.f3))) return false;
  return true;
}
// Each submitted card fills one distinct slot. Earlier submissions remain in the record.
function matchMaterials(conditions, cards, complete = true) {
  const slots = conditions.flatMap(c => Array(Number(c.count)).fill(c));
  if (!cards.length || cards.length > slots.length || (complete && slots.length !== cards.length)) return false;
  const assigned = Array(slots.length).fill(-1);
  function assign(card, seen) {
    for (let i=0; i<slots.length; i++) {
      if (seen.has(i) || !matches(slots[i], cards[card])) continue;
      seen.add(i);
      if (assigned[i] < 0 || assign(assigned[i], seen)) { assigned[i]=card; return true; }
    }
    return false;
  }
  return cards.every((_, i) => assign(i, new Set()));
}
function validate(char, serverId, exchangeId, rawUids) {
  const entry = catalog(serverId).find(x => x.id === Number(exchangeId));
  if (!char || !entry) return {ok:false,error:'exchange_unavailable'};
  const previous = char.heroExchanges?.[entry.id];
  if (previous?.complete) return {ok:false,error:'already_exchanged'};
  const uids = Array.isArray(rawUids) ? rawUids.map(Number) : [];
  if (!uids.length || uids.some(x => !Number.isSafeInteger(x) || x <= 0) ||
      new Set(uids).size !== uids.length) return {ok:false,error:'invalid_material'};
  const cards = uids.map(id => (char.heroes || []).find(h => Number(h.id) === id));
  const inArmy = id => (char.armies || []).some(a =>
    ['front','middle','base','counsellor'].some(k => Number(a[k]) === id));
  if (cards.some((h,i) => !h || Number(h.armyId) || inArmy(uids[i])))
    return {ok:false,error:'invalid_material'};
  const priorIds = String(previous?.heroCost || '').split(',').filter(Boolean).map(Number);
  const all = [...priorIds.map(heroId => ({heroId})), ...cards];
  if (!matchMaterials(entry.conditions, all, false)) return {ok:false,error:'material_mismatch'};
  const complete = matchMaterials(entry.conditions, all);
  return {ok:true,entry,cards,uids,previous,complete,heroIds:all.map(h => Number(h.heroId))};
}
function exchange(userid, serverId, exchangeId, uids) {
  const world = require('./world');
  const char = world.getCharacter(userid, serverId);
  const check = validate(char, serverId, exchangeId, uids);
  if (!check.ok) return check;
  const refunds = [];
  for (const uid of check.uids) {
    const take = world.consumeHeroMaterial(char, serverId, uid, 1);
    if (take.refund) refunds.push(take.refund);
  }
  const hero = check.complete ? world.addHero(userid, serverId, check.entry.heroId, {level:50,deferSave:true}).hero : null;
  char.heroExchanges ||= {};
  char.heroExchanges[check.entry.id] = {heroExchangeId:check.entry.id,
    heroCost:check.complete ? '' : check.heroIds.join(','), complete:check.complete};
  world.saveChars(char);
  return {ok:true,char,entry:check.entry,removed:check.uids,refunds,hero,
    complete:check.complete, existed:!!check.previous};
}
function row(char, id) {
  return [Number(id), Number(char.userid), Number(id), String(char.heroExchanges?.[id]?.heroCost || '')];
}
function flags(char) {
  return Object.entries(char.heroExchanges || {}).filter(([,v]) => v.complete)
    .map(([id]) => id + ',1;').join('');
}
module.exports = {catalog, byHeroId, bySkillId, matchMaterials, validate, exchange, row, flags};
