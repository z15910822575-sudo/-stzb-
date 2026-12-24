'use strict';

const events = new (require('events').EventEmitter)();
const notify = change => events.emit('change', change);
const onChange = fn => events.on('change', fn);
const world = () => require('./world');
const fort = () => require('./fort');
const union = () => require('./union');
const policy = () => require('./policy');
const number = v => Number(v) || 0;
let nextCloseAt = null;

function eligible(c) {
  return !!(c && union().unionOfChar(c) && policy().systemPolicies(c)[100218]);
}
function regular(f) {
  return !!(f && !fort().camp(f) && !number(f.endTime));
}
function count(f) {
  return regular(f) ? Math.max(0, Math.min(5, Math.floor(number(f.shareCount)))) : 0;
}
function sharedFor(c, wid) {
  if (!eligible(c)) return null;
  const hit = fort().at(wid, c.serverId);
  if (!hit || !regular(hit.fort) || !count(hit.fort) ||
      number(hit.char.userid) === number(c.userid) ||
      !eligible(hit.char) || number(hit.char.unionId) !== number(c.unionId)) return null;
  return hit;
}
// 统计实际驻留与正在调入、返回的队伍。撤销权限时也需查找仍以此为归属的外出队伍。
function occupants(owner, f, excludeChar, excludeArmy, includeAssigned=false) {
  const result = [];
  for (const c of world().listCharacters(owner.serverId)) {
    const ids = new Set(), moving = new Set((c.marches||[]).map(m=>number(m.armyId)));
    for (const a of c.armies || []) {
      if ((!moving.has(number(a.armyId)) && number(a.resideWid) === number(f.wid)) ||
          (includeAssigned && number(a.lastResideWid) === number(f.wid))) ids.add(number(a.armyId));
    }
    for (const m of c.marches || []) if ((m.transfer || m.autoReturn) && number(m.targetWid) === number(f.wid)) ids.add(number(m.armyId));
    for (const id of ids) {
      if (number(c.userid) === number(excludeChar?.userid) && id === number(excludeArmy)) continue;
      result.push({char:c, armyId:id, guest:number(c.userid) !== number(owner.userid)});
    }
  }
  return result;
}
function capacity(owner, f, excludeChar, excludeArmy) {
  const all = occupants(owner, f, excludeChar, excludeArmy);
  const max = number(fort().levelStats(owner, f).capacity);
  const guests = all.filter(x => x.guest).length;
  const own = all.length - guests, slots = Math.min(max, count(f));
  return {max, slots, own, guests, remaining:Math.max(0, max-all.length),
    shareRemaining:Math.max(0, Math.min(slots-guests, max-all.length))};
}
function canEnter(c, owner, f, armyId) {
  if (number(c.userid) !== number(owner.userid) && (!sharedFor(c, f.wid) || number(f.shareCloseAt))) return false;
  const s = capacity(owner, f, c, armyId);
  return number(c.userid) === number(owner.userid) ? s.own < s.max-s.slots && s.remaining > 0 : s.shareRemaining > 0;
}
function related(c) {
  const payload = require('./b-class').armyFort(), pairs = [];
  const seen = new Set();
  if (c) for (const a of c.armies || []) {
    const wid = number(a.lastResideWid);
    const hit = sharedFor(c, wid);
    if (hit && !seen.has(wid)) { pairs.push(wid, String(hit.fort.name || '要塞')); seen.add(wid); }
  }
  return {...payload, 4:pairs};
}
function evict(owner, f, only) {
  const changes = [];
  for (const entry of occupants(owner, f, null, null, true).filter(x => x.guest &&
    (!only || (number(x.armyId) === number(only.armyId) && number(x.char.userid) === number(only.userid))))) {
    const c = entry.char, a = (c.armies || []).find(x => number(x.armyId) === entry.armyId);
    if (!a) continue;
    const incoming = (c.marches || []).some(m => (m.transfer || m.autoReturn) && number(m.armyId) === entry.armyId && number(m.targetWid) === number(f.wid));
    const idle = number(a.state) === world().ARMY_STATE.IDLE && number(a.resideWid) === number(f.wid);
    if (incoming || idle) {
      const r = world().callBackArmy(c.userid, c.serverId, a.armyId, {forced:true, homeWid:c.cityWid});
      if (r.ok) changes.push(r);
    } else if (number(a.lastResideWid) === number(f.wid)) {
      a.lastResideWid = number(c.cityWid);
      changes.push({char:c, army:a});
    }
  }
  return changes;
}
function change(c, wid, state) {
  const f = c && fort().get(c, wid);
  if (!regular(f) || !eligible(c)) return {error:'当前要塞无法共享'};
  if (![0,1].includes(number(state))) return {error:'共享状态无效'};
  if (number(f.shareCloseAt)) return {error:'共享正在关闭，请先取消关闭'};
  if (number(state) === 1) {
    if (!count(f)) {
      const s = capacity(c, f);
      if (s.own >= s.max) return {error:'要塞位置已满'};
      f.shareCount = 1;
    }
    return {fort:f, changes:[]};
  }
  if (!count(f)) return {fort:f,changes:[]};
  const configured=require('./config-center').read('fort_config')?.shareCloseSeconds;
  const seconds=Number.isSafeInteger(configured) && configured >= 0 && configured <= 604800 ? configured : 300;
  if (seconds) {
    f.shareCloseAt=Math.floor(Date.now()/1000)+seconds;
    nextCloseAt=Math.min(nextCloseAt ?? Infinity,f.shareCloseAt);
    return {fort:f,changes:[]};
  }
  f.shareCount=0;
  return {fort:f, changes:evict(c,f)};
}
function cancel(c,wid) {
  const f=c && fort().get(c,wid);
  if (!f || !number(f.shareCloseAt)) return {error:'没有可取消的共享操作'};
  delete f.shareCloseAt;
  return {fort:f,changes:[]};
}
function settle(time=Math.floor(Date.now()/1000)) {
  if (nextCloseAt !== null && time < nextCloseAt) return [];
  const done=[];
  nextCloseAt=Infinity;
  for (const owner of world().listCharacters()) for (const f of owner.forts || []) {
    const at=number(f.shareCloseAt);
    if (!at) continue;
    if (at>time) { nextCloseAt=Math.min(nextCloseAt,at); continue; }
    delete f.shareCloseAt;
    f.shareCount=0;
    done.push({owner,fort:f,changes:evict(owner,f)});
  }
  if (done.length) world().saveCharsSoon();
  return done;
}
function position(c, wid, delta, armyId, isLegion) {
  const f = c && fort().get(c, wid);
  if (!regular(f) || !eligible(c) || number(f.shareCloseAt)) return {error:'当前要塞无法调整共享位置'};
  if (number(isLegion)) return {error:'军团共享暂未开放'};
  const s = capacity(c,f);
  if (number(delta) === 1) {
    if (s.slots+s.own >= s.max) return {error:'没有可共享的位置'};
    f.shareCount = s.slots+1;
    return {fort:f, changes:[]};
  }
  if (number(delta) !== -1 || !s.slots) return {error:'共享位置无效'};
  const guests = occupants(c,f).filter(x => x.guest);
  const selected = guests.find(x => number(x.armyId) === number(armyId));
  if (armyId && !selected) return {error:'未找到该盟友部队'};
  if (s.guests >= s.slots && !selected) return {error:'请先选择需要移出的盟友部队'};
  f.shareCount = s.slots-1;
  return {fort:f, changes:selected ? evict(c,f,{userid:selected.char.userid,armyId:selected.armyId}) : []};
}
function removeGuest(c, armyId, wid, isLegion) {
  const f = c && fort().get(c, wid);
  if (!regular(f) || number(isLegion)) return {error:'无法移出该部队'};
  const guest = occupants(c,f).find(x => x.guest && number(x.armyId) === number(armyId));
  if (!guest) return {error:'未找到该盟友部队'};
  return {fort:f, changes:evict(c,f,{userid:guest.char.userid,armyId:guest.armyId})};
}
function revokeInvalid(sid) {
  const changes = [], forts = [];
  for (const owner of world().listCharacters(sid)) for (const f of owner.forts || []) {
    if (!count(f)) continue;
    if (!eligible(owner)) {
      f.shareCount = 0;
      delete f.shareCloseAt;
      forts.push({owner,fort:f});
      changes.push(...evict(owner,f));
      continue;
    }
    for (const guest of occupants(owner,f,null,null,true).filter(x => x.guest && !sharedFor(x.char,f.wid)))
      changes.push(...evict(owner,f,{userid:guest.char.userid,armyId:guest.armyId}));
  }
  if (changes.length || forts.length) world().saveCharsSoon();
  return {changes,forts};
}
module.exports = {eligible, regular, count, sharedFor, occupants, capacity, canEnter, related, evict,
  change, cancel, settle, position, removeGuest, revokeInvalid, notify, onChange};
