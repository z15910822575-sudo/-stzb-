'use strict';

const world = require('./world');
const rules = require('../data/hero_type_cfg.json');
const heroes = require('../data/hero_cfg.json');
const stars = require('../data/hero_star.json');
const custom = require('./custom-heroes');

const base = n => Number(n) <= 3 ? Number(n) : Number(n) % 10;
const list = s => [...new Set(String(s || '').split(',').map(Number).filter(n => Number.isInteger(n) && n > 0))];
const encode = a => a.length ? a.join(',') + ',' : '';
function cfg(id) {
  return Number(id) === Number(custom.heroId) ? custom.heroConfig() : heroes[String(id)] || {};
}
function initial(h) { return Number(cfg(h.heroId).f6) || 1; }
// 官方 Tb_cfg_hero.hero_type_availible 配置的可选兵种（支持部分武将额外跨兵系解锁，如5★黄盖100783步兵解锁死士31）
function availCross(h, target) {
  const av = (rules.availible || {})[String(h.heroId)];
  return Array.isArray(av) && av.includes(Number(target));
}
function find(c, id) { return (c.heroes || []).find(h => Number(h.id) === Number(id)); }
function state(h) {
  return { type: Number(h.heroType) || initial(h), ext: list(h.heroTypeExt), available: list(h.heroTypeAvailable) };
}
// 兵种特性：官方 db_data.hero_type_data.HeroData 枚举
// FEATURES_STATE_NOT_GET=0 / FEATURES_STATE_ACTIVE=1 / FEATURES_STATE_CONFIRMED=2
const FEATURE_NOT_GET = 0;
const FEATURE_ACTIVE = 1;      // 619 学完 = 已激活，待客户端 616 确认
const FEATURE_CONFIRMED = 2;   // 616 HERO_FEATURES_ACTIVE 之后
const FEATURE_SLOTS = 2; // 官方每个兵种 2 个特性槽（Tb_cfg_hero_type_feature.max_learn_num）

// Tb_hero.hero_type_feature = "兵种id,特性id,状态;"；Tb_hero.hero_features = "特性id,状态;"
function pairs(str) {
  return String(str || '').split(';').map(x => x.trim()).filter(Boolean)
    .map(x => x.split(',').map(Number)).filter(a => Number.isInteger(a[0]) && a[0] > 0);
}
function pairsString(list) { return list.length ? list.map(a => a.join(',')).join(';') + ';' : ''; }
function typeFeatures(h) { return pairs(h.heroTypeFeatures); }
function features(h) { return pairs(h.heroFeatures); }
function slotOf(h, type) {
  const i = typeFeatures(h).findIndex(a => Number(a[0]) === Number(type));
  return i;
}
function ensureSlot(h, type) {
  const l = typeFeatures(h);
  const i = slotOf(h, type);
  if (i >= 0) return l;
  l.push([Number(type), 0, FEATURE_NOT_GET]);
  return l;
}
function heroUpdate(h) {
  const s = state(h);
  return [2, 'Tb_hero', [0, Number(h.id), 31, Number(h.heroTypeEffect) || 0,
    32, s.type, 33, encode(s.ext), 34, encode(s.available), 35, String(h.heroTypeFeatures || ''),
    37, String(h.heroFeatures || ''), 38, Number(h.heroFeaturesHiddenCount) || 0,
    39, Number(h.heroFeaturesTotalCount) || 0, 40, Number(h.heroFeaturesTime) || 0,
    92, Number(h.featureFlag) || 0]];
}
function unlock(userid, serverId, heroUid, unlockId, materialUids) {
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  const rule = rules.unlocks[String(unlockId)];
  const target = Math.floor(Number(unlockId) / 100);
  if (!h || !rule || !rules.types[String(target)]) return { ok: false, error: '武将或兵种不存在' };
  const s = state(h);
  if (Number(h.level) < rules.unlockLevel) return { ok: false, error: '武将等级不足' };
  if (Number(cfg(h.heroId).f4) !== Math.floor(Number(unlockId) / 10) % 10)
    return { ok: false, error: '该武将不能使用此解锁方案' };
  if (target === initial(h)) return { ok: false, error: '该兵种为基础兵种，无需解锁' };
  if (base(initial(h)) !== base(target) && !availCross(h, target)) return { ok: false, error: '该兵种不可解锁' };
  if (s.available.includes(target)) return { ok: false, error: '该兵种已解锁，请直接转换兵种' };
  const ids = Array.isArray(materialUids) ? materialUids.map(Number) : [];
  if (ids.length !== rule.count || new Set(ids).size !== ids.length || ids.includes(Number(h.id)))
    return { ok: false, error: '材料数量不符' };
  const materials = ids.map(id => find(c, id));
  for (const m of materials) {
    if (!m || Number(m.armyId) || (c.armies || []).some(a => ['front','middle','base','counsellor'].some(k => Number(a[k]) === Number(m.id))))
      return { ok: false, error: '材料不存在或已上阵' };
    const quality = Number(cfg(m.heroId).f4);
    const star = Number(stars[String(m.heroId)]);
    const materialQuality = Number.isFinite(quality) ? quality : star - 1;
    const starOk = rule.stars.includes(materialQuality);
    if (rule.count > 1 && base(initial(m)) !== base(target))
      return { ok: false, error: '材料兵种系别不符' };
    if (!starOk || (rule.forces.length && !rule.forces.includes(Number(cfg(m.heroId).f3))) ||
        (rule.heroes.length && !rule.heroes.includes(Number(m.heroId))))
      return { ok: false, error: '材料不符合条件' };
    // 进阶数量由 consumeHeroMaterial 按官方规则扣除并返还剩余素材卡。
    // 已觉醒或额外学习战法的卡仍需先移除培养，避免丢失战法。
    if (Number(m.awakeState) || (m.skills || []).filter(x => Number(x.id)).length > 1)
      return { ok: false, error: '请先移除材料武将的可学习战法' };
  }
  require('./hero-reset').remember(h, 'type', materials);
  const refunded = [];
  for (const m of materials) {
    const take = world.consumeHeroMaterial(c, serverId, m.id, 1);
    if (take.refund) refunded.push(take.refund);
  }
  h.heroTypeExt = encode([...s.ext, Number(unlockId)]);
  h.heroTypeAvailable = encode([...s.available, target]);
  h.heroTypeFeatures = pairsString(ensureSlot(h, target));
  world.saveChars(c);
  const pushes = ids.flatMap(id => [[3, 'Tb_hero', id], [3, 'Tb_hero_temp', id]]);
  for (const card of refunded) {
    const row = require('./schema99991').heroRows(c, [card])[0];
    if (row) pushes.push([1, 'Tb_hero', row]);
  }
  pushes.push(heroUpdate(h));
  return { ok: true, pushes };
}
function change(userid, serverId, heroUid, targetType) {
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  const target = Number(targetType);
  const rule = rules.types[String(target)];
  if (!h || !rule) return { ok: false, error: '武将或兵种不存在' };
  const s = state(h);
  if (target === s.type) return { ok: true, pushes: [] };
  if (target !== initial(h) && (Number(h.level) < rules.unlockLevel || !s.available.includes(target)))
    return { ok: false, error: '该兵种尚未解锁' };
  if (base(target) !== base(initial(h)) && !availCross(h, target)) return { ok: false, error: '兵种系别不符' };
  const res = world.ensureRes(c);
  const cost = target === initial(h) ? 0 : Math.max(0, Number(rule.cost) || 0);
  if (Number(res.skill) < cost) return { ok: false, error: '战法经验不足' };
  res.skill -= cost;
  h.lastHeroType = s.type;
  h.heroType = target;
  // 原服口径：转过兵种的武将 hero_type_effect=1，转回初始兵种回 0
  h.heroTypeEffect = target === initial(h) ? 0 : 1;
  h.heroTypeFeatures = pairsString(ensureSlot(h, target));
  world.saveChars(c);
  return { ok: true, pushes: [[2, 'Tb_hero_temp', [0, Number(h.id), 7, s.type]], heroUpdate(h)], char: c, hero: h, cost };
}

// 高级兵种进阶只对五星武将开放，进阶后所有高级兵种共用第二个槽位。
function advance(userid, serverId, heroUid, materialUids) {
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  if (!require('./season-rules').rulesForId(serverId).heroTypeAdvanceEnabled)
    return { ok: false, error: '当前赛季未开放兵种进阶' };
  if (!h || Number(cfg(h.heroId).f4) !== 4 || state(h).type <= 10 ||
      Number(h.level) < rules.unlockLevel || Number(h.heroTypeAdvance))
    return { ok: false, error: '该武将无法进行兵种进阶' };
  const ids = Array.isArray(materialUids) ? materialUids.map(Number) : [];
  if (ids.length !== 2 || new Set(ids).size !== 2 || ids.includes(Number(h.id)))
    return { ok: false, error: '需要两张同兵种五星武将卡' };
  for (const id of ids) {
    const m = find(c, id);
    if (!m || Number(cfg(m.heroId).f4) !== 4 || base(initial(m)) !== base(initial(h)) ||
        Number(m.armyId) || (c.armies || []).some(a => ['front','middle','base','counsellor'].some(k => Number(a[k]) === id)) ||
        Number(m.advanceNum) || Number(m.awakeState) || (m.skills || []).filter(x => Number(x.id)).length > 1)
      return { ok: false, error: '材料不符合条件或已培养、上阵' };
  }
  for (const id of ids) require('./hero-card-record').remember(c, find(c, id).heroId);
  require('./hero-reset').remember(h, 'typeAdvance', ids.map(id => find(c, id)));
  const removed = new Set(ids);
  c.heroes = c.heroes.filter(m => !removed.has(Number(m.id)));
  h.heroTypeAdvance = 1;
  world.saveChars(c);
  return { ok: true, char: c, hero: h, pushes: [
    ...ids.flatMap(id => [[3, 'Tb_hero', id], [3, 'Tb_hero_temp', id]]),
    [2, 'Tb_hero', [0, Number(h.id), 36, 1]]
  ] };
}
function forget(userid, serverId, heroUid, targetType, slotIndex) {
  const troop = require('./hero-troop-features');
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  const type = Number(targetType), slot = Number(slotIndex);
  if (!h || !Number.isInteger(slot) || slot < 0 || slot >= FEATURE_SLOTS)
    return { ok: false, error: '武将或特性槽位不存在' };
  const slots = troop.slots(h.heroTypeFeatures), ids = slots.get(type);
  if (!ids || !ids[slot]) return { ok: false, error: '该槽位没有特性' };
  ids[slot] = 0;
  h.heroTypeFeatures = troop.serialize(slots);
  world.saveChars(c);
  return { ok: true, char: c, hero: h, pushes: [heroUpdate(h)] };
}

function learn(userid, serverId, heroUid, targetType, slotIndex, featureId) {
  const troop = require('./hero-troop-features');
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  const type = Number(targetType), slot = Number(slotIndex), fid = Number(featureId);
  const feature = troop.features[String(fid)];
  if (!h || !feature || !rules.types[String(type)]) return { ok: false, error: '武将、兵种或特性不存在' };
  const s = state(h);
  if (Number(h.level) < rules.unlockLevel || type === initial(h) || !s.available.includes(type))
    return { ok: false, error: '该兵种尚未解锁' };
  if ((base(type) !== base(initial(h)) && !availCross(h, type)) || !feature.types.includes(type) || ![1, 2].includes(feature.kind))
    return { ok: false, error: '该兵种无法学习此特性' };
  const maxSlots = Number(h.heroTypeAdvance) ? FEATURE_SLOTS : 1;
  if (!Number.isInteger(slot) || slot < 0 || slot >= maxSlots) return { ok: false, error: '特性槽位尚未开放' };
  const slots = troop.slots(h.heroTypeFeatures);
  const ids = slots.get(type) || [0, 0];
  if (ids[slot]) return { ok: false, error: '请先遗忘该槽位的特性' };
  if (ids.includes(fid) || Number(troop.innate[String(type)]) === fid)
    return { ok: false, error: '该特性已存在' };
  if (feature.kind === 2 && feature.limit > 0) {
    const count = (c.heroes || []).reduce((n, card) => n + [...troop.slots(card.heroTypeFeatures).values()]
      .filter(list => list.includes(fid)).length, 0);
    if (count >= feature.limit) return { ok: false, error: '该特性学习次数已达上限' };
  }
  const res = world.ensureRes(c);
  if (Number(res.skill) < troop.LEARN_COST) return { ok: false, error: '战法经验不足' };
  ids[slot] = fid;
  slots.set(type, ids);
  h.heroTypeFeatures = troop.serialize(slots);
  res.skill -= troop.LEARN_COST;
  world.saveChars(c);
  return { ok: true, pushes: [heroUpdate(h)], char: c, hero: h, type, featureId: fid };
}
// 写一条特性：hero_type_feature 的槽位填上特性 id，hero_features 记录 特性id,状态
function setFeature(h, type, fid, st) {
  const slots = ensureSlot(h, type);
  const empty = slots.findIndex(a => Number(a[0]) === Number(type) && (!Number(a[1]) || Number(a[1]) === Number(fid)));
  if (empty >= 0) slots[empty] = [Number(type), Number(fid), st];
  else slots.push([Number(type), Number(fid), st]);
  h.heroTypeFeatures = pairsString(slots);
  const fl = features(h).filter(a => Number(a[0]) !== Number(fid));
  fl.push([Number(fid), st]);
  h.heroFeatures = pairsString(fl);
}
function setFeatureState(h, fid, st) {
  const slots = typeFeatures(h);
  let hit = false;
  for (const a of slots) if (Number(a[1]) === Number(fid)) { a[2] = st; hit = true; }
  if (!hit) return false;
  h.heroTypeFeatures = pairsString(slots);
  const fl = features(h);
  for (const a of fl) if (Number(a[0]) === Number(fid)) a[1] = st;
  h.heroFeatures = pairsString(fl);
  return true;
}
function activate(userid, serverId, heroUid, featureId) {
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  if (!h) return { ok: false, error: '武将不存在' };
  const fid = Number(featureId);
  const cur = features(h).find(a => Number(a[0]) === fid);
  if (!cur) return { ok: false, error: '该特性尚未学习' };
  if (Number(cur[1]) === FEATURE_CONFIRMED) return { ok: true, pushes: [heroUpdate(h)], hero: h, featureId: fid };
  if (!setFeatureState(h, fid, FEATURE_CONFIRMED)) return { ok: false, error: '该特性尚未学习' };
  world.saveChars(c);
  return { ok: true, pushes: [heroUpdate(h)], hero: h, featureId: fid };
}
function deactivate(userid, serverId, heroUid, featureId) {
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  if (!h) return { ok: false, error: '武将不存在' };
  const fid = Number(featureId);
  if (!features(h).some(a => Number(a[0]) === fid)) return { ok: false, error: '该特性尚未学习' };
  setFeatureState(h, fid, FEATURE_ACTIVE);
  world.saveChars(c);
  return { ok: true, pushes: [heroUpdate(h)], hero: h, featureId: fid };
}
function removeFeature(userid, serverId, heroUid, featureId) {
  const c = world.getCharacter(userid, serverId);
  const h = c && find(c, heroUid);
  if (!h) return { ok: false, error: '武将不存在' };
  const fid = Number(featureId);
  if (!features(h).some(a => Number(a[0]) === fid)) return { ok: false, error: '该特性尚未学习' };
  h.heroFeatures = pairsString(features(h).filter(a => Number(a[0]) !== fid));
  const slots = typeFeatures(h).filter(a => Number(a[1]) !== fid);
  h.heroTypeFeatures = pairsString(slots);
  const t = state(h).type;
  h.heroTypeFeatures = pairsString(ensureSlot(h, t));
  world.saveChars(c);
  return { ok: true, pushes: [heroUpdate(h)], hero: h, featureId: fid };
}

module.exports = { unlock, change, advance, forget, learn, activate, deactivate, removeFeature, heroUpdate, typeFeatures, features };


