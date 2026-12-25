'use strict';

// 国家国策的状态与效果。规则可由服务器配置覆盖。
const defaults = {
  techPerCity: 200, techThresholds: [0, 200, 400], cost: 200,
  strategies: {
    1: { name: '师辎不绝', duration: 48 * 3600, prepare: 0, cooldown: 0 },
    2: { name: '坚壁清野', duration: 36 * 3600, prepare: 0, cooldown: 0 },
    3: { name: '强袭', duration: 6 * 3600, prepare: 6 * 3600, cooldown: 0 }
  }
};
let config = defaults;
try {
  const custom = require('../data/nation_strategy_config.json');
  config = { ...defaults, ...custom, strategies: { ...defaults.strategies, ...custom.strategies } };
} catch (e) { if (e.code !== 'MODULE_NOT_FOUND') throw e; }
const N = () => require('./nation');
const W = () => require('./world');
const S = () => require('./npc-siege');
const U = () => require('./union');
const now = () => Math.floor(Date.now() / 1000);
const num = v => Number(v) || 0;
function unionIds(n) { return new Set([num(n?.unionId), ...(n?.memberUnionIds || []).map(Number)].filter(Boolean)); }
function nationFor(c) {
  if (!c || c.fallen) return null;
  const u = U().unionOfChar(c);
  if (!u) return null;
  return N().activeNations(c.serverId).find(n => unionIds(n).has(num(u.id))) || null;
}
function active(n, id, t = now()) {
  if (!n || num(n.state) !== 1) return null;
  return (n.strategies || []).find(s => num(s.id) === num(id) && num(s.begin) <= t && num(s.end) > t) || null;
}
function forCharacter(c, id, t = now()) { return active(nationFor(c), id, t); }
function tech(n) {
  const ids = unionIds(n);
  const cities = new Set(S().owned(n.sid).filter(s => ids.has(num(s.unionId))).filter(s => {
    const city = W().npcCityAt(s.wid);
    return city && num(city.city_type) === 8 && num(city.param) < 100000;
  }).map(s => num(s.wid)));
  const earned = cities.size * Math.max(0, num(config.techPerCity));
  const thresholds = config.techThresholds.map(Number);
  const level = Math.max(1, thresholds.filter(v => earned >= v).length);
  const spent = num(n.strategyTechSpent);
  return { earned, spent, available: Math.max(0, earned - spent), level };
}
function advance(n, t = now()) {
  if (!Array.isArray(n.strategies)) return false;
  const current = n.strategies.filter(s => num(s.end) > t);
  const id = current.length ? num(current[current.length - 1].id) : 0;
  const changed = current.length !== n.strategies.length || num(n.strategy) !== id;
  n.strategies = current;
  n.strategy = id;
  return changed;
}
function start(n, id, county, t = now()) {
  const rule = config.strategies[id];
  if (!rule || ![1, 2, 3].includes(num(id))) return { ok: false, error: 'bad_strategy' };
  advance(n, t);
  const info = tech(n);
  if (info.level < 2) return { ok: false, error: 'tech_level' };
  const running = n.strategies || [];
  if (running.some(s => num(s.id) === num(id))) return { ok: false, error: 'strategy_running' };
  if (running.length >= (info.level >= 3 ? 2 : 1)) return { ok: false, error: 'strategy_limit' };
  const uses = n.strategyUses ||= {};
  if (num(uses[id]) >= Math.min(2, info.level - 1)) return { ok: false, error: 'strategy_used' };
  if (num(n.strategyCooldown?.[id]) > t) return { ok: false, error: 'strategy_cooldown' };
  if (info.available < num(config.cost)) return { ok: false, error: 'tech_not_enough' };
  if (num(id) === 2) {
    const groups = require('./nation-protection').countyGroups();
    const cities = groups.get(num(county));
    const owned = new Set(S().owned(n.sid).filter(s => unionIds(n).has(num(s.unionId))).map(s => num(s.wid)));
    if (!cities?.length || !cities.every(c => owned.has(num(c.wid)))) return { ok: false, error: 'county_required' };
  }
  const begin = t + Math.max(0, num(rule.prepare));
  const end = begin + Math.max(1, num(rule.duration));
  (n.strategies ||= []).push({ id: num(id), county: num(county), begin, end });
  (n.strategyCooldown ||= {})[id] = end + Math.max(0, num(rule.cooldown));
  uses[id] = num(uses[id]) + 1;
  n.strategyTechSpent = num(n.strategyTechSpent) + num(config.cost);
  n.strategy = num(id);
  return { ok: true, strategy: num(id), begin, end };
}
function fortification(c, wid) {
  const s = forCharacter(c, 2);
  if (!s) return false;
  const { x, y } = W().widXY(num(wid));
  return num(W().junxianAt(x, y)?.junxian_id) === num(s.county);
}
function assaultAllowed(c, from, to) {
  if (!forCharacter(c, 3)) return false;
  return W().widDistance(num(from), num(to)) <= 12;
}
function constructionSeconds(c, seconds) {
  return forCharacter(c, 2) ? Math.max(1, num(config.fortificationBuildSeconds) || 16200) : seconds;
}
// 商品编号需与客户端市井配置一致。每个资源包独立于普通市井刷新。
function marketPacks(c, t = now()) {
  if (!Array.isArray(config.marketGoods) || !config.marketGoods.length) return [];
  const s = forCharacter(c, 1, t);
  if (!s) return [];
  const slot = Math.floor((t - num(s.begin)) / 43200);
  const stamp = [s.begin, slot].join(',');
  const saved = c.nationMarketPacks;
  const bought = saved && saved.stamp === stamp ? saved.bought || [] : [];
  return (config.marketGoods || []).filter(g => num(g.id) && ['wood','stone','iron','food'].includes(g.resource)
    && ['money','yufu'].includes(g.currency) && num(g.amount) > 0 && num(g.cost) > 0)
    .map(g => ({ ...g, bought: bought.includes(num(g.id)) ? 1 : 0, stamp }));
}
function buyMarketPack(c, id, quantity, t = now()) {
  const pack = marketPacks(c, t).find(g => num(g.id) === num(id));
  if (!pack) return null;
  if (num(quantity) !== 1 || pack.bought) return { error: 'invalid' };
  const res = W().tickRes(c, { persist: false });
  if (num(res[pack.currency]) < num(pack.cost)) return { error: 'resource_not_enough' };
  const cap = Number(res[pack.resource + 'Max']);
  if (Number.isFinite(cap) && num(res[pack.resource]) + num(pack.amount) > cap) return { error: 'storage_full' };
  res[pack.currency] -= num(pack.cost);
  res[pack.resource] = num(res[pack.resource]) + num(pack.amount);
  if (!c.nationMarketPacks || c.nationMarketPacks.stamp !== pack.stamp)
    c.nationMarketPacks = { stamp: pack.stamp, bought: [] };
  c.nationMarketPacks.bought.push(num(id));
  W().saveChars(c);
  return { market: true, user: true, res: true };
}
function assault(uid, sid, wid, armyId) {
  const c = W().getCharacter(uid, sid);
  if (!c || !forCharacter(c, 3)) return { ok: false, error: 'strategy_inactive' };
  const army = (c.armies || []).find(a => num(a.armyId) === num(armyId));
  if (!army) return { ok: false, error: 'army_required' };
  const from = num(army.resideWid || army.lastResideWid || c.cityWid);
  if (!assaultAllowed(c, from, wid)) return { ok: false, error: 'too_far' };
  return W().startMarch(uid, sid, armyId, wid, { nationAssault: true });
}
module.exports = { config, nationFor, active, forCharacter, tech, advance, start, fortification,
  constructionSeconds, assaultAllowed, assault, marketPacks, buyMarketPack };
