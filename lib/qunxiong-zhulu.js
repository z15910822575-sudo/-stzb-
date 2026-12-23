'use strict';

// S2 的可选主题。未启用的区服继续使用经典 S2 规则。
const cfg = require('../config/qunxiong-zhulu.json');
const servers = () => require('./servers');
const byId = id => cfg.factions.find(f => f.id === id) || null;
const enabled = sid => servers().get(sid)?.scenario === 'qunxiong_zhulu' &&
  servers().get(sid)?.season === 's2';

function resolve(c) {
  if (!c) return null;
  if (byId(c.qunxiongFaction)) return byId(c.qunxiongFaction);
  return cfg.factions.find(f => f.region === Number(c.regionId)) ||
    byId(cfg.legacyRegions[String(c.regionId)]) || null;
}
function faction(c) { return c && enabled(c.serverId) ? resolve(c) : null; }
function birthRegionIds(sid) {
  return enabled(sid) ? cfg.factions.map(f => f.region) : null;
}
function initialize(c) {
  const f = faction(c);
  if (!f || c.qunxiongFaction) return;
  c.qunxiongFaction = f.id;
  if (f.tech?.initialCoin) {
    const res = require('./world').ensureRes(c);
    res.money = (Number(res.money) || 0) + f.tech.initialCoin;
  }
}
const tech = c => faction(c)?.tech || {};
const heroType = h => Number(h?.heroType) || Number(require('../data/hero_cfg.json')[String(h?.heroId)]?.f6) || 0;
function landProduction(c, wid, output) {
  const t = tech(c);
  if (!t.landProduction) return output;
  const x = Math.floor(Number(wid)/10000), y = Number(wid)%10000;
  if (require('./world').regionAt(x,y)?.id !== t.region) return output;
  const out = {...output};
  for (const [key, ratio] of Object.entries(t.landProduction))
    if (Number(out[key]) > 0) out[key] = Math.floor(Number(out[key]) * (1 + ratio));
  return out;
}
function farmReward(c, delta) {
  const ratio = tech(c).farmRatio || 0;
  return ratio ? Object.fromEntries(Object.entries(delta).map(([k,v]) => [k,Math.floor(v*(1+ratio))])) : delta;
}
function recruitTime(c) { return tech(c).recruitTime || 1; }
function recruitCost(c, h) { return heroType(h) === 3 ? (tech(c).cavalryCost || 1) : 1; }
function march(c, army) {
  const speed = tech(c).cavalrySpeed;
  if (!speed) return 1;
  const heroes = ['front','middle','base'].map(k => (c.heroes || []).find(h => Number(h.id) === Number(army?.[k]))).filter(Boolean);
  return heroes.length && heroes.every(h => heroType(h) === 3) ? speed : 1;
}
const landLimit = c => Number(tech(c).landLimit) || 0;
const energy = c => (Number(tech(c).energy) || 0) * 10000;
const trainingRatio = c => Number(tech(c).trainingRatio) || 0;
function fortBonus(c) { return Number(tech(c).fortDurability) || 0; }
function campDiscount(c) { return Number(tech(c).campPointDiscount) || 0; }
function towerBonus(c) { return Number(tech(c).towerVision) || 0; }
function constructionReduction(c) { return Number(tech(c).nationBuildReduction) || 0; }
function refresh(c, cost) { return cost; }
function marketItem(c, day) {
  const f = faction(c), goods = require('../data/economy_market.json');
  if (!f || !goods[String(f.market)]) return null;
  return { id: f.market, bought: c.qunxiongMarketDay === day ? 1 : 0, good: goods[String(f.market)] };
}
function reserved(sid, id) {
  return enabled(sid) && cfg.factions.some(f => f.market === Number(id));
}
function cityScore(city) {
  if (!city || Number(city.city_type) !== 8) return 0;
  const desc = String(city.description || '');
  if (/州州府|国都/.test(desc)) return cfg.zhouScore;
  return /郡治之所在|郡府/.test(desc) ? cfg.junScore : 0;
}
// 城池计入攻下它的角色所属阵营。历史城池优先读取占领者，其次读取同盟盟主。
function calculate({server, characters, unions, cities, states, hallLevel, renownLevel}) {
  const chars = new Map(characters.map(c => [Number(c.userid), c]));
  const unionMap = new Map(unions.map(u => [Number(u.id), u]));
  const scores = new Map(cfg.factions.map(f => [f.id, {
    id: f.id, name: f.name, capital: f.capital, score: 0, ownsCapital: false
  }]));
  for (const city of cities) {
    const points = cityScore(city), s = states[city.wid];
    if (!points || !s || (!Number(s.unionId || s.union_id) && !Number(s.ownerUid || s.owner))) continue;
    const u = unionMap.get(Number(s.unionId || s.union_id));
    const f = byId(s.qunxiongFaction) || resolve(chars.get(Number(s.capturedBy || s.ownerUid || s.owner || u?.leaderUid)));
    const row = f && scores.get(f.id);
    if (!row) continue;
    row.score += points;
    if (Number(city.wid) === f.capital) row.ownsCapital = true;
  }
  const standings = [...scores.values()].sort((a,b) => b.score-a.score || a.id.localeCompare(b.id));
  let previous = -1, rank = 0;
  standings.forEach((s,i) => {
    if (s.score !== previous) rank = i + 1;
    previous = s.score; s.position = rank;
    s.rank = !s.ownsCapital || rank > (cfg.fourthPlace?.enabled ? 4 : 3) ? '乱世' :
      rank === 1 && s.score >= cfg.conquestScore ? '征服' : '割据';
  });
  const people = new Map();
  for (const c of characters) {
    const f = resolve(c);
    if (!f) continue;
    const list = people.get(f.id) || [];
    list.push({ c, merit: Math.max(0, Math.floor(Number(c.res?.wu_xun_total) || 0)) });
    people.set(f.id, list);
  }
  const positions = new Map();
  for (const list of people.values()) {
    list.sort((a,b) => b.merit-a.merit || Number(a.c.userid)-Number(b.c.userid));
    list.forEach((p,i) => positions.set(Number(p.c.userid), {merit:p.merit, position:i+1}));
  }
  const recipients = characters.map(c => {
    const f = resolve(c), standing = f && scores.get(f.id);
    const p = positions.get(Number(c.userid)) || {merit:0,position:Infinity};
    const hall = Math.max(0, Number(hallLevel(c)) || 0), eligible = hall >= cfg.minHall;
    const rank = eligible && p.merit >= cfg.minMerit && standing ? standing.rank : '乱世';
    let pack = { id:792, total:8, free:0 }, sp = 0;
    if (rank === '征服') {
      const free = p.position <= 10 ? 5 : p.position <= 50 ? 4 : p.position <= 150 ? 3 : p.position <= 380 ? 2 : 1;
      pack = p.position <= 380 ? {id:791,total:20,free} : {id:792,total:20,free};
      sp = free;
    } else if (rank === '割据' && standing.position === 1) {
      pack = {id:792,total:20,free:0};
    } else if (rank === '割据') {
      if (standing.position === 4) {
        pack = {id:792,total:cfg.fourthPlace.packTotal,free:cfg.fourthPlace.free};
      } else {
      const second = standing.position === 2;
      const free = second ? (p.position <= 10 ? 4 : p.position <= 50 ? 3 : p.position <= 150 ? 2 : p.position <= 380 ? 1 : 0)
        : (p.position <= 100 ? 2 : p.position <= 380 ? 1 : 0);
      pack = {id:792,total:second ? (free ? 20 : 15) : (free ? 15 : 10),free};
      if (second && !free) pack.total = 15;
      sp = free;
      }
    }
    const material = rank === '征服' ? (p.position <= 380 ? 3 : 2) : rank === '割据' ?
      (standing.position === 4 ? 0 : standing.position === 1 ? 2 : standing.position === 2 ? (p.position <= 380 ? 2 : 1) : (p.position <= 380 ? 1 : 0)) : 0;
    return { uid:Number(c.userid), name:String(c.name || ''), hall, eligible, rank, renownLevel:Math.max(1,Number(renownLevel(c))||1),
      unionId:Number(c.unionId)||0, unionName:'', faction:f?.id || '', merit:p.merit, factionPosition:Number.isFinite(p.position)?p.position:0,
      reward:material ? [[48,material],[49,material]] : [],
      packs:eligible ? [pack, ...(sp ? [{id:704,total:sp,free:sp}] : [])] : [] };
  }).sort((a,b) => a.uid-b.uid);
  return {serverId:Number(server.id), season:server.season, openTime:Number(server.openTime),
    scenario:'qunxiong_zhulu', standings, recipients};
}
module.exports = { cfg, byId, enabled, faction, birthRegionIds, initialize, recruitTime, march,
  refresh, marketItem, reserved, cityScore, calculate, landProduction, farmReward, recruitCost, landLimit, energy, trainingRatio, tech, fortBonus, campDiscount, towerBonus, constructionReduction };
