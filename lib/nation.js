'use strict';

/**
 * 国家/立国（官方 S1/S2 口径的最小闭环）
 * - 立国：盟主、同盟≥20级、盟主未沦陷、占领任意1个郡的全部城池
 * - 选国都/国号/势力颜色，倒计时后生效；盟主沦陷或国都被占则失败
 * - 国家邀请/退出/移除/迁都/解体/国家策略/国家标记
 * 客户端 641-650/681/732-735/2221-2222/2155/148
 */
const fs = require('fs');
const path = require('path');
const world = require('./world');
const unions = require('./union');
const siege = require('./npc-siege');

const FILE = path.join(__dirname, '..', 'data', 'nations.json');
const WAIT_SECONDS = Math.max(5, Number(process.env.NATION_WAIT_SECONDS) || 10);
const ESTABLISH_WAIT_SECONDS = Math.max(5, Number(process.env.NATION_ESTABLISH_WAIT_SECONDS) || 86400);
const TITLE_NAMES = ['', '燕', '晋', '凉', '赵', '齐', '宋', '吴', '楚', '蜀', '卫', '魏', '秦', '汉'];
const TITLE_IDS = {};
for (let i = 1; i < TITLE_NAMES.length; i++) TITLE_IDS[TITLE_NAMES[i]] = i;
const REGION_TITLE = { '幽': '燕', '并': '晋', '凉': '凉', '冀': '赵', '青': '齐', '徐': '宋', '扬': '吴', '荆': '楚', '益': '蜀', '兖': '卫', '豫': '魏', '雍': '秦', '司': '汉' };

let cache;

function blank() { return { v: 1, seq: 0, nations: [], invites: [], marks: [] }; }
function now() { return Math.floor(Date.now() / 1000); }
function num(v, d = 0) { return Number.isFinite(Number(v)) ? Number(v) : d; }

function load() {
  if (cache) return cache;
  try {
    const data = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = Object.assign(blank(), data);
    if (!Array.isArray(cache.nations)) cache.nations = [];
    if (!Array.isArray(cache.invites)) cache.invites = [];
    if (!Array.isArray(cache.marks)) cache.marks = [];
    if (!Array.isArray(cache.events)) cache.events = [];
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    cache = blank();
  }
  return cache;
}

function save() {
  const data = load();
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data), 'utf8');
  fs.renameSync(FILE + '.tmp', FILE);
}

// 国家事件与状态一起保存，重启后仍可补发。
function queueNationEvent(data, n, kind) {
  data.events ||= [];
  const deadline = Number(n.readyAt || n.establishAt);
  const key = 'nation:' + Number(n.sid) + ':' + Number(n.unionId) + ':' + deadline + ':' + kind;
  if (data.events.some(e => e.key === key)) return;
  const u = unions.getUnion(n.unionId);
  const leader = world.getCharacter(n.establishLeaderUid || u?.leaderUid, n.sid);
  const city = world.npcCityAt(n.capitalWid);
  data.events.push({ key, kind, sid: Number(n.sid), unionId: Number(n.unionId),
    unionName: String(u?.name || n.unionName || ''), leaderName: String(leader?.name || ''),
    title: titleName(n.title), cityName: String(city?.name || ''),
    days: Math.max(1, Math.ceil((Number(n.readyAt || n.establishAt) - now()) / 86400)),
    x: Math.floor(Number(n.capitalWid) / 10000), y: Number(n.capitalWid) % 10000 });
}
function pendingEvents() { return (load().events || []).slice(); }
function acknowledgeEvent(key) {
  const data = load();
  if (!(data.events || []).some(e => e.key === key)) return;
  data.events = data.events.filter(e => e.key !== key);
  save();
}

function identity(uid, sid) {
  const char = world.getCharacter(uid, sid);
  if (!char) return null;
  return { char, union: unions.unionOfChar(char), uid: Number(uid), sid: Number(sid) };
}

function isLeader(union, uid) { return !!union && Number(union.leaderUid) === Number(uid); }
function isManager(union, uid) {
  return !!union && (Number(union.leaderUid) === Number(uid) || Number(union.viceUid) === Number(uid));
}

function ownedStates(unionId, sid) {
  return siege.owned(sid).filter(st => Number(st.unionId) === Number(unionId));
}

function cityOfState(st) {
  const c = world.npcCityAt(st.wid);
  if (!c) return null;
  return c;
}

function isCapitalCity(c) {
  return c && Number(c.city_type) === 8 && String(c.name || '').trim() && Number(c.param) < 100000;
}

function countyKey(c) {
  const wid = Number(c.wid) || 0;
  const x = Math.floor(wid / 10000), y = wid % 10000;
  try {
    const j = world.junxianAt(x, y);
    if (j && Number(j.junxian_id)) return Number(j.junxian_id);
  } catch (_) { /* ignore */ }
  return 0;
}

function capitalCandidates(unionId, sid) {
  const seen = new Set();
  const out = [];
  for (const st of ownedStates(unionId, sid)) {
    const c = cityOfState(st);
    if (!c || !isCapitalCity(c) || !countyKey(c)) continue;
    if (seen.has(Number(c.wid))) continue;
    seen.add(Number(c.wid));
    out.push(c);
  }
  return out;
}

function qualifiedCounties(unionId, sid) {
  // 官方：占领任意 1 个郡的全部城池，而不是“占了几座郡城”。
  const owned = new Set(ownedStates(unionId, sid).map(st => Number(st.wid)));
  const groups = new Map();
  for (const c of world.mapCities()) {
    if (!isCapitalCity(c)) continue;
    const key = countyKey(c);
    if (!key) continue;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  let complete = 0;
  for (const cities of groups.values()) {
    if (cities.length && cities.every(c => owned.has(Number(c.wid)))) complete++;
  }
  return complete;
}

function titleName(id) { return TITLE_NAMES[Number(id)] || ('国号' + Number(id)); }

/** 固定国号：按国都所在州取（幽燕、并晋、凉凉、冀赵、青齐、徐宋、扬吴、荆楚、益蜀、兖卫、豫魏、雍秦）。 */
function defaultTitle(capital) {
  try {
    const wid = Number(capital.wid) || 0;
    const r = world.regionAt(Math.floor(wid / 10000), wid % 10000);
    const first = String(r && r.name || '').charAt(0);
    const name = REGION_TITLE[first];
    if (name && TITLE_IDS[name]) return { title: TITLE_IDS[name], titleName: name };
  } catch (_) { /* ignore */ }
  return { title: 1, titleName: '燕' };
}

function ofUnion(unionId, sid) {
  tick();
  if (!Number(unionId)) return null;
  return load().nations.find(n => Number(n.sid) === Number(sid) &&
    (Number(n.unionId) === Number(unionId) || (n.memberUnionIds || []).some(id => Number(id) === Number(unionId)))) || null;
}

function isEstablishing(unionId, sid) {
  const n = ofUnion(unionId, sid);
  return !!n && Number(n.unionId) === Number(unionId) && Number(n.state) === 0;
}

function nationHistoryInfo(n) {
  const u = unions.getUnion(n.unionId);
  const leaderUid = Number(n.establishLeaderUid || (u && u.leaderUid)) || 0;
  const leader = leaderUid ? world.getCharacter(leaderUid, n.sid) : null;
  return {
    sid: Number(n.sid), unionId: Number(n.unionId), unionName: String((u && u.name) || ''),
    title: Number(n.title) || 1, color: Number(n.color) || 1,
    capitalWid: Number(n.capitalWid) || 0, leaderUid, leaderName: String((leader && leader.name) || ''),
  };
}
function recordNationCreatedHistory(n) {
  try {
    const info = nationHistoryInfo(n);
    require('./map-event-history').recordNationCreated({ ...info, time: Number(n.establishAt) || now() });
  } catch (_) {}
}
function removeNation(data, n, reason) {
  const inviteIds = data.invites
    .filter(x => Number(x.union_id) === Number(n.unionId) || Number(x.target_union_id) === Number(n.unionId))
    .map(x => Number(x.invite_id));
  data.nations = data.nations.filter(x => x !== n);
  data.invites = data.invites.filter(x => !inviteIds.includes(Number(x.invite_id)));
  data.marks = data.marks.filter(x => Number(x.unionId) !== Number(n.unionId));
  if (reason && Number(n.state) === 1) {
    try {
      const info = nationHistoryInfo(n);
      require('./map-event-history').recordNationDissolved({ ...info, reason: String(reason), time: now() });
    } catch (_) {}
  }
  return inviteIds;
}

function onUnionDissolved(unionId, sid) {
  const data = load();
  const n = data.nations.find(x => Number(x.sid) === Number(sid) &&
    (Number(x.unionId) === Number(unionId) || (x.memberUnionIds || []).some(id => Number(id) === Number(unionId))));
  let changed = false;
  if (n && Number(n.unionId) === Number(unionId)) {
    removeNation(data, n, 'union_dissolved');
    changed = true;
  } else if (n) {
    n.memberUnionIds = (n.memberUnionIds || []).filter(id => Number(id) !== Number(unionId));
    changed = true;
  }
  const remaining = data.invites.filter(x => Number(x.union_id) !== Number(unionId) && Number(x.target_union_id) !== Number(unionId));
  if (remaining.length !== data.invites.length) { data.invites = remaining; changed = true; }
  if (changed) save();
}

function ofChar(char) {
  if (!char) return null;
  const u = unions.unionOfChar(char);
  return u ? ofUnion(u.id, char.serverId) : null;
}

/** 当前区服所有已生效国家（国家保护/压制按此枚举） */
function activeNations(sid) {
  tick();
  return load().nations.filter(n => Number(n.sid) === Number(sid) && Number(n.state) === 1);
}

function tick() {
  const data = load();
  let changed = false;
  const t = now();
  const dissolved = [];
  for (let i = data.nations.length - 1; i >= 0; i--) {
    const n = data.nations[i];
    if (require('./nation-strategies').advance(n, t)) changed = true;
    // 官方口径：失去国家对应的国都郡城后，国家立即解体变回同盟。
    if (Number(n.state) === 1) {
      const cap = world.npcCityAt(n.capitalWid);
      const st = siege.view(Object.assign({}, cap || {}), n.sid);
      if (!unions.getUnion(n.unionId) || !cap || Number(st.unionId) !== Number(n.unionId)) {
        const reason = !unions.getUnion(n.unionId) ? 'union_dissolved' : 'capital_lost';
        const inviteIds = removeNation(data, n, reason);
        dissolved.push({
          unionId: Number(n.unionId), sid: Number(n.sid),
          memberUnionIds: (n.memberUnionIds || [n.unionId]).map(Number),
          capitalWid: Number(n.capitalWid), inviteIds, reason: 'capital_lost',
        });
        changed = true;
        continue;
      }
    }
    if (Number(n.state) !== 1 && Number(n.readyAt) > 0 && t >= Number(n.readyAt)) {
      const u = unions.getUnion(n.unionId);
      const leader = u ? world.getCharacter(u.leaderUid, n.sid) : null;
      const st = siege.view(Object.assign({}, world.npcCityAt(n.capitalWid) || {}), n.sid);
      if (!u || !leader || (n.establishLeaderUid && Number(u.leaderUid) !== Number(n.establishLeaderUid)) ||
          establishRequirements(u, leader, n.sid).error || Number(st.unionId) !== Number(n.unionId)) {
        removeNation(data, n);
        changed = true;
      } else {
        n.state = 1;
        n.establishAt = Number(n.readyAt) || t;
        n.readyAt = 0;
        queueNationEvent(data, n, 'success');
        recordNationCreatedHistory(n);
        changed = true;
      }
    }
    if (Number(n.state) === 1 && n.newCapitalWid && n.newReadyAt && t >= Number(n.newReadyAt)) {
      const st = siege.view(Object.assign({}, world.npcCityAt(n.newCapitalWid) || {}), n.sid);
      if (Number(st.unionId) === Number(n.unionId)) {
        n.capitalWid = Number(n.newCapitalWid);
        n.moveCapitalAt = n.newReadyAt;
      }
      n.newCapitalWid = 0;
      n.newReadyAt = 0;
      changed = true;
    }
  }
  if (changed) save();
  return dissolved;
}
function onCapitalCaptured(wid, sid, newUnionId) {
  const data = load();
  const idx = data.nations.findIndex(n => Number(n.sid) === Number(sid) && Number(n.capitalWid) === Number(wid) && Number(n.state) === 1);
  if (idx < 0) return null;
  const n = data.nations[idx];
  if (Number(n.unionId) === Number(newUnionId)) return null;
  const inviteIds = removeNation(data, n, 'capital_lost');
  save();
  return {
    unionId: Number(n.unionId), sid: Number(n.sid),
    memberUnionIds: (n.memberUnionIds || [n.unionId]).map(Number),
    capitalWid: Number(n.capitalWid), inviteIds, reason: 'capital_lost',
  };
}

function row(n) {
  const memberIds = (n.memberUnionIds || [n.unionId]).map(Number);
  const members = new Set([Number(n.unionId), ...memberIds]);
  const cities = new Map();
  for (const st of siege.owned(n.sid)) {
    if (!members.has(Number(st.unionId))) continue;
    const c = cityOfState(st);
    if (isCapitalCity(c)) cities.set(Number(c.wid), c);
  }
  const jun = cities.size;
  // 州府本身是可占领的郡城中心，描述中标记州府；类型 10 是附属城区。
  const zhou = [...cities.values()].filter(c => String(c.description || '').includes('州州府')).length;
  const names = memberIds.map(id => (unions.getUnion(id) || {}).name || '').filter(Boolean);
  let force = 0;
  for (const id of memberIds) {
    const u = unions.getUnion(id);
    if (!u) continue;
    for (const c of unions.membersOf(id)) force += Number(world.powerValue(c.userid, n.sid)) || 0;
  }
  const establishing = Number(n.state) === 1 ? 0 : 1;
  // 客户端立国倒计时用 establish_time - 当前时间：立国中必须下发预计立国时间 readyAt，
  // 否则 establish_time=0 会显示 00:00:00 / 满进度条；立国成功后则是实际立国时间 establishAt。
  const establishTime = Number(n.establishAt) || Number(n.readyAt) || 0;
  return [
    Number(n.unionId), String(n.unionName || ''), Number(n.title) || 1, Number(n.capitalWid) || 0,
    Number(n.color) || 1, establishTime, establishing,
    Number(n.moveCapitalAt) || 0, Number(n.newCapitalWid) || 0, Number(n.newTitle) || 0,
    0, 0, memberIds.join(','), names.join(','), Number(n.strategy) || 0, 0, 0,
    zhou, jun, 0, force, 0,
  ];
}

// 国家信息用于全服地图的国都与国家颜色识别，邀请仅发给相关同盟。
function publicNations(sid) {
  tick();
  return load().nations.filter(n => Number(n.sid) === Number(sid) && Number(n.state) === 1);
}
function mapState(sid) {
  const nations = publicNations(sid);
  const ids = new Set(nations.flatMap(n => [Number(n.unionId), ...(n.memberUnionIds || []).map(Number)]));
  const cities = siege.owned(sid).filter(st => ids.has(Number(st.unionId)) && isCapitalCity(cityOfState(st)))
    .map(st => [Number(st.wid), Number(st.unionId)]).sort((a,b) => a[0]-b[0]);
  const details = nations.map(n => [n.unionId,n.title,n.color,n.capitalWid,n.state,n.strategy,n.strategies,
    [...(n.memberUnionIds || [])].map(Number).sort((a,b)=>a-b)]).sort((a,b)=>a[0]-b[0]);
  const pending = load().nations.filter(n => Number(n.sid) === Number(sid) && Number(n.state) === 0);
  const pendingKeys = pending.map(n => [Number(n.unionId), Number(n.readyAt)]).sort((a,b)=>a[0]-b[0]);
  return { signature: JSON.stringify([details,cities,pendingKeys]), identitySignature: JSON.stringify(details),
    nations, pending, cities, cityWids: cities.map(c=>c[0]) };
}
function tables(char) {
  const n = ofChar(char);
  const publicRows = publicNations(char.serverId);
  if (n && !publicRows.includes(n)) publicRows.push(n);
  const invites = [];
  if (!n) return [['Tb_nation', publicRows.map(row)], ['Tb_nation_invite', []]];
  const u = unions.unionOfChar(char);
  if (u) {
    for (const inv of load().invites) {
      if (Number(inv.target_union_id) !== Number(u.id) && Number(inv.union_id) !== Number(u.id)) continue;
      invites.push([Number(inv.invite_id), Number(inv.user_id), Number(inv.target_union_id), Number(inv.union_id), Number(inv.invite_time), Number(inv.read) || 0]);
    }
  }
  return [['Tb_nation', publicRows.map(row)], ['Tb_nation_invite', invites]];
}

function parseNumbers(p) {
  const out = [];
  const walk = (v) => {
    if (typeof v === 'number' && Number.isFinite(v)) out.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (typeof v === 'string' && /^\d+$/.test(v.trim())) out.push(Number(v.trim()));
  };
  walk(p);
  return out;
}

function parseTitle(p, candidates, color, capital) {
  const strings = [];
  const walk = (v) => {
    if (typeof v === 'string') strings.push(v.trim());
    else if (Array.isArray(v)) v.forEach(walk);
  };
  walk(p);
  for (const s of strings) {
    if (TITLE_IDS[s]) return { title: TITLE_IDS[s], titleName: s };
  }
  const allowed = new Set(candidates.map(c => Number(c.wid)));
  const nums = parseNumbers(p).filter(x => !allowed.has(x) && x > 0 && x < 100);
  const title = nums.find(x => x >= 1 && x < TITLE_NAMES.length);
  if (!title) return defaultTitle(capital);
  return { title, titleName: titleName(title) };
}

function parseColor(p, title, candidates) {
  const allowed = new Set(candidates.map(c => Number(c.wid)));
  const nums = parseNumbers(p).filter(x => !allowed.has(x) && x > 0 && x <= 10);
  for (const x of nums) if (x !== title) return x;
  return 1;
}

function parseCapital(p, candidates) {
  const allowed = new Set(candidates.map(c => Number(c.wid)));
  for (const x of parseNumbers(p)) if (allowed.has(x)) return x;
  return 0;
}

function establishRequirements(union, leader, sid) {
  if (!union || !leader) return { error: 'union_required' };
  if (leader.fallen) return { error: 'leader_fallen' };
  if (Number(union.level) < 20) return { error: 'union_level' };
  const counties = qualifiedCounties(union.id, sid);
  if (counties < 1) return { error: 'not_enough_county', counties, need: 1 };
  return {};
}

function establish(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  if (who.char.fallen) return { ok: false, error: 'leader_fallen' };
  if (Number(who.union.level) < 20) return { ok: false, error: 'union_level' };
  if (ofUnion(who.union.id, sid)) return { ok: false, error: 'already_nation' };
  const candidates = capitalCandidates(who.union.id, sid);
  const requirements = establishRequirements(who.union, who.char, sid);
  if (requirements.error) return { ok: false, ...requirements };
  const capitalWid = parseCapital(p, candidates);
  if (!capitalWid) return { ok: false, error: 'capital_required' };
  const capital = candidates.find(c => Number(c.wid) === Number(capitalWid));
  if (!capital) return { ok: false, error: 'capital_not_owned' };
  const parsed = parseTitle(p, candidates, 0, capital);
  const color = parseColor(p, parsed.title, candidates);
  const data = load();
  for (const n of data.nations) {
    if (Number(n.sid) !== Number(sid)) continue;
    if (Number(n.title) === Number(parsed.title)) return { ok: false, error: 'title_taken' };
    if (Number(n.color) === Number(color)) return { ok: false, error: 'color_taken' };
  }
  const t = now();
  const n = {
    unionId: Number(who.union.id), unionName: String(who.union.name || ''), sid: Number(sid),
    title: Number(parsed.title) || 1, capitalWid: Number(capitalWid), color: Number(color) || 1,
    establishAt: 0, startedAt: t, readyAt: t + ESTABLISH_WAIT_SECONDS, state: 0, establishLeaderUid: Number(uid),
    memberUnionIds: [Number(who.union.id)], strategy: 0, moveCapitalAt: 0,
    newCapitalWid: 0, newReadyAt: 0, newTitle: 0, marks: [],
  };
  data.nations.push(n);
  queueNationEvent(data, n, 'start');
  save();
  return { ok: true, nation: n, wait: ESTABLISH_WAIT_SECONDS, titleName: parsed.titleName };
}

function disintegrate(uid, sid) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const data = load();
  const idx = data.nations.findIndex(n => Number(n.unionId) === Number(who.union.id) && Number(n.sid) === Number(sid));
  if (idx < 0) return { ok: false, error: 'no_nation' };
  removeNation(data, data.nations[idx], 'leader_disband');
  save();
  return { ok: true };
}

function moveCapital(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.state) !== 1 || Number(n.unionId) !== Number(who.union.id)) return { ok: false, error: 'no_nation' };
  const candidates = capitalCandidates(who.union.id, sid);
  const wid = parseCapital(p, candidates);
  if (!wid || !candidates.some(c => Number(c.wid) === Number(wid))) return { ok: false, error: 'capital_not_owned' };
  n.newCapitalWid = Number(wid);
  n.newReadyAt = now() + WAIT_SECONDS;
  n.state = 1;
  save();
  return { ok: true, wait: WAIT_SECONDS };
}

function invite(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.state) !== 1 || Number(n.unionId) !== Number(who.union.id)) return { ok: false, error: 'no_nation' };
  const targetId = parseNumbers(p).find(x => unions.getUnion(x));
  const target = targetId ? unions.getUnion(targetId) : null;
  if (!target || Number(target.serverId) !== Number(sid)) return { ok: false, error: 'target_not_found' };
  if ((n.memberUnionIds || []).map(Number).includes(Number(target.id))) return { ok: false, error: 'already_member' };
  if (ofUnion(target.id, sid)) return { ok: false, error: 'already_nation' };
  const data = load();
  if (data.invites.some(x => Number(x.union_id) === Number(n.unionId) && Number(x.target_union_id) === Number(target.id))) return { ok: false, error: 'already_invited' };
  const id = Math.max(Date.now(), data.seq + 1);
  data.seq = id;
  data.invites.push({ invite_id: id, user_id: Number(uid), target_union_id: Number(target.id), union_id: Number(n.unionId), invite_time: now(), read: 0 });
  save();
  return { ok: true, inviteId: id, targetUnionId: Number(target.id) };
}

function cancelInvite(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const id = parseNumbers(p)[0] || 0;
  const data = load();
  const before = data.invites.length;
  data.invites = data.invites.filter(x => !(Number(x.invite_id) === Number(id) && Number(x.union_id) === Number(who.union.id)));
  if (data.invites.length === before) return { ok: false, error: 'not_found' };
  save();
  return { ok: true };
}

function dealInvite(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const nums = parseNumbers(p);
  const id = nums[0] || 0;
  const accept = p && typeof p === 'object' ? !(p[1] === false || p[1] === 0 || p[1] === '0') : true;
  const data = load();
  const inv = data.invites.find(x => Number(x.invite_id) === Number(id) && Number(x.target_union_id) === Number(who.union.id));
  if (!inv) return { ok: false, error: 'not_found' };
  if (accept) {
    if (ofUnion(who.union.id, sid)) return { ok: false, error: 'already_nation' };
    const n = data.nations.find(x => Number(x.unionId) === Number(inv.union_id) && Number(x.sid) === Number(sid));
    if (!n || Number(n.state) !== 1) return { ok: false, error: 'no_nation' };
    n.memberUnionIds ||= [Number(n.unionId)];
    if (!n.memberUnionIds.map(Number).includes(Number(who.union.id))) n.memberUnionIds.push(Number(who.union.id));
  }
  data.invites = data.invites.filter(x => x !== inv);
  save();
  return { ok: true, accept };
}

function quitNation(uid, sid) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const data = load();
  const n = data.nations.find(x => Number(x.sid) === Number(sid) && (x.memberUnionIds || []).map(Number).includes(Number(who.union.id)));
  if (!n) return { ok: false, error: 'no_nation' };
  if (Number(n.unionId) === Number(who.union.id)) return { ok: false, error: 'main_union_cannot_quit' };
  n.memberUnionIds = (n.memberUnionIds || []).filter(id => Number(id) !== Number(who.union.id));
  if (!n.memberUnionIds.length) data.nations = data.nations.filter(x => x !== n);
  save();
  return { ok: true };
}

function removeUnion(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!isLeader(who.union, uid)) return { ok: false, error: 'leader_only' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.unionId) !== Number(who.union.id)) return { ok: false, error: 'no_nation' };
  const targetId = parseNumbers(p).find(x => unions.getUnion(x));
  if (!targetId) return { ok: false, error: 'target_not_found' };
  if (Number(targetId) === Number(n.unionId)) return { ok: false, error: 'cannot_remove_self' };
  n.memberUnionIds = (n.memberUnionIds || []).filter(id => Number(id) !== Number(targetId));
  save();
  return { ok: true, targetUnionId: Number(targetId) };
}

function memberUnions(uid, sid) {
  const who = identity(uid, sid);
  const n = who && who.union ? ofUnion(who.union.id, sid) : null;
  if (!n) return [];
  return (n.memberUnionIds || []).map(id => {
    const u = unions.getUnion(id);
    if (!u) return null;
    return [Number(u.id), String(u.name || ''), Number(u.level) || 1, Number(u.leaderUid) || 0,
      String((world.getCharacter(u.leaderUid, sid) || {}).name || ''), unions.membersOf(u.id).length, Number(u.region) || 0];
  }).filter(Boolean);
}

function invitesFor(uid, sid, outgoing) {
  const who = identity(uid, sid);
  if (!who || !who.union) return [];
  return load().invites.filter(x => Number(outgoing ? x.union_id : x.target_union_id) === Number(who.union.id))
    .map(x => [Number(x.invite_id), Number(x.user_id), Number(x.target_union_id), Number(x.union_id), Number(x.invite_time), Number(x.read) || 0]);
}

function startStrategy(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union || !isManager(who.union, uid)) return { ok: false, error: 'no_permission' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.state) !== 1 || Number(n.unionId) !== Number(who.union.id))
    return { ok: false, error: 'no_nation' };
  const nums = parseNumbers(p);
  const id = nums[0] || 0;
  let county = 0;
  if (id === 2) {
    const groups = require('./nation-protection').countyGroups();
    for (const v of nums.slice(1)) {
      if (groups.has(v)) { county = v; break; }
      const j = world.junxianAt(Math.floor(v / 10000), v % 10000);
      if (j && groups.has(Number(j.junxian_id))) { county = Number(j.junxian_id); break; }
    }
  }
  const r = require('./nation-strategies').start(n, id, county);
  if (r.ok) save();
  return r;
}

function markAdd(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.state) !== 1 || Number(n.unionId) !== Number(who.union.id)) return { ok: false, error: 'no_nation' };
  if (!isManager(who.union, uid)) return { ok: false, error: 'no_permission' };
  const data = load();
  const text = (() => { const arr = []; const walk = v => { if (typeof v === 'string') arr.push(v); else if (Array.isArray(v)) v.forEach(walk); }; walk(p); return arr.find(x => x && !/^\d+$/.test(x)) || ''; })();
  if (!text) return { ok: false, error: 'empty' };
  const id = Math.max(Date.now(), data.seq + 1); data.seq = id;
  n.marks = n.marks || [];
  n.marks.push({ id, uid: Number(uid), name: who.char.name, text: String(text).slice(0, 60), time: now() });
  data.marks.push({ id, unionId: Number(n.unionId), sid: Number(sid) });
  save();
  return { ok: true, id };
}

function markClear(uid, sid) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.unionId) !== Number(who.union.id)) return { ok: false, error: 'no_nation' };
  if (!isManager(who.union, uid)) return { ok: false, error: 'no_permission' };
  n.marks = [];
  save();
  return { ok: true };
}

function markGet(uid, sid) {
  const who = identity(uid, sid);
  const n = who && who.union ? ofUnion(who.union.id, sid) : null;
  if (!n) return [];
  return (n.marks || []).map(m => [Number(m.id), Number(m.uid), String(m.name || ''), String(m.text || ''), Number(m.time) || 0]);
}

function unionMarkUpdate(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.unionId) !== Number(who.union.id) || !isManager(who.union, uid)) return { ok: false, error: 'no_permission' };
  return markAdd(uid, sid, p);
}

function unionMarkDel(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  const n = ofUnion(who.union.id, sid);
  if (!n || Number(n.unionId) !== Number(who.union.id) || !isManager(who.union, uid)) return { ok: false, error: 'no_permission' };
  const id = parseNumbers(p)[0] || 0;
  n.marks = (n.marks || []).filter(m => Number(m.id) !== Number(id));
  save();
  return { ok: true };
}

function pushRows(uid, sid) {
  const char = world.getCharacter(uid, sid);
  if (!char) return [];
  const all = tables(char);
  const ops = [];
  for (const [name, rows] of all) {
    for (const row of rows) ops.push(schemaUpdate(name, row));
  }
  return ops.length ? [[90005, ops, '国家同步']] : [];
}

function schemaUpdate(table, row) {
  try { return require('./schema99991').updateRow(table, row); }
  catch (_) { return [1, table, row]; }
}

module.exports = {
  FILE, WAIT_SECONDS, ESTABLISH_WAIT_SECONDS, TITLE_NAMES, identity, isLeader, isManager, ofUnion, ofChar, tick, tables, row,
  capitalCandidates, qualifiedCounties, establish, disintegrate, moveCapital,
  invite, cancelInvite, dealInvite, quitNation, removeUnion, memberUnions, invitesFor,
  startStrategy, markAdd, markClear, markGet, unionMarkUpdate, unionMarkDel, pushRows,
  activeNations, onCapitalCaptured, onUnionDissolved, isEstablishing, publicNations, mapState,
  pendingEvents, acknowledgeEvent,
};
