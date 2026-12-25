'use strict';

const cfg = require('../data/policy_cfg.json');
const heroes = require('../data/hero_cfg.json');
const renown = require('./renown');
const BASE = [100001,100002,100003,100004,100005,104326,200001,204005,300001,300002,300003,300004];
const now = () => Math.floor(Date.now() / 1000);
const ids = s => String(s || '').split(',').map(Number).filter(Boolean);

function systemPolicies(c) {
  if (!c.systemPolicies || typeof c.systemPolicies !== 'object') {
    c.systemPolicies = Object.fromEntries(BASE.map(id => [id, Number(c.createTime) || now()]));
  }
  return c.systemPolicies;
}
function systemString(c) {
  return Object.entries(systemPolicies(c)).map(([id, time]) => `${id},${time};`).join('');
}
// 官方口径：系统政策随名望解锁，解锁后消耗内政点施政。
// 不需要内政点的政策（cost 为空）达到名望门槛即自动解锁生效；需要内政点的留给玩家手动施政。
// 每个政策只自动补发一次，玩家之后主动取消施政不会反复补回。
function autoUnlockPolicies(c) {
  const cur = renown.current(c);
  const policies = systemPolicies(c);
  c.autoPolicies = c.autoPolicies || {};
  let changed = false;
  // 原服基础政策必须补齐：300001 建设 / 300002 分城 / 300003 戍城。
  // 旧存档的 systemPolicies 已存在时不会再走初始化，缺这三个会导致客户端把分城判为未解锁。
  for (const id of BASE) if (!policies[id]) { policies[id] = Number(c.createTime) || now(); changed = true; }
  for (const sys of Object.values(cfg.system)) {
    const id = Number(sys.id), need = Number(sys.renown) || 0;
    if (!need || cur < need) continue;
    if (String(cfg.policies[id]?.cost || '').trim()) continue;
    if (policies[id] || c.autoPolicies[id]) continue;
    policies[id] = now();
    c.autoPolicies[id] = 1;
    changed = true;
  }
  return changed;
}
const autoUnlockCamp = autoUnlockPolicies;
// 内政点（政策点）：按 cfg.points 的名望档位累计。res.policy 从未记过账的
// （新角色 / 老存档）按当前名望把已获得的内政点补记进去。
function ensurePoints(c) {
  const res = c.res;
  if (!res || res.policyRenown != null) return false;
  const cur = renown.current(c);
  res.policyRenown = cur;
  res.policy = cfg.points.reduce((n, p) => n + (p.renown <= cur ? p.add : 0), 0);
  return true;
}
function policyId(h) {
  return Number(h?.policyFeature) || Number(heroes[String(h?.heroId)]?.raw?.[39]) || 0;
}
function settleCityRecovery(c,h) {
  if (h && policyId(h)===314007) require('./city-siege').settleMainRecovery(c);
}
// 身份按基础武将配置共享，异画卡使用相同的基础武将编号。
function baseHeroId(id) {
  return Number(heroes[String(id)]?.raw?.[23]) || Number(id) || 0;
}
function identityEntry(c, heroId) {
  return c.heroIdentities?.[String(baseHeroId(heroId))] || null;
}
function switchIdentity(c, heroId, identity) {
  heroId = Number(heroId); identity = Number(identity);
  if (![0, 1].includes(identity) || !heroes[String(heroId)]) return { error: '身份参数无效' };
  const base = baseHeroId(heroId);
  const owned = (c.heroes || []).filter(h => baseHeroId(h.heroId) === base && policyId(h));
  if (!owned.length) return { error: '未拥有可切换身份的武将' };
  const previous = identityEntry(c, heroId);
  if ((Number(previous?.identity) || 0) === identity) return { error: '武将已处于该身份' };
  if (!identity && owned.some(h => Number(h.policyState))) return { error: '请先取消已学习的政策' };
  if (identity && owned.some(h => {
    const army = (c.armies || []).find(a => Number(a.armyId) === Number(h.armyId) && Number(h.armyId));
    return army && (Number(army.state) || 0) !== 0;
  })) return { error: '武将所在部队当前无法切换身份' };
  const w = require('./world');
  w.tickRes(c, { persist: false });
  c.heroIdentities = c.heroIdentities || {};
  const entry = { ...(previous || {}), heroid: base, identity };
  c.heroIdentities[String(base)] = entry;
  w.tickRes(c, { persist: false }); w.saveChars(c);
  return { entry, existed: !!previous };
}
function identityEntries(c) {
  return Object.values(c.heroIdentities || {}).filter(e => Number(e?.heroid) && [0, 1].includes(Number(e.identity)));
}
function detailValue(d, level) {
  const values = String(d.values || '').split(',').filter(Boolean).map(Number);
  return (values[Math.min(Math.max(0, level - 1), values.length - 1)] || 0) / 10000;
}
// 政策详情按武将、城邑和资源分别结算。
function recruitModifiers(c, h) {
  return require('./policy-effects').recruit(c, h);
}
function recruitCostString(c, h, original) {
  const mul = recruitModifiers(c, h).costs;
  const factionCost = require('./qunxiong-zhulu').recruitCost(c,h);
  const keys = { 1:'wood', 2:'stone', 3:'iron', 4:'food', 5:'coin' };
  const parts = String(original).split(',');
  for (let i = 0; i + 1 < parts.length; i += 2)
    parts[i+1] = String(Math.round((Number(parts[i+1]) || 0) * (mul[keys[Number(parts[i])]] ?? 1) * factionCost));
  return parts.join(',');
}
function points(c) {
  const r = c.res || {}, cur = renown.current(c);
  const snapshot = Number(r.policyRenown) || 0;
  return Math.max(0, (Number(r.policy) || 0) + cfg.points.reduce((n, p) =>
    n + (p.renown > snapshot && p.renown <= cur ? p.add : 0), 0));
}
function learn(c, uid, id) {
  uid = Number(uid) || 0; id = Number(id) || 0;
  const sys = cfg.system[id], p = cfg.policies[id];
  const h = uid ? (c.heroes || []).find(x => Number(x.id) === uid) : null;
  if (uid ? (!h || policyId(h) !== id || !p || cfg.system[id]) : !sys) return { error: '政策或武将无效' };
  if (uid && Number(h.policyState)) return { error: '武将已学习政策' };
  if (uid && (c.heroes || []).some(x => x !== h && Number(x.policyState) && policyId(x) === id))
    return { error: '该政策已由其他武将学习' };
  if (!uid && systemPolicies(c)[id]) return { error: '政策已学习' };
  if (!uid && renown.current(c) < Number(sys.renown || 0)) return { error: '名望不足' };
  const cost = !uid && sys.ignoreCost === 1 ? [] : String(p?.cost || '').split(',').map(Number);
  if (cost.length && cost[0] && cost[0] !== 63) return { error: '暂不支持该政策消耗' };
  const amount = cost[0] === 63 ? Math.max(0, cost[1] || 0) : 0;
  const available = points(c);
  if (available < amount) return { error: '政策点不足' };
  require('./world').tickRes(c, { persist: false });
  require('./farm').ensureFarm(c);
  require('./hero-energy').settlePolicyChange(c);
  c.res.policy = available - amount;
  c.res.policyRenown = renown.current(c);
  if (h) {
    h.policyState = ids(p.cityTypes).length ? 1 : 2;
    h.policyLevel = 1;
    h.policyWid = 0;
    h.policyTime = now();
  } else systemPolicies(c)[id] = now();
  require('./farm').ensureFarm(c);
  require('./world').tickRes(c, { persist: false });
  require('./world').saveChars(c);
  return { hero: h, id };
}
function forget(c, uid, id) {
  uid = Number(uid) || 0; id = Number(id) || 0;
  const h = uid ? (c.heroes || []).find(x => Number(x.id) === uid) : null;
  if (uid ? (!h || policyId(h) !== id || !Number(h.policyState)) : !systemPolicies(c)[id])
    return { error: '政策不存在' };
  if (!uid && BASE.includes(id)) return { error: '基础政策无法取消' };
  const w = require('./world');
  w.tickRes(c, { persist: false });
  settleCityRecovery(c,h);
  require('./farm').ensureFarm(c);
  require('./hero-energy').settlePolicyChange(c);
  if (h) {
    h.policyState = h.policyLevel = h.policyWid = h.policyTime = 0;
    h.policyNextAppointTime = 0;
  } else delete systemPolicies(c)[id];
  require('./farm').ensureFarm(c);
  w.tickRes(c, { persist: false }); w.saveChars(c);
  return { hero: h, id };
}
function appoint(c, uid, wid) {
  const h = (c.heroes || []).find(x => Number(x.id) === Number(uid));
  const p = h && cfg.policies[policyId(h)];
  if (!h || !p || !Number(h.policyState) || !ids(p.cityTypes).length) return { error: '武将尚未学习可任命政策' };
  const types = ids(p.cityTypes);
  if (wid) {
    const place = Number(wid);
    const sub = (c.subcities || []).find(x => Number(x.wid) === place);
    const fort = (c.forts || []).find(x => Number(x.wid) === place && !Number(x.endTime) && !require('./fort').camp(x));
    const outpost = (c.outposts || []).find(x => Number(x.wid) === place && !Number(x.endTime));
    const type = place === Number(c.cityWid) ? (Number(c.cityType) || 1)
      : sub ? 3 : fort ? (Number(fort.cityType) || ({'要塞':4,'大型要塞':12,'斥候营地':11,'戍城':29}[fort.type]) || 4)
      : outpost ? Number(outpost.cityType) || 0 : 0;
    if (!type || !types.includes(type)) return { error: '城邑类型不符' };
    const advisors = (c.heroes || []).filter(x => x !== h && Number(x.policyWid) === Number(wid) && Number(x.policyState) === 2).length;
    const slots = require('./policy-effects').advisorSlotCount(c, wid);
    if (advisors >= slots) return { error: '该城邑已有文臣' };
  }
  const w = require('./world');
  w.tickRes(c, { persist: false });
  settleCityRecovery(c,h);
  require('./hero-energy').settlePolicyChange(c);
  h.policyWid = Number(wid) || 0;
  h.policyState = wid ? 2 : 1;
  w.tickRes(c, { persist: false }); w.saveChars(c);
  return { hero: h };
}

// 文臣深造消耗两张同星级、同阵营的空闲武将卡，解锁政策等级提升。
function awaken(c, serverId, uid, materialUids) {
  const w = require('./world');
  const h = (c.heroes || []).find(x => Number(x.id) === Number(uid));
  if (!h || !Number(h.policyState)) return { error: '请先学习政策' };
  if (Number(identityEntry(c, h.heroId)?.identity) !== 1) return { error: '请先切换为文臣' };
  if (Number(h.policyAwaken)) return { error: '政策已深造' };
  const list = Array.isArray(materialUids) ? materialUids.map(Number) : [];
  if (list.length !== 2 || new Set(list).size !== 2 || list.some(n => !Number.isInteger(n) || n <= 0 || n === Number(uid)))
    return { error: '请选择两张不同的素材武将卡' };
  const targetCfg = heroes[String(h.heroId)]?.raw;
  if (!targetCfg) return { error: '武将配置不存在' };
  const materials = list.map(id => (c.heroes || []).find(x => Number(x.id) === id));
  for (const m of materials) {
    if (!m) return { error: '素材武将不存在' };
    const mc = heroes[String(m.heroId)]?.raw;
    if (!mc || Number(mc[4]) !== Number(targetCfg[4]) || Number(mc[3]) !== Number(targetCfg[3]))
      return { error: '素材须与目标同星级、同阵营' };
    const inArmy = Number(m.armyId) || (c.armies || []).some(a =>
      ['front','middle','base','counsellor'].some(k => Number(a[k]) === Number(m.id)));
    if (inArmy || Number(m.policyState) || Number(m.lockState) || Number(m.gearId) || Number(m.gearid_u) || Number(m.affairState))
      return { error: '素材武将正在使用或已锁定' };
  }
  // 保留素材已投入的战法经验，进阶余量沿用现有素材返还流程。
  let skillRefund = 0;
  for (const m of materials) for (const skill of m.skills || [])
    if (Number(skill.id) && Number(skill.level) > 1)
      skillRefund += w.skillTotalExpAtLevel(skill.id, skill.level);
  const refunded = [];
  for (const m of materials) {
    const take = w.consumeHeroMaterial(c, serverId, m.id, 1);
    if (take.refund) refunded.push(take.refund);
  }
  if (skillRefund) {
    const res = w.ensureRes(c);
    res.skill = (Number(res.skill) || 0) + skillRefund;
  }
  require('./hero-reset').remember(h, 'policy', materials);
  h.policyAwaken = 1;
  w.saveChars(c);
  return { hero: h, char: c, removed: list, refunded, skillRefund };
}
function upgrade(c, uid) {
  const h = (c.heroes || []).find(x => Number(x.id) === Number(uid));
  if (!h || !Number(h.policyState)) return { error: '武将尚未学习政策' };
  if (!Number(h.policyAwaken)) return { error: '请先深造政策' };
  const level = Number(h.policyLevel) || 1;
  if (level >= 10 + (Number(h.advanceNum) || 0)) return { error: '政策等级已达上限' };
  const available = points(c);
  if (available < 1) return { error: '政策点不足' };
  const w = require('./world');
  w.tickRes(c, { persist: false });
  require('./hero-energy').settlePolicyChange(c);
  c.res.policy = available - 1;
  c.res.policyRenown = renown.current(c);
  require('./farm').ensureFarm(c);
  h.policyLevel = level + 1;
  require('./farm').ensureFarm(c);
  w.tickRes(c, { persist: false }); w.saveChars(c);
  return { hero: h };
}

function production(c, base, cityBase) {
  return require('./policy-effects').production(c, base, cityBase);
}

function capBonuses(c) {
  const result = { wood: 0, stone: 0, iron: 0, food: 0 };
  const names = { 木材:'wood', 石料:'stone', 铁矿:'iron', 粮草:'food' };
  const active = (c.heroes || []).filter(h => Number(h.policyState) === 2)
    .map(h => ({ id: policyId(h), level: Number(h.policyLevel) || 1 }));
  for (const id of Object.keys(systemPolicies(c))) active.push({ id: Number(id), level: 1 });
  for (const a of active) for (const id of ids(cfg.policies[a.id]?.details)) {
    const d = cfg.details[id], text = String(d?.description || '');
    if (!d || d.effect !== 1004 || d.calc !== 1 ||
        !/^势力(四项资源|木材|石料|铁矿|粮草)资源上限提高/.test(text)) continue;
    const values = String(d.values || '').split(',').filter(Boolean).map(Number);
    const value = (values[Math.min(a.level - 1, values.length - 1)] || 0) * (d.sign === 1 ? -1 : 1);
    for (const k of Object.keys(result))
      if (text.includes('四项资源') || Object.entries(names).some(([n, key]) => key === k && text.includes(n)))
        result[k] += value;
  }
  return result;
}

function taxAmount(c, base, wid = 0) {
  return require('./policy-effects').tax(c, base, wid);
}

module.exports = { baseHeroId, identityEntry, identityEntries, switchIdentity, recruitModifiers, recruitCostString, systemPolicies, systemString, autoUnlockCamp, autoUnlockPolicies, ensurePoints, policyId, points, learn, forget, appoint, awaken, upgrade, production, capBonuses, taxAmount };
