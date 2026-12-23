'use strict';
const cfg = require('../data/hero_cfg.json');
const stars = require('../data/hero_star.json');
const MAX_HEROES = 20;

function search(query, isRealHero) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return [];
  return Object.values(cfg).filter(h => h && (String(h.name || '').toLowerCase().includes(q)
    || String(h.nick || '').toLowerCase().includes(q) || String(h.id) === q) && isRealHero(h.id))
    .sort((a,b) => Number(b.name === q) - Number(a.name === q)
      || (Number(stars[b.id]) || 0) - (Number(stars[a.id]) || 0) || a.id - b.id)
    .slice(0, 50).map(h => ({id: Number(h.id), name: h.name, star: Number(stars[h.id]) || 0}));
}
function validate(input, isRealHero) {
  if (input == null) return {ok:true, heroes:[]};
  if (!Array.isArray(input)) return {ok:false, error:'武将附件格式错误'};
  const counts = new Map();
  let total = 0;
  for (const pair of input) {
    if (!Array.isArray(pair) || pair.length !== 2) return {ok:false, error:'武将附件格式错误'};
    const id = Number(pair[0]), count = Number(pair[1]);
    if (!Number.isSafeInteger(id) || !cfg[id] || !isRealHero(id)) return {ok:false, error:'无效武将 ID：' + id};
    if (!Number.isSafeInteger(count) || count < 1 || (total += count) > MAX_HEROES)
      return {ok:false, error:'每封邮件武将总数需为 1~' + MAX_HEROES + ' 的整数'};
    counts.set(id, (counts.get(id) || 0) + count);
  }
  return {ok:true, heroes:Array.from(counts)};
}
function name(id) { return cfg[id]?.name || String(id); }
module.exports = {search, validate, name, MAX_HEROES};
