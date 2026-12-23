'use strict';

/**
 * 国家保护 / 压制（「国力」页）
 *
 * 规则（官方口径）：
 * - 国家占领郡城内所有城池，且该郡能通过其他保护郡与国都连通，该郡进入国家保护。
 * - 保护郡内，本国成员可以通过本国沦陷势力的领地进行连地；非本国成员不能。
 * - 保护郡内，非本国成员不能迁城。
 * - 保护郡内，本国成员筑城时间缩短。
 * - 保护郡内，非本国成员行军后不能停留。
 * - 压制：对其他国家保护郡内、被沦陷势力的领地发动，打赢领地守军后，
 *   该领地对发动国成员临时变为可连地，不改变领地归属。
 *
 * 依赖 world/union/npc-siege/nation 均在函数内懒加载，避免启动期循环依赖。
 */

const W = () => require('./world');
const U = () => require('./union');
const S = () => require('./npc-siege');
const N = () => require('./nation');

const BUILD_TIME_RATIO = 0.7;       // 保护郡内本国成员筑城时间 70%
const SUPPRESS_SECONDS = 3600;      // 压制后的可连地持续时间

const now = () => Math.floor(Date.now() / 1000);
const n = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);

function isCapitalCity(c) {
  return c && n(c.city_type) === 8 && String(c.name || '').trim() && n(c.param) < 100000;
}

function coords(wid) {
  const v = n(wid);
  return [Math.floor(v / 10000), v % 10000];
}

function countyKeyOf(city) {
  const wid = n(city && city.wid);
  const [x, y] = coords(wid);
  try {
    const j = W().junxianAt(x, y);
    if (j && n(j.junxian_id)) return n(j.junxian_id);
  } catch (_) { /* ignore */ }
  return 0;
}

function countyOfWid(wid) {
  const [x, y] = coords(wid);
  try {
    const j = W().junxianAt(x, y);
    if (j && n(j.junxian_id)) return { id: n(j.junxian_id), name: String(j.name || '') };
  } catch (_) { /* ignore */ }
  return { id: 0, name: '' };
}

let _groups = null;
/** 郡 ID -> 该郡所有可争夺城池（city_type=8，排除沃土/营垒/码头等） */
function countyGroups() {
  if (_groups) return _groups;
  const out = new Map();
  const seen = new Set();
  for (const city of W().mapCities()) {
    if (!isCapitalCity(city)) continue;
    const wid = n(city.wid);
    if (!wid || seen.has(wid)) continue;
    seen.add(wid);
    const id = countyKeyOf(city);
    if (!id) continue;
    if (!out.has(id)) out.set(id, []);
    out.get(id).push(city);
  }
  _groups = out;
  return out;
}

function countyMeta(id) {
  const j = (W().mapJunxian() || []).find((x) => n(x.junxian_id) === n(id));
  return {
    id: n(id),
    name: j ? String(j.name || '') : '',
    rect: j && Array.isArray(j.rect) ? j.rect.map(Number) : null,
  };
}

let _adj = null;
/** 郡县矩形相邻图（矩形外扩 1 格相交即视为相邻） */
function countyAdjacency() {
  if (_adj) return _adj;
  const rects = new Map();
  for (const j of W().mapJunxian() || []) {
    if (!j || !Array.isArray(j.rect)) continue;
    rects.set(n(j.junxian_id), j.rect.map(Number));
  }
  const out = new Map();
  const ids = [...rects.keys()];
  const touch = (a, b) => a[0] <= b[2] + 1 && b[0] <= a[2] + 1 && a[1] <= b[3] + 1 && b[1] <= a[3] + 1;
  for (let i = 0; i < ids.length; i++) {
    const a = rects.get(ids[i]);
    for (let j = i + 1; j < ids.length; j++) {
      const b = rects.get(ids[j]);
      if (!touch(a, b)) continue;
      if (!out.has(ids[i])) out.set(ids[i], new Set());
      if (!out.has(ids[j])) out.set(ids[j], new Set());
      out.get(ids[i]).add(ids[j]);
      out.get(ids[j]).add(ids[i]);
    }
  }
  _adj = out;
  return out;
}

function memberUnionIds(nation) {
  return [...new Set([n(nation && nation.unionId), ...((nation && nation.memberUnionIds) || []).map(Number)].filter(Boolean))];
}

function sameNation(nation, unionId) {
  return !!nation && memberUnionIds(nation).includes(n(unionId));
}

function activeNationOfChar(char) {
  if (!char) return null;
  const u = U().unionOfChar(char);
  if (!u) return null;
  const nation = N().ofUnion(u.id, char.serverId);
  return nation && n(nation.state) === 1 ? nation : null;
}

/** 国家已占满的郡（含主盟/分盟） */
function completeCountyIds(nation) {
  const ids = new Set(memberUnionIds(nation));
  const owned = new Set();
  for (const st of S().owned(nation.sid)) {
    if (ids.has(n(st.unionId))) owned.add(n(st.wid));
  }
  const out = new Set();
  for (const [id, cities] of countyGroups()) {
    if (cities.length && cities.every((c) => owned.has(n(c.wid)))) out.add(id);
  }
  return out;
}

/** 从国都所在郡出发，只经过“已占满”的郡扩散；不连通则不保护 */
function protectedCountyIds(nation) {
  if (!nation || n(nation.state) !== 1) return [];
  const complete = completeCountyIds(nation);
  if (!complete.size) return [];
  const capital = W().npcCityAt(n(nation.capitalWid));
  if (!capital) return [];
  const start = countyKeyOf(capital);
  if (!complete.has(start)) return [];
  const adj = countyAdjacency();
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) {
    const cur = queue.shift();
    for (const next of adj.get(cur) || []) {
      if (!complete.has(next) || seen.has(next)) continue;
      seen.add(next);
      queue.push(next);
    }
  }
  return [...seen];
}

function nationAtCounty(countyId, sid) {
  for (const nation of N().activeNations(sid)) {
    if (protectedCountyIds(nation).includes(n(countyId))) return nation;
  }
  return null;
}

/**
 * 某角色在某块地/某郡的保护上下文。
 * @returns {{countyId:number,countyName:string,protector:object|null,ownNation:object|null,member:boolean}}
 */
function protectionAt(char, wid) {
  const area = countyOfWid(wid);
  const sid = n(char && char.serverId) || 1;
  const protector = area.id ? nationAtCounty(area.id, sid) : null;
  const own = activeNationOfChar(char);
  const member = !!(protector && own && sameNation(protector, own.unionId));
  return {
    countyId: area.id,
    countyName: area.name,
    protector,
    ownNation: own,
    member,
  };
}

/**
 * 出征/连地规则：
 * - 保护郡内本国成员：放行（可用本国沦陷势力领地连地）。
 * - 保护郡内外盟、普通领地：放行，但行军后不能停留。
 * - 保护郡内外盟、沦陷势力领地：未压制则拦截；已压制给发动国成员放行。
 */
function landRule(char, wid) {
  const land = W().getLand(wid,char.serverId) || null;
  const p = protectionAt(char, wid);
  if (!p.protector) return { ok: true, ...p, land };
  if (!land || !n(land.owner)) return { ok: true, noStay: !p.member, ...p, land };
  if (n(land.owner) === n(char.userid)) return { ok: true, noStay: !!p.protector && !p.member, ...p, land };
  if (p.member) return { ok: true, member: true, ...p, land };

  const owner = W().getCharacter(n(land.owner), n(land.serverId) || n(char.serverId) || 1);
  if (!owner || !owner.fallen) return { ok: true, noStay: true, ...p, land };

  const attackerNation = p.ownNation ? n(p.ownNation.unionId) : 0;
  const until = n(land.suppressUntil);
  const by = n(land.suppressNation);
  if (by && by === attackerNation && until > now()) {
    return { ok: true, noStay: true, suppressed: true, ...p, land };
  }
  return {
    ok: false,
    error: 'nation_protected_land',
    needSuppress: true,
    ...p,
    land,
  };
}

function moveAllowed(char, wid) {
  const p = protectionAt(char, wid);
  return !p.protector || p.member;
}

function buildSecondsFor(char, wid, seconds) {
  const p = protectionAt(char, wid);
  const value = Math.max(1, n(seconds));
  if (!p.protector || !p.member) return value;
  return Math.max(1, Math.round(value * BUILD_TIME_RATIO));
}

// 立牧仅作用于本国保护范围内的指定建筑。
function factionBuildSeconds(char, wid, seconds) {
  const reduction = require('./qunxiong-zhulu').constructionReduction(char);
  if (!reduction) return seconds;
  const p = protectionAt(char, wid);
  return p.member ? Math.max(1, Number(seconds) - reduction) : seconds;
}

/** 压制目标校验：必须是其他国家保护郡内、被沦陷势力的领地 */
function canSuppress(char, wid) {
  const land = W().getLand(wid,char.serverId);
  const p = protectionAt(char, wid);
  if (!p.protector) return { ok: false, error: 'not_protected' };
  if (p.member) return { ok: false, error: 'own_protection' };
  if (!p.ownNation) return { ok: false, error: 'nation_required' };
  if (!land || !n(land.owner)) return { ok: false, error: 'bad_target' };
  const owner = W().getCharacter(n(land.owner), n(land.serverId) || n(char.serverId) || 1);
  if (!owner || !owner.fallen) return { ok: false, error: 'not_fallen_land' };
  if (n(land.suppressNation) === n(p.ownNation.unionId) && n(land.suppressUntil) > now()) {
    return { ok: false, error: 'already_suppressed' };
  }
  return { ok: true, ...p, land };
}

function flattenNumbers(value, out = []) {
  if (typeof value === 'number' && Number.isFinite(value)) out.push(value);
  else if (Array.isArray(value)) for (const v of value) flattenNumbers(v, out);
  else if (typeof value === 'string' && /^\d+$/.test(value.trim())) out.push(Number(value.trim()));
  return out;
}

/**
 * 发动压制：选择一只空闲部队，向目标沦陷领地出征；胜利后由 arriveMarch 标记可连地。
 * 客户端 681 若携带 wid，则走这里；否则仍按国家策略处理。
 */
function suppress(uid, sid, payload) {
  const NN = N();
  const who = NN.identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  const nation = NN.ofChar(who.char);
  if (!nation || n(nation.state) !== 1) return { ok: false, error: 'no_nation' };
  if (!NN.isManager(who.union, uid)) return { ok: false, error: 'no_permission' };

  const nums = flattenNumbers(payload);
  const wid = nums.find((x) => x >= 1000000 && W().getLand(x,sid));
  if (!wid) return { ok: false, error: 'bad_target' };

  const check = canSuppress(who.char, wid);
  if (!check.ok) return check;
  if (n(check.protector.unionId) === n(nation.unionId)) return { ok: false, error: 'own_protection' };

  // 选一只已经编好主将、当前待命的部队；压制不再让玩家额外选队伍。
  const army = (who.char.armies || []).find((a) => n(a.state) === 0 && n(a.base));
  if (!army) return { ok: false, error: 'army_required' };

  const result = W().startMarch(uid, sid, n(army.armyId), wid, { suppress: true });
  if (!result.ok) return result;
  return { ok: true, suppress: true, wid, army: result.army, march: result.march };
}

/** 战斗胜利后由 world.arriveMarch 调用：只改可连地，不占领、不改归属 */
function markSuppressed(uid, sid, wid) {
  const char = W().getCharacter(uid, sid);
  const nation = char ? N().ofChar(char) : null;
  if (!nation || n(nation.state) !== 1) return false;
  const land = W().getLand(wid,char.serverId);
  if (!land || !n(land.owner)) return false;
  const owner = W().getCharacter(n(land.owner), n(land.serverId) || n(char.serverId) || 1);
  if (!owner || !owner.fallen) return false;
  land.suppressUntil = now() + SUPPRESS_SECONDS;
  land.suppressNation = n(nation.unionId);
  land.suppressBy = n(uid);
  land.suppressAt = now();
  W().saveLands();
  return true;
}

function summary(unionId, sid) {
  const nation = N().ofUnion(unionId, sid);
  if (!nation) return null;
  const complete = [...completeCountyIds(nation)];
  const protectedIds = protectedCountyIds(nation);
  return {
    unionId: n(nation.unionId),
    complete: complete.map((id) => ({ ...countyMeta(id) })),
    protected: protectedIds.map((id) => ({ ...countyMeta(id), capital: id === countyKeyOf(W().npcCityAt(n(nation.capitalWid)) || {}) })),
  };
}

module.exports = {
  BUILD_TIME_RATIO,
  SUPPRESS_SECONDS,
  countyGroups,
  completeCountyIds,
  protectedCountyIds,
  protectionAt,
  landRule,
  moveAllowed,
  buildSecondsFor,
  factionBuildSeconds,
  canSuppress,
  suppress,
  markSuppressed,
  summary,
};
