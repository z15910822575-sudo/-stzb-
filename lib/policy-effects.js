'use strict';

// Client policy details use basis points for ratios and value_show_unit for points.
const cfg = require('../data/policy_cfg.json');
const heroes = require('../data/hero_cfg.json');
// Policy identifiers come from the static, require-loaded configuration.
const idLists = new Map();
const ids = s => {
  const key = String(s || '');
  if (!idLists.has(key)) idLists.set(key, key.split(',').map(Number).filter(Boolean));
  return idLists.get(key);
};
// Static configuration is require-loaded. Cache its expansion, never player effects.
const detailsByPolicy = new Map();
function policyDetails(id) {
  if (!detailsByPolicy.has(id)) {
    detailsByPolicy.set(id, ids(cfg.policies[id]?.details).map(k => cfg.details[k]).filter(Boolean));
  }
  return detailsByPolicy.get(id);
}
const detailNumbers = new WeakMap();
function parsedDetail(d) {
  if (!detailNumbers.has(d)) detailNumbers.set(d, {
    values: String(d.values || '').split(',').filter(Boolean).map(Number),
    factors: String(d.factors || '').split(';').filter(Boolean).map(x => x.split(',').map(Number)),
  });
  return detailNumbers.get(d);
}
const raw = h => heroes[String(h?.heroId)]?.raw || [];
const pid = h => Number(h?.policyFeature) || Number(raw(h)[39]) || 0;
const normal = c => (c.heroes || []).filter(h => Number(h.policyState) === 2);
// 角色加载会逐个同步体力，共用本次同步中的政策快照，避免每张卡重新过滤整个武将库。
function heroEffectContext(c) {
  const activeHeroes = normal(c);
  const active = activeHeroes.map(h => ({ hero: h, id: pid(h), level: Number(h.policyLevel) || 1, wid: Number(h.policyWid) || 0 }));
  for (const id of Object.keys(c?.systemPolicies || {})) active.push({ id: Number(id), level: 1, wid: 0 });
  return { character: c, heroes: activeHeroes, active };
}
const contextFor = (c, context) => context && context.character === c && Array.isArray(context.heroes) && Array.isArray(context.active) ? context : null;
// 与 entries() 的启用条件一致。没有施政时跳过部队和城池查询。
const hasActivePolicies = c => !!c && (
  Object.keys(c.systemPolicies || {}).length > 0 ||
  (c.heroes || []).some(h => Number(h.policyState) === 2)
);
const country = h => Number(raw(h)[3]) || 0;
const troop = h => Number(h?.heroType) || Number(raw(h)[6]) || 0;
function entries(c, effects, context) {
  const cache = contextFor(c, context);
  const allowed = new Set(effects);
  const active = cache ? cache.active : normal(c).map(h => ({ hero: h, id: pid(h), level: Number(h.policyLevel) || 1, wid: Number(h.policyWid) || 0 }));
  if (!cache) for (const id of Object.keys(c.systemPolicies || {})) active.push({ id: Number(id), level: 1, wid: 0 });
  const out = [];
  for (const a of active) for (const d of policyDetails(a.id)) {
    if (allowed.has(d.effect)) out.push({ ...a, d });
  }
  return out;
}
function countCountry(list, arg, source) {
  return list.filter(h => h !== source && country(h) === arg).length;
}
function condition(c, a, context) {
  const cache = contextFor(c, context);
  const d = a.d;
  if (Number(d.compareType) !== 2 || !String(d.condition || '').trim()) return true;
  const list = cache ? cache.heroes : normal(c), source = a.hero;
  return String(d.condition || '').split(';').filter(x => x.trim()).some(s => {
    const [type, arg, threshold, judge] = s.split(',').map(Number);
    let n;
    if (type === 1) n = countCountry(list, arg, source);
    else if (type === 2) n = list.filter(h => h !== source && troop(h) === arg).length;
    else if (type === 4) { n = require('./renown').current(c); return threshold === 1 && n > arg; }
    else if (type === 5) {
      const counts = [1,2,3,4,5,6].map(k => list.filter(h => country(h) === k).length);
      return counts[arg - 1] > 0 && counts[arg - 1] === Math.max(...counts);
    } else if (type === 8) n = countCountry(list, country(source), source);
    else return false; // Unknown client condition must never grant a bonus.
    return judge === 1 && n > threshold;
  });
}
function amount(c, a, seen = new Set(), context) {
  const cache = contextFor(c, context);
  const d = a.d;
  if (!condition(c, a, cache) || seen.has(d.id)) return 0;
  const { values, factors } = parsedDetail(d);
  if (!values.length) return 0;
  let v = values[Math.min(values.length - 1, Math.max(0, a.level - 1))] || 0;
  const list = cache ? cache.heroes : normal(c);
  if (factors.length) {
    let total = 0;
    for (const factor of factors) {
      const [type, arg] = factor;
      if (type === 1) total += v * list.filter(h => Number(h.policyLevel) >= arg).length;
      else if (type === 2) {
        const policies = [...list.map(h => pid(h)), ...Object.keys(c.systemPolicies || {}).map(Number)];
        total += v * policies.filter(id => Number(cfg.policies[id]?.category) === arg).length;
      } else if (type === 3) total += v * countCountry(list, arg, a.hero);
      else if (type === 5) {
        const ref = cfg.details[arg];
        if (!ref) return 0;
        total += amount(c, { ...a, d: ref }, new Set([...seen, d.id]), cache) * (d.calc === 2 ? 10000 : Number(d.showUnit) || 1);
      } else if (type === 7) total += v * Math.min(25, Number(c.farmCount) || 0);
      else return 0; // Time-dependent factors need their own event clock.
    }
    v = total;
  }
  v *= Number(d.sign) === 1 ? -1 : 1;
  return d.calc === 2 ? v / 10000 : v / (Number(d.showUnit) || 1);
}
function armyContext(c, h) {
  const army = (c.armies || []).find(a => Number(h?.armyId) && Number(a.armyId) === Number(h.armyId));
  if (!army) return { army: null, members: [], wid: 0 };
  const members = ['front','middle','base'].map(k => (c.heroes || []).find(x => Number(army[k]) && Number(x.id) === Number(army[k]))).filter(Boolean);
  const residence = Number(army.resideWid) || 0;
  const fort = (c.forts || []).some(f => Number(f.wid) === residence && !Number(f.endTime));
  const wid = fort ? residence : require('./city-buildings').armyCityWid(c, army);
  return { army, members, wid };
}
const camps = { 汉:1, 魏:2, 蜀:3, 吴:4, 群:5, 晋:6 };
const troops = { 步兵:1, 弓兵:2, 骑兵:3 };
const resources = { 木材:'wood', 石料:'stone', 铁矿:'iron', 粮草:'food', 铜钱:'coin' };
function recruitScope(c, a, h, ctx) {
  let t = String(a.d.description || '');
  // Client evaluates these two details using the lowest current troop count.
  if ([1101630,1101631].includes(a.d.id)) t=t.replace('前锋','当前兵力最少');
  const advisor = t.match(/([汉魏蜀吴群晋])阵营文臣担任参军/);
  if (advisor && country(a.hero) !== camps[advisor[1]]) return false;
  if (advisor) t = t.replace(advisor[0], '参军');
  if (t.includes('参军') && (!a.wid || a.wid !== ctx.wid)) return false;
  if (/势力设施征兵/.test(t) && cityKind(c,ctx.wid)) return false;
  if (t.includes('前锋') && Number(ctx.army?.front) !== Number(h.id)) return false;
  if (t.includes('当前兵力最少')) {
    const min = Math.min(...ctx.members.map(x => Number(x.hp) || 0));
    const match = (Number(h.hp) || 0) === min;
    if (t.includes('除当前兵力最少') ? match : !match) return false;
  }
  if (t.includes('部队当前兵力低于上限50%')) {
    const w = require('./world');
    const hp = ctx.members.reduce((n,x) => n + (Number(x.hp) || 0), 0);
    const max = ctx.members.reduce((n,x) => n + w.heroHpMax(x,c), 0);
    if (!(max > 0 && hp < max * .5)) return false;
  }
  // Explicit conditions involving another hero, or named heroes, refer to a squad.
  if (/关羽或张飞上阵/.test(t)) {
    if (!ctx.members.some(x => ['关羽','张飞'].includes(raw(x)[1]))) return false;
  } else if (t.includes('所在部队') && a.d.targetHeroes && !t.includes('如果')) {
    const targets = ids(a.d.targetHeroes).map(id => Number(heroes[String(id)]?.raw?.[23]) || id);
    if (!ctx.members.some(x => targets.includes(Number(raw(x)[23]) || Number(x.heroId)))) return false;
  }
  if (/如果曹操也在施政/.test(t) && !normal(c).some(x => raw(x)[1] === '曹操')) return false;
  if (/如果孙权已在该城上阵/.test(t) && !ctx.members.some(x => raw(x)[1] === '孙权')) return false;
  if (/如果董卓位于该分城上阵/.test(t) && !ctx.members.some(x => raw(x)[1] === '董卓')) return false;
  const campMatches = [...t.matchAll(/([汉魏蜀吴群晋])(?:国|阵营)/g)].map(m => camps[m[1]]);
  if (campMatches.length && !campMatches.includes(country(h))) return false;
  const typeMatches = Object.entries(troops).filter(([name]) => t.includes(name)).map(([,v]) => v);
  if (typeMatches.length && !typeMatches.includes(troop(h))) return false;
  // These need map, weather, attribute, event or special troop context not supplied by recruitment.
  const remainder = t.replace(/如果曹操也在施政|如果孙权已在该城上阵|如果董卓位于该分城上阵|如果关羽或张飞上阵/g, '');
  if (t.includes('女性') && Number(raw(h)[22]) !== 1) return false;
  const stats = /谋略大于攻击|谋略高于(\d+)|攻击成长大于(\d+)/.exec(t);
  if (stats) {
    const attr=require('./hero-attributes'), values=attr.stats(h);
    if (stats[0]==='谋略大于攻击' && !(values.int>values.atk)) return false;
    if (stats[1] && !(values.int>Number(stats[1]))) return false;
    if (stats[2] && !(attr.grow(h,0)/100>Number(stats[2]))) return false;
  }
  const remainderChecked = remainder.replace(/谋略大于攻击|谋略高于\d+|攻击成长大于\d+|女性/g,'');
  if (/灾害|雨天|晴天|夜间|深夜|谋略|攻击成长|女性|象兵|蛮兵|藤甲兵|所在州|境内|范围内|坚守期间|当前总兵力最少|纯|野外|每有|每施政|数量施政最多|其他.{0,4}武将施政|如果|若|标题|称号/.test(remainderChecked)) return false;
  return true;
}
function recruit(c, h) {
  const costs = { wood: 0, iron: 0, food: 0, coin: 0 };
  const times = new Map(), costGroups = new Map();
  if (!c || !h) return { time: 1, cost: 1, costs: {wood:1, iron:1, food:1, coin:1} };
  const ctx = armyContext(c,h);
  if (ctx.army) for (const a of entries(c, [2001,2002])) {
    if (!recruitScope(c,a,h,ctx)) continue;
    const value = amount(c,a);
    const group = a.wid ? 'city' : 'global';
    if (a.d.effect === 2001) times.set(group, (times.get(group) || 0) + value);
    else {
      const text = String(a.d.description || '');
      const selected = Object.entries(resources).filter(([name]) => text.includes(name)).map(([,k]) => k);
      const keys = selected.length ? selected : ['wood','iron','food'];
      if (!costGroups.has(group)) costGroups.set(group, {wood:0,iron:0,food:0,coin:0});
      for (const k of keys) costGroups.get(group)[k] += value;
    }
  }
  const multipliers = { wood:1, iron:1, food:1, coin:1 };
  for (const group of costGroups.values()) for (const k of Object.keys(multipliers)) multipliers[k] *= Math.max(0, 1 + group[k]);
  const time = [...times.values()].reduce((n,v) => n * Math.max(.01, 1+v), 1);
  return { time, cost: multipliers.wood, costs: multipliers };
}
module.exports = { entries, condition, amount, country, troop, normal, pid, raw, recruit, armyContext };

const resourceKeys = {1:'wood',2:'stone',3:'iron',4:'food',5:'coin'};
const four = ['wood','stone','iron','food'];
function resourceTargets(d) {
  const selected = ids(d.resTypes).map(x => resourceKeys[x]).filter(Boolean);
  return selected.length ? selected : four;
}
function cityKind(c, wid) {
  return Number(wid) === Number(c.cityWid) ? 'main' :
    (c.subcities || []).some(s => Number(s.wid) === Number(wid)) ? 'sub' : '';
}
// Conditions in these descriptions are not all encoded in vaild_condition.
function productionScope(c, a, base, wid) {
  const t = String(a.d.description || '');
  if (a.d.id === 3100410) return true; // Lowest-resource selection is handled separately.
  const renown = t.match(/名望达到(\d+)时/);
  if (renown && require('./renown').current(c) < Number(renown[1])*100) return false;
  const low = t.match(/(木材|石料|铁矿|粮草)产量低于(\d+)时/);
  const names = {木材:'wood',石料:'stone',铁矿:'iron',粮草:'food'};
  if (low && Number(base[names[low[1]]]) >= Number(low[2])) return false;
  const stock = t.match(/当(木材|石料|铁矿|粮草)仓储少于上限(\d+)%时/);
  if (stock && !(Number(c.res?.[names[stock[1]]]) < Number(c.res?.[names[stock[1]]+'Max'])*Number(stock[2])/100)) return false;
  if (a.d.effect === 1007) {
    if (!wid || !cityKind(c,wid)) return false;
    if (t.includes('主城') && !t.includes('分城') && cityKind(c,wid) !== 'main') return false;
    if (t.includes('分城') && !t.includes('主城') && cityKind(c,wid) !== 'sub') return false;
    if (t.includes('参军') && (!a.wid || a.wid !== Number(wid))) return false;
    const camp = t.match(/([汉魏蜀吴群晋])阵营文臣担任参军/);
    if (camp && country(a.hero) !== camps[camp[1]]) return false;
  }
  // Geographic, army-presence and other unrepresented conditions stay inactive.
  const cleaned = t.replace(/名望达到\d+时|(?:木材|石料|铁矿|粮草)产量低于\d+时|当(?:木材|石料|铁矿|粮草)仓储少于上限\d+%时/g,'')
    .replace(/[汉魏蜀吴群晋]阵营文臣担任参军/g,'');
  if (/每|若|如果|当|低于|高于|位于|所在|范围|均在|时|出生州|资源州|未施政|自施政/.test(cleaned)) return false;
  return true;
}
function production(c, base, cityBase) {
  const result = {...base}, global = Object.fromEntries(four.map(k => [k,0]));
  const local = {};
  for (const a of entries(c,[1005,1007,1013])) {
    const d = a.d;
    if (d.effect === 1007) {
      for (const wid of Object.keys(cityBase || {})) {
        if (!productionScope(c,a,base,Number(wid))) continue;
        const v = amount(c,a);
        for (const k of resourceTargets(d).filter(k => four.includes(k))) {
          const delta = d.calc === 2 ? (Number(cityBase[wid][k])||0)*v : v;
          result[k] += delta;
        }
      }
      continue;
    }
    if (!productionScope(c,a,base,0)) continue;
    const targets = resourceTargets(d).filter(k => four.includes(k));
    const v = amount(c,a);
    if (d.id === 3100410) {
      const min = Math.min(...four.map(k => Number(base[k])||0));
      const lowest = four.filter(k => (Number(base[k])||0) === min);
      if (lowest.length === 1) result[lowest[0]] += v;
    } else for (const k of targets) {
      if (d.calc === 2) global[k] += v;
      else result[k] += v;
    }
  }
  for (const k of four) result[k] = Math.max(0,Math.floor(result[k]+(Number(base[k])||0)*global[k]));
  return result;
}
// Land effects are evaluated against the individual tile before aggregation.
function landProduction(c, wid, land, output, active) {
  const result = {...output};
  for (const a of active || entries(c,[1006])) {
    const d = a.d, t = String(d.description || '');
    const level = Number(land.level)||0;
    const range = t.match(/(\d+)[-~～](\d+)级/);
    const max = t.match(/(\d+)级及以下/);
    const min = t.match(/(\d+)级及以上/);
    const above = t.match(/(\d+)级以上/);
    if (range && (level < +range[1] || level > +range[2])) continue;
    if (max && level > +max[1] || min && level < +min[1] || above && level <= +above[1]) continue;
    const regions = [...t.matchAll(/([\u4e00-\u9fa5]{1,2}州)/g)].map(m => m[1]);
    if (regions.length) {
      const w = require('./world'), xy = w.widXY(wid);
      const region = require('./map-layers').regionId(xy.x,xy.y);
      if (!w.mapRegions().some(r => Number(r.region_id) === region && regions.includes(r.name))) continue;
    }
    if (/补给范围/.test(t)) {
      const source = t.includes('主城补给') ? Number(c.cityWid) : a.wid;
      if (!source) continue;
      const w = require('./world'), p = w.widXY(wid), q = w.widXY(source);
      const radius = source === Number(c.cityWid) ? w.SUPPLY_CITY : w.SUPPLY_BY_TYPE['分城'] || w.SUPPLY_CITY;
      if (Math.abs(p.x-q.x)+Math.abs(p.y-q.y)>radius) continue;
    } else if (t.includes('参军')) continue;
    if (/所在县|不同州|每有|每占领|同盟|若|出生|战场|资源州/.test(t)) continue;
    const v = amount(c,a);
    for (const k of resourceTargets(d).filter(k => four.includes(k))) {
      if (!(Number(output[k]) > 0)) continue;
      result[k] = Math.max(0,(Number(result[k])||0)+(d.calc === 2 ? Number(output[k])*v : v));
    }
  }
  return result;
}
module.exports.production = production;
module.exports.landProduction = landProduction;
module.exports.resourceTargets = resourceTargets;

// Scope for simple construction policies. City construction and field construction
// have separate policy effects and are never applied to each other.
function buildModifiers(c, {wid, buildId, external = false, upgrade = true, targetWid = wid}) {
  const costs = {wood:0,stone:0,iron:0,food:0}, times = [];
  for (const a of entries(c,[3001,3002])) {
    const t = String(a.d.description || '');
    const field = /城外|军事设施/.test(t);
    const city = /城内|城邑内|分城城内|主城民居/.test(t);
    if (field && !external || city && external || !field && !city) continue;
    if (t.includes('只算升级时间') && !upgrade) continue;
    if (t.includes('参军') && (!a.wid || a.wid !== Number(wid))) continue;
    if (t.includes('所有分城') && cityKind(c,wid) !== 'sub') continue;
    if (t.includes('主城') && !t.includes('分城') && cityKind(c,wid) !== 'main') continue;
    if (t.includes('民居和资源类')) {
      if (![13,21,22,23,24].includes(Number(buildId))) continue;
    }
    const regionNames = [...t.matchAll(/([\u4e00-\u9fa5]{1,2}州)/g)].map(m => m[1]);
    if (regionNames.length) {
      const w = require('./world'), p = w.widXY(targetWid);
      const region = require('./map-layers').regionId(p.x,p.y);
      if (!w.mapRegions().some(r => Number(r.region_id) === region && regionNames.includes(r.name))) continue;
    }
    const cleaned = t.replace(/只算升级时间|不包括建造时间|位于[\u4e00-\u9fa5、]+州/g,'');
    if (/如果|若|每施政|每有|后|所在|如果|文臣担任|若|范围/.test(cleaned)) continue;
    const v = amount(c,a);
    if (a.d.effect === 3002) times.push(v);
    else {
      const named = Object.entries({木材:'wood',石料:'stone',铁矿:'iron',粮草:'food'})
        .filter(([name]) => t.includes(name)).map(([,k]) => k);
      for (const k of named.length ? named : Object.keys(costs)) costs[k] += v;
    }
  }
  return { time: Math.max(.01,1+times.reduce((a,b)=>a+b,0)),
    costs: Object.fromEntries(Object.entries(costs).map(([k,v])=>[k,Math.max(0,1+v)])) };
}
function buildStep(c, opts, step) {
  const mod = buildModifiers(c,opts);
  return {...step, seconds:Math.max(1,Math.ceil(Number(step.seconds)*mod.time)),
    cost:Object.fromEntries(Object.entries(step.cost).map(([k,v])=>[k,Math.max(0,Math.ceil(Number(v)*(mod.costs[k] ?? 1)))]))};
}
function scalar(c, effect) {
  return entries(c,[effect]).reduce((sum,a) => {
    const t = String(a.d.description || '');
    if (/参军|若|如果|每|所在|范围|时/.test(t)) return sum;
    return sum + amount(c,a);
  },0);
}
module.exports.buildModifiers = buildModifiers;
module.exports.buildStep = buildStep;
module.exports.scalar = scalar;

function tax(c, base, wid = 0) {
  let flat = 0, ratio = 0;
  for (const a of entries(c,[1008,1009])) {
    const d = a.d, t = String(d.description || '');
    if (wid ? d.effect !== 1009 : d.effect !== 1008) continue;
    if (wid) {
      if (t.includes('参军') && (!a.wid || a.wid !== Number(wid))) continue;
      if (t.includes('主城') && !t.includes('分城') && cityKind(c,wid) !== 'main') continue;
      if (t.includes('分城') && !t.includes('主城') && cityKind(c,wid) !== 'sub') continue;
    }
    const renown = t.match(/名望达到(\d+)时/);
    if (renown && require('./renown').current(c) < Number(renown[1])*100) continue;
    const campCount = t.match(/每有一个([汉魏蜀吴群晋])阵营的内政武将施政/);
    let multiplier = 1;
    if (campCount) multiplier = normal(c).filter(h => country(h) === camps[campCount[1]]).length;
    const same = t.includes('若所有施政的文臣为同一阵营');
    const different = t.includes('若所有施政的文臣为不同阵营');
    if (same || different) {
      const list = normal(c), unique = new Set(list.map(country)).size;
      if (!list.length || (same ? unique !== 1 : unique !== list.length)) continue;
    }
    const cleaned = t.replace(/名望达到\d+时|每有一个[汉魏蜀吴群晋]阵营的内政武将施政|若所有施政的文臣为(?:同一|不同)阵营/g,'');
    if (/每|若|如果|位于|所在|占领|探查|时|增强|额外/.test(cleaned)) continue;
    const v = amount(c,a)*multiplier;
    if (d.calc === 2) ratio += v; else flat += v;
  }
  return Math.max(0,Math.floor(base*(1+ratio)+flat));
}
module.exports.tax = tax;

// Reserve recovery is currently modelled for the main city. Keep facility and
// temporary-effect rows out until their own reserve stores and clocks exist.
function mainReserveRate(c) {
  let flatPerHour = 0, ratio = 0;
  const main = Number(c.cityWid) || 0;
  for (const a of entries(c,[3007])) {
    const d = a.d;
    if (![1100750,1101901,1103860,1120350,1143630].includes(d.id)) continue;
    if (d.id === 1100750 || d.id === 1120350) {
      if (!main || a.wid !== main) continue;
    }
    const v = amount(c,a);
    if (d.calc === 2) ratio += v;
    else flatPerHour += v;
  }
  return {flatPerHour,ratio};
}
function guardHpBonus(c,wid) {
  if (cityKind(c,wid) !== 'sub') return 0;
  return entries(c,[3006]).reduce((sum,a) =>
    sum + (a.d.id === 1100830 && a.wid === Number(wid) ? amount(c,a) : 0),0);
}
function firstTrainingFree(c,now) {
  if (Number(c.lastTrainingDayTime) > 0 &&
      Math.floor((Number(c.lastTrainingDayTime)+28800)/86400) === Math.floor((now+28800)/86400)) return false;
  return entries(c,[2035]).some(a => a.d.id === 1103610 && amount(c,a) < 0);
}
function firstServantFarmDiscount(c,now) {
  if (Number(c.lastServantFarmDispatchTime) > 0 &&
      Math.floor((Number(c.lastServantFarmDispatchTime)+28800)/86400) === Math.floor((now+28800)/86400)) return 0;
  // 2100630「每日首次派出佣工屯田消耗政令-2」：values 首档就是 2 点政令。
  // amount() 会按 showUnit=100 折成 0.02，所以直接读配置首档，不再写死 1。
  const a = entries(c,[2030]).find(x => x.d.id === 2100630 && amount(c,x) < 0);
  if (!a) return 0;
  const first = Number(String(a.d.values || '').split(',')[0]) || 2;
  return Math.max(1, Math.round(Math.abs(first)));
}
module.exports.mainReserveRate = mainReserveRate;
function reserveCapacityBonus(c) {
  let bonus=0;
  for(const a of entries(c,[3010])) {
    if(a.d.id===1101950) {
      if(!(c.forts||[]).some(f=>Number(f.wid)===a.wid && !Number(f.endTime) && !require('./fort').camp(f))) continue;
    } else if(a.d.id===3140131) {
      if(!(c.forts||[]).some(f=>Number(f.wid)===a.wid && f.type==='大型要塞' && !Number(f.endTime))) continue;
    } else if(a.d.id===10433101) {
      if(a.wid && a.wid!==Number(c.cityWid)) continue;
    } else if(a.d.id!==30409201) continue;
    bonus+=amount(c,a);
  }
  return Math.max(0,Math.floor(bonus));
}
function facilityReserveAllowed(c,army) {
  const wid=Number(army?.resideWid)||0;
  if(!wid || !(c.forts||[]).some(f=>Number(f.wid)===wid && !Number(f.endTime) && !require('./fort').camp(f))) return false;
  const ctx=armyContext(c,(c.heroes||[]).find(h=>Number(h.armyId)===Number(army?.armyId)));
  return ctx.wid===wid && entries(c,[3010]).some(a=>a.d.id===1101950 && a.wid===wid && amount(c,a)>0);
}
module.exports.reserveCapacityBonus=reserveCapacityBonus;
module.exports.facilityReserveAllowed=facilityReserveAllowed;
function facilityDamageMultiplier(c,wid,time=Math.floor(Date.now()/1000)) {
  let bonus=0;
  const hour=new Date((Number(time)+28800)*1000).getUTCHours();
  const night=hour>=require('./morale').RULES.nightStart && hour<require('./morale').RULES.nightEnd;
  for(const a of entries(c,[3015])) {
    if(!a.wid || a.wid!==Number(wid)) continue;
    if(a.d.id===1101071 && !night) continue;
    if(![1101071,91101071].includes(a.d.id)) continue;
    bonus+=amount(c,a);
  }
  return Math.max(0,1+bonus);
}
module.exports.facilityDamageMultiplier=facilityDamageMultiplier;
function combatMorale(c,army,target,base,attacking=false) {
  let bonus=0;
  const w=require('./world');
  if (attacking && moraleBuffActive(c,army)) bonus+=moraleBuffAmount(c);
  for(const a of entries(c,[5010])) {
    if(a.d.id===1103740 && attacking) { bonus+=amount(c,a); continue; }
    if(a.d.id!==1101971 || !target) continue;
    const fort=(c.forts||[]).find(f=>!Number(f.endTime) && !require('./fort').camp(f) &&
      [Number(army?.lastResideWid),Number(army?.resideWid)].includes(Number(f.wid)) &&
      normal(c).some(h=>Number(h.policyWid)===Number(f.wid)));
    if(!fort) continue;
    const p=w.widXY(fort.wid),q=w.widXY(target);
    const radius=supplyRange(c,Number(fort.wid),fort.type,w.SUPPLY_BY_TYPE[fort.type]||0);
    if(Math.abs(p.x-q.x)+Math.abs(p.y-q.y)<=radius) bonus+=amount(c,a);
  }
  return Math.min(require('./morale').RULES.max,Math.max(0,Number(base)+bonus));
}
module.exports.combatMorale=combatMorale;
module.exports.guardHpBonus = guardHpBonus;
module.exports.firstTrainingFree = firstTrainingFree;
module.exports.firstServantFarmDiscount = firstServantFarmDiscount;
function warehouseCapBonus(c,wid,base) {
  if (cityKind(c,wid) !== 'sub' || !(base > 0)) return 0;
  const ratio = entries(c,[1014]).reduce((sum,a) =>
    sum + (a.d.id === 2100420 && a.wid === Number(wid) ? amount(c,a) : 0),0);
  return Math.floor(base * ratio);
}
function residenceTaxBonus(c,wid,base) {
  if (cityKind(c,wid) !== 'sub' || !(base > 0)) return 0;
  const ratio = entries(c,[1015]).reduce((sum,a) =>
    sum + ([1121480,4100090].includes(a.d.id) && a.wid === Number(wid) ? amount(c,a) : 0),0);
  return Math.floor(base * ratio);
}
function decreeCoinBonus(c) {
  return Math.max(0,Math.floor(entries(c,[5029]).reduce((sum,a) =>
    sum + (a.d.id === 4140450 ? amount(c,a) : 0),0)));
}
module.exports.warehouseCapBonus = warehouseCapBonus;
module.exports.residenceTaxBonus = residenceTaxBonus;
module.exports.decreeCoinBonus = decreeCoinBonus;
function firstFarmCoinBonus(c,time) {
  const day = Math.floor((time+28800)/86400);
  if (Number(c.lastFarmCoinBonusDay) === day) return 0;
  return Math.max(0,Math.floor(entries(c,[2031]).reduce((sum,a) =>
    sum + (a.d.id === 2100632 ? amount(c,a) : 0),0)));
}
function cityDistrictDurabilityBonus(c,wid) {
  const kind=cityKind(c,wid);
  if (!kind) return 0;
  return Math.floor(entries(c,[3004]).reduce((sum,a) => {
    if (![1100820,3100031,3140071].includes(a.d.id) || a.wid !== Number(wid)) return sum;
    if (kind !== 'main' && a.d.id !== 3100031) return sum;
    return sum + amount(c,a);
  },0));
}
module.exports.firstFarmCoinBonus = firstFarmCoinBonus;
// 2100631「每日首次屯田结束时根据佣工所在地块资源种类获得额外 X% 各项资源」。
// farmReward 那条通用循环会跳过含「每日/首次/额外获得」的描述，这条从来没生效过，单独按天结算一次。
function firstFarmResReward(c, wid, delta, time) {
  if (!c || !delta) return delta;
  const day = Math.floor((Number(time) + 28800) / 86400);
  if (Number(c.lastFarmResBonusDay) === day) return delta;
  let ratio = 0;
  for (const a of entries(c, [2011])) if (a.d.id === 2100631) ratio += amount(c, a);
  if (!(ratio > 0)) return delta;
  const out = { ...delta };
  for (const k of four) out[k] = Math.floor((Number(delta[k]) || 0) * (1 + ratio));
  c.lastFarmResBonusDay = day;
  return out;
}
module.exports.firstFarmResReward = firstFarmResReward;
module.exports.cityDistrictDurabilityBonus = cityDistrictDurabilityBonus;

// Effects shared by a hero and the army to which the hero is assigned.
function heroEffect(c, effect, h, army, context) {
  const cache = contextFor(c, context);
  if (cache ? !cache.active.length : !hasActivePolicies(c)) return { flat: 0, ratio: 0 };
  const ctx = armyContext(c,h), out = {flat:0,ratio:0};
  if (army) { ctx.army = army; ctx.members = ['front','middle','base'].map(k =>
    (c.heroes || []).find(x => Number(army[k]) && Number(x.id) === Number(army[k]))).filter(Boolean);
    ctx.wid = require('./city-buildings').armyCityWid(c,army); }
  for (const a of entries(c,[effect],cache)) {
    let t = String(a.d.description || '');
    const advisor = t.match(/([汉魏蜀吴群晋])阵营文臣担任参军/);
    if (advisor && country(a.hero) !== camps[advisor[1]]) continue;
    if (advisor) t = t.replace(advisor[0],'参军');
    if (t.includes('参军') && (!a.wid || a.wid !== ctx.wid)) continue;
    if (/部队/.test(t) && !ctx.army) continue;
    if (/未上阵/.test(t) && ctx.army || /上阵武将/.test(t) && !ctx.army) continue;
    if (/待命/.test(t) && (!ctx.army || Number(ctx.army.state) !== 0)) continue;
    const campMatches = [...t.matchAll(/([汉魏蜀吴群晋])(?:国|阵营)/g)].map(m=>camps[m[1]]);
    if (campMatches.length && !campMatches.includes(country(h))) continue;
    const typeMatches = Object.entries(troops).filter(([name])=>t.includes(name)).map(([,v])=>v);
    if (typeMatches.length && !typeMatches.includes(troop(h))) continue;
    if (a.d.targetHeroes && t.includes('所在部队')) {
      const target = ids(a.d.targetHeroes).map(id=>Number(heroes[String(id)]?.raw?.[23])||id);
      if (!ctx.members.some(x=>target.includes(Number(raw(x)[23])||Number(x.heroId)))) continue;
    }
    const cleaned = t.replace(/未上阵|上阵武将|待命/g,'').replace(/([汉魏蜀吴群晋])阵营/g,'');
    if (/如果|若|每有|每施政|范围|期间|夜间|白天|夜战|深夜|纯|所在州|容纳|灾害|雨天|晴天|谋略|疲劳|女性/.test(cleaned)) continue;
    if (a.d.targetHeroes && !t.includes('所在部队')) continue;
    const v = amount(c,a,new Set(),cache);
    if (a.d.calc === 2) out.ratio += v; else out.flat += v;
  }
  return out;
}
function marchSpeed(c, army, base) {
  const members = ['front','middle','base'].map(k=>(c.heroes || []).find(h=>
    Number(army[k]) && Number(h.id) === Number(army[k]))).filter(Boolean);
  if (!members.length) return base;
  // A policy affecting a member's army is counted once, even for multiple matching members.
  const first = members[0], ctx = {army,members,wid:require('./city-buildings').armyCityWid(c,army)};
  let flat = 0, ratio = 0;
  for (const a of entries(c,[2007])) {
    let t = String(a.d.description || '');
    if (t.includes('参军') && (!a.wid || a.wid !== ctx.wid)) continue;
    const advisor = t.match(/([汉魏蜀吴群晋])阵营文臣担任参军/);
    if (advisor && country(a.hero) !== camps[advisor[1]]) continue;
    if (a.d.targetHeroes) {
      const targets = ids(a.d.targetHeroes).map(id=>Number(heroes[String(id)]?.raw?.[23])||id);
      if (!members.some(h=>targets.includes(Number(raw(h)[23])||Number(h.heroId)))) continue;
    }
    if (/蜀阵营武将所在部队/.test(t) && !members.some(h=>country(h)===3)) continue;
    else if (/([汉魏蜀吴群晋])阵营武将所在部队/.test(t) &&
      !members.some(h=>country(h)===camps[t.match(/([汉魏蜀吴群晋])阵营武将所在部队/)[1]])) continue;
    if (/如果|若|每|范围|期间|夜间|白天|夜战|深夜|纯|所在州|容纳|灾害|雨天|晴天|大风|向主城|撤退|兵力/.test(t)) continue;
    if (a.d.targetHeroes && !t.includes('所在部队')) continue;
    const v = amount(c,a);
    if (a.d.calc === 2) ratio += v; else flat += v;
  }
  return Math.max(1,(base+flat)*(1+ratio));
}
module.exports.heroEffect = heroEffect;
module.exports.heroEffectContext = heroEffectContext;
module.exports.marchSpeed = marchSpeed;
function marchBase(c,speeds) {
  if (!speeds.length) return 100;
  const normalBase=Math.max(20,Math.min(...speeds));
  const ratios=entries(c,[2021]).filter(a=>[1100010,1242830].includes(a.d.id)).map(a=>amount(c,a));
  if (!ratios.length) return normalBase;
  const ratio=Math.max(...ratios);
  return Math.max(1,speeds.reduce((sum,speed)=>sum+speed,0)/speeds.length*ratio);
}
module.exports.marchBase = marchBase;
function trainingReserveChance(c) {
  return entries(c,[2036]).reduce((n,a) =>
    n + (a.d.id === 4140361 ? Math.max(0,amount(c,a)/100) : 0),0);
}
function decreeRecovery(c,time) {
  let ratio=0, expires=0;
  for (const a of entries(c,[5025])) {
    if (a.d.id === 1103430) {
      const end=Number(a.hero?.policyTime)+86400;
      if (Number(a.hero?.policyTime)>0 && time<end) { ratio+=amount(c,a); expires=end; }
    } else if (a.d.id === 4140451) {
      const count=[...normal(c).map(pid),...Object.keys(c.systemPolicies||{}).map(Number)]
        .filter(id=>Number(cfg.policies[id]?.category)===4).length;
      ratio+=amount(c,a)*Math.min(6,count);
    }
  }
  return {ratio,expires};
}
module.exports.trainingReserveChance=trainingReserveChance;
module.exports.decreeRecovery=decreeRecovery;
function movementSpeed(c,army,base,action,target=0) {
  const ctx=armyContext(c,(c.heroes||[]).find(h=>Number(h.armyId)===Number(army.armyId)));
  let flat=0, ratio=0;
  const kinds={retreat:2025,transfer:2026,training:2023};
  for (const a of entries(c,[kinds[action]].filter(Boolean))) {
    const id=a.d.id;
    if (action==='retreat' && id===1120332) flat+=amount(c,a);
    else if (action==='transfer' && id===1100100 && a.wid && a.wid===ctx.wid) flat+=amount(c,a);
    else if (action==='transfer' && id===1100220 && a.wid && a.wid===Number(target)) ratio+=amount(c,a);
    else if (action==='training' && id===1100991 && a.wid && a.wid===ctx.wid) ratio+=amount(c,a);
  }
  if (!action && target) {
    const w=require('./world'), from=Number(army.resideWid)||Number(c.cityWid);
    const steps=Math.floor(w.widDistance(from,target)/10);
    const rows=entries(c,[2007,2032]);
    const per=rows.find(a=>a.d.id===1100141), cap=rows.find(a=>a.d.id===1100142);
    if (per && cap) flat+=Math.min(steps*amount(c,per),amount(c,cap));
    for (const a of entries(c,[2027])) {
      const id=a.d.id;
      if ([1100210,1120641,1101980,1140592,1141760].includes(id) && (!a.wid || a.wid!==ctx.wid)) continue;
      if (id===1141691) {
        if (!(c.forts||[]).some(f=>Number(f.wid)===ctx.wid && !Number(f.endTime)) ||
          !normal(c).some(h=>Number(h.policyWid)===ctx.wid)) continue;
      } else if (id===1100210 || id===1120641) {
        const info=w.landInfo(target);
        if (info.city || w.npcCityAt(target) || require('./city-siege').at(target,c.serverId) || require('./fort').at(target,c.serverId)) continue;
        if (id===1120641 && Number(w.getLand(target,c.serverId)?.level||info.level)>5) continue;
        if (id===1100210) {
          const f=(c.forts||[]).find(f=>Number(f.wid)===a.wid && !Number(f.endTime));
          if (!f) continue;
          const radius=supplyRange(c,a.wid,f.type,w.SUPPLY_BY_TYPE[f.type]||2);
          const p=w.widXY(target), q=w.widXY(a.wid);
          if (Math.abs(p.x-q.x)+Math.abs(p.y-q.y)>radius) continue;
        }
      } else if (id===1120330 || id===3100050) {
        if (id===3100050 && !ctx.members.some(h=>country(h)===4)) continue;
        const p=w.widXY(target), region=require('./map-layers').regionId(p.x,p.y);
        if (!w.mapRegions().some(r=>Number(r.region_id)===region && r.name===(id===1120330?'益州':'荆州'))) continue;
      } else continue;
      const v=amount(c,a);
      if (a.d.calc===2) ratio+=v; else flat+=v;
    }
  }
  // 2029：驻守友方城邑/设施（含县内与军事设施参军限定）的行军速度。
  if (action==='garrison' && target) {
    const friendly=module.exports.friendlyStructureAt(c,target);
    for (const a of entries(c,[2029])) {
      const id=a.d.id;
      if (id===1101820) {
        if (!friendly || !a.wid || a.wid!==Number(c.cityWid)) continue;
        ratio+=amount(c,a);
      } else if (id===1102840) {
        if (!friendly || !a.wid || a.wid!==ctx.wid) continue;
        flat+=amount(c,a);
      } else if (id===2140551) {
        if (!module.exports.countyHeldByOwnUnion(c,target)) continue;
        ratio+=amount(c,a);
      }
    }
  }
  return Math.max(1,(base+flat)*Math.max(.01,1+ratio));
}
module.exports.movementSpeed=movementSpeed;
function friendlyStructureAt(c,target) {
  if (!target) return false;
  const w=require('./world');
  if (require('./city-siege').at(target,c.serverId)) return true;
  if (require('./fort').at(target,c.serverId)) return true;
  const info=w.landInfo(target);
  return !!(info && info.city);
}
function countyHeldByOwnUnion(c,target) {
  const w=require('./world'), xy=w.widXY(target);
  const j=w.junxianAt(xy.x,xy.y);
  if (!j) return false;
  const uid=Number(require('./union').unionOfChar(c)?.id)||0;
  if (!uid) return false;
  const groups=require('./nation-protection').countyGroups();
  const cities=groups.get(Number(j.junxian_id))||[];
  if (!cities.length) return false;
  const owned=new Map(require('./npc-siege').owned(c.serverId)
    .map(s=>[Number(s.wid),Number(s.unionId)||0]));
  return cities.some(x=>owned.get(Number(x.wid))===uid);
}
module.exports.friendlyStructureAt=friendlyStructureAt;
module.exports.countyHeldByOwnUnion=countyHeldByOwnUnion;
function retreatEnergyRefund(c,army,paid) {
  const ctx=armyContext(c,(c.heroes||[]).find(h=>Number(h.armyId)===Number(army?.armyId)));
  if (!ctx.wid) return 0;
  const ratio=entries(c,[2034]).filter(a=>a.d.id===1100280 && a.wid===ctx.wid)
    .reduce((n,a)=>n+amount(c,a),0);
  return Math.floor(Math.max(0,Number(paid)||0)*Math.min(1,Math.max(0,ratio)));
}
module.exports.retreatEnergyRefund=retreatEnergyRefund;
function siegeValue(c,army,base,target=0) {
  const w=require('./world');
  const ctx=armyContext(c,(c.heroes||[]).find(h=>Number(h.armyId)===Number(army?.armyId)));
  let flat=0;
  for(const a of entries(c,[2020])) {
    if(a.d.id===1100890) {
      if(!a.wid || a.wid!==ctx.wid || !target) continue;
      const f=(c.forts||[]).find(f=>Number(f.wid)===a.wid && !Number(f.endTime));
      if(!f) continue;
      const p=w.widXY(a.wid), q=w.widXY(target);
      const radius=supplyRange(c,a.wid,f.type,w.SUPPLY_BY_TYPE[f.type]||0);
      if(Math.abs(p.x-q.x)+Math.abs(p.y-q.y)>radius) continue;
      if(!w.npcCityAt(target) && !w.playerCityAt(target,c.serverId) && !require('./fort').at(target,c.serverId)) continue;
    } else if(a.d.id===1140540) {
      if(!a.wid || a.wid!==ctx.wid || ctx.members.some(h=>troop(h)===2) ||
        ctx.members.reduce((n,h)=>n+(Number(h.hp)||0),0)>=10000) continue;
    } else if(![1103770,1104062].includes(a.d.id)) continue;
    flat+=amount(c,a);
  }
  return Math.max(0,Math.floor(Number(base)+flat));
}
module.exports.siegeValue=siegeValue;
function heroMarchBonus(c,army,h,base) {
  if (troop(h)!==3) return base;
  const wid=Number(army.resideWid)||Number(c.cityWid);
  const garrison=(c.forts||[]).some(f=>Number(f.wid)===wid && f.type==='戍城' && !Number(f.endTime));
  let flat=0, ratio=0;
  for (const a of entries(c,[2028])) {
    if ([1100200,1100300].includes(a.d.id) && (!garrison || a.wid!==wid)) continue;
    if (![1100200,1100300,1242810,10402201,10429600].includes(a.d.id)) continue;
    const v=amount(c,a);
    if (a.d.calc===2) ratio+=v; else flat+=v;
  }
  return Math.max(1,(base+flat)*(1+ratio));
}
module.exports.heroMarchBonus=heroMarchBonus;
function actionEnergyCost(c,army,action,base) {
  if (!army || !action) return base;
  const ctx=armyContext(c,(c.heroes||[]).find(h=>Number(h.armyId)===Number(army.armyId)));
  const fort=(c.forts||[]).find(f=>Number(f.wid)===ctx.wid && !Number(f.endTime));
  let flat=0, ratio=0;
  for (const a of entries(c,[2004])) {
    const id=a.d.id;
    if (id===1100090 && action==='sweep' && a.wid && a.wid===ctx.wid) flat+=amount(c,a)*10000;
    if (id===1131540 && action==='training' && fort?.type==='戍城' && a.wid===ctx.wid) ratio+=amount(c,a);
    if (id===1103611 && action==='training' &&
      (!Number(c.lastTrainingDayTime) || Math.floor((Number(c.lastTrainingDayTime)+28800)/86400)!==Math.floor((Date.now()/1000+28800)/86400))) ratio+=amount(c,a);
  }
  return Math.max(0,Math.round((base+flat)*(1+ratio)));
}
module.exports.actionEnergyCost=actionEnergyCost;
function cityMoveRestricted(c) {
  return entries(c,[5008]).some(a=>a.d.id===1101900);
}
function fortDurability(c,f,base) {
  if (!f || [202,203,204,205].includes(Number(f.configId))) return base;
  const wid=Number(f.wid), advisor=(c.heroes||[]).find(h=>Number(h.policyState)===2 && Number(h.policyWid)===wid);
  let flat=0, ratio=0;
  for (const a of entries(c,[3005])) {
    const id=a.d.id;
    if (id===1104060 && f.type==='要塞') { /* global fort bonus */ }
    else if (id===1141690) { if (!advisor) continue; }
    else if (id===1100290) { if (!advisor || country(advisor)!==2) continue; }
    else if (id===1101902) { if (!advisor || country(advisor)!==1) continue; }
    else if ([1100731,1100781,1102051,3100321,3100040].includes(id)) { if (!a.wid || a.wid!==wid) continue; }
    else if (id===3140130) { if (f.type!=='大型要塞' || a.wid!==wid) continue; }
    else continue;
    const v=amount(c,a);
    if (a.d.calc===2) ratio+=v; else flat+=v;
  }
  return Math.max(1,Math.floor(base*(1+ratio)+flat));
}
module.exports.cityMoveRestricted=cityMoveRestricted;
module.exports.fortDurability=fortDurability;
function exchangeQuota(c) {
  return Math.max(0,Math.floor(entries(c,[1024]).reduce((n,a)=>n+(a.d.id===4100570?amount(c,a):0),0)));
}
function cityRecoveryMultiplier(c,wid) {
  if (Number(wid)!==Number(c.cityWid)) return 1;
  return Math.max(0,1+entries(c,[3013]).reduce((n,a)=>
    n+(a.d.id===3140070 && a.wid===Number(wid)?amount(c,a):0),0));
}
function scoutCapacity(c,f) {
  if (f?.type!=='斥候营地') return 0;
  return Math.floor(entries(c,[3014]).reduce((n,a)=>n+(
    a.d.id===3140100 && a.wid===Number(f.wid) || [30401802,30410602].includes(a.d.id) ? amount(c,a) : 0),0));
}
module.exports.exchangeQuota=exchangeQuota;
module.exports.cityRecoveryMultiplier=cityRecoveryMultiplier;
module.exports.scoutCapacity=scoutCapacity;
function reserveRecruitBonus(c) {
  const rows=entries(c,[5030,5031]);
  return {
    reserve:Math.max(0,Math.floor(rows.reduce((n,a)=>n+(a.d.id===1103960?amount(c,a):0),0))),
    energy:Math.max(0,Math.floor(rows.reduce((n,a)=>n+(a.d.id===1103961?amount(c,a)*10000:0),0)))
  };
}
module.exports.reserveRecruitBonus=reserveRecruitBonus;
function landDurabilityBonus(c,wid) {
  if (!c || !wid) return 0;
  const world=require('./world');
  if ((c.forts||[]).some(f=>Number(f.wid)===Number(wid)) ||
      (c.outposts||[]).some(f=>Number(f.wid)===Number(wid))) return 0;
  let bonus=0;
  for (const a of entries(c,[1012])) {
    const id=a.d.id, t=String(a.d.description||'');
    if ([1100760,1120342,3100060].includes(id)) {
      if (!a.wid) continue;
      const site=(c.forts||[]).find(f=>Number(f.wid)===a.wid && !Number(f.endTime)) ||
        (c.outposts||[]).find(f=>Number(f.wid)===a.wid && !Number(f.endTime));
      if (!site) continue;
      const base=world.SUPPLY_BY_TYPE[site.type]||2;
      const radius=supplyRange(c,a.wid,site.type,base);
      const p=world.widXY(wid), q=world.widXY(a.wid);
      if (Math.abs(p.x-q.x)+Math.abs(p.y-q.y)>radius) continue;
    } else if ([3100020,3130360,3140160,3140370].includes(id)) {
      const p=world.widXY(wid), region=require('./map-layers').regionId(p.x,p.y);
      const name=world.mapRegions().find(r=>Number(r.region_id)===region)?.name;
      if (id===3100020) {
        const main=world.widXY(c.cityWid);
        if (region!==require('./map-layers').regionId(main.x,main.y)) continue;
      } else if (id===3140370 ? name!=='并州' : name!=='荆州') continue;
    } else if (![10404700,10429400].includes(id)) continue;
    bonus+=amount(c,a);
  }
  return Math.max(0,Math.floor(bonus));
}
module.exports.landDurabilityBonus=landDurabilityBonus;
function campProduction(c,wid,base) {
  let ratio=0;
  for (const a of entries(c,[1023])) {
    if (a.d.id!==2101430 || !a.wid || !cityKind(c,a.wid)) continue;
    if (inCitySupply(c,a.wid,Number(wid))) ratio+=amount(c,a);
  }
  return Math.floor(base*(1+ratio));
}
module.exports.campProduction=campProduction;

function inCitySupply(c, source, target) {
  if (!source || !target) return false;
  const w = require('./world'), p = w.widXY(source), q = w.widXY(target);
  const radius = source === Number(c.cityWid) ? w.SUPPLY_CITY : (w.SUPPLY_BY_TYPE['分城'] || w.SUPPLY_CITY);
  return Math.abs(p.x-q.x)+Math.abs(p.y-q.y) <= radius;
}
function farmReward(c, wid, delta) {
  const out = {...delta};
  for (const a of entries(c,[2011])) {
    const t = String(a.d.description || '');
    if (t.includes('参军') && (!a.wid || !cityKind(c,a.wid))) continue;
    if (t.includes('补给范围') && ![c.cityWid,...(c.subcities||[]).map(s=>s.wid)]
      .some(w=>inCitySupply(c,Number(w),Number(wid)))) continue;
    const cleaned=t.replace(/补给范围/g,'');
    if (/天气|若|如果|位于|每|每日|首次|时(?!，使)|额外获得/.test(cleaned)) continue;
    const named=Object.entries({木材:'wood',石料:'stone',铁矿:'iron',粮草:'food'})
      .filter(([n])=>t.includes(n)).map(([,k])=>k);
    const v=amount(c,a);
    for(const k of named.length?named:four) {
      if (!(Number(delta[k])>0)) continue;
      out[k]=Math.max(0,(Number(out[k])||0)+(a.d.calc===2 ? Number(delta[k])*v : v));
    }
  }
  return Object.fromEntries(Object.entries(out).map(([k,v])=>[k,Math.floor(v)]));
}
function trainingEffect(c, army, h) {
  const ctx=armyContext(c,h);
  let flat=0, ratio=0, time=0;
  for(const a of entries(c,[2010,2012])) {
    const t=String(a.d.description||'');
    if(t.includes('参军') && (!a.wid || a.wid!==ctx.wid)) continue;
    if(/如果|若|位于|所在州|每|范围|时(?!，使)/.test(t)) continue;
    const cs=[...t.matchAll(/([汉魏蜀吴群晋])(?:国|阵营)/g)].map(m=>camps[m[1]]);
    if(cs.length&&!cs.includes(country(h))) continue;
    const ts=Object.entries(troops).filter(([n])=>t.includes(n)).map(([,v])=>v);
    if(ts.length&&!ts.includes(troop(h))) continue;
    const v=amount(c,a);
    if(a.d.effect===2010) time+=v;
    else if(a.d.calc===2) ratio+=v;
    else flat+=v;
  }
  return {flat,ratio,time};
}
module.exports.farmReward = farmReward;
module.exports.trainingEffect = trainingEffect;

function supplyRange(c, wid, type, base) {
  let add=0;
  for(const a of entries(c,[3011])) {
    const t=String(a.d.description||'');
    if(t.includes('参军') && a.wid!==Number(wid)) continue;
    const advisor=t.match(/([汉魏蜀吴群晋])阵营文臣担任参军/);
    if(advisor && (!a.hero || country(a.hero)!==camps[advisor[1]])) continue;
    if(t.includes('要塞及大型要塞') && !['要塞','大型要塞'].includes(type)) continue;
    if(t.includes('军事设施') && ['主城','分城'].includes(type)) continue;
    const regions=[...t.matchAll(/([\u4e00-\u9fa5]{1,2}州)/g)].map(m=>m[1]);
    if(regions.length) {
      const w=require('./world'), p=w.widXY(wid), region=require('./map-layers').regionId(p.x,p.y);
      if(!w.mapRegions().some(r=>Number(r.region_id)===region&&regions.includes(r.name))) continue;
    }
    if(/如果|若|每有|期间/.test(t)) continue;
    add+=amount(c,a);
  }
  return Math.max(0,base+Math.floor(add));
}
module.exports.supplyRange=supplyRange;

function battleEffect(c, effect, h, army, context={}) {
  if (!hasActivePolicies(c)) return { flat: 0, ratio: 0 };
  const members = ['front','middle','base'].map(k=>(c.heroes||[]).find(x=>
    Number(army?.[k]) && Number(x.id)===Number(army[k]))).filter(Boolean);
  const residence=Number(army?.resideWid)||0;
  const fort=(c.forts||[]).some(f=>Number(f.wid)===residence&&!Number(f.endTime));
  const home = fort ? residence : army ? require('./city-buildings').armyCityWid(c,army) : 0;
  let flat=0, ratio=0;
  for(const a of entries(c,[effect])) {
    let t=String(a.d.description||'');
    const advisor=t.match(/([汉魏蜀吴群晋])阵营文臣担任参军/);
    if(advisor && (!a.hero || country(a.hero)!==camps[advisor[1]])) continue;
    if(advisor) t=t.replace(advisor[0],'参军');
    if(t.includes('参军') && (!a.wid || a.wid!==home)) continue;
    if(/PVE|系统守军|领地守军/.test(t) && context.pve!==true) continue;
    if(/扫荡/.test(t) && context.action!=='sweep') continue;
    if(/战败/.test(t) && context.win!==false) continue;
    if(/战胜|胜利/.test(t) && context.win!==true) continue;
    if(/补给范围/.test(t)) {
      if(!context.wid) continue;
      const source=a.wid || home;
      const w=require('./world'), p=w.widXY(source), q=w.widXY(context.wid);
      const type=source===Number(c.cityWid)?'主城':(c.subcities||[]).some(s=>Number(s.wid)===source)?'分城':'要塞';
      const range=supplyRange(c,source,type,w.SUPPLY_BY_TYPE[type]||0);
      if(Math.abs(p.x-q.x)+Math.abs(p.y-q.y)>range) continue;
    }
    const cs=[...t.matchAll(/([汉魏蜀吴群晋])(?:国|阵营)/g)].map(m=>camps[m[1]]);
    if(cs.length && !cs.includes(country(h))) continue;
    const ts=Object.entries(troops).filter(([n])=>t.includes(n)).map(([,v])=>v);
    if(ts.length && !ts.includes(troop(h))) continue;
    if(t.includes('等级低于')) {
      const n=t.match(/等级低于(\d+)级/); if(!n || Number(h.level)>=Number(n[1])) continue;
    }
    if(t.includes('等级最低') && members.some(x=>Number(x.level)<Number(h.level))) continue;
    if(t.includes('等级非最高') && !members.some(x=>Number(x.level)>Number(h.level))) continue;
    if(/如果|若|每有|每次|首场|夜间|天气|位于|所在州|称号|灾害/.test(t)) continue;
    const v=amount(c,a);
    if(a.d.calc===2) ratio+=v; else flat+=v;
  }
  return {flat,ratio};
}
module.exports.battleEffect=battleEffect;

/* ---- 2014 战斗后恢复伤兵（朱儁/司马懿/张机/山涛/吕布/庞统/曹彰） ---- */
const HOME_CITY_TYPES = ['主城','分城','戍城'];
function structureTypeOf(c, wid) {
  const id = Number(wid) || 0;
  if (!c || !id) return '';
  const st = (require('./world').structuresOf(c) || []).find(x => Number(x.wid) === id);
  return st ? String(st.type || '') : '';
}
function armyHomeWid(c, army) {
  if (!c) return 0;
  const own = wid => !!structureTypeOf(c, wid);
  const res = Number(army && army.resideWid) || 0;
  if (res && own(res)) return res;
  const last = Number(army && army.lastResideWid) || 0;
  if (last && own(last)) return last;
  const aid = Number(army && army.armyId) || 0;
  const fromId = aid ? Math.floor(aid / 10) : 0;
  if (fromId && own(fromId)) return fromId;
  return Number(require('./city-buildings').armyCityWid(c, army)) || Number(c.cityWid) || 0;
}
function inStructureSupply(c, source, target) {
  source = Number(source) || 0; target = Number(target) || 0;
  if (!source || !target) return false;
  const type = structureTypeOf(c, source);
  if (!type) return false;
  const w = require('./world');
  const p = w.widXY(source), q = w.widXY(target);
  const base = Number((w.SUPPLY_BY_TYPE || {})[type]) || 0;
  const range = supplyRange(c, source, type, base);
  return Math.abs(p.x - q.x) + Math.abs(p.y - q.y) <= range;
}
// 返回 0~1 的恢复比例；context: { wid, defending, result, firstBattle }
function woundedRecoveryRatio(c, h, army, context = {}) {
  if (!hasActivePolicies(c)) return 0;
  let ratio = 0;
  const wid = Number(context.wid) || 0;
  const defending = context.defending === true;
  const result = context.result || '';
  const home = armyHomeWid(c, army);
  const homeType = structureTypeOf(c, home);
  const isFacility = t => !!t && !HOME_CITY_TYPES.includes(t);
  for (const a of entries(c, [2014])) {
    const id = Number(a.d.id);
    const v = amount(c, a);
    if (!(v > 0)) continue;
    if (id === 1100680) { // 朱儁：戍城参军，该城邑补给范围内战斗后恢复
      if (structureTypeOf(c, a.wid) !== '戍城') continue;
      if (!inStructureSupply(c, a.wid, wid)) continue;
      ratio += v; continue;
    }
    if (id === 1101660) { // 司马懿：驻守非平局恢复
      if (!defending || result === 'draw') continue;
      ratio += v; continue;
    }
    if (id === 1101661) { // 司马懿：驻守平局恢复
      if (!defending || result !== 'draw') continue;
      ratio += v; continue;
    }
    if (id === 1101730) { // 张机：有参军的军事设施，所属部队每次出征首场战斗后恢复
      if (defending || !context.firstBattle) continue;
      if (!isFacility(homeType)) continue;
      const hasAdvisor = (c.heroes || []).some(x => Number(x.policyState) === 2 && Number(x.policyWid) === Number(home));
      if (!hasAdvisor) continue;
      ratio += v; continue;
    }
    if (id === 1102030) { // 山涛：所属建筑补给范围内出征战斗后恢复
      if (defending) continue;
      if (!home || !inStructureSupply(c, home, wid)) continue;
      ratio += v; continue;
    }
    if (id === 1120310) { // 吕布：设施参军，所属部队补给范围内战斗胜利后恢复
      if (result !== 'win') continue;
      if (!isFacility(structureTypeOf(c, a.wid)) || !a.wid) continue;
      if (Number(home) !== Number(a.wid) || !inStructureSupply(c, a.wid, wid)) continue;
      ratio += v; continue;
    }
    if (id === 1120331) { // 庞统：驻守自身地图建筑（不含分城、戍城）恢复
      if (!defending) continue;
      const bt = structureTypeOf(c, wid);
      if (!bt || ['分城','戍城'].includes(bt)) continue;
      ratio += v; continue;
    }
    if (id === 1140581) { // 曹彰：设施参军，设施所属部队有步兵，补给范围内驻守恢复
      if (!defending) continue;
      if (!isFacility(structureTypeOf(c, a.wid)) || !a.wid) continue;
      if (Number(home) !== Number(a.wid) || !inStructureSupply(c, a.wid, wid)) continue;
      const members = ['front','middle','base'].map(k => (c.heroes || []).find(x => Number(army && army[k]) && Number(x.id) === Number(army[k]))).filter(Boolean);
      if (!members.some(x => troop(x) === 1)) continue;
      ratio += v; continue;
    }
  }
  return Math.max(0, Math.min(1, ratio));
}
module.exports.woundedRecoveryRatio = woundedRecoveryRatio;

/* ---- 坚守（内政·政务）时长政策 ---- */
// 1011：坚守持续时间提升（秒，正值）；1022：坚守准备时间减少（秒，负值）。
// amount() 对 calc=1 时间项按 values/showUnit 折算为「分钟」，此处 ×60 转秒。
function holdoutDurationDelta(c) {
  return Math.floor(entries(c, [1011]).reduce((n, a) => n + amount(c, a), 0) * 60);
}
function holdoutPrepareDelta(c) {
  return Math.floor(entries(c, [1022]).reduce((n, a) => n + amount(c, a), 0) * 60);
}
module.exports.holdoutDurationDelta = holdoutDurationDelta;
module.exports.holdoutPrepareDelta = holdoutPrepareDelta;

/* ---- 政务（陈情）奖励加成 ---- */
// 5001：士兵征召可立即征召的预备兵量；5009：部队操演获得的武将经验；
// 5034：部队操演经验额外比例（calc=2 已是 1/10000 比例）；5038：武将寻访额外资源。
function affairSoldierRecruitBonus(c) {
  let bonus = 0;
  for (const a of entries(c, [5001, 5030])) {
    // 5001（民心所向）带 factors=5,1100061：amount() 只返回屯田累加部分，
    // 基础征召量需按详情档位单独补回；5019 的屯田累加与 25 次上限已在 amount() 内处理。
    if (a.d.effect === 5001 && String(a.d.factors || '').trim() && condition(c, a)) {
      const { values } = parsedDetail(a.d);
      bonus += values[Math.min(values.length - 1, Math.max(0, (Number(a.level) || 1) - 1))] || 0;
    }
    bonus += amount(c, a);
  }
  return bonus;
}
function affairExerciseExpBonus(c) {
  let flat = 0, ratio = 0;
  for (const a of entries(c, [5009, 5034])) {
    const v = amount(c, a);
    if (a.d.calc === 2) ratio += v; else flat += v;
  }
  return { flat, ratio };
}
function affairVisitRewardBonus(c) {
  return entries(c, [5038]).reduce((n, a) => n + amount(c, a), 0);
}
module.exports.affairSoldierRecruitBonus = affairSoldierRecruitBonus;
module.exports.affairExerciseExpBonus = affairExerciseExpBonus;
module.exports.affairVisitRewardBonus = affairVisitRewardBonus;

/* ---- 3003 视野 / 3012 预警 加成（2026-12-22 接入） ---- */
const CITY_TYPES = ['主城','分城','戍城'];
function visionBonus(c, type, wid) {
  let add = 0;
  for (const a of entries(c, [3003])) {
    const id = a.d.id;
    if (id === 1101640) { // 令势力所有城邑视野提高
      if (CITY_TYPES.includes(type)) add += amount(c, a);
      continue;
    }
    if (id === 3100030) { // 主城/分城/戍城参军：城邑视野增加
      if (CITY_TYPES.includes(type) && a.wid && a.wid === Number(wid)) add += amount(c, a);
      continue;
    }
    if ([1100221, 3100171, 3100320].includes(id)) { // 设施参军：设施视野增加
      if (!CITY_TYPES.includes(type) && a.wid && a.wid === Number(wid)) add += amount(c, a);
      continue;
    }
    if ([3140080, 30401801, 30410601].includes(id)) { // 瞭望塔技术：塔楼存在时生效
      if (!CITY_TYPES.includes(type)) continue;
      if (Number(require('./city-buildings').towerVisionAdd(c, Number(wid))) > 0) add += amount(c, a);
    }
  }
  return Math.max(0, Math.floor(add));
}
function warningBonus(c, type, wid) {
  let add = 0;
  for (const a of entries(c, [3012])) {
    const id = a.d.id;
    if (id === 1101641) { // 势力预警时间增加
      if (CITY_TYPES.includes(type)) add += amount(c, a);
      continue;
    }
    if (id === 3100032) { // 主城/分城/戍城参军
      if (CITY_TYPES.includes(type) && a.wid && a.wid === Number(wid)) add += amount(c, a);
      continue;
    }
    if (id === 3100170) { // 设施参军
      if (!CITY_TYPES.includes(type) && a.wid && a.wid === Number(wid)) add += amount(c, a);
    }
  }
  return Math.max(0, Math.floor(add));
}
module.exports.visionBonus = visionBonus;
module.exports.warningBonus = warningBonus;

/* ---- 5023 + 5010/1140441：单场武勋达标后 30 分钟出征士气加成 ---- */
function moraleBuffAmount(c) {
  return Math.max(0, Math.floor(entries(c, [5010]).reduce((n, a) =>
    n + (a.d.id === 1140441 ? amount(c, a) : 0), 0)));
}
function moraleBuffActive(c, army, time = Math.floor(Date.now() / 1000)) {
  const buff = c && c.policyMoraleBuff;
  if (!buff || !Number(buff.until) || time >= Number(buff.until)) return false;
  if (!army) return false;
  const wid = Number(buff.wid) || 0;
  if (!wid) return false;
  const home = Number(require('./city-buildings').armyCityWid(c, army)) || Number(army.resideWid) || Number(c.cityWid);
  return home === wid;
}
function grantMoraleBuff(c, army, merit, time = Math.floor(Date.now() / 1000)) {
  if (!c || !army || !(Number(merit) >= 2000)) return false;
  if (!entries(c, [5023]).some(a => a.d.id === 1140440)) return false;
  const bonus = moraleBuffAmount(c);
  if (!(bonus > 0)) return false;
  const wid = Number(require('./city-buildings').armyCityWid(c, army)) || Number(c.cityWid) || Number(army.resideWid);
  if (!wid) return false;
  c.policyMoraleBuff = { wid: Number(wid), until: Number(time) + 1800, at: Number(time) };
  return true;
}
module.exports.moraleBuffAmount = moraleBuffAmount;
module.exports.moraleBuffActive = moraleBuffActive;
module.exports.grantMoraleBuff = grantMoraleBuff;

/* ---- 5026：要塞 2、4 级额外参军名额 ---- */
function advisorSlotCount(c, wid) {
  let slots = 1;
  const fort = (c.forts || []).find(f => Number(f.wid) === Number(wid) && !Number(f.endTime) && !require('./fort').camp(f));
  if (!fort || fort.type !== '要塞') return slots;
  if (!entries(c, [5026]).some(a => a.d.id === 1143570)) return slots;
  const b = require('./fort').building(c, Number(wid));
  const level = b ? Number(Number(b.state) ? b.previousLevel : b.level) || 0 : 1;
  if (level >= 2) slots += 1;
  if (level >= 4) slots += 1;
  return slots;
}
module.exports.advisorSlotCount = advisorSlotCount;
