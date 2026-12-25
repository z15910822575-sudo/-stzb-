'use strict';
/**
 * 同盟系统（真实数据版）
 *
 * 数据落盘：data/unions.json
 *   { seq: 1000, unions: { "<id>": { id, serverId, name, level, exp, notice,
 *       leaderUid, viceUid, region, junxian, createTime, autoJoin, applyState,
 *       maxMember, logs[], applications[], marks[] } } }
 *
 * 成员关系落在角色存档里（随 characters.json 一并备份/回滚）：
 *   char.unionId / char.unionJoinTime / char.unionScore
 *
 * 对外：
 *   - createUnion / dissolveUnion / applyJoin / quit / kick / transferLeader /
 *     appointVice / setNotice / donate / joinDirect / setLeader
 *   - overviewPayload / memberRows / nearbyRows / chatMemberRows（给协议层）
 *   - stats（给后台管理页）
 */

const fs = require('fs');
const events = new (require('events').EventEmitter)();
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'unions.json');
const DEFAULT_MAX_MEMBER = 360;
const MAX_UNION_LEVEL = 50;
const DEFAULT_REGION = 11;
const DEFAULT_JUNXIAN = 1101;
const MAX_NOTICE = 300;
const MAX_LOGS = 100;

const now = () => Math.floor(Date.now() / 1000);
const num = (v, d = 0) => (Number.isFinite(Number(v)) ? Number(v) : d);
const world = () => require('./world');
const bClass = () => require('./b-class');

function emptyData() { return { seq: 1000, unions: {} }; }

let cache = null; // { mtimeMs, data }

function load() {
  const doc = require('./db-state').get(FILE);
  if (doc !== undefined) {
    if (cache && cache.doc === doc) return cache.data;
    const raw = doc || {};
    const data = {
      seq: num(raw.seq, 1000),
      unions: raw.unions && typeof raw.unions === 'object' && !Array.isArray(raw.unions) ? raw.unions : {},
    };
    cache = { mtimeMs: 0, doc, data };
    return data;
  }
  try {
    const st = fs.statSync(FILE);
    if (cache && cache.mtimeMs === st.mtimeMs) return cache.data;
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8')) || {};
    const data = {
      seq: num(raw.seq, 1000),
      unions: raw.unions && typeof raw.unions === 'object' && !Array.isArray(raw.unions) ? raw.unions : {},
    };
    cache = { mtimeMs: st.mtimeMs, data };
    return data;
  } catch (e) {
    if (!cache || cache.mtimeMs !== 0) cache = { mtimeMs: 0, data: emptyData() };
    return cache.data;
  }
}

function save() {
  const data = cache ? cache.data : load();
  try {
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(data, null, 2), 'utf8');
    fs.renameSync(FILE + '.tmp', FILE);
    cache = { mtimeMs: fs.statSync(FILE).mtimeMs, data, doc: data };
  } catch (e) {
    fs.writeFileSync(FILE, JSON.stringify(data, null, 2), 'utf8');
  }
  require('./db-state').set(FILE, data);
}

function resetCacheForTest() { cache = null; }

function listUnions(serverId) {
  const all = Object.values(load().unions || {});
  const list = serverId ? all.filter((u) => num(u.serverId, 1) === num(serverId, 1)) : all;
  return list.sort((a, b) => num(a.id) - num(b.id));
}

function getUnion(id) {
  return load().unions[String(Number(id) || 0)] || null;
}

function charOfUid(userid, serverId) {
  if (!userid) return null;
  const w = world();
  if (serverId) return w.getCharacter(userid, serverId);
  for (const c of w.listCharacters()) if (Number(c.userid) === Number(userid)) return c;
  return null;
}

function unionOfChar(char) {
  if (!char || !Number(char.unionId)) return null;
  const u = getUnion(char.unionId);
  return u && Number(u.id) === Number(char.unionId) ? u : null;
}

function unionOfUser(userid, serverId) {
  return unionOfChar(charOfUid(userid, serverId));
}

function membersOf(unionId) {
  const u = getUnion(unionId);
  if (!u) return [];
  const w = world();
  const sid = num(u.serverId, 1);
  const list = w.listCharacters(sid).filter((c) => Number(c.unionId) === Number(u.id));
  const roleRank = (c) => (Number(c.userid) === Number(u.leaderUid) ? 0 : (Number(c.userid) === Number(u.viceUid) ? 1 : 2));
  return list.sort((a, b) => roleRank(a) - roleRank(b) || num(a.unionJoinTime) - num(b.unionJoinTime) || num(a.userid) - num(b.userid));
}

function roleOf(u, char) {
  if (Number(char.userid) === Number(u.leaderUid)) return 'leader';
  if (Number(char.userid) === Number(u.viceUid)) return 'vice';
  return 'member';
}

function officialId(c) {
  const u = unionOfChar(c);
  if (!u) return 0;
  if (Number(u.leaderUid) === Number(c.userid)) return 1;
  if (Number(u.viceUid) === Number(c.userid)) return 2;
  return Number(u.offices?.[String(c.userid)]?.id) || 0;
}
function officialList(unionId) {
  const u=getUnion(unionId);
  if (!u) return [];
  const members=membersOf(u.id);
  return [1,2,3,4,5].map(id=>{
    const c=members.find(m=>officialId(m)===id);
    const office=c && u.offices?.[String(c.userid)];
    return [id,Number(office?.slot)||0,Number(c?.userid)||0,c?.name||'',0,0,0,Number(office?.cooldownUntil)||0];
  });
}
function cityChiefWid(c) {
  const u = unionOfChar(c);
  if (!u) return 0;
  return Number(Object.entries(u.cityChiefs || {}).find(([, uid]) => Number(uid) === Number(c.userid))?.[0]) || 0;
}
function clearAssignments(u, uid) {
  if (u.offices) delete u.offices[String(uid)];
  for (const [wid, id] of Object.entries(u.cityChiefs || {}))
    if (Number(id) === Number(uid)) delete u.cityChiefs[wid];
}
function appointOfficial(actorUid, serverId, targetUid, id, slot = 0) {
  const u = unionOfUser(actorUid, serverId);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (Number(u.leaderUid) !== Number(actorUid)) return { ok: false, error: 'no_permission' };
  id = Number(id); slot = Number(slot);
  if (id === 2) return appointVice(actorUid, serverId, targetUid);
  if (![3, 4, 5].includes(id) || !Number.isSafeInteger(slot) || slot < 0 || slot > 99)
    return { ok: false, error: 'invalid_office' };
  const target = charOfUid(targetUid, serverId);
  if (!target || Number(target.unionId) !== Number(u.id)) return { ok: false, error: 'target_not_in_union' };
  if ([u.leaderUid, u.viceUid].some(x => Number(x) === Number(targetUid)))
    return { ok: false, error: 'already_officer' };
  u.offices ||= {};
  if (Object.entries(u.offices).some(([uid, o]) => Number(uid) !== Number(targetUid) && Number(o.id) === id && Number(o.slot) === slot))
    return { ok: false, error: 'office_taken' };
  u.offices[String(targetUid)] = { id, slot, time: now() };
  addLog(u, `${target.name} 被任命为官员`, targetUid);
  save();
  return { ok: true, unionId: Number(u.id) };
}
function dismissOfficial(actorUid, serverId, targetUid) {
  const u = unionOfUser(actorUid, serverId);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (Number(u.leaderUid) !== Number(actorUid)) return { ok: false, error: 'no_permission' };
  if (Number(u.viceUid) === Number(targetUid)) return appointVice(actorUid, serverId, 0);
  if (!u.offices?.[String(targetUid)]) return { ok: false, error: 'office_not_found' };
  delete u.offices[String(targetUid)];
  addLog(u, `${targetUid} 被免去官职`, targetUid); save();
  return { ok: true, unionId: Number(u.id) };
}
function appointCityChief(actorUid, serverId, wid, targetUid) {
  const u = unionOfUser(actorUid, serverId);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (!canManage(u, actorUid)) return { ok: false, error: 'no_permission' };
  const city = world().npcCityAt(Number(wid));
  if (!city || Number(city.city_type) !== 8 || city.wildFort || Number(city.param)>=70000 || Number(city.param)%100<3 || Number(city.param)%100>10 || Number(require('./npc-siege').view(city, serverId).unionId) !== Number(u.id))
    return { ok: false, error: 'city_not_owned' };
  const target = charOfUid(targetUid, serverId);
  if (!target || Number(target.unionId) !== Number(u.id)) return { ok: false, error: 'target_not_in_union' };
  u.cityChiefs ||= {};
  if (u.cityChiefs[String(wid)] || cityChiefWid(target)) return { ok: false, error: 'chief_already_appointed' };
  u.cityChiefs[String(wid)] = Number(targetUid);
  addLog(u, `${target.name} 被任命为太守`, targetUid); save();
  return { ok: true, unionId: Number(u.id) };
}
function releaseCityChief(wid, serverId, unionId) {
  const u = getUnion(unionId);
  if (!u || Number(u.serverId)!==Number(serverId) || !u.cityChiefs?.[String(wid)]) return {ok:false};
  delete u.cityChiefs[String(wid)];
  save();
  return {ok:true, unionId:Number(u.id)};
}
function dismissCityChief(actorUid, serverId, targetUid) {
  const u = unionOfUser(actorUid, serverId);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (!canManage(u, actorUid)) return { ok: false, error: 'no_permission' };
  const target = charOfUid(targetUid, serverId), wid = target && cityChiefWid(target);
  if (!target || Number(target.unionId) !== Number(u.id) || !wid) return { ok: false, error: 'chief_not_found' };
  delete u.cityChiefs[String(wid)];
  addLog(u, `${target.name} 被免去太守`, targetUid); save();
  return { ok: true, unionId: Number(u.id) };
}

function addLog(u, text, uid) {
  if (!u) return;
  u.logs = Array.isArray(u.logs) ? u.logs : [];
  u.logs.unshift({ time: now(), text: String(text || ''), uid: num(uid) });
  if (u.logs.length > MAX_LOGS) u.logs.length = MAX_LOGS;
}

function nextUnionId() {
  const data = load();
  let seq = Math.max(num(data.seq, 1000), 1000);
  for (;;) {
    seq += 1;
    if (!data.unions[String(seq)]) break;
  }
  data.seq = seq;
  return seq;
}

function validName(name) {
  const s = String(name == null ? '' : name).trim();
  if (s.length < 1 || s.length > 12) return { ok: false, error: '同盟名称需为 1~12 个字' };
  if (/[\x00-\x1f]/.test(s)) return { ok: false, error: '同盟名称包含非法字符' };
  return { ok: true, name: s };
}

function createUnion(opts = {}) {
  const leaderUid = num(opts.leaderUid);
  const serverId = num(opts.serverId, 1) || 1;
  const v = validName(opts.name);
  if (!v.ok) return { ok: false, error: v.error };
  const leader = charOfUid(leaderUid, serverId);
  if (!leader) return { ok: false, error: '盟主角色不存在' };
  if (leader.fallen) return {ok:false,error:'city_fallen'};
  if (unionOfChar(leader)) return { ok: false, error: '该玩家已在同盟中' };
  if (listUnions(opts.allowCrossServerName ? serverId : undefined).some((u) => String(u.name) === v.name)) return { ok: false, error: '同盟名称已存在' };

  const w = world();
  let region = num(opts.region, DEFAULT_REGION) || DEFAULT_REGION;
  let junxian = num(opts.junxian, DEFAULT_JUNXIAN) || DEFAULT_JUNXIAN;
  try {
    if (leader.cityWid && w.regionAt) {
      const x = Math.floor(Number(leader.cityWid) / 10000), y = Number(leader.cityWid) % 10000;
      const r = num(w.regionAt(x, y)?.id, 0);
      if (r && !opts.region) region = r;
      if (w.junxianAt && !opts.junxian) {
        const j = num(w.junxianAt(x, y)?.junxian_id, 0);
        if (j) junxian = j;
      }
    }
  } catch (_) { /* 用默认值 */ }

  const id = nextUnionId();
  const u = {
    id,
    serverId,
    name: v.name,
    level: MAX_UNION_LEVEL,
    exp: 0,
    notice: String(opts.notice || '').slice(0, MAX_NOTICE),
    leaderUid,
    viceUid: 0,
    region,
    junxian,
    createTime: now(),
    autoJoin: opts.autoJoin === false ? false : true,
    applyState: 1,
    maxMember: Math.min(DEFAULT_MAX_MEMBER, Math.max(1, num(opts.maxMember, DEFAULT_MAX_MEMBER) || DEFAULT_MAX_MEMBER)),
    logs: [],
    applications: [],
    marks: [],
  };
  addLog(u, `${leader.name || leaderUid} 创建了同盟「${v.name}」`, leaderUid);
  load().unions[String(id)] = u;

  leader.unionId = id;
  leader.unionJoinTime = now();
  leader.unionScore = num(leader.unionScore, 0);
  w.saveChars(leader);
  save();
  return { ok: true, union: u };
}

function joinInternal(u, char) {
  world().tickRes(char,{persist:false});
  char.unionId = num(u.id);
  char.unionJoinTime = now();
  char.unionScore = num(char.unionScore, 0);
  world().tickRes(char,{persist:false});
  if (Array.isArray(u.applications)) u.applications = u.applications.filter((a) => num(a.uid) !== num(char.userid));
}

function dissolveUnion(unionId) {
  const data = load();
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: '同盟不存在' };
  const w = world();
  const members = membersOf(u.id);
  for (const c of members) {
    w.tickRes(c,{persist:false});
    c.unionId = 0;
    c.unionJoinTime = 0;
    c.unionScore = 0;
    w.tickRes(c,{persist:false});
  }
  delete data.unions[String(u.id)];
  if (members.length) w.saveChars(members);
  save();
  require('./nation').onUnionDissolved(u.id, u.serverId);
  return { ok: true, unionId: num(u.id), name: u.name, members: members.map((c) => num(c.userid)) };
}

function applyJoin(userid, serverId, unionId) {
  const c = charOfUid(userid, serverId);
  if (!c) return { ok: false, error: '角色不存在' };
  if (c.fallen) return {ok:false,error:'city_fallen'};
  if (unionOfChar(c)) return { ok: false, error: 'already_in_union', unionId: 0 };
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: 'union_not_found', unionId: 0 };
  const count = membersOf(u.id).length;
  if (count >= num(u.maxMember, DEFAULT_MAX_MEMBER)) return { ok: false, error: 'union_full', unionId: 0 };

  if (u.autoJoin !== false) {
    joinInternal(u, c);
    addLog(u, `${c.name || c.userid} 加入了同盟`, c.userid);
    world().saveChars(c);
    save();
    return { ok: true, joined: true, unionId: num(u.id), union: u };
  }

  u.applications = Array.isArray(u.applications) ? u.applications : [];
  if (!u.applications.some((a) => num(a.uid) === num(c.userid))) {
    u.applications.push({ uid: num(c.userid), name: c.name || '', time: now() });
    addLog(u, `${c.name || c.userid} 提交了入盟申请`, c.userid);
  }
  save();
  return { ok: true, joined: false, unionId: num(u.id), union: u };
}

function approveApplication(unionId, userid) {
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: '同盟不存在' };
  const c = charOfUid(userid, num(u.serverId, 1));
  if (!c) return { ok: false, error: '角色不存在' };
  if (c.fallen) return {ok:false,error:'city_fallen'};
  if (unionOfChar(c)) return { ok: false, error: '该玩家已在同盟中' };
  if (membersOf(u.id).length >= num(u.maxMember, DEFAULT_MAX_MEMBER)) return { ok: false, error: '同盟人数已满' };
  joinInternal(u, c);
  addLog(u, `${c.name || c.userid} 的入盟申请已通过`, c.userid);
  world().saveChars(c);
  save();
  return { ok: true, unionId: num(u.id), userid: num(c.userid) };
}

function rejectApplication(unionId, userid) {
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: '同盟不存在' };
  u.applications = (u.applications || []).filter((a) => num(a.uid) !== num(userid));
  save();
  return { ok: true };
}

function quit(userid, serverId) {
  const c = charOfUid(userid, serverId);
  if (!c) return { ok: false, error: '角色不存在' };
  const u = unionOfChar(c);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (Number(c.userid) === Number(u.leaderUid) && require('./nation').isEstablishing(u.id, serverId))
    return { ok: false, error: 'nation_establishing' };

  const members = membersOf(u.id);
  const others = members.filter((x) => Number(x.userid) !== Number(c.userid));
  if (Number(c.userid) === Number(u.leaderUid)) {
    if (!others.length) {
      const r = dissolveUnion(u.id);
      return { ok: true, action: 'dissolved', unionId: num(u.id), name: u.name, members: r.members };
    }
    const next = (u.viceUid && others.find((x) => Number(x.userid) === Number(u.viceUid))) || others[0];
    u.leaderUid = num(next.userid);
    clearAssignments(u, next.userid);
    if (Number(u.viceUid) === Number(next.userid)) u.viceUid = 0;
    addLog(u, `${c.name || c.userid} 退盟，盟主转给 ${next.name || next.userid}`, c.userid);
  } else {
    if (Number(u.viceUid) === Number(c.userid)) u.viceUid = 0;
    addLog(u, `${c.name || c.userid} 退出了同盟`, c.userid);
  }
  clearAssignments(u, c.userid);
  if (Number(u.demiseTargetUid)===Number(c.userid)) { u.demiseTargetUid=0; u.demiseEndTime=0; }
  world().tickRes(c,{persist:false});
  c.unionId = 0;
  c.unionJoinTime = 0;
  c.unionScore = 0;
  world().tickRes(c,{persist:false});
  world().saveChars(c);
  save();
  return { ok: true, action: 'quit', unionId: num(u.id), name: u.name };
}

function canManage(u, actorUid) {
  return Number(actorUid) === Number(u.leaderUid) || (Number(u.viceUid) && Number(actorUid) === Number(u.viceUid));
}

function kick(actorUid, serverId, targetUid) {
  const actor = charOfUid(actorUid, serverId);
  const u = unionOfChar(actor);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (!canManage(u, actorUid)) return { ok: false, error: 'no_permission' };
  if (Number(targetUid) === Number(u.leaderUid)) return { ok: false, error: 'cannot_kick_leader' };
  if (Number(targetUid) === Number(actorUid)) return { ok: false, error: 'cannot_kick_self' };
  if (Number(actorUid) === Number(u.viceUid) && Number(targetUid) === Number(u.leaderUid)) return { ok: false, error: 'no_permission' };
  const target = charOfUid(targetUid, num(u.serverId, 1));
  if (!target || Number(target.unionId) !== Number(u.id)) return { ok: false, error: 'target_not_in_union' };
  target.unionId = 0;
  target.unionJoinTime = 0;
  target.unionScore = 0;
  if (Number(u.viceUid) === Number(targetUid)) u.viceUid = 0;
  clearAssignments(u, targetUid);
  if (Number(u.demiseTargetUid)===Number(targetUid)) { u.demiseTargetUid=0; u.demiseEndTime=0; }
  addLog(u, `${target.name || targetUid} 被移出同盟`, targetUid);
  world().saveChars(target);
  save();
  return { ok: true, unionId: num(u.id), userid: num(targetUid) };
}

function transferLeader(actorUid, serverId, targetUid) {
  const actor = charOfUid(actorUid, serverId);
  const u = unionOfChar(actor);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (Number(actorUid) !== Number(u.leaderUid)) return { ok: false, error: 'no_permission' };
  if (require('./nation').isEstablishing(u.id, serverId)) return { ok: false, error: 'nation_establishing' };
  const target = charOfUid(targetUid, num(u.serverId, 1));
  if (!target || Number(target.unionId) !== Number(u.id)) return { ok: false, error: 'target_not_in_union' };
  if (Number(targetUid) === Number(actorUid)) return { ok: false, error: 'already_leader' };
  u.leaderUid = num(targetUid);
  u.demiseEndTime = 0; u.demiseTargetUid = 0;
  clearAssignments(u, targetUid);
  if (Number(u.viceUid) === Number(targetUid)) u.viceUid = 0;
  addLog(u, `盟主由 ${actor.name || actorUid} 转让给 ${target.name || targetUid}`, targetUid);
  save();
  return { ok: true, unionId: num(u.id), leaderUid: num(targetUid) };
}

function beginDemise(actorUid, serverId, targetUid) {
  const u=unionOfUser(actorUid,serverId);
  if (!u || Number(u.leaderUid)!==Number(actorUid)) return {ok:false,error:'no_permission'};
  if (require('./nation').isEstablishing(u.id, serverId)) return {ok:false,error:'nation_establishing'};
  const target=charOfUid(targetUid,serverId);
  if (!target || Number(target.unionId)!==Number(u.id) || Number(targetUid)===Number(actorUid))
    return {ok:false,error:'target_not_in_union'};
  if (Number(u.demiseEndTime)>now()) return {ok:false,error:'demise_pending'};
  u.demiseTargetUid=Number(targetUid); u.demiseEndTime=now()+43200;
  addLog(u,`盟主开始向 ${target.name} 禅让`,targetUid); save();
  return {ok:true,unionId:Number(u.id)};
}
function cancelDemise(actorUid,serverId) {
  const u=unionOfUser(actorUid,serverId);
  if (!u || Number(u.leaderUid)!==Number(actorUid)) return {ok:false,error:'no_permission'};
  u.demiseTargetUid=0; u.demiseEndTime=0; save();
  return {ok:true,unionId:Number(u.id)};
}
function settleDemises() {
  for (const u of listUnions()) {
    if (!u.demiseEndTime || Number(u.demiseEndTime)>now()) continue;
    if (require('./nation').isEstablishing(u.id, u.serverId)) continue;
    const r=module.exports.transferLeader(u.leaderUid,u.serverId,u.demiseTargetUid);
    if (!r.ok) module.exports.cancelDemise(u.leaderUid,u.serverId);
  }
}
function appointVice(actorUid, serverId, targetUid) {
  const actor = charOfUid(actorUid, serverId);
  const u = unionOfChar(actor);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (Number(actorUid) !== Number(u.leaderUid)) return { ok: false, error: 'no_permission' };
  if (!targetUid) {
    const old = u.viceUid || 0;
    u.viceUid = 0;
    save();
    return { ok: true, unionId: num(u.id), viceUid: 0, old };
  }
  const target = charOfUid(targetUid, num(u.serverId, 1));
  if (!target || Number(target.unionId) !== Number(u.id)) return { ok: false, error: 'target_not_in_union' };
  if (Number(targetUid) === Number(u.leaderUid)) return { ok: false, error: 'cannot_appoint_leader' };
  if (u.offices) delete u.offices[String(targetUid)];
  u.viceUid = num(targetUid);
  addLog(u, `${target.name || targetUid} 被任命为副盟主`, targetUid);
  save();
  return { ok: true, unionId: num(u.id), viceUid: num(targetUid) };
}

function setNotice(actorUid, serverId, notice) {
  const actor = charOfUid(actorUid, serverId);
  const u = unionOfChar(actor);
  if (!u) return { ok: false, error: 'not_in_union' };
  if (!canManage(u, actorUid)) return { ok: false, error: 'no_permission' };
  u.notice = String(notice == null ? '' : notice).slice(0, MAX_NOTICE);
  addLog(u, `${actor.name || actorUid} 更新了同盟公告`, actorUid);
  save();
  return { ok: true, notice: u.notice };
}

// 按北京时间周一零点划分自然周。
function unionWeek(t = now()) { return Math.floor((t + 8 * 3600 + 3 * 86400) / 604800); }
function weeklyScore(c) {
  return Number(c.unionWeek) === unionWeek() ? num(c.unionWeeklyScore) : 0;
}

function donate(userid, serverId, amount) {
  const c = charOfUid(userid, serverId);
  const u = unionOfChar(c);
  if (!u) return { ok: false, error: 'not_in_union' };
  const n = Math.max(1, Math.min(100000, Math.trunc(Number(amount) || 0)));
  c.unionWeeklyScore = weeklyScore(c) + n;
  c.unionWeek = unionWeek();
  c.unionScore = num(c.unionScore, 0) + n;
  u.exp = num(u.exp, 0) + Math.floor(n / 10);
  const nextLevel = Math.max(1, Math.min(MAX_UNION_LEVEL, 1 + Math.floor(num(u.exp, 0) / 1000)));
  if (nextLevel > num(u.level, 1)) {
    u.level = nextLevel;
    addLog(u, `同盟升级到 ${nextLevel} 级`, userid);
  }
  addLog(u, `${c.name || c.userid} 捐献了 ${n}`, userid);
  world().saveChars(c);
  save();
  return { ok: true, score: c.unionScore, exp: num(u.exp, 0), level: num(u.level, 1) };
}

/** 后台直接指派：把玩家拉进同盟（若在别的同盟先退出） */
function joinDirect(unionId, userid) {
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: '同盟不存在' };
  const c = charOfUid(userid, num(u.serverId, 1));
  if (!c) return { ok: false, error: '角色不存在' };
  if (c.fallen) return {ok:false,error:'city_fallen'};
  const old = unionOfChar(c);
  if (old && Number(old.id) === Number(u.id)) return { ok: true, unionId: num(u.id), already: true };
  if (membersOf(u.id).length >= num(u.maxMember, DEFAULT_MAX_MEMBER)) return { ok: false, error: '同盟人数已满' };
  if (old) {
    if (Number(old.leaderUid) === Number(c.userid)) {
      const others = membersOf(old.id).filter((x) => Number(x.userid) !== Number(c.userid));
      if (others.length) {
        old.leaderUid = num(others[0].userid);
        if (Number(old.viceUid) === Number(old.leaderUid)) old.viceUid = 0;
      } else {
        delete load().unions[String(old.id)];
      }
    }
    if (old && Number(old.viceUid) === Number(c.userid)) old.viceUid = 0;
  }
  joinInternal(u, c);
  addLog(u, `${c.name || c.userid} 被加入同盟`, c.userid);
  world().saveChars(c);
  save();
  return { ok: true, unionId: num(u.id), userid: num(c.userid), from: old ? num(old.id) : 0 };
}

function setLeader(unionId, userid) {
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: '同盟不存在' };
  if (require('./nation').isEstablishing(u.id, u.serverId)) return { ok: false, error: 'nation_establishing' };
  const c = charOfUid(userid, num(u.serverId, 1));
  if (!c || Number(c.unionId) !== Number(u.id)) return { ok: false, error: '该玩家不在此同盟' };
  u.leaderUid = num(c.userid);
  if (Number(u.viceUid) === num(c.userid)) u.viceUid = 0;
  addLog(u, `${c.name || c.userid} 成为盟主`, c.userid);
  save();
  return { ok: true };
}

function setAutoJoin(unionId, autoJoin) {
  const u = getUnion(unionId);
  if (!u) return { ok: false, error: '同盟不存在' };
  u.autoJoin = !!autoJoin;
  save();
  return { ok: true, autoJoin: u.autoJoin };
}

/* ---------------- 协议数据构造 ---------------- */

function ctxOf(userid, serverId, name) {
  return { uid: num(userid), name: name || '', serverId: num(serverId, 1) };
}

/** 100 同盟总览：玩家所在同盟（或指定 unionId）的真实数据；没有则返回 null 让调用方走空态 */
function overviewPayload(userid, serverId, wantId) {
  const char = charOfUid(userid, serverId);
  const mine = unionOfChar(char);
  const u = wantId ? getUnion(wantId) : mine;
  if (!u) return null;
  const sk = bClass().skeleton(100, ctxOf(userid, serverId, char && char.name));
  if (!sk || !Array.isArray(sk[1])) return null;
  const row = sk[1];
  const members = membersOf(u.id);
  const leader = charOfUid(u.leaderUid, num(u.serverId, 1)) || (members.find((c) => Number(c.userid) === Number(u.leaderUid)) || {});
  let power = 0;
  try { power = world().powerValue(u.leaderUid) || 0; } catch (_) {}
  let totalPower = 0;
  for (const m of members) {
    try { totalPower += world().powerValue(m.userid) || 0; } catch (_) {}
  }
  const total = members.length;
  const maxMember = num(u.maxMember, DEFAULT_MAX_MEMBER);

  // 官方 100 外层行第一列是 union_id，不是申请状态：
  // [1004, "天神丨木木", 0, 0, {...}, ...]。
  // 之前写 0/1 会让客户端 UnionData.union_id 变成 0，
  // getJunxianOwnedListForNation() 按同盟 id 过滤城池时永远为空，立国第一项恒红。
  row[0] = num(u.id);
  row[1] = leader.name || '';
  row[5] = num(u.demiseEndTime);
  row[6] = num(u.demiseTargetUid);
  row[8] = 0;
  row[9] = 0;
  row[10] = 0;
  row[11] = 0;
  row[13] = num(u.region, DEFAULT_REGION);
  row[14] = num(u.region, DEFAULT_REGION);
  row[17] = String(u.leaderUid || '');
  row[21] = total;

  const d = row[4] && typeof row[4] === 'object' ? row[4] : {};
  d.union_id = num(u.id);
  d.name = String(u.name || '');
  d.level = num(u.level, 1);
  d.notice = String(u.notice || '');
  d.leader_id = num(u.leaderUid);
  d.leader_wid = num(leader.cityWid);
  d.vice_leader_id = num(u.viceUid);
  d.demise_end_time = num(u.demiseEndTime);
  d.demise_target_uid = num(u.demiseTargetUid);
  const nation = require('./nation').ofUnion(u.id, serverId);
  d.next_establish_nation_time = nation && Number(nation.unionId) === Number(u.id) && Number(nation.state) === 0
    ? Number(nation.readyAt) || 0 : 0;
  d.total_member = total;
  d.junxian = num(u.junxian, DEFAULT_JUNXIAN);
  d.region = num(u.region, DEFAULT_REGION);
  d.create_time = num(u.createTime, now());
  d.apply_state = num(u.applyState, 1);
  d.auto_join_apply = u.autoJoin === false ? 0 : 1;
  d.auto_join_review_switch = u.autoJoin === false ? 0 : 1;
  d.power = power;
  d.force = power;
  d.reached_max_member = total >= maxMember ? 1 : 0;
  d.occupy_value = totalPower;
  const bonus=require('./alliance-city-production').forUnion(world(),serverId,u.id);
  for(const k of ['wood','stone','iron','food'])d[k+'_npc_add']=bonus[k];
  // 立国条件读的是同盟概览里的城池统计：此前 total_npc_city/jun_fu_count 恒为 0，
  // 客户端即使实际占满一个郡也会显示红叉。
  let totalNpcCity=0, junFuCount=0, zhouFuCount=0, importantCityCount=0;
  try {
    const siege=require('./npc-siege');
    for(const st of siege.owned(serverId)) {
      if(Number(st.unionId)!==Number(u.id)) continue;
      const city=world().npcCityAt(st.wid);
      if(!city) continue;
      totalNpcCity++;
      if(Number(city.city_type)===8) junFuCount++;
      if(Number(city.city_type)===10) zhouFuCount++;
      if(Number(city.city_type)===8 && Number(city.param)%100>=9) importantCityCount++;
    }
  } catch (_) {}
  let completeCounties=0;
  try { completeCounties=require('./nation').qualifiedCounties(u.id,serverId)||0; } catch (_) {}
  let completeIds=[];
  try {
    const worldMod=world(), ownedWids=new Set(require('./npc-siege').owned(serverId).filter(st=>Number(st.unionId)===Number(u.id)).map(st=>Number(st.wid)));
    const groups=new Map();
    for(const city of worldMod.mapCities()) {
      if(Number(city.city_type)!==8 || !city.name || Number(city.param)>=100000) continue;
      const x=Math.floor(city.wid/10000), y=city.wid%10000;
      const j=worldMod.junxianAt(x,y);
      if(!j || !j.junxian_id) continue;
      const key=Number(j.junxian_id);
      if(!groups.has(key)) groups.set(key,[]);
      groups.get(key).push(Number(city.wid));
    }
    for(const [key,wids] of groups) if(wids.length && wids.every(wid=>ownedWids.has(wid))) completeIds.push(key);
  } catch (_) {}
  d.total_npc_city=totalNpcCity;
  d.jun_fu_count=junFuCount;
  d.zhou_fu_count=completeCounties || zhouFuCount;
  d.important_city_count=importantCityCount;
  // 官方 100 的 region_spread/junxian_spread 是「同盟实际占到的州/郡」，
  // 不是只写出生州。客户端 getJunxianOwnedListForNation 会按这两个 spread
  // 过滤；只写出生州时，河南尹（司隶）会被滤掉，条件永远红叉。
  const regionSet=new Set(); if(Number(d.region))regionSet.add(Number(d.region));
  const junxianSet=new Set();
  try{
    const ownedWids=new Set(require('./npc-siege').owned(serverId).filter(st=>Number(st.unionId)===Number(u.id)).map(st=>Number(st.wid)));
    for(const city of world().mapCities()){
      if(!ownedWids.has(Number(city.wid)))continue;
      const x=Math.floor(city.wid/10000),y=city.wid%10000;
      const r=world().regionAt(x,y); if(r&&r.id)regionSet.add(Number(r.id));
      const j=world().junxianAt(x,y); if(j&&j.junxian_id)junxianSet.add(Number(j.junxian_id));
    }
  }catch(_){}
  d.junxian_spread=[...junxianSet].map(id=>id+',').join('') || (String(d.junxian||'')+',');
  d.region_spread=[...regionSet].map(id=>id+',').join('') || (String(d.region||'')+',');
  d.junxian_owned_list_for_nation=completeIds;
  row[4] = d;
  return [0, row];
}

/** 103 同盟成员列表 */
function memberRows(unionId) {
  const u = getUnion(unionId);
  if (!u) return null;
  const sk = bClass().skeleton(103, ctxOf(u.leaderUid, u.serverId));
  const proto = Array.isArray(sk) && Array.isArray(sk[0]) ? sk[0] : null;
  const cols = proto ? proto.length : 36;
  const members = membersOf(u.id);
  return members.map((c) => {
    const row = proto ? proto.slice() : new Array(cols).fill(0);
    row[0] = num(c.userid);
    row[1] = String(c.name || '');
    row[6] = num(c.cityWid); // 103 第6列为主城坐标
    row[3] = officialId(c);
    row[9] = cityChiefWid(c);
    row[2] = num(c.unionScore); // donate: 累计贡献
    row[7] = weeklyScore(c); // donate_weekly
    row[8] = world().powerValue(c.userid) || 0; // role_force: 势力值
    // val_wu_xun(10)：本周武勋；ranger_total_wuxun(15)：累计武勋。
    // 客户端 UnionData.setUnionMember 按列下标解析（val_wu_xun=v[10]、ranger_total_wuxun=v[15]），
    // 不填就是 0，成员列表的「本周武勋」和分组武勋统计都拿不到数。
    let wuWeek = 0, wuTotal = 0;
    try {
      const res = world().ensureRes(c); // 顺带处理周一 0 点周武勋清零
      wuWeek = num(res && res.wu_xun);
      wuTotal = num(res && res.wu_xun_total);
    } catch (_) { /* 取不到按 0 */ }
    if (cols > 10) row[10] = wuWeek;
    if (cols > 15) row[15] = wuTotal;
    if (cols > 21) row[21] = num(u.region, DEFAULT_REGION);
    if (cols > 30) row[30] = num(c.unionJoinTime, num(u.createTime, now()));
    if (cols > 32) row[32] = 1;
    return row;
  });
}

/** 111 / 5049 附近（全部）同盟列表 */
function nearbyRows(serverId) {
  const unions = listUnions(serverId);
  if (!unions.length) return null;
  const sk = bClass().skeleton(111, { uid: 0, name: '' });
  const proto = Array.isArray(sk) && Array.isArray(sk[0]) ? sk[0] : null;
  const cols = proto ? proto.length : 23;
  return unions.map((u) => {
    const row = proto ? proto.slice() : new Array(cols).fill(0);
    const members = membersOf(u.id);
    const leader = charOfUid(u.leaderUid, num(u.serverId, 1)) || {};
    row[0] = num(u.id);
    row[1] = String(u.name || '');
    row[2] = num(u.level, 1);
    row[3] = members.length;
    row[4] = num(u.region, DEFAULT_REGION);
    row[9] = num(u.leaderUid);
    row[10] = String(leader.name || '');
    if (cols > 22) row[22] = num(u.junxian, DEFAULT_JUNXIAN);
    return row;
  });
}

/** 143 同盟聊天成员 uid 列表 */
function chatMemberRows(unionId) {
  const u = getUnion(unionId);
  if (!u) return null;
  return membersOf(u.id).map((c) => [num(c.userid), 0, '']);
}

/** 后台管理用：同盟总览 + 成员明细 */
function stats() {
  const unions = listUnions().map((u) => {
    const members = membersOf(u.id).map((c) => ({
      userid: num(c.userid),
      name: c.name || '',
      role: roleOf(u, c),
      score: num(c.unionScore),
      joinTime: num(c.unionJoinTime),
      power: (() => { try { return world().powerValue(c.userid) || 0; } catch (_) { return 0; } })(),
      cityWid: num(c.cityWid),
    }));
    const leader = members.find((m) => m.role === 'leader');
    return {
      id: num(u.id),
      serverId: num(u.serverId, 1),
      name: u.name || '',
      level: num(u.level, 1),
      exp: num(u.exp),
      notice: u.notice || '',
      leaderUid: num(u.leaderUid),
      leaderName: leader ? leader.name : '',
      viceUid: num(u.viceUid),
      region: num(u.region, DEFAULT_REGION),
      junxian: num(u.junxian, DEFAULT_JUNXIAN),
      createTime: num(u.createTime),
      autoJoin: u.autoJoin !== false,
      maxMember: num(u.maxMember, DEFAULT_MAX_MEMBER),
      memberCount: members.length,
      members,
      applications: Array.isArray(u.applications) ? u.applications : [],
      logs: Array.isArray(u.logs) ? u.logs.slice(0, 30) : [],
    };
  });
  const allChars = world().listCharacters();
  return {
    unions,
    players: allChars.map((c) => ({
      userid: num(c.userid),
      serverId: num(c.serverId, 1),
      name: c.name || '',
      unionId: num(c.unionId),
      cityWid: num(c.cityWid),
    })),
  };
}

module.exports = {
  FILE,
  DEFAULT_MAX_MEMBER,
  MAX_UNION_LEVEL,
  listUnions,
  getUnion,
  unionOfChar,
  unionOfUser,
  membersOf,
  roleOf,
  officialId, officialList, cityChiefWid, appointOfficial, dismissOfficial, appointCityChief, dismissCityChief, releaseCityChief,
  createUnion,
  dissolveUnion,
  applyJoin,
  approveApplication,
  rejectApplication,
  quit,
  kick,
  transferLeader,
  beginDemise, cancelDemise, settleDemises,
  appointVice,
  setNotice,
  donate,
  joinDirect,
  setLeader,
  setAutoJoin,
  overviewPayload,
  memberRows,
  nearbyRows,
  chatMemberRows,
  stats,
  resetCacheForTest,
};
// 所有入口共用变更通知；TCP 层负责刷新在线成员，离线角色下次登录读取存档。
module.exports.onChange = listener => events.on('change', listener);
for (const name of ['createUnion', 'dissolveUnion', 'applyJoin', 'approveApplication', 'rejectApplication', 'quit', 'kick', 'transferLeader', 'beginDemise', 'cancelDemise', 'appointVice', 'appointOfficial', 'dismissOfficial', 'appointCityChief', 'dismissCityChief', 'releaseCityChief', 'setNotice', 'donate', 'joinDirect', 'setLeader', 'setAutoJoin']) {
  const mutate = module.exports[name];
  module.exports[name] = (...args) => {
    const before = new Map(world().listCharacters().map(c => [`${c.userid}:${c.serverId}`, Number(c.unionId) || 0]));
    const result = mutate(...args);
    if (result.ok) {
      const affected = new Set();
      for (const c of world().listCharacters()) {
        const previous = before.get(`${c.userid}:${c.serverId}`) || 0;
        if (previous !== (Number(c.unionId) || 0)) { if (previous) affected.add(previous); if (c.unionId) affected.add(Number(c.unionId)); }
      }
      const id = result.unionId || (result.union && result.union.id) || Number(args[0]);
      if (getUnion(id)) affected.add(Number(id));
      // 玩家操作的第一个参数是 userid。
      const actor = charOfUid(args[0], args[1]);
      if (actor && actor.unionId) affected.add(Number(actor.unionId));
      const players = world().listCharacters().filter(c => affected.has(Number(c.unionId)) || (before.get(`${c.userid}:${c.serverId}`) || 0) !== (Number(c.unionId) || 0));
      for (const listener of events.listeners('change')) {
        try { listener(players, { name, before }); } catch (e) { console.error('[UNION] 在线同步失败', e.message); }
      }
    }
    return result;
  };
}
