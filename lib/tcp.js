'use strict';
/**
 * C. TCP 服务：登录服（22001）+ 游戏服（58209）
 * 帧格式与异或编码见 protocol.js，逻辑依据文档 ⑲–⑳。
 */

const fs = require('fs');
let traceUntil = 0, traceEnabled = false;
function frameTraceEnabled() {
  const now = Date.now();
  if (now >= traceUntil) {
    traceEnabled = process.env.STZB_FRAME_TRACE === '1' || fs.existsSync('/tmp/stzb-sniff.on');
    traceUntil = now + 1000;
  }
  return traceEnabled;
}
const _traceBytesMap = new Map();
function appendTrace(file, line) {
  // Diagnostics are opt-in and must never block packet handling. Bound growth at 128MB (keep one .1 backup).
  const bytes = Buffer.byteLength(line);
  let known = _traceBytesMap.get(file);
  if (known === undefined) {
    try { known = fs.statSync(file).size || 0; } catch (_) { known = 0; }
  }
  if (known + bytes > 128 * 1024 * 1024) {
    known = 0;
    try { fs.renameSync(file, file + '.1'); } catch (_) {}
  }
  _traceBytesMap.set(file, known + bytes);
  fs.appendFile(file, line, () => {});
}
function* initialRowOperations(packet) {
  for (const group of Array.isArray(packet && packet[4]) ? packet[4] : []) {
    if (!Array.isArray(group)) continue;
    for (const entry of group.slice(1)) {
      if (!Array.isArray(entry) || typeof entry[0] !== 'string' || !Array.isArray(entry[1])) continue;
      for (const row of entry[1]) if (Array.isArray(row)) yield [1, entry[0], row];
    }
  }
}

const net = require('net');
const crypto = require('crypto');
const { FrameParser, encodeDown, cmdName, tryParse, serializeLoose, preview, hexDump } = require('./protocol');
const sharedFrames=require('./shared-down-frame'), profiling=require('./battle-profile');
const cmdSamples = require('./cmd-samples');
const bClass = require('./b-class');
const unionSys = require('./union');
const allianceChat = require('./alliance-chat');
const nationSys = require('./nation');
const mail = require('./mail');
const gameConfig = require('./game-config');
const itemWhitelist = require('./item-whitelist');
const dailyReport = require('./daily-report');

const samples = require('./samples');
const logger = require('./logger');
function deliverSeasonReward(char) {
  try { require('./season-entitlements').store().deliver(char); }
  catch (e) { logger.system('S2 赛季奖励发放失败，下次登录重试：' + e.message, {level:'error'}); }
}
const store = require('./store');
const servers = require('./servers');
const world = require('./world');
const schema99991 = require('./schema99991');
const economy = require('./economy');
const farm = require('./farm');
const fort = require('./fort');
const policy = require('./policy');
const { createLoginWriter } = require('./login-write');

// 特性状态类命令（616/617/618）统一解析：报文里挑出武将 uid 与 3xxx 特性 id
function gearReply(conn, cmd, p) {
  const c=world.getCharacter(resolveUid(conn),resolveServerId(conn));
  const gear=require('./gear');
  // Gear is available in the non-S1 equipment system.
  if(!require('./season-rules').rulesFor(servers.get(resolveServerId(conn))).equipmentEnabled)
    return {reply:[cmd,null],pushes:[[90002,[cmd,'本赛季未开放宝物'],0]],note:'宝物赛季限制'};
  const before=gear.list(c).map(g=>Number(g.id));
  const r=gear.perform(c,cmd,p);
  if(r.error)return {reply:[cmd,null],pushes:[[90002,[cmd,r.error],0]],note:'宝物操作失败'};
  const ops=[], cols=schema99991.tableColumns('Tb_gear');
  for(const g of [r.gear,...(r.extra||[])].filter(Boolean)) {
    const row=gear.row(g,cols);
    ops.push(before.includes(Number(g.id))?schema99991.updateRow('Tb_gear',row):[1,'Tb_gear',row]);
  }
  if(r.removed)ops.push([3,'Tb_gear',r.removed]);
  for(const h of r.heroes||[]) {
    h.gearSkills=gear.skills(c,h); h.gearInfo=gear.reportInfo(c,h);
    const hc=schema99991.tableColumns('Tb_hero').indexOf('gearid_u');
    ops.push([2,'Tb_hero',[0,Number(h.id),hc,Number(gear.equipped(c,h)?.id)||0]]);
  }
  if(r.gear && Number(r.gear.heroUid) && !(r.heroes||[]).length) {
    const h=(c.heroes||[]).find(h=>Number(h.id)===Number(r.gear.heroUid));
    if(h){h.gearSkills=gear.skills(c,h); h.gearInfo=gear.reportInfo(c,h);}
  }
  if(r.group) {
    const tc=schema99991.tableColumns('Tb_user_stuff_temp_one');
    ops.push([2,'Tb_user_stuff_temp_one',[0,Number(c.userid),tc.indexOf('gear_create_group'),c.gearCreateGroup,
      tc.indexOf('gear_create_group_refresh_time'),gear.nextRefreshTime(c.lastGearCreateTime)]]);
  }
  // Only send material columns, preserving unrelated user state.
  const sc=schema99991.tableColumns('Tb_user_stuff'), sv=[0,Number(c.userid)];
  for(const [id,key] of Object.entries(gear.materialFields)) {
    const i=sc.indexOf(key);if(i>0)sv.push(i,gear.amount(c,Number(id)));
  }
  ops.push([2,'Tb_user_stuff',sv]);
  const hc=schema99991.tableColumns('Tb_user_stuff_ex').indexOf('gear_feature_hammer');
  if(hc>0)ops.push([2,'Tb_user_stuff_ex',[0,Number(c.userid),hc,gear.amount(c,78)]]);
  ops.push(schema99991.updateRow('Tb_user_res',schema99991.resRow(c)));
  if(r.currency) {
    const i=schema99991.tableColumns('Tb_user').indexOf('hufu_cur');
    if(i>0)ops.push([2,'Tb_user',[0,Number(c.userid),i,Number(c.res?.hufu)||0]]);
  }
  world.saveCharsSoon();
  return {reply:[cmd,Number(r.genCount)||1],pushFirst:true,pushes:[[90005,ops,0]],note:'宝物操作成功'};
}

function heroFeatureOp(conn, cmd, fn, payload) {
  const flat = [];
  const walk = v => { if (Array.isArray(v)) v.forEach(walk); else if (v !== undefined && v !== null) flat.push(v); };
  walk(Array.isArray(payload) ? payload : []);
  const nums = flat.map(Number).filter(n => Number.isInteger(n) && n > 0);
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  const heroUid = nums.find(n => (c && (c.heroes || []).some(h => Number(h.id) === n)));
  const fid = nums.find(n => n >= 3000 && n < 4000);
  if (!heroUid || !fid) return { reply: [cmd, null], note: `特性命令 ${cmd} 参数不全（${JSON.stringify(payload)}）` };
  const r = require('./hero-type')[fn](resolveUid(conn), resolveServerId(conn), heroUid, fid);
  if (!r.ok) return { reply: [90002, [cmd, r.error]], note: `特性命令 ${cmd} 失败：${r.error}` };
  return { reply: [cmd, 0], pushFirst: true, pushes: [[90005, r.pushes, 0]], note: `特性命令 ${cmd} 完成 ${fid}` };
}

function policyAwakeReply(conn, args) {
  const uid = resolveUid(conn), serverId = resolveServerId(conn);
  const c = world.getCharacter(uid, serverId);
  const p = Array.isArray(args) ? args : [];
  const r = c ? policy.awaken(c, serverId, p[0], p[1]) : { error: '未登录' };
  if (r.error) return { reply: [1301, null], pushes: [[90002, [1301, r.error], 0]], note: '政策深造失败 ' + r.error };
  const col = schema99991.tableColumns('Tb_hero').indexOf('policy_awake_state');
  const ops = [[2, 'Tb_hero', [0, Number(r.hero.id), col, 1]]];
  for (const id of r.removed) ops.push([3, 'Tb_hero', id], [3, 'Tb_hero_temp', id]);
  for (const h of r.refunded) {
    const row = schema99991.heroRows(c, [h])[0];
    if (row) ops.push([1, 'Tb_hero', row]);
  }
  if (r.skillRefund) ops.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(c)));
  return { reply: [1301, null], pushFirst: true, pushes: [[90005, ops, 0]], note: '政策深造成功' };
}
function policyReply(cmd, conn, args) {
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return { reply: [cmd, null], note: '政策操作失败：未登录' };
  const p = Array.isArray(args) ? args : [];
  const r = cmd === 1300 ? policy.switchIdentity(c, p[0], p[1])
    : cmd === 1302 ? policy.upgrade(c, p[0])
    : cmd === 1303 ? policy.learn(c, p[0], p[1])
    : cmd === 1304 ? policy.forget(c, p[0], p[1])
    : policy.appoint(c, p[0], cmd === 1306 ? 0 : p[1]);
  if (r.error) return { reply: [cmd, cmd === 1304 ? 0 : null],
    pushes: [[90002, [cmd, r.error], 0]], note: '政策操作失败 ' + r.error };
  const ops = [];
  const sparse = (table, key, values) => {
    const columns = schema99991.tableColumns(table), changes = [0, key];
    for (const [name, value] of Object.entries(values)) {
      const i = columns.indexOf(name);
      if (i > 0) changes.push(i, value);
    }
    return [2, table, changes];
  };
  if (r.entry) {
    const row = schema99991.heroIdentityRow(c, r.entry);
    if (r.existed) ops.push(schema99991.updateRow('Tb_hero_identity', row));
    else ops.push([1, 'Tb_hero_identity', row]);
  } else if (r.hero) {
    const h = r.hero;
    ops.push(sparse('Tb_hero', h.id, {
      policy_state: Number(h.policyState) || 0, policy_level: Number(h.policyLevel) || 0,
      policy_wid: Number(h.policyWid) || 0, policy_time: Number(h.policyTime) || 0,
      policy_next_appoint_time: Number(h.policyNextAppointTime) || 0,
    }));
  } else ops.push(sparse('Tb_user_stuff_temp_ex', c.userid, { researched_policy: policy.systemString(c) }));
  const resRow = schema99991.resRow(c), resCols = schema99991.tableColumns('Tb_user_res');
  const resValues = {};
  for (let i = 1; i < resCols.length; i++)
    if (/^(policy_point(_renown)?|(wood|stone|iron|food)_(cur|time|max|add))$/.test(resCols[i]))
      resValues[resCols[i]] = resRow[i];
  ops.push(sparse('Tb_user_res', c.userid, resValues));
  // 政策会影响税收（百分比/定额），同步刷新「税收统计」所在的建筑效果行与主城行。
  try {
    const eff = schema99991.cityEffectRow(c);
    if (eff) ops.push(schema99991.updateRow('Tb_build_effect_city', eff));
    for (const sub of c.subcities || []) {
      const row = schema99991.subcityEffectRow(c, sub);
      if (row) ops.push(schema99991.updateRow('Tb_build_effect_city', row));
    }
    ops.push(schema99991.updateRow('Tb_user_city', world.userCityRow(c)));
  } catch (_e) {}
  if (r.hero && policy.policyId(r.hero) === 110163) {
    const idx = schema99991.tableColumns('Tb_hero').indexOf('recurit_unit_res_cost');
    if (idx > 0) for (const h of c.heroes || []) {
      const cost = policy.recruitCostString(c, h, world.recruitCostStr(h));
      ops.push([2, 'Tb_hero', [0, h.id, idx, cost]]);
    }
  }
  const reply = cmd === 1303 ? { policy_id: r.id } : cmd === 1304 ? 1 : null;
  return { reply: [cmd, reply], pushFirst: true, pushes: [[90005, ops, 0]], note: '政策状态已同步' };
}


let connSeq = 0;

/**
 * 在线连接表。行军是「定时到点」触发的，必须能从 userid 找回 socket 主动推包，
 * 否则部队走完时间到了却没有任何包，客户端会一直停在行军状态。
 */
const LIVE = new Map();
const LIVE_BY_UID = new Map(); // Number(sdkuid) -> Set<entry>，pushFramesTo 增量索引，避免每次扫全服连接
function liveIndexAdd(entry) {
  const uid = Number(entry && entry.conn && entry.conn.sdkuid) || 0;
  if (!uid) return;
  let set = LIVE_BY_UID.get(uid);
  if (!set) { set = new Set(); LIVE_BY_UID.set(uid, set); }
  set.add(entry);
}
function liveIndexRemove(entry) {
  const uid = Number(entry && entry.conn && entry.conn.sdkuid) || 0;
  const set = LIVE_BY_UID.get(uid);
  if (!set) return;
  set.delete(entry);
  if (!set.size) LIVE_BY_UID.delete(uid);
}
const CONNECTIONS = new Map();
require('./hero-achievements').eventsBus.on('progress',(char,rows)=>{
  setImmediate(()=>{
    const ops=rows.map(r=>schema99991.updateRow('Tb_hero_achieve',schema99991.heroAchieveRow(r)));
    for(const {conn,send} of LIVE.values()) if(conn.kind==='game' &&
      Number(resolveUid(conn))===Number(char.userid) && Number(resolveServerId(conn))===Number(char.serverId))
      send(90005,ops,'武将成就进度');
  });
});

const LAST_REPLAY = new Map();
// 战报裁剪后客户端手里还留着旧 battle_id：cmd10 兜底把旧 id 映射到真实战报后，
// 6231 详情也按这张表还原，否则会回样本串（吕蒙 40 级 9000 兵的假战报）。
const BATTLE_ID_ALIAS = new Map();
// 连胜播报按交战和连胜数去重。
const streakNoticeSent = new Map();

// 官职、太守和成员关系变化同时刷新在线成员的登录表和同盟列表。
unionSys.onChange((players, change) => {
  if (players.some(c => (change.before.get(c.userid+':'+c.serverId)||0) !== (Number(c.unionId)||0))) {
    for (const sid of new Set(players.map(c=>Number(c.serverId)))) {
      const r = require('./shared-fort').revokeInvalid(sid);
      for (const f of r.forts) require('./shared-fort').notify({...f,changes:[]});
      if (r.changes.length) require('./shared-fort').notify({changes:r.changes});
    }
  }
  const online = new Set(Array.from(LIVE.values())
    .filter(x => x.conn.kind === 'game')
    .map(x => `${resolveUid(x.conn)}:${resolveServerId(x.conn)}`));
  const lists = new Map();
  for (const c of players) {
    const key = `${c.userid}:${c.serverId}`;
    if (!online.has(key)) continue;
    const previous = change.before.get(key) || 0;
    const frames = unionUserPushes(c.userid, c.serverId, previous);
    const u = unionSys.unionOfChar(c);
    if (u) {
      if (!lists.has(u.id)) lists.set(u.id, unionSys.memberRows(u.id));
      frames.push([103, lists.get(u.id), '同盟成员及官职同步']);
      if (['appointOfficial','dismissOfficial','appointCityChief','dismissCityChief','appointVice','transferLeader','beginDemise','cancelDemise','setLeader','quit','kick'].includes(change.name)) {
        const overview = unionSys.overviewPayload(c.userid, c.serverId);
        if (overview) frames.push([100, overview, '同盟总览同步']);
      }
    }
    pushFramesTo(c.userid, c.serverId, frames);
  }
});

function pushFramesTo(userid, serverId, frames) {
  let n = 0;
  const list = require('./push-merge').mergePushList(frames);
  const targets = LIVE_BY_UID.get(Number(userid));
  if (!targets) return 0;
  for (const item of targets) {
    if (item.conn.serverId && Number(item.conn.serverId) !== Number(serverId)) continue;
    for (const [cmd, payload, note] of list) {
      try { item.send(cmd, payload, note); n++; } catch (e) { /* 连接已断 */ }
    }
  }
  return n;
}

function deliverChat(result, exclude = null) {
  if (!result.ok) return;
  for (const { conn: peer, send } of LIVE.values()) {
    if (peer === exclude || peer.kind !== 'game') continue;
    const who = allianceChat.identity(resolveUid(peer), resolveServerId(peer));
    if (!allianceChat.visible(result.message, who)) continue;
    try { send(2100, result.payload, '聊天广播'); } catch (_) { /* 连接已断 */ }
  }
}

const LOGIN_INVALID_MSG = '登录状态已失效，请重新登录';
function sendLoginInvalid(send, note = '登录状态已失效') {
  send(90002, [90010, LOGIN_INVALID_MSG], note);
  send(90010, [5], note);
}

function sendRollingNotice(serverId, payload, label = '跑马灯') {
  let n = 0;
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== Number(serverId)) continue;
    try { send(2200, payload, label); n++; } catch (_) { /* 连接已断 */ }
  }
  return n;
}
require('./rolling-notice').setSender(sendRollingNotice);

function deliverPrivate(result) {
  if (!result.ok || !result.message) return;
  const m = result.message;
  for (const { conn: peer, send } of LIVE.values()) {
    if (peer.kind !== 'game' || Number(resolveServerId(peer)) !== Number(m.sid)) continue;
    const uid = Number(resolveUid(peer));
    if (uid !== Number(m.to) && uid !== Number(m.from)) continue;
    const receiving = uid === Number(m.to);
    const table = receiving ? 'Tb_player_chat_receive' : 'Tb_player_chat_send';
    try {
      send(90005, [[1, table, allianceChat.privateIndexRow(m, receiving)]], '私聊索引');
      send(2100, result.payload, '私聊');
    } catch (_) { /* 连接已断 */ }
  }
}

function flushNationEvents() {
  for (const event of nationSys.pendingEvents()) {
    try {
      const result = allianceChat.nationEvent(event);
      if (!result.ok) continue;
      if (result.message) deliverChat(result);
      // 立国/成功立国也走主界面顶部跑马灯（与占城同一 2200 通用模板）。
      try {
        const unionName = String(event.unionName || '');
        const action = event.kind === 'start' ? '立国' : '成功立国';
        sendRollingNotice(Number(event.sid) || 1,
          [5, '国家', unionName, action, '国号', String(event.title || ''), 0], '立国跑马灯');
      } catch (_) {}
      nationSys.acknowledgeEvent(event.key);
    } catch (e) { logger.system('国家世界公告失败：' + e.message, { level: 'error' }); }
  }
}

function broadcastWorldOccupation(city, result, attacker, union, serverId) {
  try {
    // 名胜古迹（本体 type=28 / 营地·关隘 type=9）：官方 subtype=29 登临名胜古迹播报，不走城池跑马灯
    if (city && [28, 9, 10].includes(Number(city.city_type))) {
      const scenicMsg = allianceChat.scenic(city, result, attacker, union, serverId);
      deliverChat(scenicMsg);
      return;
    }
    // 2100 官方 subtype=2 占城卡片（由 occupation() 生成并广播）
    const message = allianceChat.occupation(city, result, attacker, union, serverId);
    deliverChat(message);
    // 2200 主界面滚动播报：官方类型 5「国家｜同盟｜首次占领/占领｜城池｜城名 (Lv.x)｜州id」
    const wid = Number(city.wid) || 0, x = Math.floor(wid / 10000), y = wid % 10000;
    let level = 1, regionId = 0;
    try { level = Number(require('./city-defenders').defender(city).level) || 1; } catch (_) {}
    try { regionId = Number((world.regionAt(x, y) || {}).id) || 0; } catch (_) {}
    const unionName = String(union?.name || attacker?.name || '玩家');
    let badgeType = '同盟', displayName = unionName;
    try {
      const nat = nationSys.ofUnion(Number(union?.id) || 0, Number(serverId));
      if (nat) { badgeType = '国家'; displayName = String(nationSys.TITLE_NAMES[Number(nat.title)] || nat.unionName || unionName); }
    } catch (_) {}
    const payload = [5, badgeType, displayName, result.firstCapture ? '首次占领' : '占领', '城池',
      `${city.name || ''} (Lv.${level})`, regionId];
    sendRollingNotice(Number(serverId) || 1, payload, '占城跑马灯');
  } catch (e) {
    logger.system('城池世界播报失败：' + e.message, { level: 'error' });
  }
}

// 国家表及所属城池随立国、迁都、入退国和占城变化同步给同服观察者。
const nationMapSent = new Map();
function syncNationMap(serverId) {
 const sid=Number(serverId)||1, state=nationSys.mapState(sid), previous=nationMapSent.get(sid);
 if(previous && previous.signature===state.signature)return;
 const oldIds=new Set((previous?.ids||[]).map(Number));
 const oldPending=new Set((previous?.pending||[]).map(Number));
 const pending=new Map((state.pending||[]).map(n=>[Number(n.unionId),n]));
 const changedPending=new Set([...oldPending,...pending.keys()].filter(id=>oldPending.has(id)!==pending.has(id)));
 const overview=new Map();
 for(const id of changedPending){
  const u=unionSys.getUnion(id);
  if(u){const payload=unionSys.overviewPayload(u.leaderUid,sid);if(payload)overview.set(id,payload);}
 }
 const ids=state.nations.map(n=>Number(n.unionId)), ops=[];
 for(const id of oldIds)if(!ids.includes(id))ops.push([3,'Tb_nation',id]);
 for(const n of state.nations) {
  const row=nationSys.row(n);
  ops.push(oldIds.has(Number(n.unionId)) ? schema99991.updateRow('Tb_nation',row) : [1,'Tb_nation',row]);
 }
 const countyOp=schema99991.updateRow('Tb_sys_junxian',require('./nation-county-sync').countyRow(sid));
 ops.push(countyOp);
 const oldCities=new Map(previous?.cities||[]), newCities=new Map(state.cities);
 const allWids=new Set([...oldCities.keys(),...newCities.keys()]);
 const wids=[...allWids].filter(w=>previous?.identitySignature!==state.identitySignature
   || oldCities.get(w)!==newCities.get(w));
 for(const {conn,send} of LIVE.values()) {
  if(conn.kind!=='game'||Number(resolveServerId(conn))!==sid)continue;
  try {
   const char=world.getCharacter(resolveUid(conn),sid);
   const unionId=Number(char?.unionId)||0;
   const localOps=ops.map(op=>op[0]===1 && op[1]==='Tb_nation' && oldPending.has(Number(op[2][0])) && unionId===Number(op[2][0])
     ? schema99991.updateRow('Tb_nation',op[2]) : op);
   if(pending.has(unionId) && !oldPending.has(unionId))localOps.push([1,'Tb_nation',nationSys.row(pending.get(unionId))]);
   if(oldPending.has(unionId) && !pending.has(unionId) && !ids.includes(unionId))localOps.push([3,'Tb_nation',unionId]);
   if(localOps.length)send(90005,localOps,'国家地图归属同步');
   if(overview.has(unionId))send(100,overview.get(unionId),'立国倒计时同步');
   for(const wid of wids)send(5028,world.sceneChange(wid,0,1,{serverId:sid}),'国家城池地图刷新');
  } catch(e){logger.system('国家地图同步失败：'+e.message,{level:'error'});}
 }
 nationMapSent.set(sid,{signature:state.signature,identitySignature:state.identitySignature,ids,pending:[...pending.keys()],cities:state.cities});
}

/** 同服观察者共享同一份城池状态；不按攻击者私有背包/土地染色。 */
function broadcastDestroyedTaishiCamp(wid,serverId){
 const w=Number(wid),scene=world.sceneChange(w,0,world.landLevel(w,serverId),{serverId});
 for(const {conn,send} of LIVE.values()){
  if(conn.kind!=='game'||Number(resolveServerId(conn))!==Number(serverId))continue;
  try{
   send(90005,[[3,'Tb_world_city',w],[3,'Tb_user_npc_army',w]],'太师营地已摧毁');
  }catch(e){logger.system('太师营地移除广播失败：'+e.message,{level:'error'});}
 }
 try { enqueueMapBroadcast(serverId, w, scene); } catch(_) {}
}
function broadcastNpcCity(wid,serverId,cityCaptured=false,guardsChanged=false,mapChanged=false){
 const profile=require('./battle-profile'),at=profile.start();
 try{return broadcastNpcCityInner(wid,serverId,cityCaptured,guardsChanged,mapChanged);}
 finally{profile.end('city_broadcast',at);}
}
function broadcastNpcCityInner(wid,serverId,cityCaptured=false,guardsChanged=false,mapChanged=false){
 const city=world.npcCityAt(wid);if(!city)return;
 const row=world.npcCityRow(city,serverId);
 const e=require('./npc-siege').garrison(city,serverId);
 const display=cityCaptured||guardsChanged?require('./npc-siege').display(city,serverId):null;
 const cityOps=cityCaptured&&city.wildFort
   ? [[3,'Tb_world_city',Number(wid)],[1,'Tb_world_city',row]]
   : [schema99991.updateRow('Tb_world_city',row)];
 const sharedCityOps=sharedFrames.prepare(90005,cityOps);
 const scene=cityCaptured||mapChanged?world.sceneChange(wid,0,e.level,{serverId}):null;
 // 普通 NPC 城池更新不含部队、分城或要塞，视野过滤不会改变此帧。
 // 编码一次后复用 Buffer，避免每个在线连接重复序列化和加密整份地图身份表。
 let sharedScene=null;
 if(scene && sharedFrames.canShareScene(scene)) {
   sharedScene=sharedFrames.prepare(5028,scene);
 }
 const countyOp=cityCaptured ? schema99991.updateRow('Tb_sys_junxian',require('./nation-county-sync').countyRow(serverId)) : null;
 for(const {conn,send} of LIVE.values()){
  if(conn.kind!=='game'||Number(resolveServerId(conn))!==Number(serverId))continue;
  try{
   // 野外据点在未占领时可能没有下发 Tb_world_city，首次占领需建立该行。
   send(90005,cityOps,'公共城池耐久/同盟归属',sharedCityOps);
   if(cityCaptured||guardsChanged){
    const _army=(display.left?e.armyIds:[]).join(',');
    send(90005,[[_army?1:3,'Tb_user_npc_army',_army?[Number(wid),Number(resolveUid(conn))||0,Number(wid),0,_army,display.recoverAt]:Number(wid)]],'公共剩余守军');
   }
   if(cityCaptured||mapChanged){
    if(cityCaptured&&countyOp)send(90005,[countyOp],'郡县归属同步');
    send(5028,scene,'公共城池地图更新',sharedScene);
   }
  }catch(e){logger.system('城池广播失败：'+e.message,{level:'error'});}
 }
}

// Combine public database updates into one frame per connection. Capture map
// scenes still use the normal visibility filter and shared encoding rules.
function broadcastNpcCities(entries) {
 const profile=require('./battle-profile'), at=profile.start();
 try {
  const groups=new Map();
  for(const item of entries){
   const {wid,sid,captured,guards,map}=item, city=world.npcCityAt(wid);
   if(!city)continue;
   const row=world.npcCityRow(city,sid), e=require('./npc-siege').garrison(city,sid);
   const display=captured||guards?require('./npc-siege').display(city,sid):null;
   const ops=captured&&city.wildFort
     ? [[3,'Tb_world_city',Number(wid)],[1,'Tb_world_city',row]]
     : [schema99991.updateRow('Tb_world_city',row)];
   const scene=captured||map?world.sceneChange(wid,0,e.level,{serverId:sid}):null;
   const shared=scene&&sharedFrames.canShareScene(scene)?sharedFrames.prepare(5028,scene):null;
   if(!groups.has(Number(sid)))groups.set(Number(sid),[]);
   groups.get(Number(sid)).push({wid,e,display,ops,scene,shared,guards,captured});
  }
  for(const [sid,items] of groups){
   const county=items.some(x=>x.captured)
     ? schema99991.updateRow('Tb_sys_junxian',require('./nation-county-sync').countyRow(sid)):null;
   for(const {conn,send} of LIVE.values()){
    if(conn.kind!=='game'||Number(resolveServerId(conn))!==sid)continue;
    try{
     const ops=require('./city-broadcast-batch').operations(items,Number(resolveUid(conn))||0,county);
     if(ops.length)send(90005,ops,'合并公共城池更新');
     for(const x of items)if(x.scene)send(5028,x.scene,'公共城池地图更新',x.shared);
    }catch(e){logger.system('城池广播失败：'+e.message,{level:'error'});}
   }
  }
 } finally { profile.end('city_broadcast_batch',at); }
}

// 补发部署前已占领、尚未展示的本人近期占城通知。
function pendingSiegeNotice(char,serverId) {
  const siege=require('./npc-siege'), presentation=require('./siege-presentation');
  const union=unionSys.unionOfChar(char);
  if(!union)return [];
  const state=siege.touched(serverId).filter(s=>Number(s.capturedBy)===Number(char.userid)
    && Number(s.unionId)===Number(union.id) && s.capturedAt>=Math.floor(Date.now()/1000)-86400
    && !(char.siegeNoticeSeen||[]).includes(s.wid+':'+s.capturedAt))
    .sort((a,b)=>b.capturedAt-a.capturedAt)[0];
  if(!state)return [];
  const city=world.npcCityAt(state.wid,serverId);
  if(!city || !siege.allianceOwned(city))return [];
  const notice=presentation.occupation(city,state,char,union,
    require('./city-defenders').defender(city).level,uid=>world.getCharacter(uid,serverId));
  if(!notice)return [];
  char.siegeNoticeSeen=[...(char.siegeNoticeSeen||[]),state.wid+':'+state.capturedAt].slice(-100);
  world.saveChars(char);
  return [[2101,notice,150],[5028,world.sceneChange(state.wid,0,1,{serverId}),180]];
}

function fortUpdates(c, f, removed = false, removedBuilds = []) {
  const row = removed ? world.worldCityRows(c).find(r => Number(r[0]) === Number(f.wid)) : fort.row(c, f);
  const ops = [];
  if (row) ops.push(schema99991.updateRow('Tb_world_city', row));
  const building = fort.building(c, f.wid);
  if (!removed && building) {
    const brow = world.buildRow(building, c);
    // 开工：插入施工行（state=1）；完工：updateRow 把同一行转成 state=0，
    // 和城内建筑一级完工走的是同一条更新路径。
    ops.push(Number(f.endTime) > 0 ? [1, 'Tb_user_build', brow] : schema99991.updateRow('Tb_user_build', brow));
    if (!Number(f.endTime)) {
      const city = schema99991.fortUserCityRow(c, f);
      if (city) ops.push([1, 'Tb_user_city', city]);
      // 原服口径：采垦场没有 Tb_build_effect_city 行（只有要塞/城有）。
      if (!fort.camp(f)) {
        const effect = schema99991.fortEffectRow(c, f);
        if (effect) ops.push([1, 'Tb_build_effect_city', effect]);
      }
    }
  }
  if (removed && removedBuilds.length) {
    ops.push([3, 'Tb_user_city', Number(f.wid)], [3, 'Tb_build_effect_city', Number(f.wid)]);
  }
  for (const b of removedBuilds) ops.push([3, 'Tb_user_build', Number(b.id)]);
  // Tb_user_fortify：原服只有施工行（state=1）。开工插入，完工/拆除删行，杜绝 state=0 行。
  if (removed || !Number(f.endTime)) {
    ops.push([3, 'Tb_user_fortify', Number(f.wid)]);
  } else {
    ops.push([1, 'Tb_user_fortify', fort.fortifyRow(c, f)]);
  }
  ops.push(schema99991.updateRow('Tb_user', world.userRow(c)));
  ops.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(c)));
  return [90005, ops, '要塞及资源同步'];
}
function fortBuildingSync(r) {
  const f = r?.build && Number(r.build.buildId) === 11 && fort.get(r.char, r.build.cityWid);
  if (!f) return [];
  broadcastFort(r.char, f);
  const effect = schema99991.fortEffectRow(r.char, f);
  // 要塞完工后 fortify 行应删除（settle 已在 tickMarches 先清 endTime）。
  const ops = [schema99991.updateRow('Tb_world_city', fort.row(r.char, f)),
    Number(f.endTime) > 0
      ? schema99991.updateRow('Tb_user_fortify', fort.fortifyRow(r.char, f))
      : [3, 'Tb_user_fortify', Number(f.wid)]];
  if (!Number(f.endTime)) {
    const city = schema99991.fortUserCityRow(r.char, f);
    if (city) ops.push([1, 'Tb_user_city', city]);
  }
  if (effect) ops.push(schema99991.updateRow('Tb_build_effect_city', effect));
  return [[90005, ops, '要塞属性同步']];
}
function armyCallBackCommand(conn, armyId, replyCmd) {
  /* ★ 部队回城：63 ARMY_CALL_BACK
     *   原服 send = [armyId]，回包 = null（不是 []，回 [] 客户端当成还有数据）。
     *   驻守在外地的部队召回主城：位置回主城、伤兵转兵力、补满兵。
     *   必须推 Tb_army 更新，否则客户端部队列表还显示「在外面」。 */
  const userid = resolveUid(conn);
  const serverId = resolveServerId(conn);
  const r = world.callBackArmy(userid, serverId, armyId);
  if (!r || !r.ok) return { reply: [replyCmd, null], fail: true, note: `撤退失败：${r && r.error}（部队 ${armyId}）` };

  const pushes = [];
  try {
    const batch = [];
    // ① 撤掉原来的行军行（在途撤退：旧目标到点不能再结算）
    for (const old of r.cleared || []) {
      batch.push([3, 'Tb_real_march', Number(old.id)]);
      batch.push([3, 'Tb_real_march_path', Number(old.pathId)]);
      if (old.transfer) batch.push(...fortCapacityOps(r.char, [old.originWid, old.targetWid]));
    }
    // 撤离要塞后立即释放该据点的队伍容量。
    batch.push(...fortCapacityOps(r.char, [r.march?.lastWid, r.army.lastResideWid]));
    // ② 部队行进/落城状态
    const ar = schema99991.armyRow(r.char, r.army);
    if (ar) batch.push(schema99991.updateRow('Tb_army', ar));
    // ③ 落城时兵力/伤兵变了
    for (const row of schema99991.heroRows(r.char, r.changed || [])) {
      batch.push(schema99991.updateRow('Tb_hero', row));
    }
    if (r.instantReturn?.autoRecruit)
      batch.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char)));
    if (r.instantReturn) {
      // 计划【回】撤退立即返回：扣 20 虎符 → 虎符数必须立刻推
      const hufuRow = schema99991.userUnionRows(r.char).Tb_user;
      if (hufuRow) batch.push(schema99991.updateRow('Tb_user', hufuRow));
    }
    // ④ 返程行军行：客户端靠它画返程队列 + 倒计时，没有就还是一条「没时间」的撤退
    if (r.march) {
      batch.push([3, 'Tb_real_march_path', Number(r.march.pathId)]);
      batch.push([1, 'Tb_real_march_path', world.marchPathRowOf(r.march)]);
      batch.push([3, 'Tb_real_march', Number(r.march.id)]);
      batch.push([1, 'Tb_real_march', world.marchRowOf(r.march)]);
    }
    if (batch.length) pushes.push([90005, batch, 0]);
    if (r.march) {
      const fromWid = Number(r.march.lastWid);
      // ★ 官方 63 抓包（log_20261203 15:13:43）先推一条「全 0」5028 擦掉旧队列，
      //   再推一条带 armyState=4 的返程队列。少了清除帧，客户端目标地块上的旧
      //   出征队列不会被撤掉 → 玩家看到「点了撤退没反应」。
      pushes.push([5028, world.sceneChange(fromWid, 0, world.landLevel(fromWid), {
        noLand: true, marchCleared: [armyId],
      }), 0]);
      pushes.push([5028, world.sceneChange(fromWid, 0, world.landLevel(fromWid), {
        marches: [{ march: r.march, army: r.army }],
        char: r.char,
        noLand: true,     // 只画返程队列，不动地块归属
      }), 0]);
    } else if ((r.cleared || []).length) {
      const wid = Number(r.army.resideWid);
      pushes.push([5028, world.sceneChange(wid, 0, 0, {
        noLand:true, marchCleared:[armyId],
        stayArmies:wid !== Number(r.char.cityWid) ? [{army:r.army, char:r.char}] : [],
      }), 0]);
    }
    if (r.instantReturn) {
      // 计划【回】撤退立即返回：把原地（停留地/原目标格）的部队模型与队列擦掉，再画归属建筑里的部队
      const ir = r.instantReturn;
      const homeWid = Number(r.army.resideWid) || 0;
      const fromWid = Number(ir.from) || 0;
      const targetWid = Number(ir.targetWid) || 0;
      if (targetWid && targetWid !== homeWid) pushes.push([5028, world.sceneChange(targetWid, 0, world.landLevel(targetWid), {
        noLand: true, marchCleared: [armyId],
      }), 0]);
      if (fromWid && fromWid !== homeWid && fromWid !== targetWid) pushes.push([5028, world.sceneChange(fromWid, 0, world.landLevel(fromWid), {
        noLand: true, marchCleared: [armyId],
      }), 0]);
      pushes.push([5028, world.sceneChange(homeWid, Number(r.char.userid), world.landLevel(homeWid), {
        noLand: true, marchCleared: [armyId],
        stayArmies: homeWid !== Number(r.char.cityWid) ? [{ army: r.army, char: r.char }] : [],
      }), 0]);
    }
  } catch (e) {
    logger.system(`撤退推送失败：${e.message}`, { level: 'error' });
  }
  const eta = r.march ? new Date(Number(r.march.endTime) * 1000).toLocaleTimeString('zh-CN') : '';
  return {
    reply: [replyCmd, null],
    ok: true,
    pushFirst: true,   // 官方 63：90005/5028 全推完才回执，客户端收到回包时队列已刷新
    pushes,
    note: r.instantReturn
      ? `部队 ${armyId} 计划【回】撤退立即返回：扣 ${r.instantReturn.cost} 虎符，直接回到 ${r.army.resideWid}`
      : r.home
      ? `部队 ${armyId} 已在归属据点`
      : `部队 ${armyId} 撤回主城：返程 ${r.seconds}s（${r.distance} 格）→ ${eta} 到家`,
  };
    }

require('./shared-fort').onChange(({owner,fort:f,changes=[]}) => {
  if (owner && f) {
    const current = fort.get(owner,f.wid);
    if (current) {
      const effect = schema99991.fortEffectRow(owner,f);
      if (effect) pushFramesTo(owner.userid,owner.serverId,[[90005,[schema99991.updateRow('Tb_build_effect_city',effect)],'要塞共享位置']]);
      const scene=world.sceneChange(f.wid,owner.userid,1,{serverId:owner.serverId});
      for (const {conn,send} of LIVE.values()) {
        if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== Number(owner.serverId)) continue;
        const viewer=world.allChars()[resolveUid(conn)+':'+owner.serverId];
        if (!viewer || !require('./vision').fortVisible(viewer,owner,f)) continue;
        try { send(5028,scene,'要塞共享地图状态'); } catch (_) {}
      }
    }
  }
  for (const r of changes) {
    if (!r.char || !r.army) continue;
    const ops=[];
    for (const old of r.cleared || []) ops.push([3,'Tb_real_march',Number(old.id)],[3,'Tb_real_march_path',Number(old.pathId)]);
    const ar=schema99991.armyRow(r.char,r.army);
    if (ar) ops.push(schema99991.updateRow('Tb_army',ar));
    if (r.march) ops.push([1,'Tb_real_march_path',world.marchPathRowOf(r.march)],[1,'Tb_real_march',world.marchRowOf(r.march)]);
    const frames=[[90005,ops,'共享部队撤回']];
    if (r.march) {
      frames.push([5028,world.sceneChange(r.march.lastWid,0,0,{noLand:true,marchCleared:[r.army.armyId]}),'清除原队列']);
      frames.push([5028,world.sceneChange(r.march.lastWid,0,0,{noLand:true,marches:[{march:r.march,army:r.army}],char:r.char}),'共享部队返程']);
    }
    pushFramesTo(r.char.userid,r.char.serverId,frames);
  }
});
function fortCapacityOps(c, wids) {
  const ops = [];
  for (const wid of new Set(wids.map(Number))) {
    const shared = require('./shared-fort').sharedFor(c,wid);
    if (shared) {
      require('./shared-fort').notify({owner:shared.char,fort:shared.fort});
      continue;
    }
    const f = fort.get(c, wid), wild = world.ownedWildFort(c,wid);
    if ((!f || Number(f.endTime)) && !wild) continue;
    if (f && require('./shared-fort').count(f)) require('./shared-fort').notify({owner:c,fort:f});
    const row = wild ? schema99991.wildFortEffectRow(c,wild) : schema99991.fortEffectRow(c, f);
    if (row) ops.push(schema99991.updateRow('Tb_build_effect_city', row));
  }
  return ops;
}
function transferPushes(r) {
  const ops = [], ar = schema99991.armyRow(r.char, r.army);
  if (ar) ops.push(schema99991.updateRow('Tb_army', ar));
  ops.push(...fortCapacityOps(r.char, [r.from, r.to, r.army.lastResideWid]));
  if (r.march) {
    ops.push([1, 'Tb_real_march_path', world.marchPathRowOf(r.march)]);
    ops.push([1, 'Tb_real_march', world.marchRowOf(r.march)]);
  }
  const frames = ops.length ? [[90005, ops, '部队调动状态']] : [];
  if (r.march) frames.push([5028, world.sceneChange(r.from, 0, 0, {
    marches:[{march:r.march, army:r.army}], char:r.char, noLand:true,
  }), '部队调动地图同步']);
  return frames;
}
function broadcastFort(c, f) {
  // 要塞/采垦场完工或拆除会改变「个人建筑」势力值，顺手把 Tb_user 行推给自己。
  try { pushFramesTo(c.userid, c.serverId, [[90005, [schema99991.updateRow('Tb_user', world.userRow(c))], '势力值刷新（要塞/采垦场）']]); } catch (_) {}
  const land = world.getLand(f.wid,c.serverId);
  const scene = world.sceneChange(f.wid, Number(land?.owner) || Number(c.userid),
    Number(land?.level) || 1, {serverId:c.serverId});
  for (const {conn, send} of LIVE.values()) {
    if (!conn.resynced || Number(resolveServerId(conn)) !== Number(c.serverId)) continue;
    try { send(5028, scene, '要塞地图同步'); } catch (_) { /* 连接已断 */ }
  }
}

// 屯田/练兵的政令、队伍、武将及资源统一通过角色表同步。
function farmPushes(char, opts = {}) {
  if (!char) return [];
  const t = schema99991.farmPushRows(char, opts), ops = [];
  for (const name of ['Tb_user_farm','Tb_user_consume','Tb_user_stuff_temp_one','Tb_user_stuff_temp_ex','Tb_user_res','Tb_user']) {
    if (t[name] && t[name][0]) ops.push(schema99991.updateRow(name,t[name][0]));
  }
  if (opts.servant && t.Tb_user_servant) {
    const r=t.Tb_user_servant.find(x=>Number(x[0])===Number(opts.servant.id));
    if(r) ops.push(schema99991.updateRow('Tb_user_servant',r));
  }
  if (opts.formation && t.Tb_user_soldier_training_army && t.Tb_user_soldier_training_army[0]) {
    ops.push([3,'Tb_user_soldier_training_army',Number(char.userid)],
      [1,'Tb_user_soldier_training_army',t.Tb_user_soldier_training_army[0]]);
  }
  if (opts.army) {
    const r=(t.Tb_army||[]).find(x=>Number(x[0])===Number(opts.army.armyId));
    if(r) ops.push(schema99991.updateRow('Tb_army',r));
  }
  for (const h of opts.heroes || []) {
    const r=(t.Tb_hero||[]).find(x=>Number(x[0])===Number(h.id));
    if(r) ops.push(schema99991.updateRow('Tb_hero',r));
  }
  return ops.length ? [[90005,ops,0]] : [];
}
function farmMarchPushes(r) {
  const out=farmPushes(r.char,{army:r.army,heroes:r.heroes,formation:r.kind==='training'});
  if (r.march) {
    const m=r.march;
    out.push([90005,[[1,'Tb_real_march_path',world.marchPathRowOf(m)],
      [1,'Tb_real_march',world.marchRowOf(m)]],40]);
    out.push([5028,world.sceneChange(r.wid,Number(r.char.userid),world.landLevel(r.wid,r.char.serverId),
      {marches:[{march:m,army:r.army}],char:r.char,noLand:true}),70]);
  } else if (r.army) {
    out.push([5028,world.sceneChange(r.wid,Number(r.char.userid),world.landLevel(r.wid,r.char.serverId),
      {stayArmies:[{army:r.army,char:r.char}],noLand:true}),0]);
  }
  return out;
}
const renownSnapshots = new WeakMap();
function renownProgressPushes(char, rememberOnly = false) {
  if (!char) return [];
  const data = world.renownData(char), previous = renownSnapshots.get(char) || new Map();
  const next = new Map(), ops = [];
  const policies = policy.systemString(char);
  next.set('policies', policies);
  if (!rememberOnly && previous.get('policies') !== policies) {
    const columns = schema99991.tableColumns('Tb_user_stuff_temp_ex');
    ops.push([2, 'Tb_user_stuff_temp_ex', [0, char.userid, columns.indexOf('researched_policy'), policies]]);
  }
  for (const [table, rows] of [['Tb_user_renown_task', data.tasks], ['Tb_user_renown_task_condition', data.conditions]]) {
    for (const row of rows) {
      const key = table + ':' + row[0], value = JSON.stringify(row);
      next.set(key, value);
      if (!rememberOnly && previous.get(key) !== value) ops.push(schema99991.updateRow(table, row));
    }
  }
  const userValue = JSON.stringify([require('./renown').current(char), char.renownExceed || 0,
    require('./renown').maxRenown(char), char.res?.hufu || 0, char.renownGetByTime || 0]);
  next.set('user', userValue);
  if (!rememberOnly && previous.get('user') !== userValue) ops.push(schema99991.updateRow('Tb_user', world.userRow(char)));
  const moneyValue = JSON.stringify([Number(char.res?.money) || 0, Number(char.res?.policy) || 0,
    Number(char.res?.policyRenown) || 0]);
  next.set('money', moneyValue);
  if (!rememberOnly && previous.get('money') !== moneyValue)
    ops.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(char)));
  const rewardLevel = Number(char.renownRewardLevel) || 0;
  next.set('rewardLevel', rewardLevel);
  if (!rememberOnly && previous.get('rewardLevel') !== rewardLevel) {
    const row = schema99991.tempOneRow(char);
    if (row) ops.push(schema99991.updateRow('Tb_user_stuff_temp_one', row));
  }
  renownSnapshots.set(char, next);
  return !rememberOnly && ops.length ? [[90005, ops, 0]] : [];
}

const taskSnapshots = new WeakMap();
// 5025 视野包：同秒内同一玩家重复请求同一矩形直接复用构建结果（缩放/拖动常连发相同区域）。
// MAP_PAD：回包矩形向外扩 N 格，缩放小步进时客户端尽量命中已有数据，减少地形重建次数。
const sceneRespCache = new Map();
const MAP_PAD = Math.max(0, Math.min(20, Math.trunc(Number(process.env.MAP_PAD) || 0)));
function rememberTaskRows(char, rows) {
  taskSnapshots.set(char, new Map(rows.map(row => [Number(row[0]), JSON.stringify(row)])));
}
function taskProgressPushes(char) {
  if (!world.taskCfg().native) return [];
  // world.taskRows→ensureTasks 内部已检测任务是否变化并安排 saveCharsSoon，
  // 这里不再对整份 char.tasks 做前后两次 JSON.stringify（热门指令每条都要跑）。
  const data = world.taskRows(char);
  const previous = taskSnapshots.get(char);
  const ops = [];
  const next = new Map();
  for (const row of data.rows) {
    const id = Number(row[0]);
    const json = JSON.stringify(row);
    next.set(id, json);
    if (!previous) { ops.push(schema99991.updateRow('Tb_task', row)); continue; }
    const prev = previous.get(id);
    // ★ 新激活的任务（例如领完上一章【目标】后 follow_tasks 解锁出来的下一章任务）
    //   必须用 op=1 插入行：客户端对不存在的 Tb_task 主键收到 op=2 稀疏更新会直接丢弃，
    //   表现为「一章领完任务面板空了，要等重登/全量同步才出现下一章」。
    if (prev === undefined) ops.push([1, 'Tb_task', row]);
    else if (prev !== json) ops.push(schema99991.updateRow('Tb_task', row));
  }
  taskSnapshots.set(char, next);
  return ops.length ? [[90005, ops, 0]] : [];
}

/** 同盟变化后推 Tb_user 行（顶栏/界面上的同盟名与 union_id 立即刷新） */
function unionUserPushes(userid, serverId, previousUnionId) {
  const char = world.getCharacter(userid, serverId);
  if (!char) return [];
  try {
    const rows = schema99991.userUnionRows(char);
    const row = rows.Tb_user;
    const ops=row?[schema99991.updateRow('Tb_user',row)]:[];
    if (previousUnionId !== undefined) {
      const current = Number(char.unionId) || 0;
      const attr = rows.Tb_user_union_attr;
      if (previousUnionId && !current) ops.push([3, 'Tb_user_union_attr', Number(userid)]);
      else if (current && attr && !previousUnionId) ops.push([1, 'Tb_user_union_attr', attr]);
      else if (current && attr) ops.push(schema99991.updateRow('Tb_user_union_attr', attr));
    }
    const res=schema99991.resRow(char);
    if(res)ops.push(schema99991.updateRow('Tb_user_res',res));
    return ops.length?[[90005,ops,'同盟及资源同步']]:[];
  } catch (e) {
    return [];
  }
}

/**
 * 每秒扫描一次到点的行军：结算战斗、部队回城、删行军行、推包。
 * 放这里而不是 world.js，是因为推送需要 socket。
 */
let lastCityRecovery=0;
const cityRecoveryShown=new Map();
function syncCityRecovery() {
  const time=Math.floor(Date.now()/1000);
  if(time-lastCityRecovery<60)return;
  lastCityRecovery=time;
  const cs=require('./city-siege');
  for(const c of Object.values(world.allChars()))for(const site of cs.sites(c))
    for(const w of [site.wid,...cs.siteTiles(site)]) {
      const st=w===site.wid?site.site:site.site.districts?.[String(w)];
      if(st?.durability==null)continue;
      const v=cs.view(site,w,time), key=c.serverId+':'+w, value=Math.floor(v.durability);
      if(v.released){cityRecoveryShown.delete(key);continue;}
      if(value>=v.max&&!cityRecoveryShown.has(key))continue;
      if(cityRecoveryShown.get(key)===value)continue;
      if(value>=v.max)cityRecoveryShown.delete(key);else cityRecoveryShown.set(key,value);
      const row=world.siegeWorldRow(site,w);
      for(const {conn,send} of LIVE.values()) {
        if(conn.kind!=='game'||Number(resolveServerId(conn))!==Number(c.serverId))continue;
        try {
          if(Number(conn.sdkuid)===v.ownerUid)send(90005,[schema99991.updateRow('Tb_world_city',row)],'城池耐久恢复');
          send(5028,world.sceneChange(w,v.ownerUid,1,{serverId:c.serverId}),'城池耐久恢复');
        }catch(_){}
      }
    }
}
let drainingDueMarches = false;
function scheduleDueMarches() {
  if (drainingDueMarches) return;
  const now = Math.floor(Date.now() / 1000);
  const dueChars = world.popDueChars('march', now);
  if (!dueChars.length) return;
  drainingDueMarches = true;
  const clock = require('perf_hooks').performance;
  async function drain() {
    let deadline = clock.now() + 20;
    const cityBatch = require('./city-broadcast-batch').create(entries => {
      try { broadcastNpcCities(entries); }
      catch (e) { logger.system('城池广播失败：' + e.message, { level: 'error' }); }
    });
    try {
      for await (const step of world.dueMarchWorkerSteps(now, dueChars)) {
        try { publishDueMarches([step], cityBatch); }
        catch (e) { logger.system('行军结算推送失败：' + e.message, {level:'error'}); }
        if (clock.now() >= deadline) {
          await new Promise(resolve => setImmediate(resolve));
          deadline = clock.now() + 20;
        }
      }
    } catch (e) {
      logger.system('行军结算失败：' + e.message, {level:'error'});
    } finally {
      // 重新登记这些角色剩余的/重试的到期任务；已清空则从队列移除。
      for (const c of dueChars) { try { world.refreshDueForChar(c); } catch (_) {} }
      cityBatch.flush();
      drainingDueMarches = false;
    }
  }
  setImmediate(drain);
}
function tickMarches() {
  try { for (const change of require('./shared-fort').settle()) require('./shared-fort').notify(change); }
  catch(e) { logger.system('共享要塞结算失败：'+e.message,{level:'error'}); }
  try{syncCityRecovery();}catch(e){logger.system('城池恢复同步失败：'+e.message,{level:'error'});}
  try {
    for (const d of fort.settle()) {
      require('./land-scope').run(d.char.serverId, () => {
      const frames = [fortUpdates(d.char, d.fort)];
      try {
        const fr = require('./appearance-skin').worldCityFacadeRows(d.char)
          .find((row) => Number(row[1]) === Number(d.fort.wid));
        if (fr) frames.push([90005, [[1, 'Tb_world_city_facade_new', fr]], '要塞外观同步']);
      } catch (_e) { /* 外观同步失败不影响要塞完工 */ }
      pushFramesTo(d.char.userid, d.char.serverId, frames);
      broadcastFort(d.char, d.fort);
    
      });
    }
  } catch (e) { logger.system('要塞结算失败：' + e.message, {level:'error'}); }
  try{for(const s of require('./npc-siege').tick()){
    broadcastNpcCity(s.wid,s.serverId);
    if(s.rebuildComplete) {
      const m=allianceChat.systemEvent(s.serverId,'洛阳重建完成，汉室诏告天下。','',0,s.wid,'qunxiong-luoyang-rebuilt:'+s.serverId);
      if(m.ok)deliverChat(m);
    }
  }}catch(e){logger.system('城池恢复同步失败：'+e.message,{level:'error'});}
  try {
    const recruitDue = world.popDueChars('recruit');
    if (recruitDue.length) {
      try {
        for (const d of world.settleRecruitments(recruitDue)) {
          require('./land-scope').run(d.char.serverId, () => {
          const frames=heroRowsPush(d.char,d.changed,0,HERO_ENERGY_SKIP_COLS).map(([cmd,payload])=>[cmd,payload,'征兵进度/完成同步']);
          frames.push([90005,[schema99991.updateRow('Tb_user_res',schema99991.resRow(d.char))],'征兵队列结算及退还资源']);
          pushFramesTo(d.char.userid,d.char.serverId,frames);
        
          });
        }
      } finally {
        for (const c of recruitDue) { try { world.refreshDueForChar(c); } catch (_) {} }
      }
    }
  } catch(e) { logger.system('征兵结算失败：'+e.message,{level:'error'}); }
  try {
    for (const d of farm.settleServantFarms()) {
      require('./land-scope').run(d.char.serverId, () => {
      pushFramesTo(d.char.userid,d.char.serverId,farmPushes(d.char,{servant:d.servant}).map(([c,p])=>[c,p,'家臣屯田结算']));
    
      });
    }
    for (const d of farm.settleArmyActions()) {
      require('./land-scope').run(d.char.serverId, () => {
      const frames=farmPushes(d.char,{army:d.army,heroes:d.changedHeroes});
      if(d.returnMarch) {
        const m=d.returnMarch;
        frames.push([90005,[[1,'Tb_real_march_path',world.marchPathRowOf(m)],
          [1,'Tb_real_march',world.marchRowOf(m)]],'屯田练兵完成返程']);
        frames.push([5028,world.sceneChange(m.lastWid,Number(d.char.userid),world.landLevel(m.lastWid,d.char.serverId),
          {marches:[{march:m,army:d.army}],char:d.char,noLand:true}),'部队返程']);
      } else {
        frames.push([5028,world.sceneChange(d.army.resideWid,Number(d.char.userid),world.landLevel(d.army.resideWid,d.char.serverId),
          {stayArmies:[{army:d.army,char:d.char}],noLand:true}),'屯田练兵状态同步']);
      }
      pushFramesTo(d.char.userid,d.char.serverId,frames);
    
      });
    }
  } catch(e) { logger.system('屯田练兵结算失败：'+e.stack,{level:'error'}); }
  try {
    const nowBuild = Math.floor(Date.now() / 1000);
    const buildDue = world.popDueChars('build', nowBuild);
    let buildDone = [];
    try {
      buildDone = buildDue.length ? world.settleDueBuilds(nowBuild, buildDue) : [];
    } finally {
      // 结算异常也要重新登记剩余到期建筑，避免已弹出的角色从队列丢失。
      for (const c of buildDue) { try { world.refreshDueForChar(c); } catch (_) {} }
    }
    for (const d of buildDone) {
      require('./land-scope').run(d.char.serverId, () => {
      const updates = d.builds.map(b => schema99991.updateRow('Tb_user_build', world.buildRow(b, d.char)));
      const gameLogs = d.gameLogs || [];
      const frames = [[90005, updates, '建筑到期完成'],
        ...buildingProgressPushes(d.char, d.builds.map(b => b.buildId)),
        ...buildingCompletionPushes(d.char, gameLogs), ...taskProgressPushes(d.char)];
      if (d.resourcesChanged || gameLogs.length) frames.push([90005,
        [schema99991.updateRow('Tb_user_res', schema99991.resRow(d.char))], '建筑完成资源/上限同步']);
      for (const b of d.builds) {
        if([10,12,61,62].includes(Number(b.buildId)))frames.push(...siegeBuildingPushes(d.char,b));
        const f = fort.get(d.char, b.cityWid);
        if (f && Number(b.buildId) === 11) {
          frames.push(...fortBuildingSync({char:d.char, build:b}));
        }
      }
      if (d.builds.some(b => [12,100].includes(Number(b.buildId)))) frames.push([90005, [schema99991.updateRow('Tb_user_farm',farm.farmRow(d.char))], '政令上限同步']);
      if (d.builds.some(b => Number(b.buildId) === 30)) frames.push(...barracksHpPush(d.char));
      if (d.builds.some(b => Number(b.buildId) === 40)) frames.push(...drillEnergyPush(d.char));
      frames.push(...renownProgressPushes(d.char).map(([cmd,payload]) => [cmd,payload,'名望进度同步']));
      pushFramesTo(d.char.userid, d.char.serverId, frames);
    
      });
    }
  } catch (e) { logger.system('建筑到期扫描失败：' + e.message, {level: 'error'}); }

  try {
    for (const d of world.settleAbandonedLands()) {
      require('./land-scope').run(d.char.serverId, () => {
      const user = schema99991.userUnionRows(d.char).Tb_user;
      const res = schema99991.resRow(d.char);
      pushFramesTo(d.char.userid, d.char.serverId, [
        [90005, [[3, 'Tb_world_city', d.wid], schema99991.updateRow('Tb_user', user), schema99991.updateRow('Tb_user_res', res)], '弃地倒计时完成'],
        [5028, world.sceneChange(d.wid, 0, d.level, {serverId:d.char.serverId}), '领地已放弃'],
      ]);
    
      });
    }
  } catch (e) { logger.system('弃地扫描失败：' + e.message, {level: 'error'}); }

  try {
    // 土地守军 10 分钟恢复倒计时到点：恢复满兵力（配置不变），并通知在线玩家清除恢复计时。
    for (const s of world.settleLandDefenderRecovery()) broadcastLandDefender(s.wid, s.serverId, 0, s.level);
  } catch (e) { logger.system('土地守军恢复结算失败：' + e.message, {level: 'error'}); }

  try {
    for(const r of require('./siege-camp').tick()){
      require('./land-scope').run(r.char.serverId, () => {
      const frames=transferPushes(r);
      if(Number(r.march?.marchType)===1){
        const heroes=(r.char.heroes||[]).filter(h=>[r.army.front,r.army.middle,r.army.base].some(id=>Number(id)&&Number(id)===Number(h.id)));
        frames.unshift(...heroRowsPush(r.char,heroes,0));
        frames.unshift([5028,world.sceneChange(r.from,0,0,{noLand:true,marchCleared:[r.army.armyId]}),'营垒部队出发']);
      }
      pushFramesTo(r.char.userid,r.char.serverId,frames);
    
      });
    }
  } catch(e){logger.system('营垒委托扫描失败：'+e.stack,{level:'error'});}
  scheduleDueMarches();
}
function publishDueMarches(due, cityBatch = null) {
  const profile = require('./battle-profile'), at = profile.start();
  try { return publishDueMarchesInner(due, cityBatch); }
  finally { profile.end('broadcast_enqueue', at); }
}
function publishDueMarchesInner(due, cityBatch) {
  for (const d of due) {
      require('./land-scope').run(d.char.serverId, () => {
    const { char, army, march, result } = d;
    if (!char || !result) return;
    if (result.ok === false) {
      logger.system(`行军结算失败，保留队列重试 ${march.id}：${result.error}`, { level: 'error' });
      return;
    }
    const userid = Number(char.userid);
    const serverId = Number(char.serverId);
    const frames = [];
    for (const d of result.defenseUpdates || []) {
      const row = schema99991.armyRow(d.char, d.army);
      const updates = row ? [schema99991.updateRow('Tb_army', row)] : [];
      if (Number(d.merit) > 0) {
        updates.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(d.char)));
        const meritUser = schema99991.userUnionRows(d.char).Tb_user;
        if (meritUser) updates.push(schema99991.updateRow('Tb_user', meritUser));
      }
      if (d.retreat?.march) {
        updates.push([1, 'Tb_real_march', world.marchRowOf(d.retreat.march)]);
        updates.push([1, 'Tb_real_march_path', world.marchPathRowOf(d.retreat.march)]);
      }
      for (const id of d.battleIds || []) {
        const row=schema99991.battleIndexRow(world.getBattle(id));
        if (row) updates.push([1,'Tb_battle_report_defend',row]);
      }
      const defenseFrames = updates.length ? [[90005, updates, '驻守战损同步']] : [];
      defenseFrames.push(...heroRowsPush(d.char, d.heroes, 0));
      // 战败/重伤撤离时，守军模型原来驻守的格可能不是攻方目标格（九宫格驻守），
      // 主城/要塞中心驻守战败时 callBackArmy 直接落城（home=true，无返程行军），
      // 也必须推 5028 清掉客户端残留的驻守模型，否则界面仍显示残兵在驻守。
      const retreatWid = Number(d.army && d.army.resideWid) || Number(march.targetWid);
      if (d.retreat?.march) {
        defenseFrames.push([5028, world.sceneChange(retreatWid, 0, result.level, {
          noLand: true, marchCleared: [d.army.armyId]
        }), '驻守撤离']);
        defenseFrames.push([5028, world.sceneChange(retreatWid, 0, result.level, {
          noLand: true, char: d.char, marches: [{ march: d.retreat.march, army: d.army }]
        }), '驻守部队返程']);
      } else if (d.retreat?.home) {
        defenseFrames.push([5028, world.sceneChange(retreatWid, 0, result.level, {
          noLand: true, marchCleared: [d.army.armyId]
        }), '驻守撤离']);
      }
      pushFramesTo(d.char.userid, d.char.serverId, defenseFrames);
    }
    if(result.reason==='land_protected')frames.push([90002,[6,'目标土地已进入免战，部队返回出发地'],'目标免战停止攻击']);
    if(result.continuousStopped)frames.push([90002,[6,({
      energy_not_enough:'武将体力不足，连续出征已停止',
      friendly_land:'目标已被占领，连续出征已停止',
      land_protected:'目标处于免战期，连续出征已停止'
    })[result.continuousStopped] || '下一目标无法出征，连续出征已停止'],'连续出征停止']);
    try {
      const batch = [];
      let fullTables = null;
      // 删行军 + 路径行
      batch.push([3, 'Tb_real_march', Number(march.id)]);
      batch.push([3, 'Tb_real_march_path', Number(march.pathId) || Number(march.id)]);
      if (march.transfer) batch.push(...fortCapacityOps(char, [march.originWid, march.targetWid]));
      // 部队回城（或驻守新地块）
      const arow = schema99991.armyRow(char, { armyId: march.armyId });
      if (arow) batch.push(schema99991.updateRow('Tb_army', arow));
      if (result.returnMarch) {
        batch.push([1, 'Tb_real_march_path', world.marchPathRowOf(result.returnMarch)]);
        batch.push([1, 'Tb_real_march', world.marchRowOf(result.returnMarch)]);
      }
      if (result.nextBattleMarch) {
        batch.push([1, 'Tb_real_march_path', world.marchPathRowOf(result.nextBattleMarch)]);
        batch.push([1, 'Tb_real_march', world.marchRowOf(result.nextBattleMarch)]);
      }
      if (result.nextMarch) {
        batch.push([1, 'Tb_real_march_path', world.marchPathRowOf(result.nextMarch)]);
        batch.push([1, 'Tb_real_march', world.marchRowOf(result.nextMarch)]);
      }
      // 武将兵力/伤兵
      const perHero = Array.isArray(result.perHero) ? result.perHero : [];
      for (const row of schema99991.heroRows(char, perHero))
        batch.push(schema99991.updateRow('Tb_hero', row));
      if (result.autoRecruit) {
        batch.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(char)));
        if (!result.autoRecruit.total && result.autoRecruit.reasons.some(x=>x[1]==='no_res'))
          frames.push([90002,[37,'资源不足，回城后未能自动征兵'],0]);
      }
      if (Number(result.pvpMerit) > 0) {
        batch.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(char)));
        const meritUser = schema99991.userUnionRows(char).Tb_user;
        if (meritUser) batch.push(schema99991.updateRow('Tb_user', meritUser));
      }
      if (result.instantReturn) {
        // 计划【回】扣 20 虎符秒回：Tb_user.hufu_cur 必须立刻推，否则客户端虎符数要重登才变。
        const hufuRow = schema99991.userUnionRows(char).Tb_user;
        if (hufuRow) batch.push(schema99991.updateRow('Tb_user', hufuRow));
      }
      if (batch.length) frames.push([90005, batch, '推送（行军到达）']);
      // 地图状态先于战报和任务等附加数据发送，避免到达后继续等待大批推送。
      const sceneInsertAt = frames.length;
      // ★ 领地数 + 势力值：打下来一块，头像旁「x/上限」与顶栏势力值都要变。
      //   Tb_user.land_count/power 以前是写死的（9 / 0），现在实时统计，
      //   占完地必须把新值推给客户端，否则要等下次登录才更新。
      if (result.win && !result.landNotCaptured) {
        // NPC siege targets already have a shared city row. Avoid rebuilding
        // every city row for every arrival during a siege.
        const npcTarget = result.npcSiege ? world.npcCityAt(march.targetWid, serverId) : null;
        const landRow = npcTarget ? world.npcCityRow(npcTarget, serverId)
          : world.worldCityRows(char).find(row => Number(row[0]) === Number(march.targetWid));
        const userRow = schema99991.userUnionRows(char).Tb_user;
        const updates = [];
        if (result.developed) {
          const row = schema99991.developedLandRow(char, march.targetWid);
          if (row) updates.push([1, 'Tb_developed_land', row]);
        }
        if (landRow) updates.push(Number(result.previousOwner) === userid
          ? schema99991.updateRow('Tb_world_city', landRow)
          : [1, 'Tb_world_city', landRow]);
        if (userRow) updates.push(schema99991.updateRow('Tb_user', userRow));
        for (const [name, row] of [['Tb_user_stuff', schema99991.userStuffRow(char)],
          ['Tb_user_stuff_temp_one', schema99991.tempOneRow(char)],
          ['Tb_user_res', schema99991.resRow(char)]]) {
          if (row) updates.push(schema99991.updateRow(name, row));
        }
        if (updates.length) frames.push([90005, updates,
          `占领详情与领地统计同步：${march.targetWid}`]);
      }
      // ★ 计划【筑】出征并筑城：要塞已在到达结算里开工，把要塞行/施工行/fortify 行/资源推给客户端。
      if (result.autoFort && result.autoFort.fort) {
        try {
          frames.push(fortUpdates(char, result.autoFort.fort));
          broadcastFort(char, result.autoFort.fort);
        } catch (e) { logger.system(`筑城推送失败：${e.message}`, { level: 'error' }); }
      } else if (result.autoFortError) {
        const afReason = ({resources:'资源不足', build_point:'建筑点数不足', invalid_land:'该地块无法筑城',
          policy_required:'未学习相关政策', unknown_fort:'未知建筑'})[result.autoFortError] || '当前条件无法筑城';
        frames.push([90002, [6, '出征并筑城失败：' + afReason], 0]);
      }
      // ★ 2026-12-03：战报列表来自 Tb_battle_report_attack，不插这一行，
      //   客户端根本不知道刚打了一仗（表现就是「到了之后什么也没发生」）。
      const battleIds = Array.isArray(result.battleIds) ? result.battleIds : result.battleId ? [result.battleId] : [];
      const battleRows = battleIds.map(id => schema99991.battleIndexRow(world.getBattle(id))).filter(Boolean);
      // 2026-12-21：一次接触打 100 队驻守会一次生成上百条战报。整包塞进一帧 90005，
      // 客户端会直接丢掉整包（表现就是「接触那一刻战报没出来」），所以按 10 条一帧分批发。
      const BATTLE_ROW_PUSH_CHUNK = 10;
      for (let i = 0; i < battleRows.length; i += BATTLE_ROW_PUSH_CHUNK) {
        frames.push([90005, battleRows.slice(i, i + BATTLE_ROW_PUSH_CHUNK).map(row => [1, 'Tb_battle_report_attack', row]), '推送（新战报）']);
      }
      // 连胜播报：战报落库后按视野广播给同服在线玩家的地图部队特效
      try { announceStreakOf(battleIds, { userid, serverId, char, wid: march.targetWid }); }
      catch (e) { logger.system('连胜播报失败：' + e.message, { level: 'error' }); }
      frames.push(...taskProgressPushes(char));
      // 地图：擦掉这条队列；打下来就刷成自己的地，打输了保持原归属
      // ★ 返程落城（result.home）只擦队列 —— 目标是主城，按无主地块刷会把主城画丢
      // ★ 打赢后部队是「停留」在野地，必须同时把静止部队行推给段6，否则队伍一到就消失
      const landNow = world.getLand(march.targetWid,serverId) || {};
      const owner = result.npcSiege ? Number(result.npcSiege.ownerUid)||0
        : result.fortSiege ? (result.fortSiege.destroyed ? 0 : Number(result.fortSiege.ownerUid)||0)
        : (Number(landNow.owner) || 0);
      const sceneExtras = { marchCleared: [march.armyId], noLand: !!(result.home || result.playerSiege || result.garrison), serverId };
      if (result.win && result.battleIds?.length) {
        const last = world.getBattle(result.battleIds[result.battleIds.length - 1]);
        const notice = require('./land-battle-notice').build(result, last, march.armyId,
          last ? world.battleDisplayJoinId(last) : 0, march.targetWid);
        if (notice) sceneExtras.landBattleNotice = notice;
      }
      const nextMarch = result.returnMarch || result.nextBattleMarch || result.nextMarch;
      if (nextMarch) {
        // 同一帧覆盖旧队列，避免客户端先删除模型后等待新行军。
        sceneExtras.marches = [{ march: nextMarch, army }];
        sceneExtras.char = char;
      } else if (result.instantReturn) {
        // 【回】虎符秒回：部队已 settleHome 落城，不能按胜利留一支停留队列在原地块，
        //   否则客户端会在刚打下的地上画出一支其实已回城的部队。
        delete sceneExtras.stayArmies;
        sceneExtras.noLand = false;
      } else if ((result.win || result.outside) && army) sceneExtras.stayArmies = [{ army, char }];
      frames.splice(sceneInsertAt, 0, [5028, world.sceneChange(march.targetWid, owner, result.level || 1,
        sceneExtras), '推送（行军到达）']);
    } catch (e) {
      logger.system(`行军到达推送失败：${e.message}`, { level: 'error' });
    }
    frames.push(...renownProgressPushes(char).map(([cmd,payload]) => [cmd,payload,'名望进度同步']));
    const sent = pushFramesTo(userid, serverId, frames);
    // 普通土地守军进入/退出 10 分钟恢复倒计时：同服在线玩家一起收到 Tb_user_npc_army（所有人共享剩余守军）。
    if (result.landDefenderChanged) {
      broadcastLandDefender(march.targetWid, serverId, result.landDefenderRecoverAt || 0, result.level || world.landLevel(march.targetWid,serverId));
    }
    // ★ 领地归属/耐久变化：向该区所有在线玩家同步归属，并把仍停在易主土地上的敌军遣返
    if (result.landRefused) {
      const tip = result.landRefused === 'land_limit' ? '领地数量已达上限，未能占领该土地' : '当前条件不满足，未能占领该土地';
      pushFramesTo(userid, serverId, [[90002, [6, tip], '领地未占领提示']]);
    }
    if (result.landSiege && result.landSiege.captured) {
      broadcastLandOwnerChange(march.targetWid, result.landSiege.newOwnerUid, result.level || 1, serverId, result.landSiege.ownerUid, userid, result.evictedArmies || []);
    } else if (result.landNotCaptured && result.landSiege) {
      const ls=result.landSiege;
      pushFramesTo(userid, serverId, [[90002,[6,'拆迁值不足，未能占领：领地耐久剩余 '+ls.durability+'/'+ls.max+'，部队已返回'],'拆迁不足']]);
      if(ls.ownerUid){
        const land=world.getLand(march.targetWid,serverId);
        if(land && Number(land.owner)===Number(ls.ownerUid)) {
          try {
            pushFramesTo(ls.ownerUid,serverId,[[90005,[schema99991.updateRow('Tb_world_city',
              world.landWorldRow(march.targetWid,land,serverId))],'领地耐久存档同步']]);
          } catch(e) { logger.system('领地耐久同步失败：'+e.message,{level:'error'}); }
        }
        try { enqueueMapBroadcast(serverId, march.targetWid, world.sceneChange(march.targetWid, ls.ownerUid, result.level || 1, {serverId})); } catch(_) {}
      }
    }
    if(result.cityDefenseReportId) {
      const row=schema99991.battleIndexRow(world.getBattle(result.cityDefenseReportId));
      if(result.cityDefenseUid && row)pushFramesTo(result.cityDefenseUid,serverId,[[90005,[[1,'Tb_battle_report_defend',row]],'城池防守战报']]);
    }
    if(result.reclaimedDistrict)broadcastDistrictChange(serverId,Number(march.targetWid));
    if(result.playerSiege?.ok) {
      const cs=require('./city-siege'), w=Number(march.targetWid), site=cs.at(w,serverId), hit=result.playerSiege;
      if(site) {
        const row=world.siegeWorldRow(site,w);
        for(const {conn,send} of LIVE.values()) {
          if(conn.kind!=='game' || Number(resolveServerId(conn))!==serverId)continue;
          try {
            const uid=Number(conn.sdkuid), ops=[];
            if(uid===Number(hit.ownerUid)&&hit.captured&&hit.district)ops.push([3,'Tb_world_city',w]);
            if(uid===Number(hit.newOwnerUid))ops.push([1,'Tb_world_city',row]);
            if(ops.length)send(90005,ops,'城区耐久同步');
          } catch (_) {}
        }
        try { enqueueMapBroadcast(serverId, w, world.sceneChange(w,hit.newOwnerUid,1,{serverId})); } catch (_) {}
      }
      if(hit.destroyed) {
        // 分城中心被打穿：分城拆除，九格变普通领地（被占城区归占领者、其余归原主）。
        // 防守方删掉分城的城/建筑/效果行并按新普通领地行刷新；占领方补上自己城区变成的普通领地行；全场刷新 5028 场景。
        const area=[w,...cs.siteTiles(site)];
        const victim=world.getCharacter(hit.ownerUid,serverId), attacker=world.getCharacter(userid,serverId);
        const rowsOf=ch=>new Map((ch?world.worldCityRows(ch):[]).filter(row=>area.includes(Number(row[0]))).map(row=>[Number(row[0]),row]));
        const vRows=rowsOf(victim), aRows=rowsOf(attacker);
        for(const t of area) {
          const land=world.getLand(t,serverId)||{};
          const scene=world.sceneChange(t,Number(land.owner)||0,Number(land.level)||1,{serverId});
          for(const {conn,send} of LIVE.values()) {
            if(conn.kind!=='game'||Number(resolveServerId(conn))!==serverId)continue;
            try {
              const uid=Number(conn.sdkuid), ops=[];
              if(uid===Number(hit.ownerUid)) {
                if(t===w) {
                  ops.push([3,'Tb_user_city',w],[3,'Tb_build_effect_city',w]);
                  for(const id of hit.removedBuildIds||[])ops.push([3,'Tb_user_build',Number(id)]);
                }
                const row=vRows.get(t);
                ops.push(row?[1,'Tb_world_city',row]:[3,'Tb_world_city',t]);
              } else if(uid===Number(userid)) {
                const row=aRows.get(t); if(row)ops.push([1,'Tb_world_city',row]);
              }
              if(ops.length)send(90005,ops,'分城摧毁同步');
            } catch(_) {}
          }
          try { enqueueMapBroadcast(serverId, t, scene); } catch(_) {}
        }
      }
      for(const c of result.cityChanged||[])syncCityRole(c);
      if(hit.fallen) {
        const winner=world.getCharacter(userid,serverId);if(winner)pushResRow(userid,serverId,winner);
        const fallenChar=world.getCharacter(hit.ownerUid,serverId);
        if(fallenChar)broadcastCityCollapse(serverId,fallenChar,hit.collapsed);
      }
    }
    if(result.fortSiege){
      const w=Number(march.targetWid), fort=require('./fort');
      const ft=fort.at(w,serverId);
      const landLv=Number((world.landInfo(w)||{}).level)||1;
      const ops=[];
      if(ft)ops.push([1,'Tb_world_city',fort.row(ft.char,ft.fort)]);
      else ops.push([3,'Tb_world_city',w]);
      for(const id of result.fortSiege.removedBuildIds||[])ops.push([3,'Tb_user_build',Number(id)]);
      if(result.fortSiege.destroyed){
        // 拆除后把玩家建筑面板里的城/效果/施工三张表一起删掉，否则防守方还能看到幽灵要塞。
        ops.push([3,'Tb_user_city',w],[3,'Tb_build_effect_city',w],[3,'Tb_user_fortify',w]);
      }
      const fortOwner=result.fortSiege.destroyed?world.getCharacter(result.fortSiege.ownerUid,serverId):null;
      for(const {conn,send} of LIVE.values()) {
        if(conn.kind!=='game' || Number(resolveServerId(conn))!==serverId)continue;
        try {
          send(90005,ops,'要塞耐久同步');
        } catch (_) {}
      }
      try { enqueueMapBroadcast(serverId, w, world.sceneChange(w,ft?ft.char.userid:0,landLv,{serverId})); } catch(_) {}
      if(fortOwner){
        try{fortOwner.power=world.powerValue(fortOwner.userid,serverId);}catch(_){}
        try{pushFramesTo(fortOwner.userid,serverId,[[90005,[
          schema99991.updateRow('Tb_user',world.userRow(fortOwner)),
          schema99991.updateRow('Tb_user_res',schema99991.resRow(fortOwner)),
        ],'要塞拆除后面板与资源刷新']]);}catch(_){}
      }
    }
    if(result.npcSiege){
      if(result.npcSiege.destroyed)broadcastDestroyedTaishiCamp(march.targetWid,serverId);
      else if(cityBatch) cityBatch.add(march.targetWid,serverId,!!result.npcSiege.captured,true);
      else broadcastNpcCity(march.targetWid,serverId,!!result.npcSiege.captured,true);
      if(result.npcSiege.captured&&result.evictedArmies?.length)
        broadcastEvictedArmies(march.targetWid,result.npcSiege.ownerUid,1,serverId,result.evictedArmies);
      if(result.npcSiege.captured)try{syncNationMap(serverId);}catch(e){logger.system('国家地图同步失败：'+e.message,{level:'error'});}
      if(result.npcSiege.nationDissolved){
        const d=result.npcSiege.nationDissolved;
        const ops=[[3,'Tb_nation',Number(d.unionId)]];
        for(const id of d.inviteIds||[]) ops.push([3,'Tb_nation_invite',Number(id)]);
        for(const {conn,send} of LIVE.values()){
          if(conn.kind!=='game'||Number(resolveServerId(conn))!==Number(d.sid))continue;
          try{send(90005,ops,'国家解体：国都被占领');}catch(_){}
        }
        logger.system(`[NATION] 国家解体 union=${d.unionId} capital=${d.capitalWid}（国都被其他同盟占领）`);
      }
      // ★ 占/失城区、抢/丢野外要塞都会改变「守军城区 / 个人建筑」势力值，
      //   必须立刻把新的 Tb_user 行推给当事人，否则顶栏数字要等重登才变。
      if(result.npcSiege.captured){
        for(const uid of [result.npcSiege.ownerUid,result.previousOwner]){
          const target=Number(uid)||0;
          if(!target)continue;
          const pu=world.getCharacter(target,serverId);
          if(!pu)continue;
          try{pu.power=world.powerValue(target,serverId);}catch(_){}
          // 占/失城区会改变「守军城市」税收分项，立刻刷新效果行 + 主城行（revenue_cur）。
          const taxOps=[schema99991.updateRow('Tb_user',world.userRow(pu))];
          try{
            const eff=schema99991.cityEffectRow(pu);
            if(eff)taxOps.push(schema99991.updateRow('Tb_build_effect_city',eff));
            taxOps.push(schema99991.updateRow('Tb_user_city',world.userCityRow(pu)));
          }catch(_){}
          pushFramesTo(target,serverId,[[90005,taxOps,'势力值/税收刷新']]);
        }
      }
      if(result.npcSiege.captured) {
        const unionOverviews=new Map();
        for(const uid of result.npcSiege.productionUids||[]){
          const member=world.getCharacter(uid,serverId);
          if(!member)continue;
          pushResRow(uid,serverId,member);
          const id=Number(member.unionId)||0;
          if(!id||![...LIVE.values()].some(({conn})=>conn.kind==='game'&&Number(conn.sdkuid)===Number(uid)&&Number(resolveServerId(conn))===Number(serverId)))continue;
          if(!unionOverviews.has(id))unionOverviews.set(id,unionSys.overviewPayload(uid,serverId));
          const overview=unionOverviews.get(id);
          if(overview)pushFramesTo(uid,serverId,[[100,overview,'城池产量同盟总览同步']]);
        }
        try {
          const openTime=servers.get(serverId)?.openTime;
          const delivered=require('./city-first-rewards').reconcile(serverId,world,openTime);
          const mr=require('./mail-rows');
          for(const d of delivered)pushFramesTo(d.uid,serverId,[
            [90005,[[1,'Tb_mail_send',mr.sendRow(d.mail)],[1,'Tb_mail_receive',mr.recvRow(d.mail,d.uid)]],'城池首占奖励邮件'],
            [3758,[[d.mail.id,d.mail.from,d.mail.title,d.mail.time]],'首占奖励通知']
          ]);
        } catch(e) {logger.system('首占奖励结算失败：'+e.message,{level:'error'});}
      }
      // 城池战报中的拆迁记录和占领通知供客户端播放提示、展示贡献名单。
      try {
        const siege=require('./npc-siege'), presentation=require('./siege-presentation');
        const city=world.npcCityAt(march.targetWid), attacker=world.getCharacter(userid,serverId);
          if(city && attacker) {
          const state=siege.view(city,serverId), union=unionSys.unionOfChar(attacker);
          if(result.npcSiege.captured) {
            broadcastWorldOccupation(city,result.npcSiege,attacker,union,serverId);
            if(require('./qunxiong-zhulu').enabled(serverId) && Number(city.wid)===5010501 && result.npcSiege.firstCapture) {
              const m=allianceChat.systemEvent(serverId,'首占洛阳的同盟协助重建洛阳，献帝诏告天下。',
                union?.name,union?.id,city.wid,'qunxiong-luoyang-first:'+serverId);
              if(m.ok)deliverChat(m);
            }
            // 州府/国都被占领 → 战况面板「事件」：<州>达成天下大势占领首府！
            try {
              const eventRow=require('./world-events').capitalCaptured(city,serverId);
              if(eventRow) {
                const message=allianceChat.systemEvent(serverId,eventRow.text,union&&union.name,union&&union.id,eventRow.wid,
                  'worldevent:'+Number(serverId)+':'+eventRow.key);
                if(message&&message.ok)deliverChat(message);
              }
            } catch(e) { logger.system('州府事件播报失败：'+e.message,{level:'error'}); }
          }
          const record=presentation.fightRecord(city,state,attacker,result.npcSiege.damage);
          const notice=result.npcSiege.captured && siege.allianceOwned(city)
            ? presentation.occupation(city,state,attacker,union,
                require('./city-defenders').defender(city).level,
                uid=>world.peekCharacter(uid,serverId)) : null;
          for(const {conn,send} of LIVE.values()) {
            if(conn.kind!=='game' || Number(resolveServerId(conn))!==Number(serverId))continue;
            try {
              const peer=world.peekCharacter(Number(conn.sdkuid),serverId);
              if(record && union && Number(unionSys.unionOfChar(peer)?.id)===Number(union.id))
                send(947,record,'城池拆迁记录');
              if(notice) {
                send(2101,notice,'同盟占领城池及攻城拆迁名单');
                if(peer && Number(peer.userid)===Number(attacker.userid)) {
                  peer.siegeNoticeSeen=[...(peer.siegeNoticeSeen||[]),state.wid+':'+state.capturedAt].slice(-100);
                  world.saveCharsSoon(1000);
                }
              }
            } catch (_) {}
          }
        }
      } catch(e) { logger.system('攻城通知失败：'+e.message,{level:'error'}); }
      const wild=world.npcCityAt(march.targetWid);
      if(wild?.wildFort&&result.npcSiege.captured){
        const owner=world.getCharacter(result.npcSiege.ownerUid,serverId);
        if(owner){
          const ops=[[1,'Tb_build_effect_city',schema99991.wildFortEffectRow(owner,wild)]];
          const city=schema99991.fortUserCityRow(owner,{wid:wild.wid});
          if(city)ops.push([1,'Tb_user_city',city]);
          pushFramesTo(owner.userid,serverId,[[90005,ops,'野外要塞容量']]);
        }
        if(result.previousOwner&&Number(result.previousOwner)!==Number(result.npcSiege.ownerUid))
          pushFramesTo(result.previousOwner,serverId,[[90005,[[3,'Tb_build_effect_city',Number(wild.wid)],[3,'Tb_user_city',Number(wild.wid)]],'野外要塞归属变更']]);
      }
    }
    const label = result.skipped ? '跳过' : result.win ? '胜' : result.result === 'lose' ? '败' : '平局';
    logger.system(
      `行军到达 ${march.targetWid}（部队 ${march.armyId}）：${label}，` +
      `我方 ${result.power || 0} vs 守军 ${result.enemyPower || 0}，损兵 ${result.loss || 0}` +
      (result.battleId ? `（战报 ${result.battleId}）` : '') + (result.returnMarch ? `，自动返回出发地 ${result.returnMarch.targetWid}，返程 ${result.returnMarch.endTime - result.returnMarch.beginTime}s` : '') + (result.nextBattleMarch ? (result.nextBattleMarch.siegeRepeat ? '，300秒后再次攻城' : '，平局休整300秒后续战') : '') + `，推送 ${sent} 包`,
      { level: 'success' }
    );
  
      });
    }
}

/** 账号仅来自有效登录票据或已绑定会话，不按IP/最近登录账号猜测。 */
const sessionState=require('./tcp-session-state');
function rememberUid(ip,uid,serverId) { /* 兼容旧调用；不再保存IP身份映射 */ }
function resolveUid(conn) { return Number(conn.sdkuid)||null; }
function bindSession(conn) {
  if(!conn.sdkuid || (conn.kind==='game' && publicGamePort && conn.localPort===publicGamePort && !conn.publicServerId))return;
  for(const token of [conn.sessionToken,conn.headerToken])if(token)sessionState.bind(token,conn.sdkuid,conn.kind==='game'?resolveServerId(conn):0);
}
const LAST_VISION_RECTS = new Map();
// 每个在线玩家最近一次已同步给客户端的 Tb_army_alert 主键集合（key: uid:sid）。
// 仅用于断线重连时对比并补发删除/新增，避免离线期间到点的预警残留在列表里。
const LAST_ALERT_IDS = new Map();
const alertKey = (uid, sid) => Number(uid) + ':' + (Number(sid) || 1);
function rememberAlertIds(uid, sid, map) {
  LAST_ALERT_IDS.set(alertKey(uid, sid), new Set(Array.from(map.keys())));
}
function rememberVisionRect(uid, sid, rect) {
  if (!uid || !Array.isArray(rect) || rect.length < 4) return;
  const nums = rect.slice(0, 4).map(Number);
  if (!nums.every(Number.isFinite) || nums[0] > nums[1] || nums[2] > nums[3]) return;
  const key = Number(uid) + ':' + Number(sid);
  LAST_VISION_RECTS.delete(key);
  LAST_VISION_RECTS.set(key, nums);
  if (LAST_VISION_RECTS.size > 500) LAST_VISION_RECTS.delete(LAST_VISION_RECTS.keys().next().value);
}
function reconnectVisionRect(conn, uid, sid, char) {
  const stored = conn && Array.isArray(conn.visionRect) && conn.visionRect.length >= 4
    ? conn.visionRect : LAST_VISION_RECTS.get(Number(uid) + ':' + Number(sid));
  if (Array.isArray(stored) && stored.length >= 4) {
    const nums = stored.slice(0, 4).map(Number);
    if (nums.every(Number.isFinite) && nums[0] <= nums[1] && nums[2] <= nums[3]) return nums;
  }
  const wid = Number(char && char.cityWid) || 0;
  const x = Math.floor(wid / 10000), y = wid % 10000;
  return [x - 10, x + 10, y - 10, y + 10];
}
function reconnectSceneFrames(rect, sid, char) {
  const scene = world.scenePayload(rect[0], rect[2], rect[1], rect[3], sid, char);
  const size = (v) => Buffer.byteLength(JSON.stringify(v));
  if (size(scene) <= 28000) return [[5026, scene, '重连补地图场景']];
  const frames = [];
  const fullPlayers = size(scene[1] || {}) <= 16000 ? (scene[1] || {}) : null;
  // 客户端按地块/部队归属 uid 查段1 players 表，缺人会 KeyError 中断整包装配，所以每包都要带齐归属身份。
  for (const idx of [6, 14]) {
    const entries = Object.entries(scene[idx] || {});
    let chunk = null, used = 0;
    const fresh = () => {
      chunk = scene.slice();
      chunk[1] = fullPlayers ? Object.assign({}, fullPlayers) : {};
      chunk[3] = scene[3];
      chunk[6] = {}; chunk[14] = {};
      used = size(chunk);
    };
    const flush = () => { if (chunk && Object.keys(chunk[idx]).length) frames.push([5026, chunk, '重连补地图场景']); chunk = null; used = 0; };
    for (const [k, v] of entries) {
      if (!chunk) fresh();
      const row = {}; row[k] = v;
      const uid = v && Array.isArray(v[0]) ? Number(v[0][2]) : 0;
      const needP = !fullPlayers && uid && scene[1] && scene[1][uid] !== undefined && !Object.prototype.hasOwnProperty.call(chunk[1], String(uid));
      const pBytes = needP ? size({ [uid]: scene[1][uid] }) + 1 : 0;
      const add = size(row) + 2;
      if (used + add + pBytes > 28000 && Object.keys(chunk[idx]).length) { flush(); fresh(); }
      if (!fullPlayers && uid && scene[1] && scene[1][uid] !== undefined && !Object.prototype.hasOwnProperty.call(chunk[1], String(uid))) chunk[1][uid] = scene[1][uid];
      chunk[idx][k] = v; used += add + pBytes;
    }
    flush();
  }
  return frames.length ? frames : [[5026, scene, '重连补地图场景']];
}
function reconnectFrames(conn) {
  const uid=resolveUid(conn),sid=resolveServerId(conn);
  if (uid && require('./season-rollover').store().locked(sid,uid)) return [];
  const char=world.getCharacter(uid,sid);
  if(!char||!char.createTime)return [];
  world.tickRes(char);
  const tables=schema99991.tableIndex(char),ops=sessionState.snapshot(uid,sid,tables);
  // 断线/心跳重连补同步：Tb_army_alert 不落盘且不在 sessionState.TABLES 白名单里，
  // 这里按当前行军队列/太师队列重新下发，并删掉上次已同步但现在已经到点/取消的旧行。
  try {
    const alertRows = require('./army-alert').rowsFor(char, sid, Math.floor(Date.now() / 1000));
    const curAlert = new Map(alertRows.map((row) => [Number(row[0]), row]));
    const prevAlert = LAST_ALERT_IDS.get(alertKey(uid, sid)) || new Set();
    for (const id of prevAlert) if (!curAlert.has(id)) ops.push([3, 'Tb_army_alert', id]);
    for (const row of alertRows) ops.push([1, 'Tb_army_alert', row]);
    rememberAlertIds(uid, sid, curAlert);
    if (conn) { conn.armyAlertReady = true; conn.armyAlertRows = curAlert; }
  } catch (e) { logger.system('重连补敌军预警失败：' + e.message, { level: 'warn', connId: conn && conn.id }); }
  // 大账号的完整快照可能超过单包限制。队伍和行军单独分包，重连时始终可以恢复。
  const armyTables=new Set(['Tb_army','Tb_real_march','Tb_real_march_path']);
  const core=ops.filter(op=>armyTables.has(op[1])),rest=ops.filter(op=>!armyTables.has(op[1]));
  const frames=[];
  try {
    const rect=reconnectVisionRect(conn,uid,sid,char);
    if(conn){ conn.visionRect=rect; try{ conn.visionState=require('./vision').scan(char,rect); }catch(_){} }
    frames.push(...reconnectSceneFrames(rect,sid,char));
  } catch(e) { logger.system('重连补地图场景失败：'+e.message,{level:'warn',connId:conn&&conn.id}); }
  let chunk=[],bytes=2;
  for(const op of core){
    const size=Buffer.byteLength(JSON.stringify(op))+(chunk.length?1:0);
    if(chunk.length && bytes+size>32000){frames.push([90005,chunk,'重连补同步队伍行军']);chunk=[];bytes=2;}
    chunk.push(op);bytes+=size;
  }
  if(chunk.length)frames.push([90005,chunk,'重连补同步队伍行军']);
  // 2026-12-21：rest 含 Tb_hero/Tb_battle_report_attack/Tb_world_city 等，大账号会到 300KB。
  // 旧实现整包塞进 1 帧 90005，重连回放阶段 >32KB 会被整帧跳过，导致断线期间新产生的
  // 战报行永远补不到客户端（列表里后续战报丢失）。按 30KB 分片，和登录快照一样能补齐。
  if(rest.length){
    let rc=[],rb=2;
    for(const op of rest){
      const size=Buffer.byteLength(JSON.stringify(op))+(rc.length?1:0);
      if(rc.length && rb+size>30000){frames.push([90005,rc,'重连补同步：兵力/战报/土地/任务']);rc=[];rb=2;}
      rc.push(op);rb+=size;
    }
    if(rc.length)frames.push([90005,rc,'重连补同步：兵力/战报/土地/任务']);
  }
  const marches=(char.marches||[]).map(m=>({march:m,army:(char.armies||[]).find(a=>Number(a.armyId)===Number(m.armyId))})).filter(x=>x.army);
  const stayArmies=(char.armies||[]).filter(a=>[5,6].includes(Number(a.state)) || world.armyAtFort(char,a)).map(army=>({army,char}));
  frames.push([5028,world.sceneChange(char.cityWid,uid,1,{noLand:true,marchCleared:(char.armies||[]).map(a=>a.armyId),marches,stayArmies,char}),'重连补地图部队模型']);
  // 重连补领地合并成 1 帧：名下上百块地时逐块推 5028（每帧都带全量玩家/同盟表）
  // 会一次性灌出上百帧、客户端卡死甚至被重置连接（一刀9999 113 块地实测 113 帧）。
  // 合并后只发 1 帧，seg14 里仍是每块地一条标准地块行，与 5026 段14 同构。
  const ownLands=[];
  // 主城/分城/城区地块由 5026 的城池行负责绘制；lands.json 里残留的占领记录（如攻打城区时写入的
  // 主城地块）若在重连补领地里按普通地块行推送，客户端合并后会覆盖城池行，导致主城消失。
  const siegeSite=require('./city-siege');
  for(const [wid,l] of Object.entries(world.lands(sid)))if(Number(l.owner)===uid&&Number(l.serverId||1)===Number(sid)&&Number(wid)!==Number(char.cityWid)&&!siegeSite.at(Number(wid),sid))ownLands.push([Number(wid),l]);
  if(ownLands.length){
    let merged=null,used=0,totalSent=0;
    const flushOwn=()=>{
      if(!merged)return;
      totalSent+=Object.keys(merged[14]).length;
      frames.push([5028,merged,`重连补领地（累计 ${totalSent}/${ownLands.length} 块）`]);
      merged=null;used=0;
    };
    for(const [wid,l] of ownLands){
      const seg=world.sceneChange(wid,uid,l.level||1);
      const add=Buffer.byteLength(JSON.stringify(seg[14]||{}))+2;
      if(merged&&used+add>28000&&Object.keys(merged[14]).length)flushOwn();
      if(!merged){merged=world.sceneChange(wid,uid,l.level||1);merged[14]={};used=Buffer.byteLength(JSON.stringify(merged));}
      Object.assign(merged[14],seg[14]);used+=add;
    }
    flushOwn();
  }
  return frames;
}

/* ============================================================
 * 消息处理器：返回 { reply, pushes }
 *   reply  : [cmd, payload] | null
 *   pushes : [[cmd, payload, delayMs], ...]
 * ============================================================ */

/** 邮件附件里的虎符道具 id（原服「5000虎符奖励」= item,2000000098,5000） */
const ITEM_HUFU = 2000000098;

/**
 * 邮件里的“不渲染货币补偿”（mail.grant）。
 * 玉符在客户端没有附件形态，只能走这条路：领信时服务端直接加 Tb_user.yuan_bao_cur。
 */
function applyGrant(userid, serverId, g) {
  const got = [];
  const pushes = [];
  if (!g) return { got, pushes };
  const h = Number(g.hufu) || 0;
  const y = Number(g.yufu) || 0;
  if (!h && !y) return { got, pushes };
  const r = world.giveCurrency(userid, serverId, { hufu: h, yufu: y });
  if (!r || !r.ok) {
    got.push('货币补偿发放失败');
    return { got, pushes };
  }
  pushes.push([90005, [schema99991.updateRow('Tb_user', r.userRow)], 50]);
  if (h) got.push(`虎符+${h}(累计${r.hufu})`);
  if (y) got.push(`玉符+${y}(累计${r.yufu})`);
  return { got, pushes };
}

/**
 * 奖励结算：资源 → Tb_user_res，道具 → Tb_user_item，虎符道具 → Tb_user.hufu_cur。
 *
 * `gameConfig.mailItems` 只映射了 10木/11石/12铁/18粮/98铜钱 这五种，它们不进背包。
 * 其余 id 想进 Tb_user_item 必须先过 `item-whitelist`：
 *   - 在 data/item_whitelist.json 里 → 正常入库，原服该表 8 列：
 *     id, item_id, userid, repo_type(=0 背包), item_num, valid_time, season_item, get_time
 *   - 不在 → **拒绝入库**（只记日志），因为客户端 cfg 里没有这个 item_id 时，
 *     关 loading 会崩在 treasury_data_manager.getGoodsDataMap()，整机进不去游戏。
 *
 * ⚠️ 2000000098 是**虎符**（原服「5000虎符奖励」就是用 item,2000000098,5000 发的），
 * 它不能进背包，必须转成 Tb_user.hufu_cur —— 否则邮件领了、虎符数不变。
 *
 * @returns {{ delta: object, got: string[], pushes: Array }}
 */
function applyRewards(userid, serverId, items) {
  const delta = {};
  const got = [];
  const pushes = [];
  const map = gameConfig.mailItemMap();

  for (const [iid, cnt] of items || []) {
    // tb_cfg_res 10：预备兵属于主城 Tb_user_city，不能放进资源表或背包。
    if (Number(iid) === 10) {
      const n = Number(cnt);
      const c = world.getCharacter(userid, serverId);
      if (!c || !Number.isSafeInteger(n) || n <= 0) continue;
      const reserve = require('./recruitment').reserve(c);
      reserve.count += n;
      // GM 邮件奖励全额到账，防止下次自然恢复时被容量裁掉。
      reserve.max = Math.max(reserve.max, reserve.count);
      world.saveChars(c);
      pushes.push([90005, [schema99991.updateRow('Tb_user_city', world.userCityRow(c))], 0]);
      got.push(`预备兵+${n}(累计${reserve.count})`);
      continue;
    }

    const gear=require('./gear');
    if(gear.materialFields[Number(iid)]) {
      const c=world.getCharacter(userid,serverId), n=Number(cnt);
      if(c && Number.isSafeInteger(n) && n>0) {
        gear.changeAmount(c,Number(iid),n);world.saveCharsSoon();
        const key=gear.materialFields[Number(iid)], table=Number(iid)===78?'Tb_user_stuff_ex':'Tb_user_stuff';
        const col=schema99991.tableColumns(table).indexOf(key);
        if(col>0)pushes.push([90005,[[2,table,[0,Number(c.userid),col,gear.amount(c,Number(iid))]]],60]);
        got.push(`宝物材料${iid}+${n}`);
      }
      continue;
    }

    // 虎符：邮件附件的形态是道具，落地是货币
    if (Number(iid) === ITEM_HUFU) {
      const g = world.giveCurrency(userid, serverId, { hufu: Number(cnt) });
      if (!g || !g.ok) {
        got.push(`虎符×${cnt}(发放失败)`);
        continue;
      }
      pushes.push([90005, [schema99991.updateRow('Tb_user', g.userRow)], 50]);
      got.push(`虎符+${cnt}(累计${g.hufu})`);
      continue;
    }
    const resKey = map[String(iid)];
    // 虎符/玉符是 Tb_user 上的列（不是 Tb_user_res），必须走 giveCurrency 才能推 90005 Tb_user 行
    if (resKey === 'hufu' || resKey === 'yufu') {
      const g = world.giveCurrency(userid, serverId, { [resKey]: Number(cnt) });
      if (!g || !g.ok) {
        got.push(`${resKey}×${cnt}(发放失败)`);
        continue;
      }
      pushes.push([90005, [schema99991.updateRow('Tb_user', g.userRow)], 50]);
      got.push(`${resKey === 'hufu' ? '虎符' : '玉符'}+${cnt}(累计${g[resKey]})`);
      continue;
    }
    if (resKey) {
      delta[resKey] = (delta[resKey] || 0) + Number(cnt);
      got.push(`${resKey}+${cnt}`);
      continue;
    }
    // 未映射 → 道具入背包前必须过白名单。
    // 客户端 cfg 里没有的 item_id 一旦写进 Tb_user_item，客户端会在关闭 loading 时
    // 崩在 treasury_data_manager.getGoodsDataMap()（cfgInfo=None → .description）。
    // 宁可吞掉不发，也绝不能把它写进背包。
    if (!itemWhitelist.isKnown(iid)) {
      logger.system(
        `拦截未知道具 ${iid}×${cnt}（用户 ${userid}:${serverId}）：客户端 cfg 无此 item_id，未写入 Tb_user_item`,
        { level: 'warn' },
      );
      got.push(`道具${iid}×${cnt}(客户端无此配置，已拦截)`);
      continue;
    }
    const r = world.addItem(userid, serverId, iid, cnt);
    if (!r || !r.ok) {
      got.push(`道具${iid}×${cnt}(入库失败:${(r && r.error) || 'unknown'})`);
      continue;
    }
    const row = schema99991.itemRow(r.char, r.item);
    if (row) {
      if (r.created) {
        pushes.push([90005, [[1, 'Tb_user_item', row]], 60]);
      } else {
        // 已有同一 item_id：只更 item_num（列 4），主键列 0 定位
        pushes.push([90005, [[2, 'Tb_user_item', [0, Number(r.item.id), 4, Number(r.item.num)]]], 60]);
      }
    }
    got.push(`道具${iid}×${cnt}(累计${r.item.num})`);
  }

  if (Object.keys(delta).length) {
    const res = world.addRes(userid, serverId, delta);
    if (res) {
      const row = schema99991.resRow(res.char);
      if (row) pushes.unshift([90005, [schema99991.updateRow('Tb_user_res', row)], 40]);
    }
  }
  return { delta, got, pushes };
}

// 商城邮件单独结算，成功后才标记领取。
function claimMallMails(userid, serverId, mailId) {
  const ids = [], got = [], pushes = [];
  for (const entry of mail.mallDeliveries(userid, serverId, mailId)) {
    try {
      const r = require('./routes-mall').fulfillMallMail(userid, serverId, entry.delivery);
      mail.claim(userid, serverId, entry.id, true);
      ids.push(entry.id);
      got.push(...r.got);
      pushes.push(...r.pushes);
    } catch (e) {
      logger.system('商城邮件领取失败 ' + entry.id + '：' + e.message, { level: 'error' });
    }
  }
  return { ids, got, pushes };
}

// 邮件领取时创建武将实例，使用抽卡相同的两张武将表同步客户端。
function applyMailHeroes(userid, serverId, rewards) {
  const got = [], pushes = [], heroes = [];
  for (const [id, count] of rewards || []) {
    if (!world.isRealHero(id) || !Number.isSafeInteger(count) || count < 1 || count > 20) continue;
    for (let i = 0; i < count; i++) {
      const r = world.addHero(userid, serverId, id, {level:5, deferSave:true});
      if (r) heroes.push(r.hero);
    }
    got.push(`${require('./mail-heroes').name(id)}×${count}`);
  }
  if (!heroes.length) return {got, pushes};
  world.saveChars(world.getCharacter(userid, serverId));
  const c = world.getCharacter(userid, serverId);
  const ops = [];
  for (const row of schema99991.heroRows(c, heroes)) ops.push([1, 'Tb_hero', row]);
  for (const h of heroes) {
    const row = schema99991.heroTempRow(c, h);
    if (row) ops.push([1, 'Tb_hero_temp', row]);
  }
  if (ops.length) pushes.push([90005, ops, 0]);
  return {got, pushes};
}

/* 组装一次战法操作的 90005 推送：Tb_hero 局部列 + Tb_user_res 经验 */
function skillPushes(r, extraCols) {
  const pushes = [];
  if (!r || !r.ok) return pushes;
  const hero = r.hero;
  const heroChanges = [0, Number(hero.id)];
  if (r.skillString !== undefined) heroChanges.push(22, r.skillString); // 列22 skill
  if (r.awakeState !== undefined) heroChanges.push(24, r.awakeState);   // 列24 awake_state
  if (Array.isArray(extraCols)) for (const [col, val] of extraCols) heroChanges.push(col, val);
  const changes = [[2, 'Tb_hero', heroChanges]];
  for (const old of r.changedHeroes || []) {
    changes.push([2, 'Tb_hero', [0, Number(old.id), 22, world.heroSkillString(old)]]);
  }
  const libraries = r.libraries || (r.library ? [r.library] : []);
  for (const entry of libraries) {
    if (!entry) continue;
    changes.push([2, 'Tb_user_skill', [0, world.researchedSkillUid(entry.skillId),
      3, entry.learnedHero, 4, entry.learnedNum, 5, entry.num, 6, entry.progress]]);
  }
  pushes.push([90005, changes, 0]);
  if (r.skillExp !== undefined) {
    try {
      const resRow = schema99991.resRow(r.char);
      if (resRow) pushes.push([90005, [schema99991.updateRow('Tb_user_res', resRow)], 0]);
    } catch (e) { /* 资源行生成失败不影响战法本身 */ }
  }
  return pushes;
}

/* 3686 玩家主页回包模板（结构来自原服实抓 [200, {...}]，54 项 personal）。
   线上 data/cmd_samples.json 是旧的 135 条样本，里面没有 3686，导致该协议
   走空应答 []，客户端解析不到主页就弹「该玩家近期未登录」。模板内联在这里，
   不依赖样本库；身份字段（名字/uid/坐标/势力）由 handler 按存档填。 */
const HOMEPAGE_3686_TPL = '[200,{"server":["212活动区(11/27日13:00)",1,3212,0],"area_rank_title":"","log":{"role_name":"#900001","server":3212,"alliance_id":1004,"role_id":"900001","visted":2,"liked":0},"pay_new_year_record":[],"populartiy":"","personal":["#900001","",0,0,"79084999@3001",301,"0,0",0,0,[],0,"",false,"",6645,0,-1,0,0,"900001",[],null,0,0,"","",900001,0,1,1,["1122050,100010;1122070,100003;1122140,100009;1133020,50005;1299010,0;1322010,100005;1322030,40005;1333050,80004;1333070,40008;","",""],"",0,[],0,0,"",0,0,5550165,"",0,0,0,1,0,0,0,0,0,0,"","0","900001"],"pay_new_year_switch":0,"history":[1,0,0,6645,1,0,[0,"",0],0,0,0],"union":[0,"",1004,"","","",0,0,0,0,"",5550165,0,1],"city_card":["",0,0,0,0,0,0],"zanAndvistor":[2,0,[301,301]],"show_type":0,"history_choice":"","fashion":"1,0;2,0;3,0;4,0;5,0;6,0;"}]';

function cityProgressPushes(char) {
  // 只重建本角色的城/部队/卡包行。旧实现 tableIndex(char) 会遍历全部 300+ 张表，
  // 每次扩建/完工都做一遍，是城内操作明显卡顿的来源之一。
  const changes = [];
  const effect = schema99991.cityEffectRow(char);
  if (effect) changes.push(schema99991.updateRow('Tb_build_effect_city', effect));
  changes.push(schema99991.updateRow('Tb_user_city', world.userCityRow(char)));
  for (const row of schema99991.cardExtractRows(char)) {
    if (row) changes.push([3, 'Tb_user_card_extract', Number(row[0])], [1, 'Tb_user_card_extract', row]);
  }
  for (const army of char.armies || []) {
    const row = schema99991.armyRow(char, army);
    if (row) changes.push([3, 'Tb_army', Number(row[0])], [1, 'Tb_army', row]);
  }
  return [[90005, changes, 35]];
}

// Construction does not change card packs. Avoid rebuilding the entire login
// packet and deleting/reinserting every army and card-pack row on each click.
function buildingProgressPushes(char, completedIds = []) {
  const changes = [];
  const effect = schema99991.cityEffectRow(char);
  if (effect) changes.push(schema99991.updateRow('Tb_build_effect_city', effect));
  // 分城民居/仓库/钱庄/都督府完工都会改税收统计，直接刷新全部分城效果行（城少，开销可忽略）。
  for (const sub of char.subcities || []) {
    const row = schema99991.subcityEffectRow(char, sub);
    if (row) changes.push(schema99991.updateRow('Tb_build_effect_city', row));
  }
  changes.push(schema99991.updateRow('Tb_user_city', world.userCityRow(char)));
  for(const sub of char.subcities||[]) {
    const row=schema99991.fortUserCityRow(char,sub);
    if(row)changes.push(schema99991.updateRow('Tb_user_city',row));
  }
  if (completedIds.some(id => Number(id) === 40)) {
    const armies = (char.armies || []).map(a => schema99991.armyRow(char, a)).filter(Boolean);
    for (const row of armies)
      changes.push([3, 'Tb_army', Number(row[0])], [1, 'Tb_army', row]);
  }
  return [[90005, changes, 35]];
}

/** 建筑完成附加同步：Tb_build_effect_user（资源上限等个人建筑效果）+ Tb_user_game_log 城建日志。 */
function buildingCompletionPushes(char, gameLogs = []) {
  const ops = [];
  const userEffect = schema99991.userEffectRow(char);
  if (userEffect) ops.push(schema99991.updateRow('Tb_build_effect_user', userEffect));
  for (const row of gameLogs || []) if (row) ops.push([1, 'Tb_user_game_log', row]);
  return ops.length ? [[90005, ops, 35]] : [];
}

function farmError(e) {
  return ({army_busy:'部队正在执行任务',land_not_owned:'请选择己方领地',decree_not_enough:'政令不足',
    army_empty_or_recruiting:'请检查部队阵容和征兵状态',hufu_not_enough:'虎符不足',daily_limit:'今日购买次数已达上限',decree_capacity:'政令上限剩余空间不足3点',
    energy_not_enough:'武将体力不足',land_farming:'该地已有家臣屯田',servant_busy:'家臣正在执行任务'})[e] || '当前条件无法执行';
}
function farmActionReply(cmd,r) {
  if(!r.ok) return {reply:[cmd,null],pushes:[[90002,[cmd,farmError(r.error)],0]],note:'屯田练兵拒绝 '+r.error};
  return {reply:[cmd,null],pushFirst:true,pushes:farmMarchPushes(r),note:'开始'+(cmd===831?'练兵':'屯田')};
}
// Economy updates use sparse rows so unrelated resource and shop fields survive.
function economyUpdate(table, row, names) {
  const cols = schema99991.tableColumns(table);
  const values = [0, row[0]];
  for (const name of names) {
    const i = cols.indexOf(name);
    if (i > 0) values.push(i, row[i]);
  }
  return [2, table, values];
}

function handleInternalProvisions(conn, cmd, action, args) {
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return {reply:[90002,[cmd,'角色尚未登录']]};
  const service = require('./internal-provisions');
  const result = action === 'recruit' ? service.recruit(c, args[0], world) : service.warehouse(c, world);
  if (result.error) return {reply:[90002,[cmd,result.error]],note:'内政操作拒绝：'+result.error};
  const fields = action === 'recruit' ? ['mu_bing_time'] :
    ['shi_cang_time','wood_shi_cang_freeze','stone_shi_cang_freeze','iron_shi_cang_freeze',
     'food_shi_cang_freeze','wood_cur','stone_cur','iron_cur','food_cur','wood_time','stone_time',
     'iron_time','food_time','wood_add','stone_add','iron_add','food_add'];
  const ops = [economyUpdate('Tb_user_res', schema99991.resRow(c), fields)];
  if (action === 'recruit') {
    const row = result.wid === Number(c.cityWid) ? world.userCityRow(c)
      : schema99991.fortUserCityRow(c, {wid:result.wid});
    ops.push(economyUpdate('Tb_user_city',row,
      ['redif_cur','redif_max','redif_add','redif_time','mu_bing_time','mu_bing_freeze']));
  }
  const rewardIds = {wood:1,stone:2,iron:3,food:4};
  const reply = action === 'recruit' ? result.amount : service.KEYS
    .filter(k => result.reward[k] > 0).map(k => [rewardIds[k],result.reward[k]]);
  return {reply:[cmd,reply],pushFirst:true,pushes:[[90005,ops,0]],note:'内政操作成功：'+action};
}

function handleEconomy(conn, cmd, payload) {
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  const args = Array.isArray(payload) ? payload : [payload];
  if (!c) return { reply: [90002, [cmd, '角色尚未登录']] };
  let result;
  switch (cmd) {
    case 750: result = economy.collect(c, args[0]); break;
    case 751: result = economy.collect(c, 1); break;
    case 752: result = economy.doubleRevenue(c, args[0]); break;
    case 930: result = economy.refreshMarket(c); break;
    case 931: {
      // 客户端入参形状未抓到原服样本：兼容 [id] / [id,qty] / [id,flag,qty]
      const nums = args.filter(v => typeof v !== 'boolean' && v !== null && v !== undefined
        && Number.isInteger(Number(v)) && Number(v) > 0).map(Number);
      const qty = nums.length > 1 ? nums[nums.length - 1] : 1;
      result = args[1] === true ? { error: 'invalid' } : economy.purchase(c, args[0], qty);
      break;
    }
    case 600: result = economy.exchange(c, args); break;
    default: return { reply: [90002, [cmd, '未知经济操作']] };
  }
  if (result.error) {
    const message = ({ invalid: '当前操作不可用', daily_limit: '今日次数已用完',
      cooldown: '尚未到下次征税时间', hufu_not_enough: '虎符不足',
      market_required: '请先建造集市', resource_not_enough: '资源不足', storage_full: '仓库容量不足' })[result.error] || '操作失败';
    return { reply: [90002, [cmd, message]], note: '经济操作拒绝：' + result.error };
  }
  const ops = [];
  if (result.revenue) ops.push(schema99991.updateRow('Tb_user_revenue', economy.revenueRow(c)));
  if (result.market) ops.push(economyUpdate('Tb_user_black_market', economy.marketRow(c),
    ['good_info', 'total_refresh_count', 'manual_refresh_count', 'manual_refresh_reset_time', 'next_auto_refresh_time']));
  if (result.user) ops.push(economyUpdate('Tb_user', world.userRow(c), ['hufu_cur']));
  if (result.res) ops.push(economyUpdate('Tb_user_res', schema99991.resRow(c),
    ['money_accumulated', 'money_cur', 'login_money', 'skill_value_cur', 'policy_point',
     'wood_cur', 'stone_cur', 'iron_cur', 'food_cur', 'wood_time', 'stone_time', 'iron_time', 'food_time',
     'wood_add', 'stone_add', 'iron_add', 'food_add']));
  const reply = cmd === 752 ? result.amount : (cmd === 750 || cmd === 751) ? 0 : cmd === 931 ? [0] : cmd === 930 ? {} : null;
  return { reply: [cmd, reply], pushFirst: true, pushes: ops.length ? [[90005, ops, 0]] : [],
    note: '内政经济结算 ' + cmd + (result.amount ? '，铜钱 +' + result.amount : '') };
}

// 国策出征与普通出征使用相同的部队、行军及地图更新顺序。
function strategyMarchPushes(r, wid, char = r.char) {
  const { army, march } = r;
  if (!char || !army || !march) return [];
  const pushes = heroRowsPush(char, (char.heroes || []).filter(h =>
    [army.front, army.middle, army.base].includes(h.id)), 0).map(([cmd,payload]) => [cmd,payload,0]);
  const row = schema99991.armyRow(char, army);
  if (row) pushes.push([90005, [schema99991.updateRow('Tb_army', row)], 0]);
  const ops = [[3, 'Tb_army', Number(army.armyId)]];
  if (row) ops.push([1, 'Tb_army', row]);
  ops.push([3, 'Tb_real_march_path', Number(march.pathId)],
    [1, 'Tb_real_march_path', world.marchPathRowOf(march)],
    [3, 'Tb_real_march', Number(march.id)], [1, 'Tb_real_march', world.marchRowOf(march)]);
  pushes.push([90005, ops, 0]);
  pushes.push([5028, world.sceneChange(wid, 0, world.landLevel(wid),
    { marches: [{ march, army }], char }), 0]);
  return pushes;
}

function syncStartedNationStrategy(sid) {
  try { syncNationMap(sid); }
  catch (e) { logger.system('国策状态同步失败：' + e.message, { level: 'error' }); }
}

function handleArmyMarch(conn, p, develop) {
      const fieldId = Number(p[0]);
      const armyId = Number(p[1]);
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const r = world.startMarch(userid, serverId, armyId, fieldId, { continuousWids: develop ? undefined : p[8], develop });
      if (!r.ok) {
        // ★ 领地上限：官方口径「名望每 100 点 +1 格」，服务端按 landLimit 卡死，
        //   提示里带上当前占用与上限，玩家能直接看到该弃地还是该涨名望。
        const marchErrText = r.error === 'land_limit'
          ? `领地数量已达上限（${r.count}/${r.limit}），请放弃低级土地或提升名望后再出征`
          : ({develop_not_owned:'只能开发己方领地',develop_level:'该等级领地无法开发',already_developed:'该领地已开发',qunxiong_gate_required:'请先由同盟占领对应州界关隘',water_land:'水域无法出征',bad_continuous_route:'连续出征路线无效，请重新选择目标',continuous_policy_required:'请先学习连续出征政策',union_required:'请先加入同盟再进攻主城',district_required:'请先占领至少一块城区',city_fallen:'沦陷状态下无法执行该操作',npc_config_missing:'城池守军配置缺失，已停止出征',city_union_required:'请先加入同盟再进攻城池',city_friendly:'不能进攻己方同盟的城池或城区',city_protected:'目标城池处于免战期',npc_not_attackable:'该地块不是可进攻的城池目标',energy_not_enough:'武将体力不足，请等待恢复',army_base_empty:'请先在大营位置配置武将',front_locked_by_vanguard_camp:'前锋位置尚未解锁，请调整阵容',army_recruiting:'武将正在征兵，请先完成或取消',holdout_active:'坚守期间无法出征',land_protected:'目标土地处于占领免战期，暂时无法进攻',nation_protected_land:'该领地属于国家保护郡内沦陷势力，需先发动压制计略',nation_protected_no_stay:'国家保护郡内非本国成员行军后不可停留',duplicate_army_hero:'同一武将不能占用多个位置',army_busy:'部队正在执行任务',garrison_need_recall:'部队正在驻守，请先撤回，回到出发地后再出征',army_locked_by_drill_ground:'该部队尚未解锁',army_empty:'请先配置部队武将',road_not_occupy:'官道不可占领，请选择资源地块'}[r.error]||'出征条件不满足，请检查队伍和目标');
        return {
          reply: develop ? [79, []] : [6, [armyId, fieldId]],
          pushes: [[90002,[develop ? 79 : 6, marchErrText],0]],
          note: `${develop ? '开发' : '出征'}被拒：${r.error}（地块 ${fieldId} 部队 ${armyId}）`,
        };
      }
      const { char, army, march } = r;
      const armyRow = schema99991.armyRow(char, army);
      const mRow = world.marchRowOf(march);
      const pRow = world.marchPathRowOf(march);

      const pushes = heroRowsPush(char, (char.heroes || []).filter(h => [army.front,army.middle,army.base].includes(h.id)), 0).map(([cmd,payload])=>[cmd,payload,0]);
      const capacityOps=fortCapacityOps(char,[march.originWid || march.lastWid]);
      if (capacityOps.length) pushes.push([90005,capacityOps,0]);
      // 帧 1：先把部队改成行军态（state=1 / target_wid / begin / end / speed）
      if (armyRow) pushes.push([90005, [schema99991.updateRow('Tb_army', armyRow)], 0]);
      // 帧 2（原服同序）：删掉城内那行 → 按行军态重插 → 插行军/路径行
      const frame2 = [[3, 'Tb_army', Number(army.armyId)]];
      if (armyRow) frame2.push([1, 'Tb_army', armyRow]);
      frame2.push([3, 'Tb_real_march_path', Number(march.pathId)]);
      frame2.push([1, 'Tb_real_march_path', pRow]);
      frame2.push([3, 'Tb_real_march', Number(march.id)]);
      frame2.push([1, 'Tb_real_march', mRow]);
      pushes.push([90005, frame2, 0]);
      // 场景：地图上出现这条行军队列
      const level = world.landLevel(fieldId);
      pushes.push([5028, world.sceneChange(fieldId, 0, level, { marches: [{ march, army }], char }), 0]);
      // 计划【行】行军加速没生效（政令/体力不足）：降级普通行军，但要告诉玩家
      if (r.accelSkipped) pushes.push([90002, [6, r.accelSkipped === 'decree_not_enough'
        ? '政令不足（行军加速需 3 政令），本次未加速'
        : '武将体力不足（行军加速需每人额外 10 体力），本次未加速'], 0]);
      if (r.marchAccel) {
        // 行军加速扣了 3 政令：Tb_user_farm.decree_cur 立刻推给客户端
        try {
          const fr = schema99991.farmPushRows(char).Tb_user_farm;
          if (fr && fr[0]) pushes.push([90005, [schema99991.updateRow('Tb_user_farm', fr[0])], 0]);
        } catch (e) { logger.system('行军加速政令推送失败：' + e.message, { level: 'error' }); }
      }

      return {
        pushFirst: true,
        pushes,
        // ★ 原服硬证据（logs/stzb_20261220_...）：
        //   SEND CONQUER_FIELD_CMD(6)  [5570166, 55501651, ...]
        //   RECV CONQUER_FIELD_CMD(6)  [55501651, 5570166]   ← 必须回 [armyId, wid]
        //   以前成功分支只有推送、没有 reply，客户端等不到命令回执，
        //   表现就是「出征像失败了 / 卡在出征界面」。
        reply: develop ? [79, []] : [6, [armyId, fieldId]],
        note: `出征 ${fieldId}：距离 ${march.distance} 格，速度 ${march.speed}（最慢武将），` +
          `行军 ${r.seconds}s → ${new Date(march.endTime * 1000).toLocaleTimeString('zh-CN')} 到达` +
          (r.marchAccel ? '（行军加速 -30%）' : '') +
          (r.refilled && r.refilled.length ? `；出征前补兵 ${r.refilled.join(',')}` : ''),
      };
    
}

/* ============ 玉符兑换（305 兑换虎符 / 306 兑换将令）与城邑外观购买（3946 / 7036） ============
 * 305/306 客户端 BuyHufuUI 发起，入参 [数量]，汇率 1:1（玉符 → 虎符/将令），
 *   成功后必须推 Tb_user（yuan_bao_cur / hufu_cur / jiang_ling_cur），客户端靠 DB 刷新余额。
 * 3946 BUILD_FACADE_BUY_BUILD_FACADE：
 *   buyType=1 [1, [[facadeId, num], ...]]；buyType=2 [2, schemeId, activityId]。
 *   成功时回 [buyType, 原购买列表/schemeId]，并推新增 Tb_user_build_facade 库存行 + Tb_user（扣玉符）。
 * 7036 BUILD_FACADE_APPLY_BUILD_SCHEME_BY_SCHEME_ID：[mainPos, schemeId]，把已购部件绑定到主城并刷新布局。
 */
function handleBuyCurrency(conn, cmd, payload) {
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return { reply: [90002, [cmd, '角色尚未登录']] };
  const n = Number(Array.isArray(payload) ? payload[0] : payload);
  const isHufu = Number(cmd) === 305;
  const name = isHufu ? '虎符' : '将令';
  if (!Number.isInteger(n) || n <= 0 || n > 99999) {
    return { reply: [cmd, null], pushes: [[90002, [cmd, '兑换数量无效'], 0]], note: `玉符兑换${name}被拒：数量 ${n}` };
  }
  const r = world.ensureRes(c);
  const have = Number(r.yufu) || 0;
  if (have < n) {
    return { reply: [cmd, null], pushes: [[90002, [cmd, '玉符不足'], 0]], note: `玉符兑换${name}被拒：玉符 ${have} < ${n}` };
  }
  r.yufu = have - n;
  if (isHufu) r.hufu = (Number(r.hufu) || 0) + n;
  else r.jiangling = (Number(r.jiangling) || 0) + n;
  world.saveChars(c);
  const ops = [schema99991.updateRow('Tb_user', world.userRow(c))];
  return {
    reply: [cmd, null], pushFirst: true,
    pushes: [[90005, ops, `玉符兑换${name}`]],
    note: `玉符兑换${name}：-${n} 玉符 → +${n} ${name}（玉符余 ${r.yufu}，${name}余 ${isHufu ? r.hufu : r.jiangling}）`,
  };
}

/* 936 BLACK_MARKET_BUY_ICON_ITEM：武将画像（黑市/画像商城）购买，入参 [facadeId]。
 * 价格来自客户端 Tb_cfg_icon_shop shop_type=1：1688 将令；成功后扣将令、推 Tb_user + 新增 Tb_user_facade_card 行。
 * 原 handler 缺失时落空回包，客户端点购买完全没反应。 */
/* 武将画像装备：674 SEASON_HONOR_USE_DYNAMIC_ICON / 1671 ROTATE_DYNAMIC_ICON_ADD
 * 入参 [heroUid, facadeId]；1672 ROTATE_DYNAMIC_ICON_REMOVE 取消当前画像。
 * 持久化到 Tb_hero.dynamic_icon（列 43），并推 Tb_hero 行，武将列表/详情/部队总览/战报统一读取。 */
function _typedFacadeCard(row) {
  let typed = null;
  if (typeof schema99991.facadeCardRow === 'function') typed = schema99991.facadeCardRow(row);
  if (!typed) {
    const cols = schema99991.tableColumns('Tb_user_facade_card') || [];
    const typedCols = cols.map((col) => row[col]);
    if (typedCols.length) typed = typedCols;
  }
  return typed;
}
function handleHeroFacadeEquip(conn, cmd, payload, action) {
  // 2026-12-21：动态皮肤仍关闭（world.setHeroDynamicIcon 里按 dynamic_disabled 拒绝），
  // 但静态画像（画像商城/库藏里的普通画像）必须能「使用」，否则点使用完全没反应。
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return { reply: [cmd, null], pushes: [[90002, [cmd, '角色尚未登录'], 0]], note: '武将画像装备失败：未登录' };
  const p = Array.isArray(payload) ? payload : [payload];
  const heroUid = Number(p[0]) || 0;
  const facadeId = Number(p[1]) || 0;
  let r;
  try { r = world.setHeroDynamicIcon(c.userid, c.serverId || resolveServerId(conn), heroUid, facadeId, action); }
  catch (e) {
    logger.system(`武将画像装备异常：${e.message}`, { level: 'error' });
    return { reply: [cmd, null], pushes: [[90002, [cmd, '画像使用失败，请稍后重试'], 0]], note: '武将画像装备异常：' + e.message };
  }
  if (!r.ok) {
    const tips = { no_hero: '武将不存在', unknown_facade: '画像不存在', wrong_hero: '该画像不属于此武将', not_owned: '尚未拥有该武将画像', need_static: '需先拥有对应静态画像', last_rotate: '每名武将至少使用一款画像', dynamic_disabled: '动态皮肤已关闭，暂不支持这款画像' };
    const tip = tips[r.error] || '画像使用失败';
    return { reply: [cmd, null], pushes: [[90002, [cmd, tip], 0]], note: `武将画像装备被拒：${r.error}（hero ${heroUid}, facade ${facadeId}）` };
  }
  if (!r.changed) {
    return { reply: [cmd, []], note: `武将画像无变化：hero ${heroUid} dynamic_icon=${r.facadeId}（不推送）` };
  }
  const ops = [];
  if (r.heroChanged !== false) {
    const row = schema99991.heroRow(c, r.hero);
    if (row) ops.push(schema99991.updateRow('Tb_hero', row));
  }
  if (r.cardRow) {
    const typed = _typedFacadeCard(r.cardRow);
    if (typed) {
      if (r.cardNew) ops.push([1, 'Tb_user_facade_card', typed]);
      else ops.push(schema99991.updateRow('Tb_user_facade_card', typed));
    }
  }
  return {
    reply: [cmd, []], pushFirst: true,
    pushes: ops.length ? [[90005, ops, '武将画像更新']] : [],
    note: `武将画像${action === 'rotate_remove' ? '移出轮换' : (action === 'rotate_add' ? '加入轮换' : '装备')}：hero ${heroUid} dynamic_icon=${r.facadeId}`,
  };
}

function handleBuyHeroFacade(conn, payload) {
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return { reply: [90002, [936, '角色尚未登录']] };
  const p = Array.isArray(payload) ? payload : [payload];
  const facadeId = Number(p[0]) || 0;
  let r;
  try { r = world.buyHeroFacade(c.userid, c.serverId || resolveServerId(conn), facadeId); }
  catch (e) {
    logger.system(`武将画像购买异常：${e.message}`, { level: 'error' });
    return { reply: [936, null], pushes: [[90002, [936, '购买失败，请稍后重试'], 0]], note: '武将画像购买异常：' + e.message };
  }
  if (!r.ok) {
    const tips = {
      dynamic_disabled: '动态皮肤功能已关闭',
      unknown_facade: '该画像不存在或暂不可购买',
      not_for_sale: '该画像当前不在售',
      already_owned: '已拥有该武将画像',
      not_enough: `${r.label || '货币'}不足（需要${r.need || 0}，当前${r.have || 0}）`,
      jiangling_not_enough: `将令不足（需要${r.need || 0}，当前${r.have || 0}）`,
    };
    const tip = tips[r.error] || '购买失败';
    return { reply: [936, null], pushes: [[90002, [936, tip], 0]], note: `武将画像购买被拒：${r.error}（facade ${facadeId}）` };
  }
  const ops = [];
  for (const row of (r.rows || [r.row])) {
    const typed = _typedFacadeCard(row);
    // 重试购买时客户端可能尚未收到这条记录，重新下发完整行。
    if (typed) ops.push([1, 'Tb_user_facade_card', typed]);
  }
  ops.push(schema99991.updateRow('Tb_user', world.userRow(c)));
  if (require('./appearance-skin').isDynamicSkinEnabled(facadeId)) {
    const ex = schema99991.stuffExRow(c);
    if (ex) ops.push(schema99991.updateRow('Tb_user_stuff_ex', ex));
  }
  const bal = r.balance != null ? r.balance : r.jiangling;
  const extra = (r.rows && r.rows.length > 1) ? `（含绑定画像 ${r.rows.length - 1} 个）` : '';
  return {
    reply: [936, facadeId], pushFirst: true,
    pushes: [[90005, ops, '购买武将画像']],
    note: `购买武将画像「${r.name}」：-${r.cost} ${r.label || '货币'}（余 ${bal}），facade ${facadeId}${extra}`,
  };
}

function handleHeroActiveFacade(conn, payload) {
  // 2520 HERO_ACTIVE_FACADE：库藏外观（要塞外观/连胜播报等）点击「使用/取消使用」
  // 入参 [外观卡 heroid_u, state]，实测 state=2 表示使用，0 表示取消
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  const p = Array.isArray(payload) ? payload : [payload];
  const heroUid = Number(p[0]) || 0;
  const stateArg = p.length > 1 ? p[1] : 0;
  const wantUsing = stateArg === true || Number(stateArg) === 2 || Number(stateArg) === 1;
  const stateCode = (v) => (v ? 2 : 0); // 客户端 _onFacadeActiveResponse 只认整数 2(使用中)/0(未使用)
  if (!c) {
    return { reply: [2520, [heroUid, 0]], note: '外观切换失败：角色尚未登录' };
  }
  let r;
  try {
    r = require('./appearance-skin').activateCard(c, heroUid, wantUsing);
  } catch (e) {
    logger.system(`外观切换异常：${e.message}`, { level: 'error' });
    return { reply: [2520, [heroUid, stateCode(!wantUsing)]], note: '外观切换异常：' + e.message };
  }
  if (!r || !r.ok) {
    const needsArmy = r && r.note === '请在待命部队中绑定';
    if (needsArmy) logger.system('行军外观使用需选择待命部队', { level:'info', connId:conn.id });
    return {
      reply: [2520, [heroUid, stateCode(r && r.state)]],
      ...(needsArmy ? { pushes:[[90002,[2520,r.note],0]] } : {}),
      note: `外观切换被拒：${r ? r.note : '未知错误'}（heroUid=${heroUid}，state=${JSON.stringify(stateArg)}）`,
    };
  }
  const pushes = (r.frames || []).map(([cmd, body]) => [cmd, body, 0]);
  return {
    reply: [2520, [heroUid, stateCode(r.state)]],
    pushFirst: true,
    pushes,
    note: r.note || `外观切换：heroUid=${heroUid} state=${JSON.stringify(stateArg)}`,
  };
}

function handleBuildFacadeBuy(conn, payload) {
  const p = Array.isArray(payload) ? payload : [];
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return { reply: [90002, [3946, '角色尚未登录']] };
  const buyType = Number(p[0]) || 0;
  const cf = require('./city-facade');
  let r;
  try { r = cf.purchase(c, buyType, p[1]); } catch (e) {
    logger.system(`城邑外观购买异常：${e.message}`, { level: 'error' });
    return { reply: [3946, null], pushes: [[90002, [3946, '购买失败，请稍后重试'], 0]], note: '城邑外观购买异常：' + e.message };
  }
  if (!r.ok) {
    const tip = ({
      bad_request: '购买参数异常', unknown_item: '外观部件不存在', not_for_sale: '该外观暂不可购买',
      yufu_not_enough: `玉符不足（需要${r.need || 0}，当前${r.have || 0}）`,
    })[r.error] || '购买失败';
    return { reply: [3946, null], pushes: [[90002, [3946, tip], 0]], note: `城邑外观购买被拒：${r.error}（buyType=${buyType}）` };
  }
  const ops = [];
  try {
    for (const row of r.newRows || []) {
      const typed = schema99991.facadeRow(row);
      if (typed) ops.push([1, 'Tb_user_build_facade', typed]);
    }
    ops.push(schema99991.updateRow('Tb_user', world.userRow(c)));
  } catch (e) {
    logger.system(`城邑外观购买推送生成失败：${e.message}`, { level: 'error' });
  }
  const reply = buyType === 1 ? [1, r.replyItems] : [2, r.schemeId];
  return {
    reply: [3946, reply], pushFirst: true,
    pushes: ops.length ? [[90005, ops, '城邑外观购买']] : [],
    note: `城邑外观购买：buyType=${buyType}，消耗 ${r.total} 玉符，新增 ${ (r.newRows || []).length } 个部件（玉符余 ${r.yufuLeft}）`,
  };
}

function handleApplyFacadeScheme(conn, payload) {
  const p = Array.isArray(payload) ? payload : [];
  const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
  if (!c) return { reply: [90002, [7036, '角色尚未登录']] };
  const schemeId = Number(p[1]);
  const cf = require('./city-facade');
  let r;
  try { r = cf.applyScheme(c, schemeId); } catch (e) {
    logger.system(`应用城邑外观方案异常：${e.message}`, { level: 'error' });
    return { reply: [7036, null], pushes: [[90002, [7036, '应用失败，请稍后重试'], 0]], note: '应用方案异常：' + e.message };
  }
  if (!r.ok) {
    const tip = ({ unknown_item: '方案不存在', not_for_sale: '该方案暂不可用', not_owned: '尚未拥有该外观套装的部件，请先购买' })[r.error] || '应用失败';
    return { reply: [7036, null], pushes: [[90002, [7036, tip], 0]], note: `应用方案被拒：${r.error}（scheme ${schemeId}）` };
  }
  const ops = [];
  try {
    for (const row of r.changedRows || []) {
      const typed = schema99991.facadeRow(row);
      if (typed) { ops.push([3, 'Tb_user_build_facade', Number(row.id)]); ops.push([1, 'Tb_user_build_facade', typed]); }
    }
  } catch (e) { logger.system(`应用方案推送生成失败：${e.message}`, { level: 'error' }); }
  const pushes = [];
  if (ops.length) pushes.push([90005, ops, '应用城邑外观方案']);
  try {
    if (c.cityWid) pushes.push([5028, world.sceneChange(c.cityWid, Number(c.userid), 1, { serverId: c.serverId, char: c }), '城邑外观刷新']);
  } catch (_e) { /* 场景刷新失败不阻断应用 */ }
  return { reply: [7036, null], pushFirst: true, pushes, note: `应用城邑外观方案 ${schemeId}（${r.cfg && r.cfg.name}）：${(r.changedRows || []).length} 个部件` };
}

function garrisonBuildReply(conn,p,cmd) {
  const c=world.getCharacter(resolveUid(conn),resolveServerId(conn));
  if(!c)return {reply:[cmd,null],note:'戍城建造失败：未登录'};
  const cs=require('./city-siege'), r=cs.createGarrison(c,p?.[0],p?.[1],p?.[2]);
  if(!r.ok)return {reply:[cmd,null],pushes:[[90002,[cmd,({
    four_owned_land_required:'戍城需要四格本人领地且不能有其他建筑',policy_required:'请先解锁戍城政策',
    build_point:'建筑点数不足',resources:'资源不足',city_fallen:'主城已沦陷',
    unknown_fort:'未知戍城配置',invalid_name:'戍城名称不合法'
  })[r.error]||'当前条件无法建造'],0]],note:'戍城建造失败：'+r.error};
  const ops=[[1,'Tb_user_build',world.buildRow(r.build,c)],
    schema99991.updateRow('Tb_user_res',schema99991.resRow(c)),
    [1,'Tb_user_city',schema99991.fortUserCityRow(c,{wid:r.createdCity})],
    [1,'Tb_build_effect_city',schema99991.subcityEffectRow(c,{wid:r.createdCity})],
    schema99991.updateRow('Tb_user',world.userRow(c))];
  const area=new Set([r.createdCity,...cs.garrisonArea(r.createdCity,p?.[1])]);
  for(const row of world.worldCityRows(c))if(area.has(Number(row[0])))ops.push([1,'Tb_world_city',row]);
  broadcastCityMove({char:c,oldWid:0,wid:r.createdCity});
  return {reply:[cmd,null],pushes:[[90005,ops,0],...buildingProgressPushes(c)],note:'戍城开始建造'};
}

function gameHandlers(conn) {
  // 注意：这个闭包在连接建立时就求值，那时 99991 还没到、conn.sdkuid 可能为空；
  // 不能在闭包外锁死默认号，聊天广播等取身份一律走 resolveUid(conn) 动态解析。
  const sdkuidOf = () => resolveUid(conn) || store.defaultSdkuid;
  // 原服登录初始化时，5091→4968×2→871→2529 是**同一 tick 一起下发**的。
  // 客户端没走完这批就不关 MapLoadingLayer，于是每帧重发 4968。
  // 这里在 4968 第一次被问到时把 871/2529 一并补推（每连接一次），凑齐原服那批。
  let initBatchPushed = false;

  // 官方口径改名：每赛季创建角色 3 天内 1 次，消耗 500 虎符（507/9009 共用）。
  const doRename = (cmd, name) => {
    const userid = resolveUid(conn), serverId = resolveServerId(conn);
    const r = world.renameCharacter(userid, serverId, name);
    if (!r.ok) {
      const tips = {
        rename_window_closed: '创建角色已超过3天，本赛季无法再改名',
        rename_used: '本赛季已使用过改名机会',
        hufu_not_enough: `虎符不足，改名需 500 虎符（当前 ${r.hufu || 0}）`,
        bad_name: '名字需 2-12 个字',
        same_name: '新名字与当前名字相同',
      };
      const msg = tips[r.error] || '改名失败';
      return { reply: [cmd, 0], pushes: [[90002, [cmd, msg], 0]], note: '改名失败：' + msg };
    }
    conn.nickname = r.char.name;
    const u = schema99991.userUnionRows(r.char).Tb_user;
    const res = schema99991.resRow(r.char);
    const pushes = [];
    if (u) pushes.push([90005, [schema99991.updateRow('Tb_user', u)], 0]);
    if (res) pushes.push([90005, [schema99991.updateRow('Tb_user_res', res)], 0]);
    return { reply: [cmd, 1], pushes, note: `改名成功，扣除 ${r.cost} 虎符` };
  };

  return {
    // 寻找地点（客户端 GET_FIELD_NO_OWNER）：按客户端候选列表筛选真实无主/符合条件的地块并回传。
    5196: p => require('./land-find').reply(resolveServerId(conn), p),
    // GUARD_BOOKING：参数为预约开始准备的 Unix 秒时间戳。
    840: p => {
      const c=world.getCharacter(resolveUid(conn),resolveServerId(conn));
      const r=require('./city-siege').bookHoldout(c,Array.isArray(p)?p[0]:0);
      if(!r.ok) {
        const msg={booking_time:'预约时间须在未来28天内',booking_cooldown:'计划时间不可在冷却时间内',
          city_fallen:'沦陷状态下无法坚守',holdout_busy:'当前状态无法预约坚守'}[r.error]||'预约坚守失败';
        return {reply:[840,null],pushes:[[90002,[840,msg],0]],note:'预约坚守失败'};
      }
      return {reply:[840,null],pushFirst:true,
        pushes:[[90005,[schema99991.updateRow('Tb_user_guard',schema99991.holdoutRow(c))],0]],
        note:'预约坚守成功'};
    },
    // GUARD_CANCEL：实机确认请求 842，参数为空，仅准备期允许取消。
    842: () => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const r = require('./city-siege').cancelHoldout(c);
      if (!r.ok) return { reply: [842, null],
        pushes: [[90002, [842, '当前状态无法取消坚守'], 0]], note: '取消坚守失败' };
      return { reply: [842, null], pushFirst: true,
        pushes: [[90005, [schema99991.updateRow('Tb_user_guard', schema99991.holdoutRow(c))], 0]],
        note: '取消坚守准备' };
    },
    // GUARD_PREPARE：实机确认请求 841，参数为空。状态由 90005 表更新驱动。
    841: () => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const r = require('./city-siege').startHoldout(c);
      if (!r.ok) {
        const msg = { holdout_busy: '当前坚守状态无法开启', city_fallen: '沦陷状态下无法坚守' }[r.error] || '开启坚守失败';
        return { reply: [841, null], pushes: [[90002, [841, msg], 0]], note: '开启坚守失败' };
      }
      return { reply: [841, null], pushFirst: true,
        pushes: [[90005, [schema99991.updateRow('Tb_user_guard', schema99991.holdoutRow(c))], 0]],
        note: '开启坚守，进入准备期' };
    },
    305: p => handleBuyCurrency(conn, 305, p),
    306: p => handleBuyCurrency(conn, 306, p),
    674: p => handleHeroFacadeEquip(conn, 674, p, 'use'),
    1671: p => handleHeroFacadeEquip(conn, 1671, p, 'rotate_add'),
    1672: p => handleHeroFacadeEquip(conn, 1672, p, 'rotate_remove'),
    936: p => handleBuyHeroFacade(conn, p),
    2520: p => handleHeroActiveFacade(conn, p),
    // 实机 6264：外层为绑定操作列表，每项为 [外观实例, 操作, 城邑, 部队序号]。
    6264: p => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const r = require('./march-appearance').bindBatch(c, p);
      logger.system('行军外观绑定 cmd=6264 result=' + (r.ok ? 'ok' : r.error), { level:'info', connId:conn.id });
      if (!r.ok) return { reply:[90002,[6264,r.error]], note:'行军外观绑定失败' };
      return { reply:[6264,r.reply], pushFirst:true, pushes:r.pushes, note:'行军外观绑定成功' };
    },
    3946: p => handleBuildFacadeBuy(conn, p),
    7036: p => handleApplyFacadeScheme(conn, p),
    600: p => handleEconomy(conn, 600, p),
    750: p => handleEconomy(conn, 750, p),
    751: p => handleEconomy(conn, 751, p),
    752: p => handleEconomy(conn, 752, p),
    930: p => handleEconomy(conn, 930, p),
    931: p => handleEconomy(conn, 931, p),
    /* 心跳 */
    90006: (p) => ({ reply: [90006, [18000]] }),

    /* ---------- client telemetry / low-state commands ----------
     * These commands are frequent but do not change gameplay state. Giving
     * them explicit handlers prevents the generic empty `[]` fallback, which
     * can be mistaken for a missing UI model or keep retry loops alive.
     */
    24: () => ({ reply: [24, null], note: 'FPS 日志已接收' }),
    875: () => ({ reply: [875, []], note: '关闭 UI 埋点已接收' }),
    888: () => ({ reply: [888, true], note: '音乐开关埋点已接收' }),
    191: () => ({ reply: [191, true], note: '客户端安全信息已接收' }),
    5091: (p) => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const record = Array.isArray(p) ? p[0] : p;
      if (c && typeof record === 'string' && record.length <= 131072) {
        // Each native help-guide entry is id + six state values.
        const entries = record.split(';').filter(Boolean);
        if (entries.every(entry => /^\d+(?:,-?\d+){6}$/.test(entry))) {
          if (c.helpGuideRecord === record) return { reply: [5091, 200], note: '引导记录无变化' };
          c.helpGuideRecord = record;
          world.saveCharsSoon(1000);
          const row = schema99991.stuffOneRow(c);
          return { reply: [5091, 200], pushes: row ? [[90005, [schema99991.updateRow('Tb_user_stuff_one', row)], 0]] : [], note: '操作引导记录已持久化' };
        }
      }
      return { reply: [5091, 200], note: '引导记录无有效变更' };
    },
    2311: () => ({ reply: [2311, true], note: '渠道认证状态已接收' }),
    3928: () => ({ reply: [3928, ['', 'http://127.0.0.1:9/file-picker-disabled']], note: '文件选择器未启用' }),

    /* ---------- empty-state queries ---------- */
    // 510 赛季历程：按官方 91 字段结构回当前玩家数据，不走原服样本兜底。
    510: p => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const c = world.getCharacter(uid, sid);
      if (!c) return { reply: [510, null], note: '赛季历程：角色不存在' };
      const row = require('./season-course').build({ request: p, userid: uid, char: c, landCount: world.landTotal(uid, sid) });
      return { reply: [510, row], note: '赛季历程' };
    },
    // 724 战场叫阵频道历史：结构为 [chat_id, vo] 列表，当前无历史消息。
    724: () => ({ reply: [724, []], note: '战场叫阵历史为空' }),
    // 725 战场聊天区域：按当前战役返回参战同盟列表，供战场叫阵输入与同盟信息使用。
    725: p => {
      const sid = resolveServerId(conn);
      const blockId = Number(Array.isArray(p) ? p[0] : 0) || 0;
      let payload;
      try { payload = require('./fight-area').unionReply(sid, blockId); }
      catch (_e) { payload = blockId ? [blockId, []] : [0, [], [], {}]; }
      return { reply: [725, payload], note: blockId ? '战场参战同盟 ' + blockId : '战场参战同盟总览' };
    },
    // 3811 WORLDEVENT_GET_WAR_EVENT_BY_BLOCKID：主界面进入战役区块后点击「战役」按钮，
    // 客户端只带 blockID 请求该区块的战役事件；必须回事件对象，否则窗口不打开（表现为点击无反应）。
    3811: p => {
      const sid = resolveServerId(conn);
      const blockId = Number(Array.isArray(p) ? p[0] : p) || 0;
      let event = null;
      try { event = require('./fight-area').eventByBlock(sid, blockId); } catch (_e) { event = null; }
      return {
        reply: [3811, event],
        note: event ? `按区块查战役事件 ${blockId} → ${event.event_id}` : `按区块查战役事件 ${blockId} 无`,
      };
    },
    // 5207 战役战况/连胜纪录：返回该战役区块内连胜 >=2 的玩家战报行（JSON 字符串数组）。
    5207: p => {
      const sid = resolveServerId(conn);
      const eventId = Number(Array.isArray(p) ? p[0] : p) || 0;
      let records = [];
      try { records = require('./fight-area').winRecords(sid, eventId); }
      catch (e) { logger.system('战役战况生成失败：' + e.message, { level: 'error' }); }
      return { reply: [5207, records], note: records.length ? '战役战况战绩 ' + records.length + ' 条' : '战役战况战绩为空' };
    },
    // 6351/6326 同盟外交全量：先推空关系通知再回 None，顺序对齐官方。
    6351: () => ({ reply: [6351, null], pushFirst: true, pushes: [[6326, [[[], []], [[], []]], 0]], note: '同盟外交关系为空' }),
    714: () => ({ reply: [714, allianceChat.blacklistGet(resolveUid(conn), resolveServerId(conn))], note: '黑名单' }),
    727: () => ({ reply: [727, []], note: '诏贤消息为空' }),
    2529: () => ({ reply: [2529, [0, 0, []]], note: '直播关注列表为空' }),
    /* ---------- 檄文（天下大势→檄文）：官方 DENUNCIATION_* 3786-3794 ---------- */
    3786: p => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const den = require('./denunciation');
      const r = den.send(uid, sid, p);
      if (!r.ok) {
        return { pushFirst: true, pushes: [[90002, [3786, r.msg || '发布檄文失败'], 0]], note: '发布檄文失败：' + r.error };
      }
      const c = world.getCharacter(uid, sid);
      const ops = [];
      try { if (c) ops.push(schema99991.updateRow('Tb_user', world.userRow(c))); } catch (e) { /* 忽略单行同步失败 */ }
      const list = den.listPayload(sid);
      const item = r.item;
      const notice = [5, item.unionType === 2 ? '国家' : '同盟', item.unionName || '同盟', '发布', '檄文', item.title || '', 0];
      for (const { conn: peer, send: peerSend } of LIVE.values()) {
        if (peer === conn || peer.kind !== 'game') continue;
        if (Number(resolveServerId(peer)) !== Number(sid)) continue;
        try { peerSend(3787, list, '檄文列表同步'); peerSend(2200, notice, '檄文播报'); } catch (_) {}
      }
      const pushes = [[2200, notice, 0], [3787, list, 250]];
      if (ops.length) pushes.unshift([90005, ops, 0]);
      return { reply: [3786, [Number(item.id)]], pushFirst: true, pushes, note: r.note };
    },
    3787: () => {
      const den = require('./denunciation');
      return { reply: [3787, den.listPayload(resolveServerId(conn))], note: '檄文列表' };
    },
    3788: p => {
      const den = require('./denunciation');
      const raw = Array.isArray(p) ? p : [p];
      const flat = [];
      for (const v of raw) if (Array.isArray(v)) flat.push(...v); else flat.push(v);
      let id = 0;
      for (const v of flat) { const n = Number(v); if (Number.isInteger(n) && n > 0) { id = n; break; } }
      const d = den.detailOf(resolveUid(conn), resolveServerId(conn), id);
      if (!d) return { reply: [3788, [0, '', 1, 0, 0, '', 0, 0, 0, '', 0, '', '1,1,1', 0, 0, 1, 0, 0, 0, '']], note: '檄文不存在，返回空详情' };
      return { reply: [3788, d], note: `檄文详情 ${id}` };
    },
    3789: p => {
      const den = require('./denunciation');
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const r = den.addComment(uid, sid, p);
      if (!r.ok) return { pushFirst: true, pushes: [[90002, [3789, r.msg || '评论失败'], 0]], note: '檄文评论失败：' + r.error };
      const c = world.getCharacter(uid, sid);
      const pushes = [];
      try { if (c) pushes.push([90005, [schema99991.updateRow('Tb_user', world.userRow(c))], '评论扣虎符同步']); } catch (_) {}
      return { reply: [3789, r.payload], pushFirst: true, pushes, note: r.note };
    },
    3790: p => {
      const den = require('./denunciation');
      const r = den.getComments(resolveUid(conn), resolveServerId(conn), p);
      if (!r.ok) return { reply: [3790, [0, 0, []]], note: '檄文评论列表失败：' + r.error };
      return { reply: [3790, r.payload], note: `檄文评论 ${r.payload[2].length} 条` };
    },
    3791: p => {
      const den = require('./denunciation');
      const flat = []; for (const v of (Array.isArray(p) ? p : [p])) { if (Array.isArray(v)) flat.push(...v); else flat.push(v); }
      let id = 0; for (const v of flat) { const n = Number(v); if (Number.isInteger(n) && n > 0) { id = n; break; } }
      const r = den.like(resolveUid(conn), resolveServerId(conn), id, true, false);
      if (!r.ok) return { pushFirst: true, pushes: [[90002, [3791, '点赞失败'], 0]], note: '点赞檄文失败：' + r.error };
      return { reply: [3791, r.count], note: `檄文 ${id} 点赞，共 ${r.count}` };
    },
    3792: p => {
      const den = require('./denunciation');
      const flat = []; for (const v of (Array.isArray(p) ? p : [p])) { if (Array.isArray(v)) flat.push(...v); else flat.push(v); }
      let id = 0; for (const v of flat) { const n = Number(v); if (Number.isInteger(n) && n > 0) { id = n; break; } }
      const r = den.like(resolveUid(conn), resolveServerId(conn), id, false, false);
      if (!r.ok) return { reply: [3792, 0], note: '取消赞檄文失败：' + r.error };
      return { reply: [3792, r.count], note: `取消赞檄文 ${id}，共 ${r.count}` };
    },
    3793: p => {
      const den = require('./denunciation');
      const flat = []; for (const v of (Array.isArray(p) ? p : [p])) { if (Array.isArray(v)) flat.push(...v); else flat.push(v); }
      let id = 0; for (const v of flat) { const n = Number(v); if (Number.isInteger(n) && n > 0) { id = n; break; } }
      const r = den.like(resolveUid(conn), resolveServerId(conn), id, true, true);
      if (!r.ok) return { pushFirst: true, pushes: [[90002, [3793, '评论点赞失败'], 0]], note: '评论点赞失败：' + r.error };
      return { reply: [3793, r.count], note: `评论 ${id} 点赞，共 ${r.count}` };
    },
    3794: p => {
      const den = require('./denunciation');
      const flat = []; for (const v of (Array.isArray(p) ? p : [p])) { if (Array.isArray(v)) flat.push(...v); else flat.push(v); }
      let id = 0; for (const v of flat) { const n = Number(v); if (Number.isInteger(n) && n > 0) { id = n; break; } }
      const r = den.like(resolveUid(conn), resolveServerId(conn), id, false, true);
      if (!r.ok) return { reply: [3794, 0], note: '取消评论点赞失败：' + r.error };
      return { reply: [3794, r.count], note: `取消评论 ${id} 点赞，共 ${r.count}` };
    },
    4966: () => ({ reply: [4966, []], note: '日报日志已接收' }),
    6037: () => ({ reply: [6037, []], note: '暂无首占状态消息' }),
    6053: () => ({ reply: [6053, {}], note: '同盟计划聊天历史为空' }),
    6219: () => {
      const uid=resolveUid(conn), sid=resolveServerId(conn);
      const c=uid?world.getCharacter(uid,sid):null;
      return {reply:[6219,world.reinforceStayCache(c)],note:'驻守检查'};
    },
    6375: () => ({ reply: [6375, []], note: '暂无推荐战法列表' }),
    1677: () => ({ reply: [1677, []], note: '部队外观保持默认' }),
    5210: (p) => ({
      reply: [5210, [Number(p && p[0]) || 0]],
      note: '武将推荐回显当前武将',
    }),
    6375: () => ({ reply: [6375, []], note: '暂无推荐战法列表' }),
    1677: () => ({ reply: [1677, []], note: '部队外观保持默认' }),
    5210: (p) => ({
      reply: [5210, [Number(p && p[0]) || 0]],
      note: '武将推荐回显当前武将',
    }),

    /* ---------- fire-and-forget commands observed with no reply ---------- */
    171: () => ({ note: '切换角色查询已接收，当前服务端单角色返回空列表' }),
    748: () => ({ note: '好友增量数据已接收' }),
    1243: () => ({ reply: [1243, null], note: '武将红点已读' }),
    3903: () => ({ note: '家族推荐查询已接收，暂无推荐' }),
    4130: () => ({ note: '家族推荐数据查询已接收，暂无推荐' }),
    4150: () => ({ note: '分包下载奖励查询已接收' }),
    4979: (p) => {
      const r = allianceChat.privateHistory(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [4979, r.ok ? [r.roleName, r.rows.map(row => [row[0], row.slice(1)])] : []], note: r.ok ? `私聊 ${r.rows.length} 条` : '私聊读取失败' };
    },
    4980: (p) => {
      const r = allianceChat.privateSend(resolveUid(conn), resolveServerId(conn), p);
      if (!r.ok) return { reply: [4980, 0], note: '私聊发送失败：' + r.error };
      deliverPrivate(r);
      return { reply: [4980, [0, [r.targetUid, 0, `${r.message.toName}#${r.targetUid}`]]], note: `私聊 → ${r.targetUid}` };
    },
    5048: (p) => {
      const r = allianceChat.privateRead(resolveUid(conn), resolveServerId(conn), p);
      const pushes = r.ok && r.changed.length ? [[90005, r.changed.map(m =>
        schema99991.updateRow('Tb_player_chat_receive', allianceChat.privateIndexRow(m, true))), 0]] : [];
      return { reply: [5048, r.ok ? 1 : 0], pushes, note: r.ok ? '私聊已读' : '已读失败' };
    },
    212: (p) => {
      const data = allianceChat.friendUserData(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [212, data], note: data[0] ? `私聊玩家资料 ${data[1][2]}` : '私聊玩家资料不存在' };
    },
    5069: () => ({ note: '引导提示日志已接收' }),
    6377: () => ({ note: '推荐部队应用次数查询已接收' }),
    7041: () => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const unread = c ? (world.listBattles(c.userid, 500, c.serverId) || [])
        .filter(b => Number(b.read) !== 1 || Number(b.red_dot_read) !== 1) : [];
      const n = c ? world.markBattlesRead(c.userid, c.serverId) : 0;
      const ops = [];
      // 只推本次从未读变已读的行；已读后不再重发整批 op=2。
      if (c) {
        const colCache = {};
        for (const b of unread) {
          const table = b.defenderView ? 'Tb_battle_report_defend' : 'Tb_battle_report_attack';
          if (!colCache[table]) colCache[table] = schema99991.tableColumns(table);
          const cols = colCache[table];
          const readIdx = cols.indexOf('read');
          const rdIdx = cols.indexOf('red_dot_read');
          if (readIdx < 0 || rdIdx < 0) continue;
          const change = [0, Number(b.id), readIdx, 1, rdIdx, 1];
          const evIdx = cols.indexOf('event_id');
          if (evIdx >= 0) change.push(evIdx, 0);
          ops.push([2, table, change]);
        }
      }
      return { reply: [7041, null], pushFirst: true, pushes: ops.length ? [[90005, ops, '战报红点已读同步']] : [],
        note: `战报红点全部已读（${n} 条）` };
    },
    /* 91 SET_BATTLE_REPORT_ALL_READ [类型, ?]：官方「战报全部已读」。
       原服样本 send=[1,0] recv=null；不分攻击/防守，全部置 read=1 / red_dot_read=1。 */
    91: () => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const unread = c ? (world.listBattles(c.userid, 500, c.serverId) || [])
        .filter(b => Number(b.read) !== 1 || Number(b.red_dot_read) !== 1) : [];
      const n = c ? world.markBattlesRead(c.userid, c.serverId) : 0;
      const ops = [];
      // 只推本次从未读变已读的行；已读后不再重发整批 op=2。
      if (c) {
        const colCache = {};
        for (const b of unread) {
          const table = b.defenderView ? 'Tb_battle_report_defend' : 'Tb_battle_report_attack';
          if (!colCache[table]) colCache[table] = schema99991.tableColumns(table);
          const cols = colCache[table];
          const readIdx = cols.indexOf('read');
          const rdIdx = cols.indexOf('red_dot_read');
          if (readIdx < 0 || rdIdx < 0) continue;
          const change = [0, Number(b.id), readIdx, 1, rdIdx, 1];
          const evIdx = cols.indexOf('event_id');
          if (evIdx >= 0) change.push(evIdx, 0);
          ops.push([2, table, change]);
        }
      }
      return { reply: [91, null], pushFirst: true, pushes: ops.length ? [[90005, ops, '战报已读同步']] : [],
        note: `战报全部已读（${n} 条）` };
    },
    7046: () => ({ reply: [7046, null], note: '前置解锁动画状态已接收' }),

    /* 对时：25读取秒时间戳，不能用空数组应答。 */
    25: () => ({ reply: [25, [Math.floor(Date.now() / 1000)]] }),
    694: () => ({ reply: [694, [Date.now()]] }),

    /* ★ 打地 / 出征 */
    /* ★ 任务领奖：400 [任务id] → 下一个任务 id，真发资源 */
    /* ★ 任务领奖：以前不看任务状态直接发 2000×4 资源（等于无限刷）。
       现在必须 data/tasks.json 有配置 + char.tasks[id].state=2 且未领，否则一律拒绝、不发货。
       原服回包是「新解锁的任务 id」（实抓 103 个样本：101972 → 230010102）。 */
    400: (p) => {
      const taskId = Number(p[0]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [400, taskId], note: '任务领奖失败：未登录' };
      const r = world.awardTask(userid, serverId, taskId);
      if (!r.ok) {
        return { reply: [400, world.taskCfg().native ? 0 : taskId], note: `任务 ${taskId} 领奖被拒：${r.error}（未发货）` };
      }
      const ar = applyRewards(userid, serverId, r.items);
      if (world.taskCfg().native && r.char) {
        // 领奖回执的 r.pushes 已经带全了变化后的 Tb_task 行（含新解锁的下一章任务，op=1 插入）。
        // 立刻把快照对齐，避免本帧末尾的自动 taskProgressPushes 把同一批新行又按「旧快照里没有」再插一遍
        // → 同一条合并后的 90005 里出现两条 op=1（客户端按主键插两次会出错/重复）。
        try { rememberTaskRows(r.char, world.taskRows(r.char).rows); } catch (_) {}
      }
      if (r.nativeRewards) {
        const updates = [world.userRow(r.char), schema99991.resRow(r.char), schema99991.stuffExRow(r.char)]
          .filter(Boolean).map((row, i) => schema99991.updateRow(['Tb_user','Tb_user_res','Tb_user_stuff_ex'][i], row));
        if (updates.length) ar.pushes.push([90005,updates,0]);
      }
      if (Array.isArray(r.skillRewards) && r.skillRewards.length) {
        // 任务直接赠送的战法：推 90005 Tb_user_skill 增量行（与拆解/登录快照字段一致），玩家不重新登录也能在战法库看到并学习。
        const lib = world.skillLibrary(r.char);
        const columns = schema99991.tableColumns('Tb_user_skill');
        const ops = [];
        for (const s of r.skillRewards) {
          const sidU = world.researchedSkillUid(s.skillId);
          const entry = lib.get(s.skillId) || {};
          if (s.existed) {
            ops.push([2, 'Tb_user_skill', [0, sidU,
              columns.indexOf('researched_num'), Number(entry.num) || s.num || 1,
              columns.indexOf('research_progress'), Number(entry.progress) || s.progress || 100]]);
          } else {
            const values = { skill_id_u: sidU, skill_id: s.skillId, userid, learned_hero: entry.learnedHero || '',
              learned_num: entry.learnedNum || 0, researched_num: entry.num || s.num || 1,
              research_progress: entry.progress || s.progress || 100, skill_type: 1, skill_state: 1 };
            ops.push([1, 'Tb_user_skill', columns.map(k => Object.prototype.hasOwnProperty.call(values, k) ? values[k] : 0)]);
          }
        }
        if (ops.length) ar.pushes.push([90005, ops, 0]);
      }
      if (Array.isArray(r.heroRewards) && r.heroRewards.length) {
        // 任务直接赠送的武将卡：推 Tb_hero + Tb_hero_temp 新增行（与抽卡一致），武将列表实时可见。
        try {
          const allH = r.char && Array.isArray(r.char.heroes) ? r.char.heroes : [];
          const newHeroes = r.heroRewards.map((x) => allH.find((h) => Number(h.id) === Number(x.id))).filter(Boolean);
          const heroTables = schema99991.heroRowsWithTemp(r.char, newHeroes);
          const heroMap = new Map((heroTables.heroRows || []).map((row) => [Number(row[0]), row]));
          const tempMap = new Map((heroTables.heroTempRows || []).map((row) => [Number(row[0]), row]));
          const ops = [];
          for (const h of newHeroes) {
            const hr = heroMap.get(Number(h.id));
            if (hr) ops.push([1, 'Tb_hero', hr]);
            const ht = tempMap.get(Number(h.id));
            if (ht) ops.push([1, 'Tb_hero_temp', ht]);
          }
          if (ops.length) ar.pushes.push([90005, ops, 0]);
        } catch (e) {
          logger.system(`任务赠送武将 90005 组装失败：${e.message}`, { level: 'error' });
        }
      }
      // 原服 400：send (task_id_u) → recv task_id（不是下一个任务 id）
      return {
        reply: [400, r.taskId || taskId],
        pushFirst: true,
        pushes: ar.pushes.concat(r.pushes ? [[90005, r.pushes, 0]] : []),
        note: `任务 ${taskId} 领奖：${ar.got.join('、') || '无奖励配置'}${r.skillRewards && r.skillRewards.length ? '，战法 ' + r.skillRewards.map((s) => world.skillName(s.skillId)).join('、') : ''}${r.nextTaskId ? `，解锁 ${r.nextTaskId}` : ''}`,
      };
    },

    /* 5070 日报详情：保留分类/战报 ID，只清洗展示字符串并回填请求日期 */
    5070: (p) => {
      const timestamp = Number(p && p[0]) || Math.floor(Date.now() / 1000);
      const payload = dailyReport.detail(timestamp);
      return {
        reply: [5070, payload],
        note: `日报详情 ${timestamp}：${Array.isArray(payload[0]) ? payload[0].length : 0} 条`,
      };
    },

    /* ★ 战法转化：74 [[heroUid, ...], costType] → 同左（原服回执即请求体）
       实际效果：删武将卡 + 加战法经验（Tb_user_res.skill_value_cur），全部走 90005 落地。
       没有这条处理时客户端点「转化」只会拿到空应答，经验永远是 0。 */
    74: (p) => {
      const uids = Array.isArray(p[0]) ? p[0] : (Array.isArray(p) ? p : []);
      const costType = Number(p[1]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const r = world.transformHeroes(userid, serverId, uids);
      const pushes = [];
      if (r.ok) {
        // 先删卡再刷资源：客户端先移除卡，再按新经验值刷新战法页
        for (const x of r.removed) pushes.push([90005, [[3, 'Tb_hero', x.uid]], 0]);
        try {
          const row = schema99991.resRow(r.char);
          if (row) pushes.push([90005, [schema99991.updateRow('Tb_user_res', row)], 0]);
        } catch (e) {
          logger.system(`战法转化资源推送失败：${e.message}`, { level: 'error' });
        }
      }
      // ★ 原服 74 回执逐卡 6 列：[武将uid, 0, 经验, 暴击标记, 暴击加成, 0]，
      //   不是「同左」[[uids],costType]。客户端按逐卡解析，回执结构错了就会
      //   表现为「点了转化没反应 / 经验没加」。
      //   硬证据：8.3.8 日志 13:17:01 RECV 74
      //   [[210861,0,48,0,0,0],[210658,0,96,1,48,0],...]（含 4★/5★，统一 48）
      const replyRows = r.ok
        ? r.removed.map((x) => [x.uid, 0, x.gain, 0, 0, 0])
        : [];
      return {
        reply: [74, replyRows],
        pushes,
        note: r.ok
          ? `战法转化 ${r.removed.length} 张：${r.removed.map((x) => `${x.heroId}(${x.star}星+${x.gain})`).join(', ')} 共+${r.exp}，余${r.skill}`
          : `战法转化失败：${r.error}（uid ${uids.slice(0, 6).join(',')}）`,
      };
    },

    /* ============ 战法：学习 71 / 强化 70 / 遗忘 72 / 觉醒 73 ============
     * 原服实抓：71 [heroUid, skillId, slot] → Tb_hero 列22='id,level;' + Tb_user_res 列91
     *           70 [heroUid, skillId]      → 列22 该战法+1，扣战法经验
     *           72 [heroUid, skillId]      → 移除战法
     *           73 [heroUid,[skillId,...]] → 列24 awake_state=1
     * 四者 recv 都是 null，全部靠 90005 落地。
     */
    98: (p) => {
      // 98 SKILL_TRANSFER/REPLACE：原服实抓 [目标武将, 战法, 槽位, 来源武将, 0]。
      // 客户端的「更换」按钮走这里，而不是 71；之前无 handler 所以点了没反应。
      const uid = resolveUid(conn), serverId = resolveServerId(conn);
      const heroUid = Number(p[0]) || 0;
      const skillId = Number(p[1]) || 0;
      const slot = Number(p[2]) || 0;
      const sourceHeroUid = Number(p[3]) || 0;
      if (!heroUid || !skillId || !world.skillName(skillId)) {
        return { reply: [98, null], note: '98 非战法更换请求，忽略' };
      }
      const r = world.transferSkill(uid, serverId, heroUid, skillId, slot, sourceHeroUid);
      if (!r.ok) {
        const message = ({
          already_learned: '该武将已学会此战法',
          skill_not_unlocked: '尚未获得该战法',
          slots_full: '战法槽位已满',
          slot_locked: '请先觉醒武将',
          third_hero_level_too_low: '武将达到20级后可开启第三战法',
          third_main_skill_level_too_low: '主战法达到10级后可开启第三战法',
          innate_skill_locked: '主战法不能更换',
          skill_limit_reached: '该战法学习次数不足，请选择转出武将',
          not_enough_exp: '战法经验不足',
          skill_not_learned: '来源武将未装备可转移的该战法',
        })[r.error] || '更换战法失败';
        return { reply: [98, null], pushes: [[90002, [98, message], 0]], note: '更换战法失败：' + r.error };
      }
      return {
        reply: [98, null], pushFirst: true, pushes: skillPushes(r),
        note: '98 更换战法 ' + world.skillName(skillId) + '(' + skillId + ') -> 武将 ' + heroUid + ' 槽' + r.slot + '，来源 ' + (sourceHeroUid || '-') + '，替换 ' + (r.replaced || 0),
      };
    },
    71: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const heroUid = Number(p[0]) || 0;
      const skillId = Number(p[1]) || 0;
      const slot = Number(p[2]) || 0;
      const r = world.learnSkill(uid, serverId, heroUid, skillId, slot);
      if (!r.ok) {
        const message = ({ skill_not_unlocked: '尚未获得该战法（拆解同名武将后即可学习）', slots_full: '战法槽位已满',
          slot_locked: '请先觉醒武将',
          third_hero_level_too_low: '武将达到20级后可开启第三战法',
          third_main_skill_level_too_low: '主战法达到10级后可开启第三战法', already_learned: '该武将已学会此战法',
          innate_skill_locked: '主战法不能更换',
          skill_limit_reached: '该战法学习次数不足，请选择转出武将',
          not_enough_exp: '战法经验不足' })[r.error] || '学习战法失败';
        return { reply: [71, null], pushes: [[90002, [71, message], 0]], note: '学习战法失败：' + r.error };
      }
      return {
        reply: [71, null],
        pushFirst: true,
        pushes: skillPushes(r),
        note: r.ok
          ? `学习战法 ${world.skillName(skillId)}(${skillId}) 到武将 ${heroUid} 槽${r.slot}，扣经验${r.cost}，余${r.skillExp}：${r.skillString}`
          : `学习战法失败：${r.error}（hero ${heroUid} skill ${skillId}）`,
      };
    },
    70: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const heroUid = Number(p[0]) || 0;
      const skillId = Number(p[1]) || 0;
      const r = world.reinforceSkill(uid, serverId, heroUid, skillId);
      if (!r.ok) {
        const message = ({
          max_level: `战法等级已达研习上限（Lv${r.maxLevel || 1}，研习进度 ${r.research || 0}%），继续研习可提升上限`,
          not_enough_exp: '战法经验不足',
          skill_not_learned: '该武将未学习此战法',
        })[r.error] || '强化战法失败';
        return { reply: [70, null], pushes: [[90002, [70, message], 0]], note: '强化战法失败：' + r.error };
      }
      return {
        reply: [70, null],
        pushes: skillPushes(r),
        note: r.ok
          ? `强化战法 ${world.skillName(skillId)} → Lv${r.level}，扣经验${r.cost}，余${r.skillExp}：${r.skillString}`
          : `强化战法失败：${r.error}（hero ${heroUid} skill ${skillId}）`,
      };
    },
    72: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const heroUid = Number(p[0]) || 0;
      const skillId = Number(p[1]) || 0;
      const r = world.forgetSkill(uid, serverId, heroUid, skillId);
      return {
        reply: [72, null],
        pushFirst: true,
        pushes: skillPushes(r),
        note: r.ok
          ? `遗忘战法 ${world.skillName(skillId)}，退经验${r.refund}，余${r.skillExp}：${r.skillString || '(空)'}`
          : `遗忘战法失败：${r.error}（hero ${heroUid} skill ${skillId}）`,
      };
    },
    73: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const heroUid = Number(p[0]) || 0;
      // 原服报文 [73,[heroUid,[素材卡uid,...]]]：第二参数是素材武将卡 uid，不是战法 id。
      const materialUids = Array.isArray(p[1]) ? p[1] : (p.slice(1) || []);
      const r = world.awakeSkill(uid, serverId, heroUid, materialUids);
      const pushes = skillPushes(r);
      if (!r.ok) {
        const message = ({
          already_awake:'武将已完成材料觉醒',
          hero_level_too_low:'武将等级不足，需达到20级',
          skill_level_too_low:'主战法等级不足，需达到10级',
          not_enough_material:'请选择足够的同星级觉醒材料',
          material_star_mismatch:'觉醒材料星级不符',
          material_in_army:'请先移除已上阵的材料武将',
          material_is_target:'不能使用目标武将作为材料',
          material_not_found:'觉醒材料不存在'
        })[r.error] || '觉醒失败，请检查材料';
        pushes.push([90002, [73, message], 0]);
      }
      if (r.ok && Array.isArray(r.removed)) {
        // 删素材卡：Tb_hero 与 Tb_hero_temp 两张表都要删（与进阶/研习一致）
        const del = [];
        for (const cardUid of r.removed) {
          del.push([3, 'Tb_hero', Number(cardUid)], [3, 'Tb_hero_temp', Number(cardUid)]);
        }
        if (del.length) pushes.unshift([90005, del, '武将觉醒消耗素材卡']);
        for (const x of r.refunded || []) {
          try {
            const row = schema99991.heroRows(r.char, [x.hero])[0];
            if (row) pushes.push([90005, [[1, 'Tb_hero', row]], 0]);
          } catch (e) { /* 返还行失败不影响觉醒 */ }
        }
      }
      return {
        reply: [73, null],
        pushes,
        note: r.ok
          ? `武将觉醒成功：hero ${heroUid}（Lv${r.heroLv}/主战法Lv${r.mainLv}），消耗素材卡 [${r.removed.join(',')}]，awake_state=1（第三战法按等级条件开放）`
          : `武将觉醒失败：${r.error}（hero ${heroUid}）`,
      };
    },

    /* 4240 HERO_INHERIT 武将传承：[来源武将uid, 目标武将uid, 活动id(356), ...]
     * 原服回包 = [获得战法经验]（>0 时客户端弹「获得战法经验」），实际状态全部靠 90005 落地。
     * 规则（前 10 次免费/之后 200 虎符、等级体力互换、兵力转移、主战法经验转移）见 world.inheritHero。 */
    4240: (p) => {
      const uid = resolveUid(conn), serverId = resolveServerId(conn);
      const fromUid = Number(p[0]) || 0;
      const toUid = Number(p[1]) || 0;
      const r = world.inheritHero(uid, serverId, fromUid, toUid);
      if (!r.ok) {
        const message = ({
          hero_not_found: '武将不存在',
          same_hero: '来源与目标不能是同一个武将',
          hero_recruiting: '征兵中的武将不能传承',
          source_busy: '来源武将处于非待命状态',
          target_busy: '目标武将处于非待命状态',
          target_level_too_high: '请重新选择小于来源武将等级的目标武将',
          target_level_not_lower: '请重新选择小于来源武将等级的目标武将',
          hufu_not_enough: `虎符不足，传承需消耗${r.need || 200}虎符`,
        })[r.error] || '武将传承失败';
        return { reply: [4240, null], pushes: [[90002, [4240, message], 0]], note: '武将传承失败：' + r.error };
      }
      const ops = [];
      try {
        const cols = schema99991.tableColumns('Tb_user_stuff_temp_ex');
        const idx = cols.indexOf('hero_inherit_count');
        if (idx > 0) ops.push([2, 'Tb_user_stuff_temp_ex', [0, Number(r.char.userid), idx, Number(r.inheritCount) || 0]]);
      } catch (e) { /* 计数推送失败不影响传承本身 */ }
      try {
        for (const row of schema99991.heroRows(r.char, [r.from, r.to])) ops.push(schema99991.updateRow('Tb_hero', row));
      } catch (e) { /* 行生成失败不阻断回包 */ }
      try {
        const library = world.skillLibrary(r.char);
        const pushedSkillIds = new Set();
        for (const skillId of r.clearedSkillIds || []) {
          const id = Number(skillId) || 0;
          if (!id || pushedSkillIds.has(id)) continue;
          pushedSkillIds.add(id);
          const entry = library.get(id);
          if (!entry) continue;
          ops.push([2, 'Tb_user_skill', [0, world.researchedSkillUid(id),
            3, entry.learnedHero, 4, entry.learnedNum, 5, entry.num, 6, entry.progress]]);
        }
      } catch (e) { /* 战法库同步失败不阻断回包 */ }
      try {
        for (const army of r.armies || []) {
          const row = schema99991.armyRow(r.char, army);
          if (row) ops.push([3, 'Tb_army', Number(row[0])], [1, 'Tb_army', row]);
        }
      } catch (e) { /* 同上 */ }
      const resRow = schema99991.resRow(r.char);
      if (resRow) ops.push(schema99991.updateRow('Tb_user_res', resRow));
      if (r.usedHufu) ops.push(schema99991.updateRow('Tb_user', world.userRow(r.char)));
      return {
        reply: [4240, [r.skillGain]],
        pushFirst: true,
        pushes: ops.length ? [[90005, ops, '武将传承结算']] : [],
        note: `武将传承 ${fromUid}→${toUid}：Lv${r.fromLevel}⇄Lv${r.toLevel}，返战法经验${r.skillGain}，${r.usedHufu ? '扣' + r.usedHufu + '虎符' : '免费'}（累计第${r.inheritCount}次）`,
      };
    },

    /* ============ 战法研究 75 / 战法进阶 76 / 战法效果 84 86 ============
     * 原服 8.3.8 抓包：
     *   75 SKILL_RESEARCH [heroUid,skillId,false] → recv null + 90005
     *        插 Tb_user_skill 行(researched_num=1,progress=10,type=1,state=1)
     *        删 Tb_hero / Tb_hero_temp（贡献的卡）
     *   76 SKILL_IMPROVE [skillId,[cardUids...]] → recv <progress> + 90005
     *        更新 Tb_user_skill 列6 research_progress，删材料卡
     *   84 HERO_SHOW_SECOND_SKILL_EFFECT / 86 HERO_SHOW_HERO_TYPE_EFFECT → recv null
     * 之前这四个协议没实现，客户端点主战法/研习时拿不到正确回执与表更新，表现为「无反应」。
     */
    75: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const heroUid = Number(p[0]) || 0;
      const skillId = Number(p[1]) || 0;
      const r = world.researchSkill(uid, serverId, heroUid, skillId);
      return skillResearchResponse(r, uid, skillId);
    },
    76: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const skillId = Number(p[0]) || 0;
      const cards = Array.isArray(p[1]) ? p[1] : (p.slice(1) || []);
      const r = world.improveSkill(uid, serverId, skillId, cards);
      const pushes = [];
      if (r.ok) {
        for (const x of r.removed) {
          pushes.push([90005, [[3, 'Tb_hero', x.uid], [3, 'Tb_hero_temp', x.uid]], 0]);
        }
        for (const x of r.refunded || []) {
          try {
            const row = schema99991.heroRows(r.char, [x.hero])[0];
            if (row) pushes.push([90005, [[1, 'Tb_hero', row]], 0]);
          } catch (e) { /* 返还行失败不影响进阶 */ }
        }
        pushes.push([90005, [[2, 'Tb_user_skill', [0, world.researchedSkillUid(skillId), 5, r.num, 6, r.progress]]], 0]);
      }
      return {
        reply: [76, r.ok ? r.progress : 0],
        pushes,
        note: r.ok
          ? `战法进阶 ${world.skillName(skillId)}：消耗${r.removed.length}张卡，progress=${r.progress}`
          : `战法进阶失败：${r.error}（skill ${skillId}）`,
      };
    },
    // 87 典藏兑换：先消耗指定卡，再生成可拆解的典藏卡。
    87: (p) => {
      const service = require('./hero-exchanges');
      const r = service.exchange(resolveUid(conn), resolveServerId(conn), Number(p && p[0]), p && p[1]);
      if (!r.ok) return {reply:[87,[1,0]],note:'典藏兑换失败：' + r.error};
      const ops = r.removed.flatMap(id => [[3,'Tb_hero',id],[3,'Tb_hero_temp',id]]);
      for (const h of [...r.refunds, r.hero].filter(Boolean)) {
        const row = schema99991.heroRow(r.char,h);
        const temp = schema99991.heroTempRow(r.char,h);
        if (row) ops.push([1,'Tb_hero',row]);
        if (temp) ops.push([1,'Tb_hero_temp',temp]);
      }
      const row = service.row(r.char,r.entry.id);
      if (r.existed) ops.push([2,'Tb_hero_exchange',[0,row[0],1,row[1],2,row[2],3,row[3]]]);
      else ops.push([1,'Tb_hero_exchange',row]);
      if (r.complete) {
        const col = schema99991.tableColumns('Tb_user_stuff').indexOf('hero_exchange');
        if (col >= 0) ops.push([2,'Tb_user_stuff',[0,Number(r.char.userid),col,service.flags(r.char)]]);
      }
      const countCol = schema99991.tableColumns('Tb_user_stuff_temp').indexOf('card_count');
      if (countCol >= 0) ops.push([2,'Tb_user_stuff_temp',[0,Number(r.char.userid),countCol,
        schema99991.cardCountValue(r.char)]]);
      return {reply:[87,[1,r.complete ? r.entry.heroId : 0]],pushFirst:true,pushes:[[90005,ops,0]],note:'典藏兑换：' + r.entry.id};
    },
    84: () => ({ reply: [84, null] }),  // HERO_SHOW_SECOND_SKILL_EFFECT
    86: () => ({ reply: [86, null] }),  // HERO_SHOW_HERO_TYPE_EFFECT

    /* ============ 1240 CHECK_HERO_RETURN 武将卡消耗预校验 ============
     * 客户端凡是「要吃掉武将卡」的操作，都先发 1240 做一次预校验，拿到回执才发真正的协议。
     * 原服 8.3.8 抓包时序（log_old_2 08:42:41，拆解战法 200724）：
     *   SEND 1240 [75, [1318687, 200724, false, 1]]
     *   RECV 1240 [75, []]                       ← 空数组 = 全部通过
     *   4ms 后 SEND 75 [1318687, 200724, false]
     *    RECV 75 null + 90005：[3,'Tb_hero',1318687] + [1,'Tb_user_skill',…]
     * 其余子协议实测：
     *   76 进阶：SEND [76,[skillId,[cardUids],1]] → RECV [76,[[uid,0,0,0],…]]（逐卡一行）
     *   73 觉醒：SEND [73,[heroUid,[cardUids],1]] → RECV [73,[]]
     *   611     ：SEND [611,[a,b,[cardUid],1]]     → RECV [611,[[uid,0,0,0]]]
     *
     * ★ 之前没有这个 handler，走了 cmd_samples 的静态样本，恒回
     *   [76, [[520143,0,0,0], [289017,0,0,0]]] —— 子协议号错成 76，还带两张原服别人的卡。
     *   客户端据此认为材料不可用 / 回调里取错分支，**根本不会发 75**，
     *   表现就是「点拆解没反应」，即用户报的「武将没办法拆解战法」。
     */
    1240: (p) => {
      if (Number(p && p[0]) === 87) {
        const args = Array.isArray(p[1]) ? p[1] : [];
        const char = world.getCharacter(resolveUid(conn), resolveServerId(conn));
        const check = require('./hero-exchanges').validate(char, resolveServerId(conn), args[0], args[1]);
        const ids = Array.isArray(args[1]) ? args[1] : [];
        const rows = check.ok ? check.cards.filter(h => Number(h.advanceNum) > 0).map(h => [Number(h.id),0,0,0])
          : ids.map(id => [Number(id) || 0,0,0,0]);
        return {reply:[1240,[87,rows]],note:check.ok ? '典藏材料校验通过' : '典藏材料校验失败'};
      }
      const payload = heroReturnPayload(p);
      return {
        reply: [1240, payload],
        note: `武将卡校验 ${payload[0]}：${payload[1].length ? `${payload[1].length} 张` : '通过'}`,
      };
    },

    /* ============ 武将属性点 / 洗点 / 进阶 ============
     * 原服实抓：80 HERO_CONFIG_POINTS send [heroid_u,p1,p2,p3,p4] → recv None
     *           83 HERO_ADVANCE       send [armyId,[heroUid]]       → recv None
     *           85 HERO_RESET         send [heroUid]                → recv None
     * 三者都靠 90005 推 Tb_hero / Tb_hero_temp，回包本身不带数据。
     */
    80: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const heroidU = Number(Array.isArray(p) ? p[0] : p) || 0;
      const adds = (Array.isArray(p) ? p.slice(1, 5) : []);
      const r = world.configHeroPoints(uid, serverId, heroidU, adds);
      return {
        reply: [80, null],
        pushFirst: true,
        pushes: r.ok ? [[90005, r.pushes, r.note]] : [],
        note: r.ok ? r.note : `属性点分配失败：${r.reason}`,
      };
    },

    /* 81 HERO_CLEAN_POINTS：官方「洗点」（返还全部已配点数）。
       客户端常量：HERO_CLEAN_POINTS=81；85 是 HERO_RESET「武将重置」（遗忘战法/重置等级等），不是洗点。 */
    81: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      let heroidU = 0;
      if (Array.isArray(p)) heroidU = Number(p[0]) || 0;
      else if (p && typeof p === 'object') heroidU = Number(p.heroid_u || p.heroUid || p.heroid || p.id || 0) || 0;
      else heroidU = Number(p) || 0;
      const r = world.resetHeroPoints(uid, serverId, heroidU);
      return {
        reply: [81, null],
        pushFirst: true,
        pushes: r.ok ? [[90005, r.pushes, r.note]] : [],
        note: r.ok ? r.note : `洗点失败：${r.reason}`,
      };
    },

    /* 85 HERO_RESET：重置战法、觉醒、兵种并返还材料。 */
    85: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const heroUid = Number(Array.isArray(p) ? p[0] : p && typeof p === 'object'
        ? (p.heroUid || p.heroid_u || p.id) : p) || 0;
      const r = require('./hero-reset').reset(uid, sid, heroUid);
      if (!r.ok) return { reply: [85, null], pushes: [[90002, [85, r.error], 0]], note: '武将重置失败：' + r.error };
      const ops = [];
      const row = schema99991.heroRow(r.char, r.hero);
      const temp = schema99991.heroTempRow(r.char, r.hero);
      if (row) ops.push(schema99991.updateRow('Tb_hero', row));
      if (temp) ops.push(schema99991.updateRow('Tb_hero_temp', temp));
      const added = schema99991.heroRowsWithTemp(r.char, r.added);
      for (const v of added.heroRows) ops.push([1, 'Tb_hero', v]);
      for (const v of added.heroTempRows) ops.push([1, 'Tb_hero_temp', v]);
      const res = schema99991.resRow(r.char);
      if (res) ops.push(schema99991.updateRow('Tb_user_res', res));
      const library = world.skillLibrary(r.char);
      for (const entry of library.values()) {
        if (!(r.oldSkillIds || []).includes(entry.skillId)) continue;
        ops.push([2, 'Tb_user_skill', [0, world.researchedSkillUid(entry.skillId),
          3, entry.learnedHero, 4, entry.learnedNum, 5, entry.num, 6, entry.progress]]);
      }
      return { reply: [85, null], pushFirst: true, pushes: [[90005, ops, '武将重置']],
        note: '武将重置 ' + heroUid + '，返还战法经验 ' + r.refund + '，素材 ' + r.added.length + ' 张' };
    },

    /* ★ 进阶前置：原服 log_old_2 08:04:13 SEND HERO_ADVANCE_READ_TIME(1242) [目标卡uid] → RECV null。
       不实现时走 cmd_samples 静态样本，界面可能拿不到可进阶状态。 */
    1242: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const id = Number(Array.isArray(p) ? p[0] : p) || 0;
      const c = uid && world.getCharacter(uid, sid);
      const h = c && (c.heroes || []).find(x => Number(x.id) === id);
      if (!h) return { reply: [1242, null], note: '进阶已读：武将不存在' };
      const now = Math.floor(Date.now() / 1000);
      if (h.readTime !== now) { h.readTime = now; world.saveCharsSoon(1000); }
      // 原服打开进阶页会先推 read_time、攻城加成和上阵位置。
      const op = [2, 'Tb_hero', [0, id, 70, now, 21, world.heroStatAdd(h, 4), 3, Number(h.armyId) || 0]];
      return { reply: [1242, null], pushFirst: true, pushes: [[90005, [op], 0]], note: '进阶已读 ' + id };
    },

    611: (p) => {
      const a = Array.isArray(p) ? p : [];
      // 材料既可能是 a[2]=[id..]，也可能是 a[2..] 平铺，两种都吃下
      const materials = Array.isArray(a[2]) ? a[2]
        : a.slice(2).filter(v => Number.isInteger(Number(v)) && Number(v) > 0);
      const r = require('./hero-type').unlock(resolveUid(conn), resolveServerId(conn), a[0], a[1], materials);
      if (!r.ok) return { reply: [90002, [611, r.error]], note: '兵种解锁失败：' + r.error };
      return { reply: [611, 0], pushFirst: true, pushes: [[90005, r.pushes, 0]], note: '兵种解锁成功' };
    },
    612: (p) => {
      const a = Array.isArray(p) ? p : [];
      const r = require('./hero-type').change(resolveUid(conn), resolveServerId(conn), a[0], a[1]);
      if (!r.ok) return { reply: [90002, [612, r.error]], note: '兵种转换失败：' + r.error };
      const ops = r.pushes.slice();
      const army = r.hero && (r.char.armies || []).find(x => Number(x.armyId) === Number(r.hero.armyId));
      if (army) {
        const row = schema99991.armyRow(r.char, army);
        const col = schema99991.tableColumns('Tb_army').indexOf('army_hero_type');
        if (row && col >= 0) ops.unshift([2, 'Tb_army', [0, Number(army.armyId), col, row[col]]]);
      }
      if (r.cost) ops.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char)));
      return { reply: [612, [Number(a[0]), Number(a[1])]], pushFirst: true,
        pushes: ops.length ? [[90005, ops, 0]] : [], note: '兵种转换成功' };
    },

    // 客户端 requestHeroTypeAdvance 使用 HERO_TYPE_ADVANCE 和目标卡、素材列表。
    // 613 按相邻兵种协议号接入，数字编号仍需客户端实机抓包确认。
    613: (p) => {
      const a = Array.isArray(p) ? p : [];
      const r = require('./hero-type').advance(resolveUid(conn), resolveServerId(conn), a[0], a[1]);
      if (!r.ok) return { reply: [90002, [613, r.error]], note: '兵种进阶失败' };
      return { reply: [613, 0], pushFirst: true, pushes: [[90005, r.pushes, 0]], note: '兵种进阶成功' };
    },

    // ===== 兵种特性（官方命令族）=====
    // 619 HERO_TYPE_FEATURE_LEARN [武将 uid, 兵种, 槽位索引, 特性 id]
    619: (p) => {
      const a = Array.isArray(p) ? p : [];
      const r = require('./hero-type').learn(resolveUid(conn), resolveServerId(conn), a[0], a[1], a[2], a[3]);
      if (!r.ok) return { reply: [90002, [619, r.error]], note: '兵种特性学习失败' };
      const ops = [...r.pushes, schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))];
      return { reply: [619, [Number(a[0]), r.type, r.featureId]], pushFirst: true,
        pushes: [[90005, ops, 0]], note: '兵种特性学习成功' };
    },
    // 616 HERO_FEATURES_ACTIVE：确认特性 → 状态 2
    ...Object.fromEntries([1220,1221,1222,1223,1225,1226,1227,1229,1230,1233,1234,1235,4325,6045].map(
      cmd=>[cmd,p=>gearReply(conn,cmd,p)])),
    616: (p) => heroFeatureOp(conn, 616, 'activate', p),
    // 617 HERO_FEATURES_CANCEL_ACTIVE：取消确认 → 状态 1
    617: (p) => heroFeatureOp(conn, 617, 'deactivate', p),
    // 618 HERO_FEATURES_REMOVE：移除特性
    618: (p) => heroFeatureOp(conn, 618, 'removeFeature', p),
    615: () => ({ reply: [615, null], note: '未确认特性选择已接收' }),
    614: () => ({ reply: [614, []], note: '新特性查询：暂无' }),
    /* 7048 SET_HERO_FEATURE_FLAG：官方「武将卡特性红点标记」，只置标记、不回数据。
       空数组应答会让客户端卡在开卡界面每秒重发，必须回 null。 */
    7048: (p) => {
      // 官方 SET_HERO_FEATURE_FLAG [武将uid, flag]：写 Tb_hero 第 92 列并把行推回去，
      // 只回 null 不推行，客户端会一直重发（开卡卡死的根因）。
      const a = Array.isArray(p) ? p : [];
      const ch = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const hero = ch && (ch.heroes || []).find(h => Number(h.id) === Number(a[0]));
      const flag = Number(a[1]) || 0;
      if (!hero) return { reply: [7048, null], note: '特性标记：武将不存在 ' + a[0] };
      if (Number(hero.featureFlag) !== flag) { hero.featureFlag = flag; world.saveChars(ch); }
      return { reply: [7048, null], pushFirst: true,
        pushes: [[90005, [require('./hero-type').heroUpdate(hero)], '特性标记同步']],
        note: `特性标记 ${a[0]} = ${flag}` };
    },

    83: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      // 原服：[目标卡uid, [材料卡uid,...]] —— p[0] 才是被进阶的卡（已由 log_old_2 08:04:14 证实）
      const heroidU = Number(Array.isArray(p) ? p[0] : p) || 0;
      const materials = Array.isArray(p) && Array.isArray(p[1]) ? p[1] : [];
      const r = world.advanceHero(uid, serverId, heroidU, materials);
      return {
        reply: [83, null], pushFirst: true,
        pushes: r.ok ? [[90005, r.pushes, r.note]] : [],
        note: r.ok ? r.note : `进阶失败：${r.reason}`,
      };
    },

    /* ★ 赛季进度领奖：872 */
    /* ★ 进度领奖：以前同样无条件发 3000×4。现在必须 data/tasks.json 的 progress
       里有该 id、且 char.progress[id].value ≥ need、且未领过。
       原服回包 [id, value]（实抓 13 种：92→100、101→500）。 */
    872: (p) => {
      const id = Number(p[0]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [872, [id, 0]], note: '进度领奖失败：未登录' };
      const r = world.claimProgress(userid, serverId, id);
      if (!r.ok) {
        return { reply: [872, [id, 0]], note: `进度 ${id} 领奖被拒：${r.error}（未发货）` };
      }
      const ar = applyRewards(userid, serverId, r.items);
      const rewardCol = schema99991.tableColumns('Tb_user_stuff').indexOf('progress_reward_state');
      const rewardState = require('./tianxia-reward').rewardState(r.char);
      const statePush = rewardCol >= 0 ? [[90005, [[2, 'Tb_user_stuff',
        [0, Number(r.char.userid), rewardCol, rewardState]]], 0]] : [];
      return {
        reply: [872, [id, r.value]],
        pushes: statePush.concat(ar.pushes),
        note: `进度 ${id} 领奖：${ar.got.join('、') || '无奖励配置'}`,
      };
    },

    /* ★ 使用道具：6059 */
    /* ★ 使用道具：以前不看背包直接发木/粮各 5000（等于无限刷）。
       现在只做真实消耗（不持有/数量不足一律拒绝），并推 Tb_user_item 让界面同步。
       原服回包是 [itemId, [获得的道具 id,cnt, …]]（实抓：开箱类会带回 2~3 个 id）。
       我们目前没有道具效果表，奖励列表固定回空，宁可"用了没产出"也不虚报产出。 */
    6059: (p) => {
      const itemId = Number(p[0]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [6059, [itemId, []]], note: '使用道具失败：未登录' };
      if (itemId === 2000100014) {
        const r = world.useHeroEnergyItem(userid, serverId, p[1]);
        if (!r.ok) {
          const message=({hero_level_limit:'仅限50级以下武将使用体力恢复',hero_not_owned:'请选择自己的武将',energy_full:'武将体力已满',too_many_energy_items:'使用数量超过恢复所需',item_not_enough:'体力恢复道具不足',item_expired:'体力恢复道具已过期',bad_args:'请选择武将和正确的使用数量'}[r.error]||'体力恢复失败');
          return {reply:[6059,[itemId,[]]],pushes:[[90002,[6059,message],0]],note:`体力道具被拒：${r.error}`};
        }
        const pushes=heroRowsPush(r.char,r.heroes,0);
        pushes.push([90005,r.removed ? [[3,'Tb_user_item',Number(r.item.id)]] : [[2,'Tb_user_item',[0,Number(r.item.id),4,r.left]]],0]);
        return {reply:[6059,[itemId,r.data]],pushFirst:true,pushes,note:`恢复体力：${r.heroes.length}名武将，每个20点，消耗${r.used}个，剩余${r.left}`};
      }
      const r = world.consumeItem(userid, serverId, itemId, 1);
      if (!r.ok) {
        return { reply: [6059, [itemId, []]], note: `使用道具 ${itemId} 被拒：${r.error}（未扣减、未发货）` };
      }
      const pushes = [];
      if (r.removed) {
        // 用完即删行：90005 操作码 3 = 删除，按主键定位
        pushes.push([90005, [[3, 'Tb_user_item', Number(r.item.id)]], 60]);
      } else {
        pushes.push([90005, [[2, 'Tb_user_item', [0, Number(r.item.id), 4, Number(r.left)]]], 60]);
      }
      return {
        reply: [6059, [itemId, []]],
        pushes,
        note: `使用道具 ${itemId}：扣 1，剩 ${r.left}（该道具效果未实现，不产出）`,
      };
    },

    /* ★ 地块详情：21 [x, y] → 60 列地块信息（地形/等级/资源类型来自资源地规则） */
    21: (p) => {
      const x = Number(p[0]) || 0;
      const y = Number(p[1]) || 0;
      const wid = x * 10000 + y;
      const { row, info, land, level } = world.landInfoRow(wid,resolveServerId(conn),world.getCharacter(resolveUid(conn),resolveServerId(conn)));
      // 归属：地块有主才填名字（原服 [1]=归属玩家名、[2]=同盟名）
      if (land && land.owner) {
        const home=require('./taishi-camp').byUid(land.owner,resolveServerId(conn));
        if(!home){
          const owner=world.getCharacter(land.owner,resolveServerId(conn));
          row[1]=owner?.name||'';const u=unionSys.unionOfChar(owner);row[2]=u?.name||'';
        }
      }
      const city=world.npcCityAt(wid,resolveServerId(conn));
      const pushes=[];
      if(city?.taishiCamp){
        const d=require('./npc-siege').display(city,resolveServerId(conn));
        const e=require('./npc-siege').garrison(city,resolveServerId(conn));
        const _army=(d.left?e.armyIds:[]).join(',');
        pushes.push([90005,[[_army?1:3,'Tb_user_npc_army',_army?[wid,Number(resolveUid(conn))||0,wid,0,_army,d.recoverAt]:wid]],0]);
      }
      return {
        reply: [21, row], ...(pushes.length?{pushes,pushFirst:true}:{}),
        note: `地块 (${x},${y}) ${info.terrain} Lv.${level} ${info.resType}` +
          (row[1] ? ` 归属 ${row[1]}` : '') + (info.terrain === '水域' ? '（水域不可占领）' : ''),
      };
    },

    /* 地块守军详情：4331 [wid] → [wid, '守军阵容id,...']；无守军才回 null。
       客户端 LandTipsItemDefender.showArmyDetail 用 packet[1].split(',') 展示守军阵容。 */
    4331: (p) => {
      const wid = Number(Array.isArray(p) ? p[0] : p) || 0;
      const sid = resolveServerId(conn);
      const land = world.getLand(wid);
      if (land && Number(land.owner)) {
        return { reply: [4331, null], note: `地块 ${wid} 已归属玩家 ${land.owner}，无 NPC 守军` };
      }
      let ids = [];
      const city = world.npcCityAt(wid);
      if (city) {
        const enemy = require('./npc-siege').garrison(city, sid);
        ids = (enemy && enemy.armyIds) || [];
      } else {
        const enemy = world.defenderOf(wid, world.landLevel(wid));
        ids = (enemy && enemy.armyIds) || [];
      }
      if (!ids.length) return { reply: [4331, null], note: `地块 ${wid} 无守军` };
      return { reply: [4331, [wid, ids.join(',')]], note: `地块 ${wid} 守军详情：${ids.join(',')}` };
    },

    /* ───────────────── 以下 6 个是 2026-12-04 补的高频空协议 ───────────────── */

    /* 211 邮件全部已读：原服 send [2] → recv 2（回显参数，不是数组）。
       只改 read 列（col3），不动 award（col4），不影响「可领取」判定。 */
    211: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const arg = Array.isArray(p) ? p[0] : p;
      if (!userid) return { reply: [211, arg], note: '邮件全读失败：未登录' };
      const ids = mail.markAllRead(userid, serverId);
      const pushes = ids.map((id) => [90005, [2, 'Tb_mail_receive', [0, Number(id), 3, 1]], 20]);
      return { reply: [211, arg], pushes, note: `邮件全部已读：${ids.length} 封` };
    },

    /* 64 部队立即返回：原服 send [armyId, 0, 0] → recv [armyId, 主城wid]
       （实抓 12 帧：38704723 → [38704723, 3870472]）。
       和 63 的区别只是客户端入口不同，落地逻辑复用 callBackArmy。 */
    64: (p) => {
      const armyId = Number(Array.isArray(p) ? p[0] : p) || 0;
      const r = world.finishReturn(resolveUid(conn), resolveServerId(conn), armyId);
      if (!r.ok) return { reply: [64, [armyId, 0]],
        pushes: [[90002,[64,r.error === 'hufu_not_enough' ? '虎符不足，需要 20 虎符' : '部队未在返程中'],0]],
        note: '立即返回失败：' + r.error };
      const target = Number(r.march.targetWid);
      const updates = [
        [3, 'Tb_real_march', Number(r.march.id)],
        [3, 'Tb_real_march_path', Number(r.march.pathId)],
        schema99991.updateRow('Tb_army', schema99991.armyRow(r.char, r.army)),
        schema99991.updateRow('Tb_user', schema99991.userUnionRows(r.char).Tb_user),
      ];
      if (r.result.autoRecruit) updates.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char)));
      if (r.march.transfer) updates.push(...fortCapacityOps(r.char, [r.march.originWid, r.march.targetWid]));
      const extras = { noLand: true, marchCleared: [armyId] };
      if (r.result.outside) extras.stayArmies = [{ army: r.army, char: r.char }];
      return { reply: [64, [armyId, target]], pushFirst: true,
        pushes: [[90005, updates, 0], ...heroRowsPush(r.char, r.changed, 0),
          [5028, world.sceneChange(target, 0, 1, extras), 0]],
        note: `部队 ${armyId} 立即返回 ${target}，扣虎符 ${r.cost}` };
    },

    /* 60 REINFORCE_FIELD_CMD：驻守目标坐标、部队 ID。 */
    60: (p) => {
      const wid = Number(p[0]) || 0;
      const armyId = Number(p[1]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [60, null], note: '驻守失败：未登录' };
      // 60 为驻守；61 为据点调动。城池和要塞也可作为驻守中心。
      const r = world.stayArmy(userid, serverId, armyId, wid);
      if (!r.ok) return { reply: [60, null],
        pushes:[[90002,[60,({holdout_active:'坚守期间无法驻守',not_friendly_land:'只能驻守己方或同盟领地',army_busy:'部队正在行动',garrison_need_recall:'部队正在驻守，请先撤回，回到出发地后再执行指令',army_empty:'请先配置有兵力的大营武将'}[r.error] || '驻守失败，请检查部队与目标状态')],0]],
        note: `驻守失败：${r.error}（地块 ${wid} 部队 ${armyId}）` };
      const pushes = [];
      try {
        const ar = schema99991.armyRow(r.char, r.army);
        const ops=ar ? [schema99991.updateRow('Tb_army',ar)] : [];
        if(r.march) {
          ops.push([1,'Tb_real_march_path',world.marchPathRowOf(r.march)],
            [1,'Tb_real_march',world.marchRowOf(r.march)]);
          if(r.from!==Number(r.char.cityWid)) pushes.push([5028,world.sceneChange(r.from,0,1,
            {noLand:true,marchCleared:[armyId]}),'清除原驻留模型']);
        }
        if(ops.length) pushes.push([90005,ops,'驻守部队状态']);
        if(r.march) pushes.push([5028,world.sceneChange(r.from,0,1,{noLand:true,char:r.char,
          marches:[{march:r.march,army:r.army}]}),'驻守行军']);
        else pushes.push([5028,world.sceneChange(wid,0,world.landLevel(wid),{
          stayArmies:[{army:r.army,char:r.char}],noLand:true}),'驻守到位']);
      } catch (e) {
        logger.system(`驻守推送失败：${e.message}`, { level: 'error' });
      }
      return { reply: [60, null], pushes, note: `部队 ${armyId} 驻守地块 ${wid}（原 ${r.from}）` };
    },

    /* 攻城营垒驻军列表与离开。 */
    6042: p => {
      const c=world.getCharacter(resolveUid(conn),resolveServerId(conn));
      const row=c&&require('./siege-camp').list(c,Number(Array.isArray(p)?p[0]:p));
      return {reply:[6042,row||[Number(Array.isArray(p)?p[0]:p)||0,[],0,0]]};
    },
    6044: p => {
      const uid=resolveUid(conn), sid=resolveServerId(conn), c=world.getCharacter(uid,sid);
      const aid=Number(Array.isArray(p)?p[0]:p), a=(c?.armies||[]).find(x=>Number(x.armyId)===aid);
      const w=Number(a?.resideWid)||0, camp=require('./siege-camp');
      if(!a||!camp.ownedFor(c,w)||Number(a.state)!==0)
        return {reply:[6044,w],pushes:[[90002,[6044,'部队不在己方攻城营垒'],0]]};
      const r=camp.leave(c,aid);
      if(!r.ok)return {reply:[6044,w],pushes:[[90002,[6044,'离开营垒失败'],0]]};
      const pushes=transferPushes(r);
      if(r.changed?.length)pushes.push(...heroRowsPush(c,r.changed,0));
      pushes.push([5028,world.sceneChange(r.from,0,0,{noLand:true,marchCleared:[aid]}),'离开营垒']);
      const rows=camp.list(c,r.from);if(rows)pushes.push([6042,rows,'camp roster sync']);
      return {reply:[6044,w],pushFirst:true,pushes};
    },
    /* 营垒委托命令，使用客户端热更新的协议编号。 */
    96045: p => {
      const c=world.getCharacter(resolveUid(conn),resolveServerId(conn)), a=Array.isArray(p)?p:[];
      const error=c?require('./siege-camp').setOrder(c,Number(a[0]),Number(a[1])===1):'character_not_found';
      return {reply:[96045,[!error,error||'']], note:`营垒集结委托：target=${Number(a[0])||0} on=${Number(a[1])===1} → ${error||'ok'}`};
    },
    96046: p => {
      const c=world.getCharacter(resolveUid(conn),resolveServerId(conn)), a=Array.isArray(p)?p:[];
      const error=c?require('./siege-camp').settings(c,Number(a[0]),Number(a[1]),Number(a[2])===1,Number(a[3])===1):'character_not_found';
      return {reply:[96046,[!error,error||'']], note:`营垒出击开关：camp=${Number(a[0])||0} army=${Number(a[1])||0} 守军=${Number(a[2])===1} 城池=${Number(a[3])===1} → ${error||'ok'}`};
    },
    /* 61 RESIDE_FIELD_CMD：调动目标坐标、部队 ID。 */
    61: (p) => {
      const args = Array.isArray(p) ? p : [];
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const target = Number(args[0]) || 0, armyId = Number(args[1]) || 0;
      const r = world.transferArmy(uid, sid, armyId, target);
      if (!r.ok) {
        if (r.error === 'fort_full' || r.error === 'fort_not_found')
          logger.system('调动失败诊断 '+JSON.stringify({serverId:sid,target,reason:r.error}),{level:'warn'});
        // 按原因给不同提示：原来所有失败都回同一句「请检查据点状态与容量」，无从判断
        const tips = {
          camp_not_owned: '该攻城营垒不属于你的同盟', camp_legion_forbidden: '军团部队不能进驻营垒',
          camp_one_army: '每名成员在营垒只能驻留一支队伍', camp_full: '营垒驻军已满（30 支）',
          army_recruiting: '武将正在征兵，无法调动', decree_not_enough: '政令不足（调动营垒需 1 政令）',
          too_far: '超出调动距离上限', army_busy: '部队正在执行任务', army_not_found: '部队不存在',
          garrison_need_recall: '部队正在驻守，请先撤回，回到出发地后再调动',
          fort_full: '要塞驻军已满', fort_not_found: '目标不是己方据点', holdout_active: '坚守期间无法调动',
          same_wid: '该部队已在目标位置',
        };
        return {reply:[61,null], pushes:[[90002,[61,tips[r.error]||'调动失败，请检查据点状态与容量'],0]], note:'调动失败：'+r.error};
      }
      const pushes=transferPushes(r);
      if(r.campDecree || r.campNoop){
        const campRows=require('./siege-camp').list(r.char,r.to);
        if(campRows)pushes.push([6042,campRows,'camp roster sync']);
      }
      if(r.campDecree)pushes.push([90005,[schema99991.updateRow('Tb_user_farm',farm.farmRow(r.char))],'营垒集结政令']);
      return {reply:[61,null], pushFirst:true, pushes, note:'部队调动'};
    },
    /* 5193 查地块归属玩家：原服 send [wid, armyId] → recv None（实抓 2 帧）。
       客户端拿 None 表示"该地无主/无玩家"，我们如实按存档判断后回同样的 None。 */
    5193: (p) => {
      const wid = Number(p[0]) || 0;
      const land = world.getLand(wid);
      if (!land || !land.owner) return { reply: [5193, null], note: `地块 ${wid} 无主` };
      const owner = world.getCharacter(land.owner, resolveServerId(conn));
      return {
        reply: [5193, null],
        note: `地块 ${wid} 归属 ${land.owner}（${(owner && owner.name) || '?'}），按原服口径回 None`,
      };
    },

    /* 514 批量取头像：原服 send [uid, uid, …] →
       recv [uid, [头像id, '0,0', 0, ''], uid, [...], …]（扁平成对，实抓 6 帧）。 */
    514: (p) => {
      const list = Array.isArray(p) ? p : [];
      const serverId = resolveServerId(conn);
      const out = [];
      for (const raw of list) {
        const uid = Number(raw) || 0;
        if (!uid) continue;
        const c = world.getCharacter(uid, serverId);
        // 没有头像字段时用原服最常见的默认值 301，避免客户端拿到 0 渲染空白
        out.push(uid, require('./avatar').avatarRow(c));
      }
      return { reply: [514, out], note: `头像批量查询 ${list.length} 人` };
    },

    /* 政策学习、遗忘及城邑文臣任免。 */
    1301: p => policyAwakeReply(conn, p),
    1300: p => policyReply(1300, conn, p),
    1302: p => policyReply(1302, conn, p),
    1303: p => policyReply(1303, conn, p),
    1304: p => policyReply(1304, conn, p),
    1305: p => policyReply(1305, conn, p),
    1306: p => policyReply(1306, conn, p),

    /* 5013 主页标签。无标签时仍返回角色信息和空标签列表。 */
    5013: (p) => {
      const type = Number(p?.[0]) || 1;
      const lookup = p?.[1];
      const sid = resolveServerId(conn);
      const char = type === 2 && typeof lookup === 'string'
        ? world.listCharacters(sid).find(c => String(c.name) === lookup)
        : world.getCharacter(Number(lookup) || resolveUid(conn), sid);
      const uid = Number(char?.userid) || 0;
      const roleId = String(uid || lookup || '');
      const name = char ? String(char.name || '无名') + '#' + uid : '';
      return { reply: [5013, [type, roleId, [], roleId, uid, 0, 0, name]], note: '主页标签查询' };
    },

    /* 3686 玩家主页，按目标角色和当前区服生成。 */
    3686: (p) => {
      const serverId = resolveServerId(conn);
      const viewerUid = Number(resolveUid(conn)) || 0;
      const lookup = Array.isArray(p) ? p[1] : null;
      let targetUid = Number(lookup) > 0 ? Number(lookup) : viewerUid;
      if (Array.isArray(p) && Number(p[0]) === 2 && typeof lookup === 'string') {
        const match = world.listCharacters(serverId).find(c => String(c.name) === lookup);
        targetUid = match ? Number(match.userid) : 0;
      }
      const char = targetUid ? world.getCharacter(targetUid, serverId) : null;
      if (!char) return { reply: [3686, [200, null]], note: '主页查询：本服无此角色' };
      const homepage = require('./player-homepage');
      if (viewerUid !== targetUid) homepage.recordVisit(char, world.getCharacter(viewerUid, serverId), world);
      const out = homepage.buildHomepage(char, { world, union: unionSys, servers, viewerUid });
      return { reply: [3686, out], note: '主页 ' + char.name + '（uid ' + char.userid + '）' };
    },

    800: (p) => {
      const r=farm.startArmyFarm(resolveUid(conn),resolveServerId(conn),p);
      return farmActionReply(800,r);
    },
    831: (p) => {
      const r=farm.startArmyTraining(resolveUid(conn),resolveServerId(conn),p);
      return farmActionReply(831,r);
    },
    802: (p) => {
      const r=farm.accelerateArmyAction(resolveUid(conn),resolveServerId(conn),p[0],'farming');
      return {reply:[802,null],pushes:r.ok?farmPushes(r.char,{army:r.army}):[],note:'屯田加速 '+(r.error||'成功')};
    },
    837: (p) => {
      const r=farm.accelerateArmyAction(resolveUid(conn),resolveServerId(conn),p[0],'training');
      return {reply:[837,null],pushes:r.ok?farmPushes(r.char,{army:r.army}):[],note:'练兵加速 '+(r.error||'成功')};
    },
    803: (p) => {
      const r=farm.startServantFarm(resolveUid(conn),resolveServerId(conn),p[0],p[1]);
      return {reply:[803,null],pushes:r.ok?farmPushes(r.char,{servant:r.servant}):[[90002,[803,farmError(r.error)],0]],note:'家臣屯田 '+(r.error||'成功')};
    },
    804: (p) => {
      const r=farm.accelerateServantFarm(resolveUid(conn),resolveServerId(conn),p[0]);
      return {reply:[804,null],pushes:r.ok?farmPushes(r.char,{servant:r.servant}):[],note:'家臣屯田加速 '+(r.error||'成功')};
    },
    860: () => {
      const r=farm.buyDecree(resolveUid(conn),resolveServerId(conn));
      return {reply:[860,r.ok?1:0],pushes:r.ok?farmPushes(r.char):[[90002,[860,farmError(r.error)],0]],note:'购买政令 '+(r.error||'成功')};
    },

    /* 250 新建世界标记：原服 send [wid, isUnion, 文字, 颜色]，且**不回包**
       （实抓 10 帧全是 SEND，没有任何 RECV）→ 这里 reply 置 null，只落存档。 */
    250: (p) => {
      const wid = Number(p[0]) || 0;
      const isUnion = !!p[1];
      const text = p[2];
      const color = Number(p[3]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: null, note: '新建标记失败：未登录（原服此协议不回包）' };
      const r = world.addMark(userid, serverId, wid, isUnion, text, color);
      if (!r.ok) return { reply: null, note: `新建标记失败：${r.error}` };
      return { reply: null, note: `世界标记 ${wid}「${r.mark.text}」isUnion=${isUnion ? 1 : 0}` };
    },

    /* 出征计划任务：筑(1) 出征并筑城、停(2) 完成后停留、回(3) 撤退立即返回、
       征(4) 返回立即征兵、行(5) 行军加速、11 征兵面板持续满编。 */
    5058: (p) => {
      const args = Array.isArray(p) ? p : [];
      const type = Number(args[1]), enabled = Number(args[2]);
      if (![1,2,3,4,5,11].includes(type)) return { reply: [5058, p], note: '其他部队计划沿用原回执' };
      const r = world.setArmyPlan(resolveUid(conn), resolveServerId(conn), Number(args[0]), type, enabled);
      if (!r.ok) return { reply: [5058, null], note: `部队计划设置失败：${r.error}` };
      const row = schema99991.armyRow(r.char, r.char.armies.find(a => Number(a.armyId) === Number(args[0])));
      const planName = {1:'出征并筑城',2:'完成后停留',3:'撤退立即返回',4:'返回立即征兵',5:'行军加速',11:'回城持续满编'}[type];
      // 原服 5058 的 90005 只推变化列 [armyid, reside_when_finish, plan_setting]（实抓样本
      // [[2,'Tb_army',[0,armyId,55,1,89,'2,1;4,1;']]]）。推整行会带上 state/action_after_recruit，
      // 客户端 ArmyMoveConfirm._onTbArmyUpdate 见到这些列会 closeWindow 关掉出征界面，
      // 导致点一次「停/回/征」就得重新点出征。这里按原服只推计划相关列。
      const planPush = row ? [[90005, [[2, 'Tb_army', [0, Number(args[0]), 55, Number(row[55]) || 0, 89, String(row[89] || '')]]], 0]] : [];
      return { reply: [5058, [Number(args[0]), type, enabled]],
        pushes: planPush,
        note: `部队 ${args[0]} ${planName}：${enabled ? '开' : '关'}` };
    },

    /* ★ 出征：6 [地块wid, 部队id, 0,0,0,'',0,0,[],0,0] → [armyId, wid]
     *   官服是「先上地图行军、到点才打」，不是瞬间结算。
     *   这里只发起行军（Tb_army 变行军态 + 插 Tb_real_march/path），
     *   到达由 tickMarches() 每秒扫描后结算并推送。
     */
    6: p => handleArmyMarch(conn, p, false),
    79: p => handleArmyMarch(conn, p, true),

    /* ★ 战报详情：10 [[已知战报id...], 0, serverId] → [serverId, [111 字段战报...], 总数]
     *   原服语义是「按 id 批量拉详情」（logs/log_old_0.txt L3580/L3597）：
     *     SEND 10 [[...8 个 id...], 0, 3209]  ← 8 个
     *     RECV [3209, [8 条战报], 101]        ← 8 条，按 battle_id 降序
     *   客户端的 id **全部来自登录下发的 Tb_battle_report_attack**，所以索引表与这里必须同一套 id。
     */
    10: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const char = world.getCharacter(userid, serverId);
      // ★ 战报只按 userid 取：serverId 是本地端口推出来的，和战报落库的 serverId 不一致时
      //   这里会过滤成 0 条，客户端点折叠组就空白。
      // listBattles 只取 MySQL 里的摘要 meta；下面按请求到的战报 id 批量按需读正文 body。
      const all = world.listBattles(userid, 500, 0);
      const byId = new Map(all.map((b) => [Number(b.id), b]));
      const want = Array.isArray(p && p[0]) ? p[0].map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];

      const reports = [];
      let fallback = 0;
      if (want.length) {
        const picked = want.map((id) => byId.get(id)).filter(Boolean)
          .sort((a, b) => Number(b.id) - Number(a.id));
        if (picked.length) {
          const bodies = world.getBattles(picked.map((b) => b.id));
          for (const meta of picked) {
            const b = bodies.get(Number(meta.id));
            if (!b) continue;
            try { reports.push(world.battleReportOf(b, char)); }
            catch (e) { logger.system(`战报 ${b.id} 展开失败：${e.message}`, { level: 'error' }); }
          }
        } else if (all.length) {
          // 客户端还拿着旧 id（本地缓存的战报索引）时的兜底：
          // 按请求顺序把最新战报依次挂到这些 id 上，至少点开有内容，不是空白页。
          fallback = 1;
          const wantDesc = [...want].sort((a, b) => b - a);
          const recent = all.slice(0, wantDesc.length);
          const bodies = world.getBattles(recent.map((b) => b.id));
          let alias = BATTLE_ID_ALIAS.get(`${userid}:${serverId}`);
          if (!alias) { alias = new Map(); BATTLE_ID_ALIAS.set(`${userid}:${serverId}`, alias); }
          recent.forEach((meta, i) => {
            const b = bodies.get(Number(meta.id));
            if (!b) return;
            try {
              const r = world.battleReportOf(b, char);
              if (wantDesc[i]) alias.set(Number(wantDesc[i]), Number(b.id));
              r.battle_id = wantDesc[i];
              reports.push(r);
            } catch (e) { /* ignore */ }
          });
          if (alias.size > 400) {
            const keep = [...alias.entries()].slice(-200);
            alias.clear(); for (const [k, v] of keep) alias.set(k, v);
          }
        }
      } else {
        const recent = all.slice(0, 20);
        const bodies = world.getBattles(recent.map((b) => b.id));
        for (const meta of recent) {
          const b = bodies.get(Number(meta.id));
          if (!b) continue;
          try { reports.push(world.battleReportOf(b, char)); }
          catch (e) { logger.system(`战报 ${b.id} 展开失败：${e.message}`, { level: 'error' }); }
        }
      }
      try { if (frameTraceEnabled()) appendTrace('/var/log/stzb-report10.log', new Date().toISOString()+' uid='+userid+' sid='+serverId+' want='+want.length+' got='+reports.length+' fb='+fallback+'\n'); } catch (_) {}
      return {
        reply: [10, [serverId, reports, all.length]],
        note: `战报 ${reports.length}/${want.length || '全量'} 条（serverId=${serverId}，库内共 ${all.length}${fallback ? '，旧id兜底' : ''}）`,
      };
    },

    /* ★ 任务领奖：400 [任务id] → 下一个任务 id，真发资源 */
    507: (p) => {
      const name = String((Array.isArray(p) ? p[0] : p) || '').trim();
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const char = userid && world.getCharacter(userid, serverId);
      if (!char || !name || Array.from(name).length > 12) {
        return { reply: [507, 0], note: '角色命名失败：角色或名字无效' };
      }
      // 尚未建号（createTime=0）时客户端可能在落地界面先发 507：只暂存名字，
      // 真正建号仍由 2 CREATE_ROLE 完成（它带出生州），否则会丢州。
      if (!Number(char.createTime)) {
        char.name = name;
        char.pendingName = name;
        world.saveChars(char);
        return { reply: [507, 1], note: '落地命名已暂存：' + name };
      }
      // 建号后的首次命名（10 分钟内）走原逻辑；之后按官方口径改名：3 天内 1 次，500 虎符。
      const charAge = Math.floor(Date.now() / 1000) - (Number(char.createTime) || 0);
      const firstNaming = !char.namedOnce && charAge >= 0 && charAge < 600;
      if (!firstNaming) return doRename(507, name);
      world.markCreated(userid, serverId, name);
      char.namedOnce = 1;
      world.saveChars(char);
      conn.nickname = name;
      const row = world.userRow(char);
      const stuff = schema99991.userStuffRow(char);
      const temp = schema99991.tempOneRow(char);
      const city = world.worldCityRows(char).find(r => Number(r[0]) === Number(char.cityWid));
      const updates = [row && schema99991.updateRow('Tb_user', row),
        stuff && schema99991.updateRow('Tb_user_stuff', stuff),
        temp && schema99991.updateRow('Tb_user_stuff_temp', temp),
        city && schema99991.updateRow('Tb_world_city', city)].filter(Boolean);
      return {
        reply: [507, 1],
        pushes: updates.length ? [[90005, updates, 0], [5026, world.scenePayload(world.widX(char.cityWid)-10, world.widY(char.cityWid)-10, world.widX(char.cityWid)+10, world.widY(char.cityWid)+10, serverId, char), 50]] : [],
        note: '角色命名成功并保存',
      };
    },

    /* 官方「创建角色3天内改名」通道；507 是通用改名，两者共用校验 */
    9009: (p) => {
      const name = String((Array.isArray(p) ? p[0] : p) || '').trim();
      if (!name || Array.from(name).length > 12) {
        return { reply: [9009, 0], pushes: [[90002, [9009, '名字需 2-12 个字'], 0]], note: '新手改名：名字无效' };
      }
      return doRename(9009, name);
    },

    /* 内政背景，客户端实测请求 [背景ID]，先同步数据库再返回成功。 */
    3687: (p) => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const bg = require('./cosmetic-bundle');
      const idBg = Array.isArray(p) && p.length === 1 ? Number(p[0]) : NaN;
      if (!c || !Number.isSafeInteger(idBg) || !bg.validBackground(c, idBg))
        return { reply: [3687, [0]], note: '内政背景校验失败' };
      c.playerBgId = idBg;
      const avatars = require('./avatar');
      const current = avatars.avatar(c);
      const bound = bg.boundFrame(c, current.icon);
      if (bound) c.headFrame = bound;
      world.saveChars(c);
      const row = schema99991.stuffExRow(c);
      const updates = row ? [schema99991.updateRow('Tb_user_stuff_ex', row)] : [];
      if (bound) {
        const stuff = schema99991.userStuffRow(c);
        if (stuff) updates.push(schema99991.updateRow('Tb_user_stuff', stuff));
      }
      const pushes = updates.length ? [[90005, updates, 0]] : [];
      if (bound) pushes.push([514, [Number(c.userid), avatars.avatarRow(c)], 0]);
      return { reply: [3687, [1]], pushFirst: true, pushes, note: '内政背景已保存' };
    },

    /* 个人简介：客户端实测 p=['文本', 0]（协议名 USER_SET_INTRODUCATION），写 char.introduction 并回 [1] */
    501: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const c = uid && world.getCharacter(uid, sid);
      const raw = Array.isArray(p) ? p[0] : p;
      const text = String(raw == null ? '' : raw).replace(/[\r\n\t]+/g, ' ').trim();
      if (!c) return { reply: [501, [0]], note: '个人简介设置失败：角色不存在' };
      if (Array.from(text).length > 100)
        return { reply: [501, [0]], pushes: [[90002, [501, '个人简介不能超过100个字'], 0]], note: '个人简介超长，已拒绝' };
      c.introduction = text;
      world.saveChars(c);
      const row = world.userRow(c);
      const pushes = row ? [[90005, [schema99991.updateRow('Tb_user', row)], 0]] : [];
      return { reply: [501, [1]], pushFirst: true, pushes, note: '个人简介已保存：' + text.slice(0, 30) };
    },

    /* 设置头像：客户端实测 p=[头像ID, [动态头像ID...]]，写 char.headIcon 并推 514 刷新 */
    993: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const c = uid && world.getCharacter(uid, sid);
      const icon = Number(Array.isArray(p) ? p[0] : p) || 0;
      const avatars = require('./avatar');
      if (!c || !avatars.setAvatar(c, icon, Array.isArray(p) ? p[1] : null))
        return { reply: [993, 0], note: '设置头像失败：参数无效' };
      world.saveChars(c);
      const stuff = schema99991.userStuffRow(c);
      const headUpdate = [Number(c.userid), avatars.avatarRow(c)];
      const pushes = [[514, headUpdate, 0]];
      if (stuff) pushes.unshift([90005, [schema99991.updateRow('Tb_user_stuff', stuff)], 0]);
      // Other clients cache 514 by role ID and need the updated portrait and frame.
      for (const { conn: peer, send } of LIVE.values()) {
        if (peer === conn || peer.kind !== 'game' || Number(resolveServerId(peer)) !== Number(sid)) continue;
        try { send(514, headUpdate, '玩家头像同步'); } catch (_) {}
      }
      return {
        reply: [993, 1],
        pushes,
        pushFirst: true,
        note: `头像已保存 ${icon}（武将 ${c.headIconHero}）`,
      };
    },

    58: (p) => {
      const r = world.extendCity(resolveUid(conn), resolveServerId(conn), p[0], p[1]);
      return { reply: [58, []], pushes: r.ok ? cityProgressPushes(r.char) : [],
        note: r.ok ? '城区扩建已保存' : '扩建拒绝：' + r.error };
    },

    56: (p) => {
      const wid = Number(Array.isArray(p) ? p[0] : p);
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const npc = world.npcCityAt(wid);
      if(Number(npc?.city_type)===6) {
        const r=require('./npc-siege').abandonPort(uid,sid,wid);
        if(!r.ok)return {reply:[56,[]],pushes:[[90002,[56,r.error==='army_present'?'码头上有部队，请先移走':'只能放弃自己占领的码头'],0]]};
        broadcastNpcCity(wid,sid,false,true,true);
        return {reply:[56,[]],note:'已放弃个人码头 '+wid};
      }
      const citySite=require('./city-siege').at(wid,sid);
      if(citySite?.district) {
        const r=require('./city-siege').abandonDistrict(uid,sid,wid);
        if(!r.ok)return {reply:[56,[]],pushes:[[90002,[56,r.error==='army_present'?'城区有部队，请先移走':'只能放弃自己的城区'],0]]};
        broadcastDistrictChange(sid,wid,conn);
        return {reply:[56,[]],pushes:[[90005,[[3,'Tb_world_city',wid]],0],
          [5028,world.sceneChange(wid,0,1,{serverId:sid}),0]],note:'已放弃城区 '+wid};
      }
      const r = world.abandonLand(uid, sid, wid);
      if (!r.ok) return { reply: [56, []], pushes:[[90002,[56,({not_owner:'只能放弃自己的土地',main_city:'主城城区不能放弃',army_present:'土地上有部队，请先移走再放弃',land_protected:'土地处于免战期，暂时无法放弃'}[r.error]||'土地暂时无法放弃')],0]], note: '弃地拒绝：' + r.error };
      const row = world.worldCityRows(r.char).find(x => Number(x[0]) === wid);
      const updates = r.removedFort
        ? [fortUpdates(r.char, r.removedFort.fort, true, r.removedFort.removedBuilds)]
        : (row ? [[90005, [schema99991.updateRow('Tb_world_city', row)], 0]] : []);
      if (r.removedFort) broadcastFort(r.char, r.removedFort.fort);
      return {
        reply: [56, []],
        pushes: updates.concat([[5028,world.sceneChange(wid,uid,r.level,{char:r.char}),0]]),
        note: '弃地倒计时已开始 ' + wid + '，截止 ' + r.endTime,
      };
    },
    // WORLD_CANCEL_DESERT_FIELD：地图放弃倒计时上的红色叉号。
    57: (p) => {
      const wid = Number(Array.isArray(p) ? p[0] : p);
      const r = world.cancelAbandonLand(resolveUid(conn), resolveServerId(conn), wid);
      if (!r.ok) return { reply: [57, []], pushes: [[90002, [57, r.error === 'already_expired' ? '放弃时间已结束' : '只能取消自己领地的放弃'], 0]], note: '取消弃地拒绝：' + r.error };
      const row = world.worldCityRows(r.char).find(x => Number(x[0]) === wid);
      return { reply: [57, []], pushes: (row ? [[90005, [schema99991.updateRow('Tb_world_city', row)], 0]] : []).concat([[5028, world.sceneChange(wid, r.char.userid, r.level, {char:r.char}), 0]]), note: '已取消放弃领地 ' + wid };
    },
    671: () => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const records = require('./hero-card-record').text(c);
      return { reply: [671, JSON.stringify(records)], note: '武将头像获取记录' };
    },

    511: () => {
      const xing = ['赵', '钱', '孙', '李', '周', '吴', '郑', '王', '冯', '陈'];
      const ming = ['子龙', '伯符', '公瑾', '孟德', '玄德', '云长', '翼德', '奉孝', '文远', '汉升'];
      const name = xing[Math.floor(Math.random() * xing.length)] + ming[Math.floor(Math.random() * ming.length)];
      return { reply: [511, JSON.stringify(name)], note: `随机名字 → ${name}` };
    },

    /* ★ 可跳过引导：5698 → null */
    5698: () => ({ reply: [5698, null], note: '可跳过引导' }),

    /* ★ 建号：2 [州id, ?, 名字, ...] → [1, <14 组表数据>] */
    2: (p) => {
      const regionId = Number(p[0]) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const pre = userid && world.getCharacter(userid, serverId);
      // 名字优先取本次报文，其次取落地界面 507 暂存的名字（客户端先命名后建号的情况）
      const supplied=Array.isArray(p) ? p[2] : null;
      const name=world.validRoleName(supplied) ||
        ((supplied == null || supplied === '') ? world.validRoleName(pre?.pendingName) : '');
      if (!userid) return { reply: [2, [0]], note: '建号失败：未登录' };
      if (!pre?.createTime && !name) return {reply:[2,[0]],
        pushes:[[90002,[2,'请先填写角色名字'],0]],note:'建号失败：未填写有效名字'};
      let char;
      try { char = world.createRole(userid, serverId, name, regionId); }
      catch (e) { return { reply: [2, [0]], note: `建号失败：${e.message}` }; }
      deliverSeasonReward(char);
      conn.nickname = char.name;
      let signIn = { claimed: false };
      try { signIn = require('./login-rewards').claim(userid, serverId); }
      catch (e) { logger.system('建角签到异常（已忽略，不影响落地）：' + e.message, { level: 'error' }); }
      if (signIn.claimed) logger.system('建角后签到已入库：' + JSON.stringify(signIn.record));
      let payload, testPushes = [];
      try {
        const grants = require('./test-grants');
        const groups = schema99991.groups({ char, serverId });
        testPushes = grants.splitSnapshot(groups[0], char);
        payload = [1, groups];
      } catch (e) {
        logger.system('建角数据同步失败：' + e.stack, { level: 'error' });
        payload = [1, []];
      }
      return {
        reply: [2, payload],
        note: `建号成功：${name}（账号 ${userid}，大区 ${serverId}，州 ${regionId}，主城 ${char.cityWid}）`,
        pushes: [[949, '[0,[],[]]', 30], [900, '[]', 60], ...testPushes],
      };
    },

    // 分城 50 [wid, name, 0]（客户端 WORLD_BUILD_BRANCH_CITY）
    50: (p) => {
      const cityWid = Number(p?.[0]) || 0;
      const name = String(p?.[1] || '').trim().slice(0, 16);
      const userid = resolveUid(conn), serverId = resolveServerId(conn);
      if (!userid) return { reply: [50, null], note: '分城建造失败：未登录' };
      const c = world.getCharacter(userid, serverId);
      if (!c) return { reply: [50, null], note: '分城建造失败：角色不存在' };
      const r = require('./city-siege').createSubcity(c, cityWid, name);
      if (!r.ok) {
        const msg = ({
          invalid_city_area: '请选择3×3九块连地，且不能与已有城池重叠',
          nine_owned_land_required: '分城需要3×3九块地全部归你，且不能有要塞/建筑',
          city_fallen: '主城已沦陷，请先反叛恢复主城',
          resources: '资源不足', decrees: '政令不足',
          city_busy: '请先完成当前建造/出征'
        })[r.error] || '分城建造条件不满足';
        return { reply: [50, null], pushes: [[90002, [50, msg], 0]], note: '分城建造失败：' + r.error };
      }
      const char = r.char, ops = [];
      ops.push([1, 'Tb_user_build', world.buildRow(r.build, char)]);
      ops.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(char)));
      const cityRow = schema99991.fortUserCityRow(char, { wid: r.createdCity });
      if (cityRow) ops.push([1, 'Tb_user_city', cityRow]);
      const effect = schema99991.subcityEffectRow(char, { wid: r.createdCity });
      if (effect) ops.push([1, 'Tb_build_effect_city', effect]);
      ops.push(schema99991.updateRow('Tb_user', world.userRow(char)));
      const area = new Set([r.createdCity, ...require('./city-siege').tiles(r.createdCity)]);
      for (const row of world.worldCityRows(char)) if (area.has(Number(row[0]))) ops.push([1, 'Tb_world_city', row]);
      broadcastCityMove({ char, oldWid: 0, wid: r.createdCity });
      return { reply: [50, null], pushes: [[90005, ops, 0], ...buildingProgressPushes(char)],
        note: '分城开始建造：' + cityWid + ' ' + (name || '') };
    },

    // 地图要塞 52 [wid, cfgId, name, widList, shareState, linkCityWid]
    52: (p) => {
      if([108,109,110,111].includes(Number(p?.[1]))) return garrisonBuildReply(conn,p,52);
      const r = fort.build(resolveUid(conn), resolveServerId(conn), p?.[0], p?.[1], p?.[2], p?.[4]);
      if (!r.ok) return {reply:[52,null], pushes:[[90002,[52,({
        policy_required:'请先学习采垦场政策', camp_land:'采垦场需要对应资源的三级及以上土地',
        camp_supply:'采垦场须位于主城或分城补给范围内', invalid_land:'请选择本人可建造的领地',
        build_point:'建筑点数不足', resources:'资源不足', unknown_fort:'未知建筑配置',
        share_policy:'请先解锁要塞共享并加入同盟'
      })[r.error] || '当前条件无法建造'],0]], note:'野外建造失败：' + r.error};
      broadcastFort(r.char, r.fort);
      return {reply:[52,null], pushes:[fortUpdates(r.char,r.fort)], note:'要塞开始建造'};
    },
    163: (p) => garrisonBuildReply(conn,p,163),
    53: (p) => {
      const r = fort.remove(resolveUid(conn), resolveServerId(conn), p?.[0], false);
      if (!r.ok) return {reply:[53,null], note:'拆除要塞失败：' + r.error};
      broadcastFort(r.char, r.fort);
      return {reply:[53,null], pushes:[fortUpdates(r.char,r.fort,true,r.removedBuilds)], note:'要塞已拆除'};
    },
    54: (p) => {
      const uid=resolveUid(conn), sid=resolveServerId(conn), wid=Number(p?.[0]);
      const c=world.getCharacter(uid,sid), sub=(c?.subcities||[]).find(s=>Number(s.wid)===wid&&s.garrisonConfigId);
      if(sub) {
        const b=(c.builds||[]).find(x=>Number(x.cityWid)===wid&&Number(x.buildId)===100&&Number(x.state)&&!Number(x.previousLevel));
        const r=b&&world.cancelBuild(uid,sid,b.id,wid);
        if(!r?.ok||!r.removedCity)return {reply:[54,null],note:'取消戍城失败'};
        const ops=[[3,'Tb_user_city',wid],[3,'Tb_build_effect_city',wid],
          ...r.removedBuildIds.map(id=>[3,'Tb_user_build',id]),
          schema99991.updateRow('Tb_user_res',schema99991.resRow(c)),
          schema99991.updateRow('Tb_user',world.userRow(c)),
          ...world.worldCityRows(c).map(row=>[1,'Tb_world_city',row])];
        ops.unshift(...[wid,...r.removedTiles].map(w=>[3,'Tb_world_city',w]));
        broadcastCityMove({char:c,oldWid:wid,oldTiles:r.removedTiles,wid:0});
        return {reply:[54,null],pushes:[[90005,ops,0]],note:'已取消戍城建造'};
      }
      const r = fort.remove(resolveUid(conn), resolveServerId(conn), p?.[0], true);
      if (!r.ok) return {reply:[54,null], note:'取消建造要塞失败：' + r.error};
      broadcastFort(r.char, r.fort);
      return {reply:[54,null], pushes:[fortUpdates(r.char,r.fort,true,r.removedBuilds)], note:'已取消建造要塞'};
    },

    /* ★ 建造：13 [cityWid, buildId, 0, level, 0, 0] */
    851: (p) => {
      const uid=resolveUid(conn), sid=resolveServerId(conn);
      if(!uid)return {reply:[851,null],note:'迁城失败：未登录'};
      const r=require('./city-siege').move(uid,sid,Number(p[0]));
      if(!r.ok)return {reply:[851,null],pushes:[[90002,[851,({subcity_not_found:'请选择已建成的分城',city_fallen:'主城已沦陷，无法迁城',move_cooldown:'迁城冷却中',city_busy:'请先完成建筑、出征和征兵',city_under_attack:'目标或主城正在遭受攻击',foreign_county:'目标所在郡城被其他同盟占领',nation_protected:'目标郡处于国家保护状态，非本国成员无法迁城',currency:'玉符不足'})[r.error]||'迁城条件不满足'],0]],note:'迁城失败：'+r.error};
      const c=r.char, ops=[];
      const cs851=require('./city-siege');
      const delWids=[r.oldWid,...cs851.tiles(r.oldWid),r.wid,...cs851.tiles(r.wid)];
      for(const w of delWids) ops.push([3,'Tb_world_city',w]);
      ops.push([3,'Tb_user_city',r.oldWid],[3,'Tb_build_effect_city',r.oldWid],
        [3,'Tb_user_city',r.wid],[3,'Tb_build_effect_city',r.wid]);
      for(const id of r.oldArmyIds)ops.push([3,'Tb_army',id]);
      // 迁城被顶掉的分城建筑（分城府 buildId=12 等）必须从客户端删掉，否则残留在新主城建筑列表里
      for(const id of r.removedBuildIds||[])ops.push([3,'Tb_user_build',id]);
      // ★ 客户端 90005 约定：op1=[1,表,完整行]只用于新行；已存在的行必须用 op2=updateRow 稀疏更新。
      //   之前整包用 op1 推已存在行 → 客户端 Tb_user.city_wid 没变（仍指旧主城），旧主城又被删 → 主城数据全空。
      ops.push(schema99991.updateRow('Tb_user', world.userRow(c)));
      ops.push([1,'Tb_user_city', world.userCityRow(c)]);
      const delSet=new Set(delWids.map(Number));
      for(const row of world.worldCityRows(c)) {
        const w=Number(row[0]);
        ops.push(delSet.has(w) ? [1,'Tb_world_city',row] : schema99991.updateRow('Tb_world_city', row));
      }
      for(const b of c.builds||[]) ops.push(schema99991.updateRow('Tb_user_build', world.buildRow(b,c)));
      const effectRow=schema99991.cityEffectRow(c); if(effectRow) ops.push([1,'Tb_build_effect_city',effectRow]);
      for(const sub of c.subcities||[]){ const e=schema99991.subcityEffectRow(c,sub); if(e) ops.push(schema99991.updateRow('Tb_build_effect_city', e)); }
      for(const a of c.armies||[]) ops.push([1,'Tb_army', schema99991.armyRow(c,a)]);
      for(const row of schema99991.heroRows(c,c.heroes||[])) ops.push(schema99991.updateRow('Tb_hero', row));
      ops.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(c)));
      try{ ops.push(schema99991.updateRow('Tb_user_city_belong_npc_city', world.cityBelongRow(c))); }catch(_e){}
      broadcastCityMove(r);
      return {reply:[851,null],pushes:[[90005,ops,0]],note:'迁城完成'};
    },
    13: (p) => {
      const cityWid = Number(p[0]) || 0;      // ★ 必须透传：兵营/建筑按城隔离
      const buildId = Number(p[1]);
      const level = Number(p[3]) || 1;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [13, null], note: '建造失败：未登录' };
      const r = world.addBuild(userid, serverId, buildId, level, cityWid);
      if (!r.ok) return { reply: [13, null], note: `建造失败：${r.error}` };
      const pushes13 = [[90005, [r.isNew
        ? [1, 'Tb_user_build', world.buildRow(r.build, r.char)]
        : schema99991.updateRow('Tb_user_build', world.buildRow(r.build, r.char))], 30]];
      pushes13.push([90005, [schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], 30]);
      if(r.createdCity) {
        const f=schema99991.fortUserCityRow(r.char,{wid:r.createdCity});
        if(f)pushes13.push([90005,[[1,'Tb_user_city',f],schema99991.updateRow('Tb_user',world.userRow(r.char))],0]);
        broadcastCityMove({char:r.char,oldWid:0,wid:r.createdCity});
      }
      pushes13.push(...buildingProgressPushes(r.char));
      return {
        reply: [13, null],
        pushes: pushes13,
        note: `大区 ${serverId} 建造 ${buildId}（${level} 级）`
          + (r.cost
            ? `，扣 木${r.cost.wood}/石${r.cost.stone}/铁${r.cost.iron}，余额木${r.resBefore.wood}→${r.res.wood}/石${r.resBefore.stone}→${r.res.stone}/铁${r.resBefore.iron}→${r.res.iron}`
            : '（无消耗配置，未扣）')
          + `，施工 ${r.durationSeconds}s${r.durationInferred ? '（缺失耗时兜底）' : ''}`
          + (Number(buildId) === 30 ? '，兵营效果在施工完成后生效' : ''),
      };
    },

    16: (p) => {
      const args = Array.isArray(p) ? p : [p];
      const cityWid = Number(args[0]) > 1000000 ? Number(args[0]) : 0;
      const id = Number(cityWid ? args[1] : args[0]);
      const r = world.cancelBuild(resolveUid(conn), resolveServerId(conn), id, cityWid);
      if(r.ok&&r.removedCity) {
        const ops=[[3,'Tb_user_city',r.removedCity],[3,'Tb_build_effect_city',r.removedCity],
          ...r.removedBuildIds.map(id=>[3,'Tb_user_build',id]),
          schema99991.updateRow('Tb_user_res',schema99991.resRow(r.char)),
          schema99991.updateRow('Tb_user',world.userRow(r.char)),
          ...world.worldCityRows(r.char).map(row=>[1,'Tb_world_city',row])];
        ops.unshift(...[r.removedCity,...(r.removedTiles||require('./city-siege').tiles(r.removedCity))].map(w=>[3,'Tb_world_city',w]));
        broadcastCityMove({char:r.char,oldWid:r.removedCity,oldTiles:r.removedTiles,wid:0});
        return {reply:[16,null],pushes:[[90005,ops,0]],note:'分城建设已取消'};
      }
      return { reply: [16, null], pushes: r.ok ? [
        [90005, [schema99991.updateRow('Tb_user_build', world.buildRow(r.build, r.char)), schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], 0],
        ...buildingProgressPushes(r.char), ...fortBuildingSync(r),
      ] : [], note: r.ok ? '已取消建筑施工' : '取消施工拒绝：' + r.error };
    },

    /* ★ 立即完成：19 [buildId, 0] */
    19: (p) => {
      const buildId = Number(p[0]);
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [19, null], note: '立即完成失败：未登录' };
      const r = world.finishBuild(userid, serverId, buildId);
      if (!r.ok) {
        if (r.error === 'hufu_not_enough') {
          return { reply: [19, null], pushes: [[90002, [19, '虎符不足'], 0]],
            note: `立即完成失败：虎符不足（需 ${r.need}，有 ${r.have}）` };
        }
        return { reply: [19, null], note: `立即完成失败：${r.error}` };
      }
      const pushes19 = [[90005, [schema99991.updateRow('Tb_user_build', world.buildRow(r.build, r.char))], 30]];
      if (Number(r.hufuCost) > 0) {
        pushes19.push([90005, [economyUpdate('Tb_user', world.userRow(r.char), ['hufu_cur'])], 25]);
      }
      pushes19.push(...buildingProgressPushes(r.char, [r.build.buildId]));
      pushes19.push(...buildingCompletionPushes(r.char, r.gameLog ? [r.gameLog] : []));
      pushes19.push([90005, [schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], '建筑完成资源同步']);
      pushes19.push(...fortBuildingSync(r),...siegeBuildingPushes(r.char,r.build));
      if ([12,100].includes(Number(r.build.buildId))) pushes19.push([90005, [schema99991.updateRow('Tb_user_farm',farm.farmRow(r.char))], '政令上限同步']);
      if (Number(r.build.buildId) === 30) pushes19.push(...barracksHpPush(r.char));
      if (Number(r.build.buildId) === 40) pushes19.push(...drillEnergyPush(r.char));
      return {
        reply: [19, null],
        pushes: pushes19,
        pushFirst: true,
        note: `大区 ${serverId} 建筑 ${buildId} 立即完成`
          + (Number(r.levels) > 1 ? `（连升 ${r.levels} 级）` : '')
          + (Number(r.hufuCost) > 0 ? `，扣 ${r.hufuCost} 虎符` : '')
          + (Number(buildId) === 30 ? '，兵营效果在施工完成后生效' : ''),
      };
    },

    /* 300 CARD_SWITCH_COUNT_ROTATE：[卡包状态主键, 当前轮换计数, 前进轮数] */
    300: (p) => {
      const r = world.rotateCardPack(resolveUid(conn), resolveServerId(conn), p[0], p[1], p[2]);
      const pushes = [];
      if (r.char && Number(p[0]) === 48100) {
        const updates = [[2, 'Tb_user_card_extract', [0, 48100, 29, r.count]]];
        if (r.ok) updates.unshift([2, 'Tb_user', [0, r.char.userid, 20, r.hufu]]);
        pushes.push([90005, updates, 0]);
      }
      return {
        reply: [300, r.ok ? {} : null], pushes, pushFirst: true,
        note: r.ok ? `名将轮换扣 ${r.cost} 虎符，余 ${r.hufu}，轮换计数 ${r.count}` : `名将轮换失败 ${r.error}`,
      };
    },

    /* 302 CARD_SET_ALL_NOT_NEW：原服回 null；退出招募页时清掉所有卡包 is_new */
    302: () => {
      const r = world.setCardsNotNew(resolveUid(conn), resolveServerId(conn));
      return { reply: [302, null], note: r.ok ? '卡包 is_new 已全部清除' : '卡包 is_new 清除失败：无角色' };
    },

    /* ★ 抽卡：301 [卡包id, 流水号, ?, ?, 抽数, 卡包id, ?, 0, 1]
     *   回 [流水号, [[实例id|0, 武将id, 等级, 0,0,0]...], 0, 卡包id, 0]
     *   新武将入库（实例 id 由服务端分配），重复的给已有实例
     *
     *   2026-12-02 对齐原服实测：
     *   - 新武将回 [0, heroId, 24, 0,0,0]，重复回 [实例id, heroId, 0,0,0,0]
     *   - 90005 必须先于 301 回包发出（原服早约 150ms），客户端 onCallback(301)
     *     里会立刻读 Tb_hero，晚了就取不到刚抽的武将 → 弹错误
     *   - 90005 里 Tb_hero 与 Tb_hero_temp 成对插入（图鉴/新武将红点要后者）
     */
    301: (p) => {
      const serial = Number(p[1]) || 0;
      const p0 = Number(p[0]) || 0;
      const p5 = Number(p[5]) || 0;
      // p[0] = 招募页主包（决定价格），p[5] = 当前选中的阵营/条件子池（决定池子）。
      // 例：名将页选「东吴」时是 [801, ..., 1902, ...] —— 价格仍按 801 算 200/950，
      // 池子取 1902（29 名吴将）。p[0] 连配置都对不上时才退回 p[5]。
      const packId = world.cardPack(p0) ? p0 : (world.cardPack(p5) ? p5 : p0);
      // 8.3.8 实测：五连报文 [801, 流水, 1, 2, 5, 池, 2, 0, 1]（p2=1 为玉符/虎符五连）。
      // 免费金币包 281 汉末三国 五连实测 [281, 52603, 2, 2, 5, 281, 2, 0, 1]，
      // 单抽 p2=0。p2=操作类型：0=单抽，1=五连，2=免费/金币包五连；
      // p3=转化星级，p4=转化消耗类型，均不是抽数或五连标志。
      const p3 = Number(p[3]) || 0;
      const opType = Number(p[2]) || 0;
      let count = (opType === 1 || opType === 2) ? 5 : 1;
      count = Math.max(1, Math.min(10, count));
      // 重连后首帧票据可能还没匹配到 token，用「同 IP 最近登录的账号」兜底，避免白扣一次抽卡
      const userid = resolveUid(conn);
      if (!conn.sdkuid && userid) conn.sdkuid = userid;
      const serverId = resolveServerId(conn);
      // 抽卡逻辑下沉到 world.drawHeroes（可单测），返回 301 的 rows 与需推 90005 的新武将
      // getTransferParam 返回“选中的星级减一”；消耗类型(p4)非零才表示勾选转化经验。
      // p[8]=autoTransfer4XP 是官方「4星单独开关」，但客户端未勾选时也默认发 1（TRANSFER_4_START_XP_EXCLUDE
      // 未设置=0），会让范围失效（选3星也转4星）。本服口径：范围说了算——选「N星及以下」只转 ≤N★，
      // p3=3（4星及以下行）才转 4★；p8 仅保留协议兼容、不再参与上限计算。
      const maxConvertStar = require('./season-rules').rulesForId(serverId).recruitConvertMaxStar;
      let convertMaxStar = 0;
      if (Number(p[4]) > 0) {
        convertMaxStar = Math.min(maxConvertStar, Math.max(1, p3 + 1));
      }
      const r = world.drawHeroes(userid, serverId, count, packId, p5, { convertMaxStar });
      const rows = r.rows || [];
      const newHeroes = r.newHeroes || [];
      const pushes = [];
      // 抽到 5 星武将：主界面跑马灯「恭喜 X 招募到5星武将 Y」官方 2200 type=2。
      if (r.ok && r.char) {
        try {
          const announced = new Set();
          for (const row of rows) {
            const hid = Number(row && row[1]) || 0;
            if (!hid || announced.has(hid)) continue;
            if (world.heroStarOf(hid) !== 5) continue;
            announced.add(hid);
            require('./rolling-notice').send(serverId, [2, String(r.char.name || ''), world.heroNameOf(hid)], '抽卡五星跑马灯');
          }
        } catch (e) {
          logger.system('抽卡五星跑马灯失败：' + e.message, { level: 'warn' });
        }
      }
      // 按需生成推送给客户端的行（userUnionRows / stuffExRow / heroRowsWithTemp / cardExtractRows），
      // 不再为一次抽卡建整张 356 表索引（tableIndex）。

      // 抽卡扣除虎符或四通玉符后同步对应 Tb_user 余额列。
      if (r.ok && r.char && Number(r.currencyUsed) > 0 && ['hufu', 'yufu'].includes(r.currencyKey)) {
        try {
          const uRow = schema99991.userUnionRows(r.char).Tb_user;
          if (uRow) {
            const cols = schema99991.tableColumns('Tb_user');
            const i = cols.indexOf(r.currencyKey === 'yufu' ? 'yuan_bao_cur' : 'hufu_cur');
            if (i >= 0) {
              const fixed = uRow.slice();
              fixed[i] = Number(r.char.res?.[r.currencyKey]) || 0;
              pushes.push([90005, [schema99991.updateRow('Tb_user', fixed)], 0]);
            }
          }
        } catch (e) {
          logger.system(`抽卡扣${r.currencyKey === 'yufu' ? '四通玉符' : '虎符'}推送失败：${e.message}`, { level: 'error' });
        }
      }

      // 扣招募信/活动招募信后必须推 Tb_user_stuff_ex，否则界面不改数、可以无限抽
      if (r.ok && r.char && Number(r.letterUsed) > 0) {
        try {
          const exRow = schema99991.stuffExRow(r.char);
          if (exRow) {
            pushes.push([90005, [schema99991.updateRow('Tb_user_stuff_ex', exRow)], 0]);
          }
        } catch (e) {
          logger.system(`抽卡扣招募信推送失败：${e.message}`, { level: 'error' });
        }
      }

      // 重复卡转化的战法经验与扣铜钱共用同一份 Tb_user_res，合并为一次推送（原两段重复整行推送）
      if (r.char && (rows.some((x) => x[0] === 0) || (r.cost && r.cost.resourceKey === 'money'))) {
        try {
          pushes.push([90005, [schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], 0]);
        } catch (e) {
          logger.system(`抽卡战法经验推送失败：${e.message}`, { level: 'error' });
        }
      }
      // 新武将的 DB 行：一次 build 全部取完，避免 10 连抽时反复序列化全表
      if (newHeroes.length && r.char) {
        let batch = [];
        try {
          const heroTables = schema99991.heroRowsWithTemp(r.char, newHeroes);
          const heroMap = new Map((heroTables.heroRows || []).map((row) => [Number(row[0]), row]));
          const tempMap = new Map((heroTables.heroTempRows || []).map((row) => [Number(row[0]), row]));
          for (const h of newHeroes) {
            const hr = heroMap.get(Number(h.id));
            if (hr) batch.push([1, 'Tb_hero', hr]);
            const ht = tempMap.get(Number(h.id));
            if (ht) batch.push([1, 'Tb_hero_temp', ht]);
          }
        } catch (e) {
          logger.system(`抽卡 90005 组装失败：${e.message}`, { level: 'error' });
          batch = [];
        }
        if (batch.length) pushes.push([90005, batch, 0]);
      }

      if (r.ok && r.char && Number(packId) === 801 && rows.some(x => x[5] === 1)) {
        const cols = schema99991.tableColumns('Tb_user_stuff_temp_one');
        pushes.push([90005, [[2, 'Tb_user_stuff_temp_one', [
          0, r.char.userid, cols.indexOf('card_extract_801_double_count'), Number(r.char.card801DoubleCount) || 0
        ]]], 0]);
      }
      if (r.ok && r.char) {
        const extractRows = schema99991.cardExtractRows(r.char);
        // 一次抽卡只会改动当前卡包行（drawHeroes 写 cardExtractInfo[String(packId)]）。
        // 原先把全部 14~15 个卡包行都推 90005，客户端逐行同步派发更新（单行 14~31ms，
        // 实测一次五连 200~430ms 主线程卡顿）；只推当前卡包行，异常时退回全量。
        let extractPushRows = extractRows;
        try {
          const exWayIdx = schema99991.tableColumns('Tb_user_card_extract').indexOf('refresh_way_id');
          if (exWayIdx >= 0) {
            const onlyRow = extractRows.filter(row => Number(row[exWayIdx]) === Number(packId));
            if (onlyRow.length) extractPushRows = onlyRow;
          }
        } catch (e) { /* 保守退回全量 */ }
        if (extractPushRows.length) pushes.push([90005, extractPushRows.map(row => schema99991.updateRow('Tb_user_card_extract', row)), 0]);
      }
      if (!r.ok) {
        if (r.error === 'yufu_not_enough' && world.isRedBeautyPack(packId)) {
          pushes.push([90002, [301, '四通玉符不足，无法招募红颜卡包'], 0]);
        }
        if (r.error === 'pack_limit_reached' && Number(packId) === 281) {
          const msg = Number(r.remaining) > 0
            ? `汉末三国卡包本期剩余${r.remaining}次，招募次数不足`
            : '汉末三国卡包本期招募次数已用完，每日0点、12点刷新';
          pushes.push([90002, [301, msg], 0]);
        }
        logger.system(`抽卡 301 失败：身份=${userid || '未识别'}，包${packId}${r.poolId ? '→池' + r.poolId : ''}，原因=${r.error || '未知'}`, { level: 'warn', connId: conn.id });
      }
      return {
        reply: [301, [serial, rows, r.ok ? 0 : 1, r.poolId || packId, 0]],
        pushes,
        pushFirst: true,
        note: `抽卡[包${packId}${r.packName ? '/' + r.packName : ''}`
          + `${r.poolName ? '→' + r.poolName : ''}${r.poolId ? '(poolId=' + r.poolId + ')' : ''}] ${count} 次(p3=${p3},p4=${Number(p[4]) || 0})：`
          // rows 首元素非 0 = 新卡（uid），为 0 = 重复转化经验
          + `${rows.map((x) => `${x[1]}${x[0] ? '' : '(重复)'}`).join(', ') || '无'}`
          + (r.paidWith === 'recruitLetter'
            ? ` 扣招募信${r.cost.num}(余${r.recruitLetters})`
            : r.paidWith === 'activityRecruitLetter'
              ? ` 扣活动招募信${r.cost.num}(余${r.activityRecruitLetters})`
              : Number(r.currencyUsed) > 0
                ? ` 扣${r.currencyKey === 'yufu' ? '四通玉符' : r.currencyKey === 'money' ? '铜钱' : '虎符'}${r.currencyUsed}`
                : ' 免费包')
          + (r.fallback ? ' [兜底池:该包未绑定武将]' : '')
          + (r.mainPool ? ' [主池:3-5星权重6/30/64]' : '')
          + (r.pityMax ? ` [保底 ${r.pity}/${r.pityMax}${r.guaranteedCount ? ' 本批触发' : ''}]` : '')
          + (r.ok ? '' : ` 失败：${r.error}${['hufu_not_enough', 'yufu_not_enough'].includes(r.error) ? `(需${r.cost.num}/有${r.balance})` : ''}`),
      };
    },

    /* ★ 上阵：30
     *   原服报文形如 [cityWid, userid, heroUid, pos]，早期样本形如 [cityWid, heroUid, armyId, pos]。
     *   不猜位置：用角色数据反查 —— 能在 Tb_hero 里找到的是 heroUid，
     *   能在部队表里找到的是 armyId，1..3 里最后出现的是位置。
     *   之前固定按 p[1]=heroUid/p[2]=armyId 取，一旦报文是另一种顺序就永远 hero_not_found，
     *   表现为「城池里配置武将点了没反应」。
     */
    30: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const char = world.getCharacter(userid, serverId);
      if (!char) return { reply: [30, [0]], note: '上阵失败：无角色' };
      const nums = (Array.isArray(p) ? p : []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
      // 原服两种形态：4 元素 [cityWid, heroUid, armyId, pos]、
      //              5 元素 [cityWid, userid, heroUid, armyId, pos]。
      // 不能只靠「在存档里找得到」来认 armyId —— 客户端点第 2~9 支部队时，
      // 存档里还没有那支，旧逻辑会 fallback 到主力，界面与存档就此错位。
      // 部队总览可能把分城/要塞的 cityWid 放在 p[0]；仍按当前主城算 cityBase
      // 会把 armyId 认成主城 1 队，表现为「从总览拖到别的部队没反应」。
      const reqCity = Number(p[0]) || 0;
      const ownedCity = reqCity === Number(char.cityWid)
        || (char.subcities || []).some(f => Number(f.wid || f.cityWid) === reqCity)
        || (char.forts || []).some(f => !Number(f.endTime) && Number(f.wid || f.cityWid) === reqCity);
      const cityBase = Number(ownedCity ? reqCity : char.cityWid || 0) * 10;
      const heroUid = [
        nums.find((n) => (char.heroes || []).some((h) => Number(h.id) === n)),
        Number(p[2]) || 0, Number(p[1]) || 0, Number(p[3]) || 0,
      ].find((n) => n > 0 && (char.heroes || []).some((h) => Number(h.id) === n)) || 0;
      let armyId = [
        nums.find((n) => n > cityBase && n <= cityBase + 9),
        nums.find((n) => (char.armies || []).some((a) => Number(a.armyId) === n)),
      ].find((n) => n > 0) || world.armyIdOf(char.cityWid || 0);
      // 部队总览跨队拖动时，目标 armyId 在 p[2]/p[3]；若目标城是分城/要塞，
      // 上面的主城范围找不到它，会 fallback 回主城 1 队。这里直接按报文取一次。
      const directArmy = Number(p.length >= 5 ? p[3] : p[2]) || 0;
      const directBase = Math.floor(directArmy / 10);
      const directOwned = directBase === Number(char.cityWid)
        || (char.subcities || []).some(f => Number(f.wid || f.cityWid) === directBase)
        || (char.forts || []).some(f => !Number(f.endTime) && Number(f.wid || f.cityWid) === directBase);
      if (directArmy > 0 && directOwned && directArmy % 10 >= 1 && directArmy % 10 <= 9) armyId = directArmy;
      const pos = nums.filter((n) => n >= 1 && n <= 3).pop() || 1;
      const r = world.setArmyHero(userid, serverId, heroUid, armyId, pos);
      if (!r.ok) {
        const message = r.error === 'army_command_exceeded' ? '部队统率超过上限，请调整阵容'
          : r.error === 'hero_command_missing' ? '武将统率配置缺失' : '';
        return { reply: [30, [armyId]], pushes: message ? [[90002, [30, message], 0]] : [],
          note: `上阵失败：${r.error}（报文 ${JSON.stringify(p)}）` };
      }
      const pushes = [];
      // 换队上阵时，新旧两支部队的 Tb_army 都要刷。
      // ★ 部队是本次新建的（客户端 Tb_army 里没有这行）必须用「插入」，
      //   推「更新」会被客户端丢弃（日志实锤 recieve UPDATE request, but found no entry），
      //   紧接着的 Tb_hero 更新又指向不存在的部队 → ArmyListDetail 解包 None 崩栈。
      for (const a of (r.changedArmies || [r.army])) {
        const ar = schema99991.armyRow(r.char, a);
        if (!ar) continue;
        const isNew = a === r.army && r.created;
        pushes.push([90005, [isNew ? [1, 'Tb_army', ar] : schema99991.updateRow('Tb_army', ar)], 40]);
      }
      // 新上阵的 + 被换下的武将，Tb_hero 都要刷（以前只推前者，旧武将仍显示「在队」）
      pushes.push(...heroRowsPush(r.char, [r.hero].concat(r.displaced || []), 60));
      // 被顶替下阵的武将兵力压回 100 并返还 80% 征兵资源，资源行同步刷新。
      if (r.refund && r.refund.soldiers > 0)
        pushes.push([90005, [schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], 70]);
      return {
        reply: [30, [armyId]],
        pushes,
        note: `武将 ${heroUid} 上阵到部队 ${armyId} 位置 ${pos}（刷新 ${(r.changedArmies || [r.army]).length} 支部队 / ${1 + (r.displaced || []).length} 名武将）`,
      };
    },

    /* ★ 下阵：31
     *   原服实测 send = [cityWid, armyId, pos]，**没有 heroUid**（407031 = 城 wid*10+1）。
     *   回包 = [[armyId], 当前兵力, 0, 兵力上限, 上限, 0]（首元素是数组，不是裸 id）。
     *   早期样本有 [cityWid, heroUid, pos] 的形态，两条都兼容。
     */
    31: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const char = world.getCharacter(userid, serverId);
      if (!char) return { reply: [31, [[0], 0, 0, 0, 0, 0]], note: '下阵失败：无角色' };
      const p1 = Number(p[1]) || 0;
      const isArmyId = (char.armies || []).some((a) => Number(a.armyId) === p1);
      const nums = (Array.isArray(p) ? p : []).map(Number).filter((n) => Number.isFinite(n) && n > 0);
      const armyId = isArmyId
        ? p1
        : (nums.find((n) => (char.armies || []).some((a) => Number(a.armyId) === n))
          || world.armyIdOf(char.cityWid || 0));
      const pos = Number(p[2]) || nums.filter((n) => n >= 1 && n <= 3).pop() || 1;
      const r = isArmyId
        ? world.removeArmyHeroByPos(userid, serverId, armyId, pos)
        : world.removeArmyHero(
          userid, serverId,
          nums.find((n) => (char.heroes || []).some((h) => Number(h.id) === n)) || p1,
          armyId,
        );
      const army = (r && r.army) || (char.armies || []).find((a) => Number(a.armyId) === Number(armyId)) || {};
      const sumOf = (key) => ['front', 'middle', 'base'].reduce((acc, k) => {
        const h = ((r && r.char) || char).heroes || [];
        const one = h.find((x) => Number(x.id) === Number(army[k]));
        return acc + (one ? Number(one[key] || 0) : 0);
      }, 0);
      if (!r || !r.ok) {
        return {
          reply: [31, [[armyId], sumOf('hp'), 0, sumOf('hpMax'), sumOf('hpMax'), 0]],
          note: `下阵失败：${r && r.error}（报文 ${JSON.stringify(p)}）`,
        };
      }
      const pushes = [];
      const ar = schema99991.armyRow(r.char, army);
      if (ar) pushes.push([90005, [schema99991.updateRow('Tb_army', ar)], 40]);
      pushes.push(...heroRowsPush(r.char, r.hero ? [r.hero] : [], 60));
      // 下阵：兵力压回待命保底 100（超出部分损失），返还 80% 征兵资源 → 资源行同步刷新。
      if (r.refund && r.refund.soldiers > 0)
        pushes.push([90005, [schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], 70]);
      return {
        reply: [31, [[armyId], sumOf('hp'), 0, sumOf('hpMax'), sumOf('hpMax'), 0]],
        pushes,
        note: `部队 ${armyId} 位置 ${pos} 下阵（武将 ${r.removedUid || '无'}）`,
      };
    },

    /* ★ 换位/跨队交换：32
     *   客户端 requestSwitchHero 报文 = [cityWid, armyId1, pos1, armyId2, pos2]
     *   （同队时 armyId1 == armyId2；跨队时第二支部队和位置在 p[3]/p[4]）。
     *   旧实现只取 p[1] 一支部队，把跨队拖动当成同队换位，表现成上下拖没反应。
     *   兼容旧形态（p[3] 是 heroUid 或 3/4 元素报文）。
     */
    32: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const char = world.getCharacter(userid, serverId);
      if (!char) return { reply: [32, [0]], note: '换位失败：无角色' };
      const raw = Array.isArray(p) ? p : [];
      const nums = raw.map((n) => Number(n)).filter((n) => Number.isFinite(n) && n > 0);
      const cityBase = Number(char.cityWid || 0) * 10;
      const ownedBase = (base) => base === Number(char.cityWid)
        || (char.subcities || []).some((f) => Number(f.wid || f.cityWid) === base)
        || (char.forts || []).some((f) => !Number(f.endTime) && Number(f.wid || f.cityWid) === base);
      const looksArmyId = (v) => {
        const id = Number(v) || 0;
        if (!(id > 0)) return false;
        const base = Math.floor(id / 10);
        const seq = id - base * 10;
        return seq >= 1 && seq <= 9 && ownedBase(base);
      };
      const looksPos = (v) => [1, 2, 3].includes(Number(v));
      const failText = (error) => {
        if (error === 'army_command_exceeded') return '部队统率超过上限，请调整阵容';
        if (error === 'hero_command_missing') return '武将统率配置缺失';
        if (error === 'army_locked_by_drill_ground') return '该部队尚未解锁';
        if (error === 'front_locked_by_vanguard_camp') return '前锋位置尚未解锁';
        if (error === 'invalid_army_position') return '部队位置无效';
        if (error === 'slot_empty') return '目标位置没有武将';
        return '';
      };
      const heroUidInChar = nums.find(
        (n) => (char.heroes || []).some((h) => Number(h.id) === n)
      ) || 0;
      let r;
      let armyId;
      let detail = '';
      if (raw.length >= 5 && looksArmyId(raw[1]) && looksPos(raw[2])
        && looksArmyId(raw[3]) && looksPos(raw[4])) {
        const a1 = Number(raw[1]) || 0;
        const n1 = Number(raw[2]) || 0;
        const a2 = Number(raw[3]) || 0;
        const n2 = Number(raw[4]) || 0;
        armyId = a1;
        r = world.swapArmyHeroes(userid, serverId, a1, n1, a2, n2);
        detail = a1 === a2
          ? `部队 ${a1} 位置 ${n1}↔${n2}`
          : `部队 ${a1} 位置 ${n1} ↔ 部队 ${a2} 位置 ${n2}`;
      } else {
        armyId = [
          nums.find((n) => n > cityBase && n <= cityBase + 9),
          nums.find((n) => (char.armies || []).some((a) => Number(a.armyId) === n)),
        ].find((n) => n > 0) || world.armyIdOf(char.cityWid || 0);
        const posList = nums.filter((n) => n >= 1 && n <= 3);
        const toPos = posList.length ? posList[posList.length - 1] : 1;
        if (heroUidInChar) {
          r = world.setArmyHero(userid, serverId, heroUidInChar, armyId, toPos);
          detail = `武将 ${heroUidInChar} 上阵到部队 ${armyId} 位置 ${toPos}`;
        } else {
          const fromPos = posList.length > 1 ? posList[0] : toPos;
          r = world.swapArmySlots(userid, serverId, armyId, fromPos, toPos);
          detail = `部队 ${armyId} 位置 ${posList.join('↔') || toPos}`;
        }
      }
      if (!r || !r.ok) {
        const err = r && r.error;
        const message = failText(err);
        return {
          reply: [32, [armyId || 0]],
          pushes: message ? [[90002, [32, message], 0]] : [],
          note: `换位失败：${err}（报文 ${JSON.stringify(p)}）`,
        };
      }
      const pushes = [];
      const armies = r.armies || (r.army ? [r.army] : []);
      const createdSet = new Set((r.createdArmies || []).map(Number));
      for (const a of armies) {
        const ar = schema99991.armyRow(r.char, a);
        if (!ar) continue;
        const isNew = createdSet.has(Number(a.armyId));
        pushes.push([90005, [isNew ? [1, 'Tb_army', ar] : schema99991.updateRow('Tb_army', ar)], 40]);
      }
      // 换位/跨队后武将的 armyId/pos 都变了，相关 Tb_hero 都要刷。
      const inArmy = [];
      for (const a of armies) {
        for (const k of ['front', 'middle', 'base']) {
          const h = (r.char.heroes || []).find((x) => Number(x.id) === Number(a[k]));
          if (h && !inArmy.includes(h)) inArmy.push(h);
        }
      }
      pushes.push(...heroRowsPush(r.char, inArmy, 60));
      return {
        reply: [32, [armyId || (r.army && r.army.armyId) || 0]],
        pushes,
        note: `${detail || '换位'}（跨队/换位成功）`,
      };
    },

    /* ★ 取消征兵：35 [heroUid,...] → 原服回与请求等长的数字数组（每将一项）
     *   铁证 log_old_5.txt 21:17:40：SEND [947303, 1192611] → RECV [4281, 3365]；
     *   21:57:04：SEND [1032390,1026800,1027747] → RECV [131,1227,3789]。
     *   以前回 [armyId, heroUid]，长度/语义全错，客户端解析成离谱数字 → 「取消征兵没反应/报错」。
     *   取消时结算已征兵力，退还尚未征完部分的资源。
     */
    35: (p) => {
      const ids = (Array.isArray(p) ? p : [p]).map((x) => Number(x) || 0).filter((x) => x > 0);
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const r = world.cancelRecruit(userid, serverId, ids);
      const out = buildRecruitReply(35, '取消征兵', {armyId:0}, r, userid, serverId);
      out.reply = [35, r.refund || ids.map(()=>0)];
      return out;
    },

    /* ★ 征兵：37 [征兵类型, [[heroUid, 数量], ...]]
     *   38 立即征兵：[[[heroUid, 数量, 数量], ...], 1]
     *   按征兵类型区分普通倒计时与消耗预备兵；回执返回所属部队 id。
     *   ⚠️ 征到 0 兵（满兵 / 资源不够 / heroUid 对不上）以前既不留痕也不推送，
     *     玩家看到的就是「点征兵没反应」。现在一律在 note 里写明原因，并按行推一次 Tb_hero。
     */
    37: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const args = parseRecruitArgs(p);
      // 客户端 ConscriptOpRequest 的首参数是 conscriptingType。
      // 1 为城池预备兵，5 为部队所属城池预备兵。
      if (![0, 1, 2, 5].includes(args.conscriptType)) {
        return { reply: [37, 0], pushFirst: true,
          pushes: [[90002, [37, '暂不支持此预备兵来源，请使用城池预备兵征兵'], 0]],
          note: '征兵失败：不支持的征兵类型' };
      }
      const reserveMode = args.conscriptType === 1 || args.conscriptType === 5;
      const r = world.recruit(userid, serverId, args.list, {type: reserveMode ? 1 : 0});
      return buildRecruitReply(37, reserveMode ? '预备兵征兵' : '征兵', args, r, userid, serverId, reserveMode);
    },
    38: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const args = parseRecruitArgs(p);
      const r = world.recruit(userid, serverId, args.list, {type: 1});
      return buildRecruitReply(38, '立即征兵', args, r, userid, serverId);
    },

    /* ★ 取消行军：62 ARMY_MOVE_CANCEL，send=[armyId] → recv=null。
     *   行军中点「取消/撤回」发 62：撤掉当前行军，从当前位置返回出发地。
     *   ★ 2026-12-21：部队已经到达并在目标地停留/驻守时，客户端仍可能发 62
     *   （它本地还认为在行军）。以前服务端只回 null 不做事 → 玩家点「撤回」毫无反应。
     *   现在没有行军队列可取消时退化为部队回城（63 的逻辑），并推 90005/5028。 */
    62: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const armyId = Number(Array.isArray(p) ? p[0] : p) || 0;
      const r = world.cancelMarchArmy(userid, serverId, armyId);
      if (!r || !r.ok) {
        if (r && r.error === 'not_marching') {
          const cb = armyCallBackCommand(conn, armyId, 62);
          if (cb && !cb.fail) return cb;
        }
        return { reply: [62, null], note: `取消行军失败：${r && r.error}（部队 ${armyId}）` };
      }
      const pushes = [];
      try {
        const batch = [];
        for (const old of r.cleared || []) {
          batch.push([3, 'Tb_real_march', Number(old.id)]);
          batch.push([3, 'Tb_real_march_path', Number(old.pathId)]);
        }
        const ar = schema99991.armyRow(r.char, r.army);
        if (ar) batch.push(schema99991.updateRow('Tb_army', ar));
        if (r.instantReturn?.autoRecruit)
          batch.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char)));
        if (r.instantReturn) {
          const hufuRow = schema99991.userUnionRows(r.char).Tb_user;
          if (hufuRow) batch.push(schema99991.updateRow('Tb_user', hufuRow));
          for (const row of schema99991.heroRows(r.char, r.instantReturn.changed || []))
            batch.push(schema99991.updateRow('Tb_hero', row));
        }
        if (r.march) {
          batch.push([3, 'Tb_real_march_path', Number(r.march.pathId)]);
          batch.push([1, 'Tb_real_march_path', world.marchPathRowOf(r.march)]);
          batch.push([3, 'Tb_real_march', Number(r.march.id)]);
          batch.push([1, 'Tb_real_march', world.marchRowOf(r.march)]);
        }
        if (batch.length) pushes.push([90005, batch, 0]);
        if (r.march) {
          const fromWid = Number(r.march.lastWid);
          pushes.push([5028, world.sceneChange(fromWid, 0, world.landLevel(fromWid), {
            noLand: true, marchCleared: [armyId],
          }), 0]);
          pushes.push([5028, world.sceneChange(fromWid, 0, world.landLevel(fromWid), {
            marches: [{ march: r.march, army: r.army }], char: r.char, noLand: true,
          }), 0]);
        } else {
          const wid = Number(r.army.resideWid) || Number(r.char.cityWid);
          const atCity = wid === Number(r.char.cityWid);
          pushes.push([5028, world.sceneChange(wid, Number(r.char.userid), world.landLevel(wid), {
            marchCleared: [armyId], stayArmies: atCity ? [] : [{ army: r.army, char: r.char }],
          }), 0]);
        }
        if (r.instantReturn) {
          const tw = Number(r.instantReturn.targetWid) || 0;
          if (tw) pushes.push([5028, world.sceneChange(tw, 0, world.landLevel(tw), {
            noLand: true, marchCleared: [armyId],
          }), 0]);
        }
      } catch (e) {
        logger.system(`取消行军推送失败：${e.message}`, { level: 'error' });
      }
      const eta = r.march ? new Date(Number(r.march.endTime) * 1000).toLocaleTimeString('zh-CN') : '';
      return {
        reply: [62, null],
        pushFirst: true,
        pushes,
        note: r.instantReturn
          ? `部队 ${armyId} 计划【回】撤退立即返回：扣 ${r.instantReturn.cost} 虎符，直接回到 ${r.army.resideWid}`
          : r.march
          ? `部队 ${armyId} 取消行军：返回 ${r.march.targetWid}，${r.seconds}s（${r.distance} 格）→ ${eta}`
          : `部队 ${armyId} 取消行军：已在出发点 ${r.army.resideWid}`,
      };
    },

    /* ★ 部队回城：63 ARMY_CALL_BACK
     *   原服 send = [armyId]，回包 = null（不是 []，回 [] 客户端当成还有数据）。
     *   实现在顶层 armyCallBackCommand（62 在没有行军队列时也复用它）。 */
    63: (p) => armyCallBackCommand(conn, Number(Array.isArray(p) ? p[0] : p) || 0, 63),

    /* ★ 进世界地图：按视野矩形从「当前大区」的角色存档里取主城/建筑，推 5026 全量
     * 参数顺序是 [x_min, x_max, y_min, y_max]（客户端日志里叫 net_aera）
     */
    5025: (p) => {
      const [x1, x2, y1, y2] = p.map(Number);
      const serverId = resolveServerId(conn);
      const mapChar = world.getCharacter(resolveUid(conn), serverId);
      conn.visionRect=[x1,x2,y1,y2];
      conn.visionState=null;
      if (mapChar) rememberVisionRect(resolveUid(conn), serverId, conn.visionRect);
      // 调试：进图后补一条连胜播报样例（一次性，/tmp/streak-notice-test 存在时触发）
      try {
        if (mapChar && require('fs').existsSync('/tmp/streak-notice-test')) {
          require('fs').unlinkSync('/tmp/streak-notice-test');
          setTimeout(() => {
            try {
              broadcastStreakNotice({ serverId, wid: 4470181, joinId: 1, uid: Number(mapChar.userid),
                count: 99, force: true, attacker: '无敌的我', defender: '陪练小号' });
            } catch (_) {}
          }, 3000);
        }
      } catch (_) {}
      // 调试：进图后补一条「地图内连战播报」样例（一次性，/tmp/army-effect-test 存在时触发）
      try {
        const fsx = require('fs');
        if (mapChar && fsx.existsSync('/tmp/army-effect-test')) {
          let cfg = {};
          try { cfg = JSON.parse(fsx.readFileSync('/tmp/army-effect-test', 'utf8') || '{}'); } catch (_) {}
          fsx.unlinkSync('/tmp/army-effect-test');
          setTimeout(() => {
            try {
              const num = Number(cfg.num) || 2;
              const bg = Number(cfg.bg) || 101636;
              const wid = Number(cfg.wid) || Number(mapChar.cityWid) || 4470178;
              const payload = JSON.stringify({
                type: 1, time: Math.floor(Date.now() / 1000), wid,
                hero: cfg.hero || [100035, 100028, 100023],
                solider: cfg.solider || [5000, 5000, 5000],
                name: mapChar.name || '无敌的我', num,
                user_id: Number(mapChar.userid) || 0, union_id: 0, force: 0, bg_num: bg,
              });
              const d = broadcastArmyEffectTest({ serverId, wid, uid: Number(mapChar.userid) || 0,
                index: cfg.index, battleEffect: payload });
              logger.system('连战播报测试 ' + JSON.stringify(d).slice(0, 300), { level: 'info' });
            } catch (_) {}
          }, 6000);
        }
      } catch (_) {}

      // 外扩回包 + 同秒缓存：减少缩放/拖动时的客户端重建次数，重复请求零成本。
      const pad = MAP_PAD;
      const lx = x1 - pad, ty = y1 - pad, rx = x2 + pad, by = y2 + pad;
      const secNow = Math.floor(Date.now() / 1000);
      const sceneKey = serverId + ':' + (mapChar ? Number(mapChar.userid) : 0) + ':' + lx + ':' + ty + ':' + rx + ':' + by;
      const cachedScene = sceneRespCache.get(sceneKey);
      let scene = cachedScene && cachedScene.sec === secNow ? cachedScene.scene : null;
      if (!scene) {
        scene = world.scenePayload(lx, ty, rx, by, serverId, mapChar || {userid:0,serverId});
        if (sceneRespCache.size > 512) for (const [k, v] of sceneRespCache) if (v.sec !== secNow) sceneRespCache.delete(k);
        sceneRespCache.set(sceneKey, { sec: secNow, scene });
      }
      if(mapChar)conn.visionState=require('./vision').scan(mapChar,conn.visionRect);
      const n = Object.keys(scene[1] || {}).length;
      const pushes = [[5026, scene, 15]];
      if (mapChar) {
        const row = schema99991.userStuffRow(mapChar);
        if (row) pushes.push([90005, [schema99991.updateRow('Tb_user_stuff', row)], 0]);
      }
      return {
        reply: null,
        // 客户端 json_util.loads 只认 ujson，必须发合法 JSON
        pushes,
        note: `大区 ${serverId} 视野 x[${x1},${x2}] y[${y1},${y2}]：推送 ${n} 个主城`,
      };
    },

    /* 建筑升级：14 [cityWid, buildId, isFree, 连续升级级数(1~3), 0, needQuickBuild]，p[3] 是本次连续升级的级数 */
    14: (p) => {
      const cityWid = Number(p[0]);
      const buildId = Number(p[1]);
      const serverId = resolveServerId(conn);
      const userid = resolveUid(conn);
      if (!userid) {
        return { reply: [14, null], note: '建筑升级失败：尚未登录（没有 sdkuid）' };
      }
      const fortChar = world.getCharacter(userid, serverId);
      const targetFort = fortChar && fort.get(fortChar, cityWid);
      if (targetFort) {
        if (Number(targetFort.endTime) || buildId !== 11) return {reply:[14,null], pushes:[[90002,[14,'要塞尚未完成或建筑不存在'],0]], note:'要塞升级失败'};
        fort.ensureBuildings(fortChar);
      }
      // p[3] 是客户端计划连续升级的级数（1/2/3），不是目标绝对等级。
      // 例：建筑 7 级时点“连续升级 3 级”会传 3 而不是 10，需直接作为计划级数下发。
      const planCount = Math.max(1, Math.min(3, Math.trunc(Number(p[3])) || 1));
      const r = world.upgradeBuild(userid, serverId, buildId, undefined, cityWid, planCount);
      if (!r.ok) {
        // Every rejection must resync the authoritative row. A max-level failure
        // otherwise leaves the client on a stale level and it retries forever.
        const pushes = [];
        const currentChar = r.char || world.getCharacter(userid, serverId);
        const currentBuild = r.build
          || (currentChar && world.findBuildRow(currentChar, buildId, cityWid));
        const changes = [];
        try {
          if (currentBuild && currentChar) {
            changes.push(schema99991.updateRow('Tb_user_build', world.buildRow(currentBuild, currentChar)));
          }
          if (r.error === 'res_not_enough' && currentChar) {
            changes.push(schema99991.updateRow('Tb_user_res', schema99991.resRow(currentChar)));
          }
        } catch (e) {
          logger.system(`建筑升级失败回推状态出错：${e.message}`, { level: 'error' });
        }
        if (changes.length) pushes.push([90005, changes, 0]);
        const resourceNames = { wood: '木材', stone: '石料', iron: '铁矿', food: '粮草' };
        const failureMessage = r.error === 'res_not_enough'
          ? '资源不足：' + Object.entries(r.lack || {}).map(([key, value]) =>
            `${resourceNames[key] || key}还差 ${Math.max(0, Math.ceil(value.need - value.have))}（需要 ${value.need}，现有 ${Math.floor(value.have)}）`).join('；')
          : ({ build_busy: '该建筑正在施工，请先完成或取消施工', max_level: '该建筑已达最高等级',
            build_cost_missing: '建筑升级配置缺失，请联系管理员', build_not_found: '未找到该城池的建筑' }[r.error]
            || '建筑升级失败，请重新进入城池后重试');
        // 原生90002格式：[失败的请求命令号, 提示文本]，避免只回null造成按钮无反应。
        pushes.push([90002, [14, failureMessage], 0]);
        const detail = r.error === 'res_not_enough'
          ? `资源不足 ${JSON.stringify(r.lack)}，消耗 ${JSON.stringify(r.cost)}`
          : r.error;
        return {
          reply: [14, null],
          pushes,
          note: `建筑升级失败：${detail}（大区 ${serverId}，buildId=${buildId}，`
            + `当前 ${currentBuild ? currentBuild.level : '?'} 级，已回推当前状态）`,
        };
      }
      // 升级成功：先推建筑行，再推资源行（扣减后的真实余额）
      const pushes = [[90005, [schema99991.updateRow('Tb_user_build', world.buildRow(r.build, r.char))], 30]];
      if (r.cost) {
        try {
          pushes.push([90005, [schema99991.updateRow('Tb_user_res', schema99991.resRow(r.char))], 50]);
        } catch (e) {
          logger.system(`建筑升级推资源失败：${e.message}`, { level: 'error' });
        }
      }
      pushes.push(...buildingProgressPushes(r.char));
      if (Number(r.build.buildId) === 40 && !Number(r.build.state)) pushes.push(...drillEnergyPush(r.char));
      return {
        reply: [14, null],
        pushes,
        note: `大区 ${serverId} 建筑 ${buildId} 连升 ${r.upgradeCount} 级，当前施工至 ${r.build.level} 级`
          + (r.cost
            ? `，扣 木${r.cost.wood}/石${r.cost.stone}/铁${r.cost.iron}，余额木${r.resBefore.wood}→${r.res.wood}/石${r.resBefore.stone}→${r.res.stone}/铁${r.resBefore.iron}→${r.res.iron}`
            : '（无消耗配置，未扣）')
          + `，施工 ${r.durationSeconds}s${r.durationInferred ? '（缺失耗时兜底）' : ''}`
          + (Number(buildId) === 30 ? `，兵营 ${world.barracksLevel(r.char, r.build.cityWid)} 级，全队兵力上限已刷新` : ''),
      };
    },

    /* 邮件 */
    202: () => {
      const userid = resolveUid(conn);
      if (!userid) return { reply: [202, []], note: '收件箱：连接身份未识别，空应答' };
      const rows = mail.inbox(userid, resolveServerId(conn));
      const attach = rows.filter((r) => r[6] === 1).length;
      return {
        reply: [202, rows],
        note: `收件箱 ${rows.length} 封（带附件 ${attach} 封）`,
      };
    },
    203: () => ({ reply: [203, mail.outbox()], note: '发件箱（空）' }),

    /* 220 邮件联系人：原服回 13 列行 [[uid, sid, '名#uid', 同盟id, '', ...]] */
    220: () => {
      const userid = resolveUid(conn);
      if (!userid) return { reply: [220, []], note: '邮件联系人：身份未识别' };
      const rows = mail.contacts(userid, resolveServerId(conn), conn.nickname);
      return { reply: [220, rows], note: `邮件联系人 ${rows.length} 人` };
    },
    208: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const mailId = Number(p[0]);
      if (!userid) return { reply: [208, [mailId]], note: `领取邮件 ${mailId}：身份未识别` };
      const mall = claimMallMails(userid, serverId, mailId);
      if (mall.ids.length) {
        const mr = require('./mail-rows');
        return { reply: [208, [mailId]], pushes: mall.pushes.concat([[90005, mr.awardUpdate(mailId), 60]]),
          note: '商城邮件领取：' + mall.got.join('、') };
      }
      if (mail.mallDeliveries(userid, serverId, mailId).length)
        return { reply: [208, [mailId]], note: '商城邮件领取失败，保留附件' };
      // 先取附件与货币补偿，再标记已领
      const items = mail.rewardsOf(userid, serverId, mailId);
      const grant = mail.grantOf(userid, serverId, mailId);
      const heroes = mail.heroRewardsOf(userid, serverId, mailId);
      const reply = mail.claim(userid, serverId, mailId);

      const a = applyRewards(userid, serverId, items);
      const b = applyGrant(userid, serverId, grant);
      const h = applyMailHeroes(userid, serverId, heroes);
      const got = a.got.concat(b.got, h.got);
      // 客户端的「已领取」标记在 Tb_mail_receive.award 上，必须同步推回去，
      // 否则界面还显示可领取（或者反之，重登才生效）。
      const mr = require('./mail-rows');
      return {
        reply: [208, reply],
        pushes: a.pushes.concat(b.pushes, h.pushes, [[90005, mr.awardUpdate(mailId), 60]]),
        note: `领取邮件 ${mailId}：${got.length ? got.join('、') : '无附件'}`,
      };
    },
    226: () => {
      const userid = resolveUid(conn);
      if (!userid) return { reply: [226, [[], [], 0]], note: '一键领取预览：身份未识别' };
      const q = mail.claimAllQuery(userid, resolveServerId(conn));
      return { reply: [226, q], note: `一键领取预览：${q[2]} 封` };
    },
    204: (p) => {
      const userid = resolveUid(conn);
      const mailId = Number(p[0]) || 0;
      if (!userid) {
        return {
          reply: [204, [mailId, '', '', '', '', '', 0, 0, 0, '', '', '[]', '', 0, 0, '']],
          note: `读邮件 ${mailId}：身份未识别`,
        };
      }
      return {
        reply: [204, mail.info(userid, resolveServerId(conn), mailId)],
        note: `读邮件 ${mailId}（已标记已读）`,
      };
    },
    221: () => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (!userid) return { reply: [221, [[], [], []]], note: '一键领取：身份未识别' };
      const mall = claimMallMails(userid, serverId);
      const grant = mail.grantAll(userid, serverId);   // 必须在 claimAll 清空之前取
      const heroes = mail.heroRewardsAll(userid, serverId);
      const r = mail.claimAll(userid, serverId);   // [ids, items, []]
      r[0].push(...mall.ids);
      const a = applyRewards(userid, serverId, r[1] || []);
      const b = applyGrant(userid, serverId, grant);
      const h = applyMailHeroes(userid, serverId, heroes);
      const got = a.got.concat(b.got, h.got, mall.got);
      const mr = require('./mail-rows');
      const awardPushes = (r[0] || []).map((id) => [90005, mr.awardUpdate(id), 60]);
      return {
        reply: [221, r],
        pushes: a.pushes.concat(b.pushes, h.pushes, mall.pushes, awardPushes),
        note: `一键领取 ${r[0].length} 封：${got.length ? got.join('、') : '无附件'}`,
      };
    },

    /* ★ 通知类邮件（私聊/战报分享）：3758 → [[邮件id, 发件人名, 标题, 时间], ...]
     *   原服就是 4 字段的行数组。之前回 [id列表, 数量]，客户端 r[2] 越界 →
     *   邮件界面无限重刷（实测 21:07:40 一秒发 18 轮 202/203/3758）。
     */
    3758: (p) => {
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      if (Array.isArray(p) && p[0] === '__stzb_season_animation_ack_v1__') {
        const presentation = require('./season-presentation');
        const ok = presentation.store().acknowledge(servers.get(serverId), userid, p[1], world.getCharacter(userid,serverId));
        const pushes = ok ? [[90005, [[2,'Tb_sys_user_config',
          [0,presentation.SIGNAL_ID,1,0,2,'']]], 0]] : [];
        return {reply:[3758,[]], pushes, pushFirst:true, note:'结算动画确认'};
      }
      const rows = mail.notify(userid, serverId);
      return { reply: [3758, rows], note: `通知邮件 ${rows.length} 条` };
    },

    // Private bridge for the native alliance military strategy panel.
    3631: (p) => {
      if (!Array.isArray(p) || p[0] !== '__stzb_union_military_v1__')
        return { reply: [3631, [0, 0, []]], note: '军略协议未识别' };
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const c = world.getCharacter(uid, sid);
      const military = require('./union-military-strategy');
      const r = military.start(c, p.slice(1));
      if (!r.ok) return { reply: [3631, null], pushes: [[90002, [3631, r.error], 0]], note: '军略发动失败' };
      const push = military.payload(r.union, undefined, r.record);
      const syncChat = allianceChat.militaryStrategy(r.record, c, r.union, sid);
      if (syncChat && syncChat.ok) deliverChat(syncChat);
      for (const member of unionSys.membersOf(r.union.id)) {
        const attr = schema99991.userUnionRows(member).Tb_user_union_attr;
        const frames = [];
        if (attr) frames.push([90005, [schema99991.updateRow('Tb_user_union_attr', attr)], '军略冷却同步']);
        if (Number(member.userid) !== Number(uid)) frames.push([3631, push, '同盟军略同步']);
        if (frames.length) pushFramesTo(member.userid, sid, frames);
      }
      broadcastMilitaryMap(sid);
      return { reply: [3631, push], note: '同盟军略发动成功' };
    },

    /* ★ 城池列表：261 → [ {wid: [union_id, name, 0, 0, id, '']} ]
     *   客户端靠这个判断「是城池还是普通地块」，缺了就会把主城当地块画
     */
    261: () => {
      const serverId = resolveServerId(conn);
      const map = {};

      // 玩家城池（含自己）——第一列是同盟 id，客户端 NpcCityData 用它判归属
      for (const c of world.listCharacters(serverId)) {
        if (!c.cityWid) continue;
        map[c.cityWid] = [Number(c.unionId) || 0, c.name || '', 0, 0, Number(c.userid) || 0, ''];
      }

      // 原服 261 下发全图城池中心，客户端据此绘制城池和同盟归属。
      // 仅发送 277 座中心，排除城区、资源地与野外要塞。
      const npcRows = require('./minimap').worldCityRows(world, serverId);
      let npc = 0;
      for (const [wid, row] of Object.entries(npcRows)) {
        if (map[wid]) continue;
        map[wid] = row;
        npc++;
      }

      return {
        reply: [261, [map, [], {}, {}, {}, {}]],
        note: `城池列表：玩家 ${Object.keys(map).length - npc} 个 + NPC ${npc} 个`,
      };
    },

    /* ============ 同盟（真实数据：data/unions.json + 角色 unionId） ============
     * 没有真实同盟时沿用 b-class 的空态/配置；有真实同盟时优先真实数据。 */
    100: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const want = Number(Array.isArray(p) ? p[0] : p) || 0;
      const real = unionSys.overviewPayload(uid, serverId, want && want !== Number((world.getCharacter(uid, serverId) || {}).unionId || 0) ? want : 0);
      const payload = real || bClass.unionOverview({ uid, name: conn.nickname || '' });
      const row = Array.isArray(payload[1]) ? payload[1] : null;
      const name = row && row[4] ? (row[4].name || '') : '';
      // 立国面板打开时会重拉 100；顺手把 Tb_user_union_attr 的 zhou_fu_count/union_level
      // 推给客户端，避免它继续用登录时缓存的旧 Attr（旧值 zhou_fu_count=0 会一直红叉）。
      const pushes = [];
      try {
        const char = world.getCharacter(uid, serverId);
        const attr = char ? schema99991.userUnionRows(char).Tb_user_union_attr : null;
        if (attr) pushes.push([90005, [schema99991.updateRow('Tb_user_union_attr', attr)], 0]);
      } catch (e) { /* 属性推送失败不影响 100 回包 */ }
      try {
        const countyRow = require('./nation-county-sync').countyRow(serverId);
        pushes.push([90005, [schema99991.updateRow('Tb_sys_junxian', countyRow)], '郡县归属同步']);
      } catch (e) { logger.system('郡县归属同步失败：'+e.message,{level:'error'}); }
      // 国家表不靠登录时整包下发也能到客户端：每次打开同盟面板，把 Tb_nation 当前行推一次。
      try { pushes.push(...require('./nation').pushRows(uid, serverId)); } catch (e) { /* 无国家时为空 */ }
      // 客户端 NpcCityData 可能只吃 Tb_world_city 的增量；把本盟所有 NPC 城整行推一遍，
      // 让 union_id/userid 当场更新，不等 261/整表重登。
      try {
        const unionId = Number((world.getCharacter(uid, serverId) || {}).unionId) || Number(row && row[0]) || 0;
        if (unionId) {
          const siege = require('./npc-siege'), rows = [];
          for (const st of siege.touched(serverId)) {
            if (Number(st.unionId) !== unionId) continue;
            const city = world.npcCityAt(st.wid);
            if (city) rows.push(schema99991.updateRow('Tb_world_city', world.npcCityRow(city, serverId)));
          }
          if (rows.length) pushes.push([90005, rows, '同盟城池归属同步']);
        }
      } catch (e) { /* 城池推送失败不影响 100 回包 */ }
      return {
        reply: [100, payload],
        pushes,
        note: `同盟总览：${name || '未加入同盟'}（成员 ${row ? row[21] : 0}）`,
      };
    },

    // 官职列表直接返回职位行，客户端按行生成任命选项。
    110: (p) => {
      const u=unionSys.unionOfUser(resolveUid(conn),resolveServerId(conn));
      const wanted=Number(Array.isArray(p)?p[0]:p)||0;
      return {reply:[110,u && Number(u.id)===wanted ? unionSys.officialList(u.id) : []],note:'同盟官职列表'};
    },
    119: (p) => {
      const r=unionSys.cancelDemise(resolveUid(conn),resolveServerId(conn));
      if (!r.ok) return {pushFirst:true,pushes:[[90002,[119,'只有盟主可以取消禅让'],0]],note:'取消禅让失败 '+r.error};
      return {reply:[119,0],note:'已取消盟主禅让'};
    },
    123: (p) => {
      const r=unionSys.dismissOfficial(resolveUid(conn),resolveServerId(conn),Number(Array.isArray(p)?p[0]:p));
      if (!r.ok) {
        const msg=({no_permission:'只有盟主可以免去官职',office_not_found:'该成员没有可免去的官职'}[r.error]||'免职失败');
        return {pushFirst:true,pushes:[[90002,[123,msg],0]],note:'免职失败 '+r.error};
      }
      return {reply:[123,0],note:'已免去官职'};
    },
    122: (p) => {
      const r=unionSys.appointOfficial(resolveUid(conn),resolveServerId(conn),Number(p?.[0]),Number(p?.[1]),Number(p?.[2]));
      if (!r.ok) {
        const msg=({no_permission:'只有盟主可以任命官职',invalid_office:'该官职不可任命',target_not_in_union:'请选择同盟成员',already_officer:'该成员已有官职',office_taken:'该官职已有人任职'}[r.error]||'官职任命失败');
        return {pushFirst:true,pushes:[[90002,[122,msg],0]],note:'官职任命失败 '+r.error};
      }
      return {reply:[122,0],note:'官职任命成功'};
    },
    117: (p) => {
      const r=unionSys.kick(resolveUid(conn),resolveServerId(conn),Number(Array.isArray(p)?p[0]:p));
      if (!r.ok) {
        const msg=({no_permission:'没有移除成员的权限',cannot_kick_leader:'不能移除盟主',cannot_kick_self:'不能移除自己',target_not_in_union:'该玩家不在同盟中'}[r.error]||'移除成员失败');
        return {pushFirst:true,pushes:[[90002,[117,msg],0]],note:'移除成员失败 '+r.error};
      }
      return {reply:[117,0],note:'已移除同盟成员'};
    },
    118: (p) => {
      const cmd=118, uid=resolveUid(conn), sid=resolveServerId(conn);
      const r=unionSys.beginDemise(uid,sid,Number(Array.isArray(p)?p[0]:p));
      if (!r.ok) return {pushFirst:true,pushes:[[90002,[cmd,r.error==='nation_establishing'?'立国倒计时期间无法转移盟主':'无法禅让，请检查盟主权限和目标成员'],0]],note:'禅让失败 '+r.error};
      return {reply:[cmd,0],note:'已发起盟主禅让'};
    },
    902: (p) => {
      const r=unionSys.dismissCityChief(resolveUid(conn),resolveServerId(conn),Number(Array.isArray(p)?p[0]:p));
      if (!r.ok) return {pushFirst:true,pushes:[[90002,[902,'无法免去该成员太守，请检查权限和任命'],0]],note:'免去太守失败 '+r.error};
      return {reply:[902,0],note:'已免去太守'};
    },
    901: (p) => {
      const r=unionSys.appointCityChief(resolveUid(conn),resolveServerId(conn),Number(p?.[0]),Number(p?.[1]));
      if (!r.ok) {
        const msg=({city_not_owned:'只能任命本盟占领城池的太守',no_permission:'没有任命权限',target_not_in_union:'请选择同盟成员',chief_already_appointed:'该城池或成员已有太守任命'}[r.error]||'太守任命失败');
        return {pushFirst:true,pushes:[[90002,[901,msg],0]],note:'太守任命失败 '+r.error};
      }
      return {reply:[901,0],note:'太守任命成功'};
    },

    // UNION_CREATE: 客户端发送 [同盟名, 可选城邑名编号]，回执为同盟 ID。
    102: (p) => {
      const uid = resolveUid(conn), serverId = resolveServerId(conn);
      const name = Array.isArray(p) ? p[0] : p;
      const r = unionSys.createUnion({ name: typeof name === 'string' ? name : '',
        leaderUid: uid, serverId });
      if (!r.ok) {
        const message = r.error === 'city_fallen' ? '主城沦陷时无法创建同盟' : r.error;
        return { reply: [102, 0], pushFirst: true,
          pushes: [[90002, [102, message], 0], ...unionUserPushes(uid, serverId)],
          note: '创建同盟失败：' + message };
      }
      return { reply: [102, Number(r.union.id)], pushFirst: true,
        pushes: unionUserPushes(uid, serverId), note: '创建同盟成功：' + r.union.name };
    },

    103: () => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const u = unionSys.unionOfUser(uid, serverId);
      const rows = (u && unionSys.memberRows(u.id)) || bClass.unionMembers({ uid, name: conn.nickname || '' });
      return { reply: [103, rows], note: `同盟成员 ${rows.length} 人` };
    },

    106: (p) => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const want = Number(Array.isArray(p) ? p[0] : p) || 0;
      const r = unionSys.applyJoin(uid, serverId, want);
      if (!r.ok) {
        // 同盟不存在：沿用 b-class 配置（兼容旧测试/配置同盟），否则回 0
        const cfgId = bClass.unionApply(p, { uid, name: conn.nickname || '' });
        return { reply: [106, cfgId || 0], note: `申请同盟 ${want} 失败：${r.error}` };
      }
      const pushes = r.joined ? unionUserPushes(uid, serverId) : [];
      return {
        reply: [106, Number(r.unionId)],
        pushes,
        note: r.joined ? `加入同盟 ${r.unionId}「${r.union && r.union.name}」成功` : `已提交加入同盟 ${r.unionId} 的申请（需审批）`,
      };
    },

    109: () => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const r = unionSys.quit(uid, serverId);
      if (!r.ok && r.error === 'nation_establishing') return { pushFirst: true, pushes: [[90002, [109, '立国倒计时期间盟主无法退盟'], 0]], note: '立国倒计时期间无法退盟' };
      const pushes = r.ok ? unionUserPushes(uid, serverId) : [];
      return {
        reply: [109, {}],
        pushes,
        note: r.ok ? (r.action === 'dissolved' ? `退出并解散同盟「${r.name}」` : `退出同盟「${r.name}」`) : `退出同盟失败：${r.error}`,
      };
    },

    111: () => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const real = unionSys.nearbyRows(serverId);
      const rows = real || bClass.nearbyUnions({ uid, name: conn.nickname || '' });
      return { reply: [111, rows], note: `附近同盟 ${rows.length} 个` };
    },

    5049: () => {
      const serverId = resolveServerId(conn);
      const real = unionSys.nearbyRows(serverId);
      const rows = real || bClass.nearbyUnions({ uid: resolveUid(conn), name: conn.nickname || '' });
      return { reply: [5049, rows], note: `其他州同盟 ${rows.length} 个` };
    },

    135: (p) => {
      const serverId=resolveServerId(conn);
      const mine=unionSys.unionOfUser(resolveUid(conn),serverId);
      const unionId=Number(Array.isArray(p)?p[0]:p)||Number(mine?.id)||0;
      const payload = require('./city-overview').cities(world,serverId,unionId);
      return { reply: [135, payload], note: `同盟 NPC 城池 ${payload[0].length} 个` };
    },

    262: (p) => ({reply:[262,require('./minimap').regionInfo(Number(p?.[0]),world,bClass,resolveServerId(conn),resolveUid(conn))],
      note:'州地图城池归属'}),
    698: (p) => ({reply:[698,require('./city-overview').detail(world,resolveServerId(conn),Number(p?.[0])||0)],
      note:'城池耐久详情'}),

    142: () => {
      const rows = bClass.unionGroups();
      return { reply: [142, rows], note: `同盟分组 ${rows.length} 组` };
    },

    143: () => {
      const uid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      const u = unionSys.unionOfUser(uid, serverId);
      const rows = (u && unionSys.chatMemberRows(u.id)) || bClass.unionChatMembers({ uid, name: conn.nickname || '' });
      return { reply: [143, rows], note: `同盟聊天成员 ${rows.length} 人` };
    },

    /* 剧情/地块记录：设置型协议，原服回 null（空数组会被当成有数据） */
    3409: (p) => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      let changed = false;
      if (c && Array.isArray(p) && p.length <= 384 && p.length % 3 === 0) {
        for (let i = 0; i < p.length; i += 3) {
          // Native format is [0, record_key, server_time] per completed group.
          const key = String(p[i + 1]);
          const time = Number(p[i + 2]);
          if (Number(p[i]) !== 0 || !/^\d{1,9}$/.test(key) || Number(key) <= 0 ||
              !Number.isSafeInteger(time) || time <= 0) continue;
          c.plotRecords ||= {};
          if (Number(c.plotRecords[key]) !== time) {
            c.plotRecords[key] = time;
            changed = true;
          }
        }
      }
      if (changed) world.saveChars(c);
      return { reply: [3409, null], pushes: changed ? [[90005, [
        [2, 'Tb_user_boot', [0, c.userid, 1, JSON.stringify(c.plotRecords)]]
      ], 0]] : [], note: changed ? '剧情引导完成记录已持久化' : '剧情引导记录无变更' };
    },

    /* 部队关联要塞：原服 {"33": [...], "4": [...]} */
    4159: () => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      const payload = fort.related(c);
      return { reply: [4159, payload], note: `部队关联要塞 ${payload[33].length} 个` };
    },

    /* 国家/立国 */
    641: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const r = nationSys.establish(uid, sid, p);
      if (!r.ok) {
        const tips = { union_required: '请先加入同盟', leader_only: '只有盟主可以立国',
          leader_fallen: '盟主沦陷时无法立国', union_level: '同盟等级不足 25 级',
          already_nation: '本盟已经立国', not_enough_county: '需占领 3 个以上郡县才能立国',
          capital_required: '请选择国都', capital_not_owned: '所选国都不属于本盟',
          title_taken: '该国号已被占用', color_taken: '该势力颜色已被占用' };
        return { reply: [641, 0], pushFirst: true, pushes: [[90002, [641, tips[r.error] || ('立国失败：' + r.error)], 0]], note: '立国失败：' + r.error };
      }
      const waitSec = Number(r.wait) || 0;
      if (waitSec > 0) {
        setTimeout(() => {
          try {
            nationSys.tick();
            syncNationMap(sid);
            const current = nationSys.ofUnion(r.nation.unionId, sid);
            if (current && current !== r.nation) return;
            const packets = current && Number(current.state) === 1
              ? [...nationSys.pushRows(uid, sid), ...unionUserPushes(uid, sid)]
              : [[90005, [[3, 'Tb_nation', Number(r.nation.unionId)]], '立国失败'],
                 [90002, [641, '立国条件发生变化，立国失败'], 0]];
            for (const { conn: c, send } of LIVE.values()) {
              if (c.kind !== 'game' || Number(resolveUid(c)) !== Number(uid) || Number(resolveServerId(c)) !== Number(sid)) continue;
              for (const [pcmd, ppayload, pnote] of packets) send(pcmd, ppayload, pnote || '立国倒计时结束');
            }
          } catch (e) { logger.system('立国倒计时推送失败：' + e.message, { level: 'error' }); }
        }, (waitSec + 1) * 1000).unref();
      }
      try { syncNationMap(sid); flushNationEvents(); } catch(e) { logger.system('立国倒计时同步失败：'+e.message,{level:'error'}); }
      return { reply: [641, Number(r.nation.unionId)], pushFirst: true,
        pushes: [...nationSys.pushRows(uid, sid), ...unionUserPushes(uid, sid)],
        note: '立国倒计时 ' + r.wait + 's' };
    },
    642: () => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const ch = world.getCharacter(uid, sid), uu = ch ? require('./union').unionOfChar(ch) : null;
      const r = nationSys.disintegrate(uid, sid);
      const pushes = r.ok && uu ? [[90005, [[3, 'Tb_nation', Number(uu.id)]], '国家已解体']] : nationSys.pushRows(uid, sid);
      return { reply: [642, r.ok ? 1 : 0], pushes, note: r.ok ? '国家已解体' : '解体失败：' + r.error };
    },
    643: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const r = nationSys.moveCapital(uid, sid, p);
      if (!r.ok) return { pushFirst: true, pushes: [[90002, [643, r.error === 'capital_not_owned' ? '请选择本盟已占领的国都' : '迁都条件不满足'], 0]], note: '迁都失败：' + r.error };
      return { reply: [643, 1], pushes: nationSys.pushRows(uid, sid), note: '迁都倒计时 ' + r.wait + 's' };
    },
    644: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const r = nationSys.invite(uid, sid, p);
      return { reply: [644, r.ok ? r.inviteId : 0], note: r.ok ? ('邀请同盟 ' + r.targetUnionId) : '邀请失败：' + r.error };
    },
    645: (p) => {
      const r = nationSys.cancelInvite(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [645, r.ok ? 1 : 0], note: r.ok ? '邀请已取消' : '取消失败：' + r.error };
    },
    646: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const r = nationSys.dealInvite(uid, sid, p);
      return { reply: [646, r.ok ? (r.accept ? 1 : 0) : 0], pushes: nationSys.pushRows(uid, sid), note: r.ok ? (r.accept ? '已加入国家' : '已拒绝邀请') : '处理失败：' + r.error };
    },
    647: (p) => {
      const r = nationSys.removeUnion(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [647, r.ok ? 1 : 0], note: r.ok ? '已移除同盟' : '移除失败：' + r.error };
    },
    648: () => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const r = nationSys.quitNation(uid, sid);
      if (!r.ok && r.error === 'main_union_cannot_quit') return { pushFirst: true, pushes: [[90002, [648, '主盟请通过解体国家结束立国'], 0]], note: '主盟无法直接退国' };
      return { reply: [648, r.ok ? 1 : 0], pushes: nationSys.pushRows(uid, sid), note: r.ok ? '已退出国家' : '退出失败：' + r.error };
    },
    649: () => ({ reply: [649, nationSys.memberUnions(resolveUid(conn), resolveServerId(conn))], note: '国家成员同盟' }),
    650: () => ({ reply: [650, nationSys.invitesFor(resolveUid(conn), resolveServerId(conn), false)], note: '国家邀请' }),
    681: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      // 国策发动与压制共用 681，带目标的强袭走专用出征。
      const wid = (JSON.stringify(p || []).match(/\d{7,}/g) || []).map(Number).find(x => x >= 1000000 && require('./world').getLand(x));
      const first = Array.isArray(p) ? Number(p[0]) : 0;
      if (first === 3 && wid && Array.isArray(p) && Number(p[1]) === wid && Number(p[2])) {
        const r = require('./nation-strategies').assault(uid, sid, wid, Number(p[2]));
        if (!r.ok) return { reply: [681, 0], pushes: [[90002, [681, '强袭失败：' + r.error], 0]], note: '国家强袭失败：' + r.error };
        return { reply: [681, 1], pushFirst: true, pushes: strategyMarchPushes(r, wid), note: '国家强袭已出征' };
      }
      if (first === 2 && Array.isArray(p) && p.length === 2 && Number(p[1])) {
        const county = require('./nation-protection').countyGroups();
        const v = Number(p[1]);
        const j = world.junxianAt(Math.floor(v / 10000), v % 10000);
        if (county.has(v) || (j && county.has(Number(j.junxian_id)))) {
          const r = nationSys.startStrategy(uid, sid, p);
          if (r.ok) syncStartedNationStrategy(sid);
          return { reply: [681, r.ok ? 1 : 0],
            pushes: r.ok ? [] : [[90002, [681, '坚壁清野发动失败：' + r.error], 0]],
            note: r.ok ? '坚壁清野已发动' : '国策失败：' + r.error };
        }
      }
      if (wid) {
        const r = require('./nation-protection').suppress(uid, sid, p);
        if (!r.ok) {
          const tips = { union_required: '请先加入同盟', no_nation: '本盟尚未立国', no_permission: '只有盟主/副盟主可以发动压制',
            bad_target: '请选择保护郡内被沦陷势力的领地', not_protected: '目标不在国家保护郡内',
            own_protection: '不能压制本国保护郡', nation_required: '需先加入国家', not_fallen_land: '目标不是被沦陷势力的领地',
            already_suppressed: '该领地已被压制', army_required: '没有可出战的空闲部队' };
          return { reply: [681, 0], pushes: [[90002, [681, tips[r.error] || ('压制失败：' + r.error)], 0]], note: '压制失败：' + r.error };
        }
        const char = world.getCharacter(uid, sid);
        return { reply: [681, 1], pushFirst: true, pushes: strategyMarchPushes(r, wid, char), note: '压制出征 wid=' + wid };
      }
      const r = nationSys.startStrategy(uid, sid, p);
      if (r.ok) syncStartedNationStrategy(sid);
      const tips = { no_permission:'只有君主和丞相可以发动国策', no_nation:'本盟尚未立国',
        bad_strategy:'国策编号无效', tech_level:'国家技术等级不足', tech_not_enough:'国家技术值不足',
        strategy_running:'该国策已在进行中', strategy_limit:'同时发动的国策数量已达上限',
        strategy_used:'该国策使用次数已用完', strategy_cooldown:'该国策正在冷却', county_required:'请选择本国占领全部城池的郡' };
      return { reply: [681, r.ok ? 1 : 0],
        pushes: r.ok ? [] : [[90002, [681, tips[r.error] || ('国策失败：' + r.error)], 0]],
        note: r.ok ? ('国家策略 ' + r.strategy) : '策略失败：' + r.error };
    },
    732: (p) => {
      const r = nationSys.markAdd(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [732, r.ok ? r.id : 0], note: r.ok ? '国家标记已添加' : '标记失败：' + r.error };
    },
    734: () => {
      const r = nationSys.markClear(resolveUid(conn), resolveServerId(conn));
      return { reply: [734, r.ok ? 1 : 0], note: r.ok ? '国家标记已清空' : '清空失败：' + r.error };
    },
    735: () => ({ reply: [735, nationSys.markGet(resolveUid(conn), resolveServerId(conn))], note: '国家标记' }),
    2221: (p) => {
      const r = nationSys.unionMarkUpdate(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [2221, r.ok ? r.id : 0], note: r.ok ? '同盟标记已更新' : '标记失败：' + r.error };
    },
    2222: (p) => {
      const r = nationSys.unionMarkDel(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [2222, r.ok ? 1 : 0], note: r.ok ? '同盟标记已删除' : '删除失败：' + r.error };
    },
    2155: () => {
      const r = nationSys.quitNation(resolveUid(conn), resolveServerId(conn));
      return { reply: [2155, r.ok ? 1 : 0], note: r.ok ? '退国通知' : '退国失败：' + r.error };
    },
    148: () => ({ reply: [148, nationSys.invitesFor(resolveUid(conn), resolveServerId(conn), true)], note: '国家邀请列表' }),

    /* 聊天历史：1 世界 / 2 本州 / 3 同盟 */
    711: () => {
      const rows = allianceChat.history(resolveUid(conn), resolveServerId(conn));
      return { reply: [711, rows], note: `聊天历史 ${rows[1].length + rows[2].length + rows[3].length + rows[4].length} 条` };
    },

    /* 世界/本州/同盟/自定义频道发言 */
    710: (p) => {
      try { const _cf = require('path').join(__dirname, '..', 'data', 'chat_710_samples.jsonl');
        if (!fs.existsSync(_cf) || fs.statSync(_cf).size < 2 * 1024 * 1024)
          fs.appendFileSync(_cf, JSON.stringify({ t: Date.now(), uid: resolveUid(conn), sid: resolveServerId(conn), p }).slice(0, 20000) + '\n'); } catch (_ce) {}
      const result = allianceChat.add(resolveUid(conn), resolveServerId(conn), p);
      if (!result.ok) {
        const tips = { empty: '聊天内容不能为空', too_long: '单条最多 90 字',
          yufu_not_enough: '玉符不足：世界频道每日免费额度已用完，超出每条 5 玉符',
          union_required: '请先加入同盟', not_member: '你不在该频道',
          bad_param: '分享内容无效', bad_subtype: '暂不支持该消息类型' };
        return { reply: [710, [false, 0]], pushes: [[90002, [710, tips[result.error] || '聊天发送失败'], 0]],
          note: '聊天失败：' + result.error };
      }
      deliverChat(result, conn);
      return { reply: [710, [true, 0]], pushes: [[2100, result.payload, 0]], note: `频道 ${p[0]} 发言` };
    },

    /* 黑名单：加/删/查 */
    712: (p) => {
      const sid = resolveServerId(conn);
      const target = allianceChat.parseUid(Array.isArray(p) ? p[0] : p, sid);
      const r = allianceChat.blacklistAdd(resolveUid(conn), sid, target);
      return { reply: [712, r.ok ? 1 : 0], note: r.ok ? `已屏蔽 ${target}` : '屏蔽失败：' + r.error };
    },
    713: (p) => {
      const sid = resolveServerId(conn);
      const target = allianceChat.parseUid(Array.isArray(p) ? p[0] : p, sid);
      const r = allianceChat.blacklistDel(resolveUid(conn), sid, target);
      return { reply: [713, r.ok ? 1 : 0], note: r.ok ? `已取消屏蔽 ${target}` : '取消屏蔽失败' };
    },

    /* 自定义频道（团频） */
    715: (p) => {
      const r = allianceChat.customCreate(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [715, r.ok ? r.id : 0], note: r.ok ? `创建自定义频道 ${r.id}` : '创建失败：' + r.error };
    },
    716: (p) => {
      const r = allianceChat.customDestroy(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [716, r.ok ? 1 : 0], note: r.ok ? '自定义频道已解散' : '解散失败' };
    },
    717: (p) => {
      const r = allianceChat.customAddMembers(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [717, r.ok ? 1 : 0], note: r.ok ? '频道成员已添加' : '添加失败' };
    },
    718: (p) => {
      const r = allianceChat.customDelMembers(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [718, r.ok ? 1 : 0], note: r.ok ? '频道成员已移除' : '移除失败' };
    },
    719: (p) => {
      const r = allianceChat.customQuit(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [719, r.ok ? 1 : 0], note: r.ok ? '已退出频道' : '退出失败' };
    },
    721: (p) => {
      const r = allianceChat.customMembers(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [721, r.ok ? r.rows : []], note: r.ok ? `频道成员 ${r.rows.length} 人` : '频道成员读取失败' };
    },
    722: (p) => {
      const r = allianceChat.customRename(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [722, r.ok ? 1 : 0], note: r.ok ? '频道已改名' : '改名失败' };
    },

    /* @ 提醒名单：本同盟成员 */
    5172: () => {
      const rows = allianceChat.mentionRows(resolveUid(conn), resolveServerId(conn));
      return { reply: [5172, rows], note: `可@成员 ${rows.length} 人` };
    },

    /* 举报聊天内容 */
    3407: (p) => {
      allianceChat.report(resolveUid(conn), resolveServerId(conn), p);
      return { reply: [3407, true], note: '聊天举报已记录' };
    },

    /* 排行榜 */
    /* 排行榜：原服 send [0, 条数, rank_type] → [rank_type, 我的名次, 我的数据, 0, [[名次,数据]…], None]
       rank_type 51 = 武勋榜，按 killCount 降序（每场战斗结算时累加）。
       以前这里直接吐 samples.rankList() 的原服四人榜（杨如画/张三/李四/王五）。 */
    700: (p) => {
      const serverId = resolveServerId(conn);
      const userid = resolveUid(conn);
      const requested = Number(p[2]);
      const type = Number.isInteger(requested) && requested >= 0 ? requested : 0;
      const size = Math.max(1, Math.min(300, Number(p[1]) || 20));
      const payload = world.rankList(serverId, { selfUid: userid, limit: size, type });
      const list = payload[4] || [];
      return {
        reply: [700, payload],
        note: `排行类型 ${type}，返回 ${list.length}/${payload[3]} 人，我的名次 ${payload[1]}`,
      };
    },

    /* 赛季进度：客户端按对象的 progress_id 字段读取，不接收二维数组。
       以前直接回 cmdSamples 的原服进度（begin_time 停在 2026-11-27、赛季已结束）。 */
    1441: () => {
      const openTime = Number(servers.get(resolveServerId(conn))?.openTime) || Math.floor(Date.now() / 1000);
      return { reply: [1441, [openTime]], note: '天下进度开服时间' };
    },
    871: () => {
      const rows = bClass.seasonProgress(servers.get(resolveServerId(conn))?.openTime, resolveServerId(conn));
      return { reply: [871, rows], note: `赛季进度 ${rows.length} 项` };
    },

    /* 红点已读：原服回 None（不是 []）。回空数组会被客户端当成"还有数据" */
    3400: (p) => {
      const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
      if (c && Array.isArray(p)) {
        const tips = require('./client-tips');
        let changed = false;
        for (let i = 0; i + 3 < p.length; i += 4) {
          if (![0, 1].includes(Number(p[i]))) continue;
          const group = Number(p[i]) === 1 ? 'permanent' : 'season';
          changed = tips.set(c, group, p[i + 1], p[i + 2], p[i + 3]) || changed;
        }
        if (changed) world.saveCharsSoon(1000);
      }
      return { reply: [3400, null], note: '客户端展示标记已持久化' };
    },

    /* 查地块上的 NPC 部队：原服回 [请求的 wid, 0]，必须回显请求的 wid。
       之前用样本应答写死 [5610166, 0]，客户端拿到不匹配的 wid 会报"参数有问题"。 */
    4330: (p) => {
      const wid = Number(Array.isArray(p) ? p[0] : p) || 0;
      const uid=resolveUid(conn),sid=resolveServerId(conn),level=world.landLevel(wid),city=world.npcCityAt(wid),enemy=city?require('./npc-siege').garrison(city,sid):world.defenderOf(wid,level);
      const display=city?require('./npc-siege').display(city,sid):null;
      // 普通土地：守军恢复倒计时（10 分钟，GET_LAND_NPC_ARMY 回 [wid, 恢复时间戳]，客户端据此显示「守军恢复 mm:ss」）。
      const recoverAt=display?display.recoverAt:(Number(enemy.recoverAt)||0);
      const armyIds=display&&display.left===0?[]:enemy.armyIds;
      const _army=armyIds.join(',');
      const row=[wid,Number(uid)||0,wid,0,_army,recoverAt];
      return { reply:[4330,[wid,recoverAt]],pushFirst:true,
        pushes:[[90005,[[_army?1:3,'Tb_user_npc_army',_army?row:wid]],0]],
        note:`土地 ${wid} 守军阵容 ${enemy.armyIds.join(',')}，与战斗使用同一配置` };
    },

    /* 查地块上的驻守部队（原服 4329 GET_USER_NPC_ARMY）：
     *   原服回 [请求的 wid, "兵力字符串", 0]，如 [5570166, '101', 0]。
     *   ★ 必须回显请求的 wid —— 之前走 samples 写死 [5610166,"301",0]，
     *     客户端拿到不匹配的 wid 就认为这块地没有驻守部队 →
     *     「在主城看部队在外面，去地块又找不到部队」。
     *   第二字段给该地块驻守部队的兵力；没有驻守就回 0（原服无部队时也是 0）。 */
    4329: (p) => {
      const wid = Number(Array.isArray(p) ? p[0] : p) || 0;
      const userid = resolveUid(conn);
      const serverId = resolveServerId(conn);
      let power = 0;
      if (userid && wid) {
        const land = world.getLand(wid);
        const ownUnion = Number(require('./union').unionOfChar(world.getCharacter(userid, serverId))?.id) || 0;
        const ownerUnion = land ? Number(require('./union').unionOfChar(world.getCharacter(land.owner, serverId))?.id) || 0 : 0;
        for (const char of world.listCharacters(serverId)) {
          if (Number(char.userid) !== userid && !(ownUnion && ownUnion === ownerUnion
              && Number(require('./union').unionOfChar(char)?.id) === ownUnion)) continue;
          const stationed = (char.armies || []).filter(a => Number(a.resideWid) === wid
            && Number(a.state) === world.ARMY_STATE.GARRISON);
          for (const a of stationed) {
          for (const k of ['front', 'middle', 'base']) {
            const h = (char.heroes || []).find((x) => Number(x.id) === Number(a[k]));
            if (h) power += Number(h.hp) || 0;
          }
          }
        }
      }
      return { reply: [4329, [wid, String(power), 0]],
        note: `查地块 ${wid} 驻守部队：${power} 兵` };
    },

    /* 大地图「事件」按钮：客户端发 3807，入参 []（2026-12-22 抓包：
       打开大地图后紧跟 262 州地图，再发 3807）。
       回包为世界战役列表，个人随机事件由 Tb_user_map_event 下发。 */
    3807: () => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const char = world.getCharacter(uid, sid);
      const me = require('./map-events');
      const view = me.worldEvents(char, sid);
      return {
        reply: [3807, view],
        note: `3807 世界战役 ${view.length} 条，wid ${view.map(v => v[3]).join(',')}`,
      };
    },

    /* 大地图事件评论/回复/点赞（第三层）。协议号来自客户端热更脚本 NetCommandDef：
       3808 WORLD_EVENT_GET_EVENT_COMMENT，3809 WORLD_EVENT_COMMENT_EVENT，
       3810 WORLD_EVENT_ZAN_COMMENT。 */
    3808: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const cm = require('./map-event-comments');
      const r = cm.getComments(uid, sid, p);
      if (!r.ok) return { reply: [3808, [0, []]], note: '事件评论列表失败：' + r.error };
      return { reply: [3808, r.payload], note: r.note };
    },
    3809: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const cm = require('./map-event-comments');
      const r = cm.addComment(uid, sid, p);
      if (!r.ok) {
        return { pushFirst: true, pushes: [[90002, [3809, r.msg || '评论失败'], 0]], note: '事件评论失败：' + r.error };
      }
      const char = world.getCharacter(uid, sid);
      const ops = [];
      try {
        const cols = schema99991.tableColumns('Tb_user_stuff_temp_ex');
        const iLast = cols.indexOf('last_world_event_comment_time');
        const iFree = cols.indexOf('free_world_event_comment');
        if (iLast > 0 && iFree > 0) {
          ops.push([2, 'Tb_user_stuff_temp_ex', [0, Number(char.userid),
            iLast, Number(r.lastCommentTime) || 0,
            iFree, Number(r.freeUsed) || 0]]);
        }
      } catch (_) {}
      if (r.hufuSpent > 0) {
        try { ops.push(schema99991.updateRow('Tb_user', world.userRow(char))); } catch (_) {}
      }
      return {
        reply: [3809, r.payload],
        pushFirst: true,
        pushes: ops.length ? [[90005, ops, '事件评论与免费次数同步']] : [],
        note: r.note,
      };
    },
    3810: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const cm = require('./map-event-comments');
      const r = cm.likeComment(uid, sid, p);
      if (!r.ok) {
        return { pushFirst: true, pushes: [[90002, [3810, r.msg || '点赞失败'], 0]], note: '事件评论点赞失败：' + r.error };
      }
      return {
        reply: [3810, r.count],
        pushFirst: true,
        pushes: [[90005, [[1, 'Tb_world_event_comment_zan', r.row]], '事件评论点赞记录']],
        note: r.note,
      };
    },

    /* 领取地图事件奖励：原服样本 4894 send [400995] →
       recv [{id,event_id,refresh_type,refresh_sub_type,wid,is_finish}, [2,6000]]。 */
    4894: (p) => {
      const id = Number(Array.isArray(p) ? p[0] : p);
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const char = world.getCharacter(uid, sid);
      const me = require('./map-events');
      const r = me.claim(char, sid, id);
      if (!r.ok) {
        const msg = r.error === 'already' ? '该事件奖励已领取' : '事件已失效';
        return { reply: [4894, []], pushes: [[90002, [4894, msg], 0]], note: `领取地图事件失败：${r.error} ${id}` };
      }
      if (r.reward && r.reward[0] === 2) world.addRes(uid, sid, { money: r.reward[1] });
      const moneyColumn = schema99991.tableColumns('Tb_user_res').indexOf('money_cur');
      return {
        reply: [4894, [r.event, r.reward]],
        pushFirst: true,
        pushes: [[90005, [me.finishUpdate(id, r.endTime),
          [2, 'Tb_user_res', [0, Number(char.userid), moneyColumn, Number(char.res.money)]]], 0]],
        note: `领取地图事件 ${id}（wid ${r.event.wid}）奖励 铜钱 ${r.reward[1]}`,
      };
    },

    // 4967 返回离线悬赏提示列表。天气数据的行格式不适用于此接口。
    // 尚无离线悬赏记录时返回空列表，避免客户端按悬赏字段读取天气行。
    4967: () => ({ reply: [4967, []], pushes: [], note: '离线悬赏提示为空' }),

    /* 检查是否加了微信公众号。原服回 [False, []]，约 0.37s 后与 871/2529 同批到达。
       注意：**不能延迟**。客户端重发间隔约 120ms 且无上限，延迟 500ms 会让它
       在拿到回包前就滚出几十帧，回包一到又触发下一轮（实测 2s 内 212 帧）。
       立即回 [false, []]，与原服内容一致。 */
    4968: () => {
      const pushes = [];
      if (!initBatchPushed) {
        initBatchPushed = true;
        pushes.push([90005, require('./tianxia-state').updates(servers.get(resolveServerId(conn))?.openTime, resolveServerId(conn)), 0]);
        pushes.push([871, bClass.seasonProgress(servers.get(resolveServerId(conn))?.openTime, resolveServerId(conn)), 20]);
        pushes.push([2529, [0, 0, []], 30]);
      }
      return {
        reply: [4968, [false, []]],
        pushes,
        note: pushes.length ? '检查微信关注 → [false,[]]，补推 871/2529（凑齐原服同批）' : '检查微信关注 → [false,[]]',
      };
    },

    /* 系统心跳：原服回 None（不是 []，空数组会被当成有效数据继续解析） */
    90003: () => ({ reply: [90003, null], note: '系统心跳 → null' }),

    /* 打开界面埋点 */
    885: (p) => {
      const uid = resolveUid(conn), sid = resolveServerId(conn);
      const char = world.getCharacter(uid, sid);
      const pushes = [];
      if (char && p && typeof p === 'object' && ['neizheng', 'wujiang'].includes(p.action)) {
        const row = schema99991.userStuffRow(char);
        if (row) pushes.push([90005, [schema99991.updateRow('Tb_user_stuff', row)], 0]);
      }
      // 打开招募页时补推卡包行，避免改 card_pack_active 后必须重登才看到新卡包。
      if (char && p && typeof p === 'object' && p.uiName && /Recruit|Card|ZhaoMu/i.test(String(p.uiName))) {
        try {
          const rows = schema99991.cardExtractRows(char);
          if (rows.length) pushes.push([90005, rows.map(row => schema99991.updateRow('Tb_user_card_extract', row)), 0]);
        } catch (e) { logger.system('招募卡包刷新推送失败：' + e.message, { level: 'error' }); }
      }
      return { reply: [885, []], pushes, note: `埋点 ${serializeLoose(p)}` };
    },

    /* 战报详情：原服回 [0, {'battle_id': id, 'report': 压缩串}]（合法 JSON 数组）。
     *   ★ 不能直接把压缩串当 payload 下发：客户端 ujson.loads 报 Trailing data 崩溃。
     *   report 串必须含 5p1/2/3（攻）+ 5p4/5/6（守）+ i0，缺位会让
     *   report_profile_item._organizeArmyInfo 越界、战报详情打不开。 */
    6231: (p) => {
      const id = Number(p[0]);
      const candidate=world.getBattle(id);
      const uid=resolveUid(conn), sid=resolveServerId(conn);
      const owner = candidate && allianceChat.ownedBattle(id, { uid, sid });
      const shared = candidate && allianceChat.canViewBattle(uid, sid, id);
      let b = owner || shared ? candidate : null;
      if (!b) {
        // ① 旧 id 兜底：cmd10 把旧 id 映射到过真实战报，这里沿用。
        const alias = BATTLE_ID_ALIAS.get(`${uid}:${sid}`);
        const aliasId = alias && alias.get(id);
        if (aliasId && allianceChat.ownedBattle(aliasId, { uid, sid })) b = world.getBattle(aliasId);
      }
      if (!b) {
        // ② 折叠组首 id：客户端点组首时可能发的是守方记录的 id（同 join_id 不同 userid），
        //    以前这里直接回样本串，战报里就出现「吕蒙 40 级 9000」这种假数据。
        const mine = world.listBattles(uid, 500, 0) || [];
        const same = mine.find(x => Number(x.joinId) === Number(id))
          || mine.find(x => Number(world.battleDisplayJoinId(x)) === Number(id));
        if (same) b = world.getBattle(same.id) || null;
      }
      if (!b) {
        // ③ 旧 id 已被裁剪且没有别名（比如服务重启后）：宁可给本人最新一封真实战报，
        //    也不能回样本串 —— 样本里写死「吕蒙 40 级 9000 兵」，看上去像真战报，最误导。
        const mine = world.listBattles(uid, 500, 0) || []; /* LAST_RESORT_BATTLE */
        if (mine.length) b = world.getBattle(mine[0].id) || null;
      }
      // ★ 原服回包定长 3 元素 [0, {battle_id, report}, 2001]（43/43 帧实证），
      //   第三位是服务器编号（与 99991 登录帧里的 2001 同源）。旧版只回 2 个，
      //   客户端 report_detail_data.py:453 取 msg[2] 抛 IndexError，详情整页打不开 —— 
      //   表现就是「战报列表有、点开什么都没有」。
      const SERVER_NO = 2001;
      if (!b) {
        return { reply: [6231, [0, { battle_id: id, report: samples.battleReport() }, SERVER_NO]], note: `战报 ${id} 不存在，回样本` };
      }
      let report = world.battleReportString(b) || samples.battleReport();
      // 诊断开关：/tmp/br-template-test.on 存在时回原服真实战报串（data/battle_report_template.txt），
      // 用来判断「客户端打不开」是串结构问题还是回包/协议问题。线上验证完删掉开关即可。
      try {
        if (require('fs').existsSync('/tmp/br-template-test.on')) {
          report = require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'battle_report_template.txt'), 'utf8').trim();
        }
      } catch (_) {}
      return {
        reply: [6231, [0, { battle_id: id, report }, SERVER_NO]],
        note: `战报 ${id}${Number(b.id) !== id ? `（以 ${b.id} 代回）` : ''}：${b.win ? '胜' : '败'}（我方 ${b.myPower} vs ${b.enemyPower}，串长 ${report.length}）`,
      };
    },

    /* 表结构下发（文档：99991 一次性下发 354 张表结构） */
    99991: (p) => {
      // 原服下发的是完整表结构（抓包 stzb_frame.pcap 提取，见 data/table_schema_99991.txt）
      // 结构：[1, [uid, 建号时间, 建号时间, 28800], 1, 2001, [组0...], serverId]
      let info = {};
      if (p && p[0] && typeof p[0] === 'object') info = p[0];
      else {
        try { info = JSON.parse(p[0]); } catch (e) { /* 忽略 */ }
      }
      if (!info || typeof info !== 'object') info = {};
      // ★ 2026-12-15：8.3.8 客户端 99991 实际是位置参数数组：
      //   [1, "571290@ad.netease.win.163.com", ticket, [device...], ...]
      //   以前 JSON.parse(p[0]) 解析到的是数字 1，info.sdkuid 永远 undefined，
      //   任何账号（老号/新注册号）都落到 store.defaultSdkuid(571286) → 进同一个角色。
      const passportArg = (typeof p[1] === 'string' && p[1])
        || (typeof p[2] === 'string' && p[2].includes('@') ? p[2] : '');
      const pm = /^(\d+)@/.exec(passportArg || '');
      const passportUid = pm ? Number(pm[1]) : 0;
      // 客户端缓存的账号编号不能用于鉴权。
      const credentialUid=store.sdkuidByCredential(typeof p[2]==='string'?p[2]:(info.gas_token||info.sessionid||''));
      const cachedUid = Number(info.sdkuid || info.uid || info.userid || 0) || 0;
      const sdkuid=Number(credentialUid||conn.sdkuid)||0;
      logger.trace('GAME_99991', { connId: conn.id, passportArg, passportUid, credentialUid: credentialUid || 0,
        connSdkuid: conn.sdkuid || 0, cachedUid, sdkuid, frameServerId: Number(conn.publicServerId) || 0,
        p0: String(JSON.stringify(p[0] || '')).slice(0, 120),
        p2: String(p[2] || '').slice(0, 60) });
      if(!sdkuid || (passportUid&&passportUid!==sdkuid))return {reply:[90007,null],note:'登录身份无效或不一致，需重新登录'};
      const now = Math.floor(Date.now() / 1000);
      const serverId = resolveServerId(conn);
      const entryError = require('./season-entry').entryError(servers.get(serverId), sdkuid);
      if (entryError) return {reply:[90007,null],pushFirst:true,pushes:[[90002,[99991,entryError],0]],note:entryError};
      if (require('./war-preparation').sourceLocked(serverId) ||
          require('./war-preparation').targetPending(serverId,sdkuid) ||
          require('./season-rollover').store().locked(serverId, sdkuid) ||
          require('./season-merge').sourceLocked(serverId) || require('./season-merge').targetLocked(serverId))
        return {reply:[90007,null],note:'来源角色已锁定转季'};
      conn.resynced=true;
      conn.sdkuid = sdkuid;
      conn.serverId = serverId;
      // 记住「该账号本次进的区服」，供 20003 默认选区使用（否则重进会被拉回列表第一个区服）
      require('./last-server').set(sdkuid, serverId);
      // 断线重连后客户端会在新连接上直接重发上一条请求（如抽卡 301），
      // 而此时首帧票据往往匹配不到 token → sdkuid 为空 → character_not_found。
      // 记一份「IP → 最近一次登录的 sdkuid」，游戏服处理请求时兜底用。
      if (conn.ip) rememberUid(conn.ip, sdkuid, serverId);

      // 后续赛季只允许结算转入的正式角色登录。
      const entry = require('./season-entry');
      if (!entry.visible(servers.get(serverId), world.allChars()[sdkuid + ':' + serverId])) {
        return {reply:[90007,null],note:'该赛季需通过赛季结算进入'};
      }
      const { char, isNew } = world.ensureCharacter(sdkuid, serverId);
      conn.nickname = char.name;
      if (!char.createTime) {
        return {
          reply: [99991, require('./role-creation').selectionPacket(sdkuid, serverId, now)],
          note: `新角色进入九州出生选择（账号 ${sdkuid}，大区 ${serverId}）`,
        };
      }
      deliverSeasonReward(char);
      world.ensureArmy(char); // 保证有主力部队
      world.tickRes(char);    // 结算离线期间的建筑产出
      world.migrateHeroes(char); // 老存档补真实战法
      let signIn = { claimed: false };
      try { signIn = require('./login-rewards').claim(sdkuid, serverId); }
      catch (e) { logger.system('登录签到异常（已忽略，不影响登录）：' + e.message, { level: 'error' }); }
      if (signIn.claimed) logger.system('每日签到已入库：' + JSON.stringify(signIn.record));

      let payload = null, testPushes = [];
      try {
        const grants = require('./test-grants');
        const snapshot = JSON.parse(schema99991.build({ char, serverId }));
        testPushes = grants.splitSnapshot(snapshot[4][0], char);
        payload = JSON.stringify(snapshot);
        // 99991 登录快照已包含当前 Tb_army_alert 行；下一 tick 建立 diff 基线即用。
        conn.armyAlertReady = false;
        conn.armyAlertRows = null;
      } catch (e) {
        logger.system('登录表生成失败：' + e.stack, { level: 'error' });
        return { reply: [90002, [99991, '角色数据加载失败，请重新登录']], note: '登录表生成失败' };
      }
      try {
        renownProgressPushes(char, true);
        if (world.taskCfg().native) rememberTaskRows(char, world.taskRows(char).rows);
      } catch (e) { logger.system('登录辅助同步失败：' + e.message, { level: 'error' }); }

      return {
        reply: [99991, payload],
        note: `登录应答 + 表结构（大区 ${serverId}，账号 ${sdkuid}，${isNew ? '新号·走建角' : '老号·建号时间 ' + new Date(char.createTime * 1000).toLocaleDateString('zh-CN')}）`,
        // 原服在表结构之后会主动推 949 和 900
        // 另外主动推城池三表：客户端 getUserCityData() 依赖 90005 注册，光靠登录包的表结构不够
        pushes: [
          [949, '[0,[],[]]', 30],
          [900, '[]', 60],
          ...testPushes,
          // 原服原文回放模式下不再叠加我们生成的城池数据，保持与抓包完全一致
          ...(process.env.REPLAY_ORIGIN === '1' ? [] : [[90005, buildCityDbPush(char), 90]]),
          ...(process.env.REPLAY_ORIGIN === '1' ? [] : pendingSiegeNotice(char,serverId)),
        ],
      };
    },
    90008: () => ({ reply: [90008, []], note: '心跳（90008）' }),
    90009: (p) => ({ reply: [90009, p], note: '心跳回显（90009）' }),
  };
}

/**
 * 城池三表的 90005 推送
 *   Tb_user_city / Tb_world_city（主城 3×3）/ Tb_user_city_belong_npc_city
 * 客户端 getUserCityData(wid) 靠这个注册，缺了主城不渲染。
 */
function buildCityDbPush(char) {
  if (!char || !char.cityWid) return [];
  // 下发 Tb_user_build 前必须校正：超限等级会让客户端设施界面直接抛异常打不开
  world.ensureCityBuilds(char);
  // 操作码1才是完整行；操作码2必须为 [列号,值,列号,值,...]。
  // 登录已初始化这些行，此处使用包含主键列0的稀疏更新。
  return [
    schema99991.updateRow('Tb_user_city', world.userCityRow(char)),
    ...world.worldCityRows(char).map((row) => schema99991.updateRow('Tb_world_city', row)),
    ...(char.builds || []).map((b) => schema99991.updateRow('Tb_user_build', world.buildRow(b, char))),
    schema99991.updateRow('Tb_user_city_belong_npc_city', world.cityBelongRow(char)),
    ...require('./appearance-skin').worldCityFacadeRows(char)
      .map((row) => schema99991.updateRow('Tb_world_city_facade_new', row)),
    // 已购外观卡：登录完成后再以 90005 插入 Tb_hero，避免塞进 99991 导致客户端卡加载 100%
    ...require('./appearance-skin').heroRows(char).map((row) => [1, 'Tb_hero', row]),
  ];
}

// 可选的公共游戏入口按上行帧区服编号分流，旧端口继续提供服务。
const configuredPublicGamePort = Number(process.env.STZB_PUBLIC_GAME_PORT || 0);
const publicGamePort = Number.isInteger(configuredPublicGamePort) &&
  configuredPublicGamePort > 0 && configuredPublicGamePort <= 65535 ? configuredPublicGamePort : 0;
let publicGameReady = false;

// 临时 USB 排查仅对明确指定的已认证账号下发回环地址。
function usbDebugAccount(conn) {
  try {
    const uid = fs.readFileSync('/tmp/stzb-usb-debug-uid', 'utf8').trim();
    return !!uid && String(conn.sdkuid || '') === uid;
  } catch (_) { return false; }
}

function loginHandlers(conn) {
  const cfg = conn.cfg || {};
  const publicHost = cfg.publicHost || cfg.host || '127.0.0.1';
  const baseGamePort = cfg.gameTcp || 58209;

  return {
    /* 99992：登录应答。结构照抄原服务器抓包：
     * [1, {aas_ban, code, aas_msg, realname_msg, subcode, SN, message, aid,
     *      unisdk_login_json, username}, gas_token, sdkuid, 0, 0, 0]
     */
    99992: (p) => {
      // 客户端/测试工具可能发 [{...}]、["{...}"] 或直接 {...}；三种都兼容，
      // 否则对象入参会被 JSON.parse 成 undefined，缓存 sdkuid 兜底永远走不到。
      let info = {};
      try {
        const raw = Array.isArray(p) ? p[0] : p;
        if (raw && typeof raw === 'object') info = raw;
        else if (typeof raw === 'string') info = JSON.parse(raw);
      } catch (e) { /* 兼容纯文本 */ }
      const gasToken = String(info.gas_token || info.sessionid || '');
      // 仅接受有效票据或已绑定的连接身份。
      const byCred = store.sdkuidByCredential(gasToken);
      const cachedUid = Number(info.sdkuid || info.uid || info.userid || 0) || 0;
      const byCache = 0;
      const sdkuid = String(byCred || conn.sdkuid || '');
      logger.trace('LOGIN_99992', { connId: conn.id, tokenIn: gasToken.slice(0, 10), tokenLen: gasToken.length,
        infoSdkuid: info.sdkuid || '', byCred: byCred || 0, connSdkuid: conn.sdkuid || 0, byCache: byCache || 0,
        out: sdkuid || 90007 });
      if(!sdkuid || (byCred&&conn.sdkuid&&Number(byCred)!==Number(conn.sdkuid)))return {reply:[90007,null],note:'登录票据无效或身份冲突'};
      conn.sdkuid=Number(sdkuid);
      const now = Math.floor(Date.now() / 1000);
      const expiresAt = now + 604800;
      const username = `${sdkuid}@ad.netease.win.163.com`;

      const loginJson = samples.unisdkLoginJson({
        aid: store.AID,
        sdkuid,
        token: gasToken,
        serverTime: now,
        expiresAt,
      });

      // 登录应答必须整帧落在一次 TCP recv / 单个 MSS 内，同时 unisdk_login_json 要保留原生 SDK 需要的
      // chl_sdk_json / realname_msg / server_time 等字段；只裁剪空 refresh 和配置项，整帧约 1246B。
      const compactLoginJson = { ...loginJson };
      delete compactLoginJson.extra;
      delete compactLoginJson.oauth2;
      delete compactLoginJson.refresh_token;
      delete compactLoginJson.refresh_expires_in;
      delete compactLoginJson.config_enable_guardian;
      delete compactLoginJson.region;
      compactLoginJson.chl_sdk_json = { ...loginJson.chl_sdk_json, sign: '0' };
      const compactLoginB64 = Buffer.from(JSON.stringify(compactLoginJson), 'utf8').toString('base64');
      const payload = [
        1,
        {
          aas_ban: { ban_msg: '', ban: -1 },
          code: 200,
          aas_msg: {
            reason: '', need_realname_v2: false, need_role_enter: false,
            need_realname: false, need_role_enter_v2: false, reason_v2: '',
          },
          realname_msg: {
            birthday: '20011029', verify_status: 2, age_range: 3, age_range_v2: 4, update_guide: 1,
          },
          subcode: 0,
          SN: `${now}${sdkuid}`,
          message: '{}',
          aid: store.AID,
          unisdk_login_json: compactLoginB64,
          username,
        },
        gasToken,
        Number(sdkuid) || sdkuid,
        0, 0, 0,
      ];
      // ★ 登录服握手成功即把「IP → 本次登录账号」记入映射：客户端崩溃重连若不走 99991，
      //   resolveUid 也能按新号兜底，而不是旧 IP 映射里的老号。
      if (conn.ip) rememberUid(conn.ip, Number(sdkuid) || sdkuid, resolveServerId(conn));
      return { reply: [99992, JSON.stringify(payload)], note: '登录应答（99992，原服结构）' };
    },

    /* 20003：区服列表（表格结构，第一行是列名） */
    20003: () => {
      const entry = require('./season-entry');
      const uid = Number(conn.sdkuid) || 0;
      const all = servers.list();
      // 记录原始下标，游戏端口仍按完整区服列表分配。
      const list = all.map((server, index) => ({server, index})).filter(({server}) =>
        entry.visible(server, uid ? world.allChars()[uid + ':' + server.id] : null));
      const cols = [
        'server_id', 'entryid', 'name', 'host', 'port', 'server_port', 'run_server_id',
        'flag_test', 'flag_new', 'flag_recommand', 'flag_maintain', 'flag_transfer',
        'flag_waiting', 'flag_sync_community', 'cfg_db_id', 'flag_group', 'open_time',
        'run_server_open_time', 'description', 'combine_name', 'allow_channel', 'host_agency',
        'visible_channel', 'client_package', 'prebook_id', 's2_callback',
        'forbid_create_role', 'only_new', 'new_comer', 'server_user_count',
        'sync_view_group', 'app_forbid_create_role',
      ];
      // 每行必须和列名一一对应：32 个值
      const rows = list.map(({server:s, index:i}) => [
        s.id, s.id, s.name, usbDebugAccount(conn) ? '127.0.0.1' : publicHost,
        !usbDebugAccount(conn) && publicGameReady ? publicGamePort : baseGamePort + i,
        !usbDebugAccount(conn) && publicGameReady ? publicGamePort : baseGamePort + i, s.id, // 1-7
        0, 0, i === 1 ? 1 : 0, (s.status === 'maintenance' && !entry.maintenanceBypass(uid)) ? 1 : 0, 0, 0, 0, require('./card-pack-seasons').classicServerListConfigId(s, Number(process.env.CFG_DB_ID || 2300)), 0, // 8-16
        s.openTime, s.openTime, s.note || '', // 17-19
        entry.classicListGroupName(s), '', '', '', '', // 20-24
        entry.isInitialSeason(s) ? 0 : 1, 0, 0, 0, 0, // 25-29
        0, '', 0, // 30-32
      ]);
      const now = Math.floor(Date.now() / 1000);
      // 默认选区：优先该账号上次成功进入、且当前仍可见的区服；其次第一个可见的非维护区服；
      // 最后才退回列表第一个。以前恒发 list[0]（转季后是 2 区群雄逐鹿），
      // 玩家手动进了 3 区，退出重进又被自动带回 2 区。
      const lastSid = Number(require('./last-server').get(uid)) || 0;
      const defRow = (lastSid && list.find(({server}) => Number(server.id) === lastSid))
        || list.find(({server}) => server.status !== 'maintenance' || entry.maintenanceBypass(uid))
        || list[0] || null;
      // 选服界面右上角「公告」：20003 第二个数组，每项为一条公告 JSON 字符串。
      // 内容配在 data/login_notice.json（数组），重启后生效。
      let notices = [];
      try {
        const raw = JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', 'data', 'login_notice.json'), 'utf8'));
        notices = (Array.isArray(raw) ? raw : []).map((n, i) => ({
          id: Number(n.id) || (43261 + i),
          title: String(n.title || '公告'),
          sub_title: String(n.sub_title || n.title || '公告'),
          content: String(n.content || ''),
          announce_type: Number(n.announce_type) || 0,
          red_dot_type: Number(n.red_dot_type) || 0,
          priority: Number(n.priority) || 0,
          language: Number(n.language) || 1,
          server_id: n.server_id == null ? '' : String(n.server_id),
          flag_group: Number(n.flag_group) || 0,
          popup: Number(n.popup) || 0,
          time: Number(n.time) || now,
          end_time: Number(n.end_time) || 4102444800,
        })).filter((n) => n.end_time > now).map((n) => JSON.stringify(n));
      } catch (_) {}
      const payload = [
        0,
        [
          [cols, ...rows],
          notices,
          String(defRow ? defRow.server.id : 0),
          0, now, '', {}, 0, {}, now + 86400, [], [1], now, 0,
        ],
      ];
      return {
        reply: [20003, JSON.stringify(payload)],
        note: `下发区服列表（${list.length} 个，20003 表格结构）`,
      };
    },

    /* 20008：LOGIN_ENTER_SERVER —— 进服。载荷是 [客户端IP串, udid]，
     * 原服返回 [0, 0] 表示允许
     */
    20008: (p) => {
      conn.clientIp = String(p[0] || '');
      conn.udid = String(p[1] || '');
      return { reply: [20008, [0, 0]], note: `进服允许（udid=${conn.udid}）` };
    },

    /* 99994：登录后上报用户信息（邮箱/token/语言/时区等），原服回 [0] */
    99994: () => ({ reply: [99994, [0]], note: '登录信息上报确认' }),

    /* 90008 / 90009：传输层心跳，原服不在协议表里，空应答即可 */
    90008: () => ({ reply: [90008, []], note: '心跳（90008）' }),
    90009: (p) => ({ reply: [90009, p], note: '心跳回显（90009）' }),
    90006: () => ({ reply: [90006, [18000]] }),
  };
}

/* ============================================================
 * 单连接
 * ============================================================ */

/**
 * 当前连接属于哪个大区：按监听端口推算（20003 里 port = gameTcp + i）
 */
/**
 * 把一批武将的 Tb_hero 行包成一条 90005 推送。
 * 一次 build 全表拿行，避免逐条 heroRow 反复序列化全表（10 连抽/批量征兵会明显卡）。
 * 用途：征兵（hp 列）、上阵（armyid 列）等改完武将数据后必须让客户端看到新行。
 */
/**
 * 解析征兵入参，兼容客户端三种形态：
 *   37 客户端 [conscriptingType, [[heroUid, 数量], ...]]
 *   38 原服实抓 [[[heroUid, 数量, 数量], ...], 1]
 *   兜底 [heroUid, 数量]
 */
function parseRecruitArgs(p) {
  const arr = Array.isArray(p) ? p : [];
  const isPairs = (v) => Array.isArray(v) && v.length > 0 && Array.isArray(v[0]);
  let armyId = 0;
  let conscriptType = 0;
  let list = [];
  if (isPairs(arr[1])) {
    const first = Number(arr[0]) || 0;
    // 原生请求首项是征兵类型。兼容旧调用传入的较大部队编号。
    if (Number.isInteger(first) && first >= 0 && first <= 7) conscriptType = first;
    else armyId = first;
    list = arr[1];
  } else if (isPairs(arr[0])) {
    list = arr[0];
  } else if (arr.length >= 2 && !Array.isArray(arr[0])) {
    list = [[arr[0], arr[1]]];
  }
  return {
    armyId,
    conscriptType,
    list: list.filter((x) => Array.isArray(x)).map((x) => [Number(x[0]) || 0, Number(x[1]) || 0]),
  };
}

/** 征兵回执 + 推送（37/38 共用）；征到 0 兵时必须说明原因，否则面板和玩家都看不出发生了什么 */
function buildRecruitReply(cmd, label, args, r, userid, serverId, reserveMode = false) {
  const char = (r && r.char) || world.getCharacter(userid, serverId) || {};
  const requested = (r && (r.touched || r.changed) || []).find(h => Number(h.armyId));
  const armyId = args.armyId || (requested && Number(requested.armyId)) || world.armyIdOf(char.cityWid || 0);
  const pushes = [];
  if (r && r.ok) {
    const res = schema99991.resRow(r.char);
    if (res) pushes.push([90005, [schema99991.updateRow('Tb_user_res', res)], 40]);
    // 满兵/资源不足也要推：客户端本地缓存的行可能停在旧值，不推就一直是旧数字
    const rows = (r.touched && r.touched.length) ? r.touched : (r.changed || []);
    pushes.push(...heroRowsPush(r.char, rows, 60, HERO_ENERGY_SKIP_COLS));
    const cityRow = world.userCityRow(r.char);
    pushes.push([90005, [schema99991.updateRow('Tb_user_city', cityRow)], 0]);
    if (r.total === 0 && cmd !== 35) {
      const descriptions={queue_full:'本城征兵队列已满，请等待或升级校场',full:'武将已满兵',no_res:'木材、铁矿或粮草不足',no_reserve:'预备兵不足',busy:'武将正在征兵，请先完成或取消',not_in_city:'普通征兵需要部队在城内待命',outside_supply:'部队须停留在所属主城的补给范围内才能使用预备兵'};
      const reason=(r.reasons||[]).find(x=>descriptions[x[1]]);
      if(reason)pushes.push([90002,[cmd,descriptions[reason[1]]],0]);
    }
  }
  if (r && r.ok && r.total > 0 && (r.reasons || []).some(x => x[1] === 'queue_full'))
    pushes.push([90002,[cmd,'部分部队所在城池征兵队列已满'],0]);
  const detail = r && r.detail ? r.detail.join(', ') : '';
  const reasons = (r && r.reasons) || [];
  const cnt = (k) => reasons.filter((x) => x[1] === k).length;
  let why = '';
  if (r && r.ok && r.total <= 0 && reasons.length) {
    const parts = [];
    if (cnt('full')) parts.push(`${cnt('full')} 将已满兵`);
    if (cnt('no_res')) parts.push(`${cnt('no_res')} 将木/铁/粮不足`);
    if (cnt('not_found')) parts.push(`${cnt('not_found')} 将不在存档`);
    why = `，未征到兵：${parts.join('、')}`;
  }
  // 原服立即征兵先同步兵力、预备兵和资源，再返回部队编号。
  // 合并数据库更新以免回调读到旧兵力或旧预备兵数量。
  if (cmd === 38 || reserveMode) {
    const updates = pushes.filter(([id, payload]) => id === 90005 && Array.isArray(payload))
      .flatMap(([, payload]) => payload);
    const other = pushes.filter(([id, payload]) => id !== 90005 || !Array.isArray(payload));
    pushes.length = 0;
    if (updates.length) pushes.push([90005, updates, 0]);
    pushes.push(...other);
  }
  return {
    reply: [cmd, armyId],
    pushFirst: cmd === 38 || reserveMode,
    pushes,
    note: r && r.ok ? `${label} ${r.total} 兵（${detail}）${why}` : `${label}失败：${r && r.error}`,
  };
}

/** 生成拆解回包，先更新战法库再触发客户端动画。 */
function skillResearchResponse(r, uid, skillId) {
  if (!r.ok) {
    const message = ({ hero_not_found: '武将不存在', hero_in_army: '请先将武将下阵',
      skill_not_found: '战法不存在', skill_not_researchable: '该战法无法研究', max_research: '已获得该战法，请使用战法进阶' })[r.error] || '拆解失败';
    return { reply: [90002, [75, message]], note: '战法研究失败：' + r.error };
  }
  // 原服先推 90005，再回 75。客户端在回调中立即读取战法库以播放动画。
  const sidU = world.researchedSkillUid(skillId);
  const values = { skill_id_u: sidU, skill_id: skillId, userid: uid, learned_hero: '',
    learned_num: 0, researched_num: r.num, research_progress: r.progress, skill_type: 1, skill_state: 1 };
  const columns = schema99991.tableColumns('Tb_user_skill');
  const row = columns.map(k => Object.prototype.hasOwnProperty.call(values, k) ? values[k] : 0);
  const ops = r.num === 1 ? [[1, 'Tb_user_skill', row]]
    : [[2, 'Tb_user_skill', [0, sidU, columns.indexOf('researched_num'), r.num,
      columns.indexOf('research_progress'), r.progress]]];
  for (const x of r.removed) ops.push([3, 'Tb_hero', x.uid], [3, 'Tb_hero_temp', x.uid]);
  // 已进阶的素材卡只扣 1 张的量，剩余进阶返还成 Lv.1 素材卡：插回 Tb_hero 行
  for (const x of r.refunded || []) {
    try {
      const row = schema99991.heroRows(r.char, [x.hero])[0];
      if (row) ops.push([1, 'Tb_hero', row]);
    } catch (e) { /* 返还行失败不影响研习本身 */ }
  }
  return {
    reply: [75, null], pushFirst: true, pushes: [[90005, ops, 0]],
    note: '战法研究 ' + world.skillName(skillId) + ' research_num=' + r.num + ' progress=' + r.progress
      + ((r.refunded && r.refunded.length) ? `（返还进阶素材卡 ${r.refunded.length} 张）` : ''),
  };
}

/**
 * 1240 CHECK_HERO_RETURN 的回包体：[子协议号, 校验结果]
 * 原服实测（8.3.8 抓包）：
 *   75 拆解/研习  send [75, [heroUid, skillId, false, 1]] → recv [75, []]
 *   73 觉醒       send [73, [heroUid, [cardUids], 1]]   → recv [73, []]
 *   76 战法进阶    send [76, [skillId, [cardUids], 1]]   → recv [76, [[uid,0,0,0],…]]
 *   611           send [611, [a, b, [cardUid], 1]]       → recv [611, [[uid,0,0,0]]]
 * 空数组 = 校验通过，客户端才会继续发真正的协议（如拆解的 75）。
 */
function heroReturnPayload(p) {
  const arr = Array.isArray(p) ? p : [];
  const sub = Number(arr[0]) || 0;
  const args = Array.isArray(arr[1]) ? arr[1] : arr.slice(1);
  const rows = [];
  if (sub === 76 || sub === 611) {
    const cards = args.find((x) => Array.isArray(x)) || [];
    for (const u of cards) rows.push([Number(u) || 0, 0, 0, 0]);
  }
  return [sub, rows];
}

// 征兵（37/38/35 回执 + 每秒征兵结算）不改体力：把这 3 列从 Tb_hero 整行推送里剔除。
// 客户端 ArmyWholeView._onHeroUpdated 用 hasattr(newData,'energy') 判断要不要播
// 「体力上限 +50」绿色飘字（_playHeroEffect）；整行推送每次带 energy 会每点一次征兵弹一次。
const HERO_ENERGY_SKIP_COLS = ['energy', 'energy_add', 'energy_time'];

function heroRowsPush(char, heroes, delay, skipNames) {
  if (!char || !Array.isArray(heroes) || !heroes.length) return [];
  try {
    const map = new Map(schema99991.heroRows(char, heroes).map(row => [Number(row[0]), row]));
    const batch = [];
    for (const h of heroes) {
      const row = map.get(Number(h.id));
      if (row) batch.push(schema99991.updateRow('Tb_hero', row, skipNames));
    }
    return batch.length ? [[90005, batch, delay || 60]] : [];
  } catch (e) {
    return [];
  }
}

/**
 * 兵营（buildId 30）建成/升级后，把 Tb_hero 的 hp_max 立刻重推给客户端。
 *
 * ★ 为什么必须推：兵力上限 = 等级×100 + 兵营加成，兵营一升级所有武将的上限都变。
 *   只推建筑行的话，客户端面板还停在旧上限，玩家要重登才看到「兵营升级有用」。
 *   只推 [0, heroid_u, hp_max列, 值] 的最小更新 —— 一个角色 200+ 张卡，
 *   推整行会到上百 KB。
 */
// 校场等级决定上阵武将的体力上限，客户端按建筑等级显示，体力值需同步。
function drillEnergyPush(char) {
  if (!char) return [];
  const energy = require('./hero-energy');
  const cols = schema99991.tableColumns('Tb_hero');
  const ec = cols.indexOf('energy'), tc = cols.indexOf('energy_time');
  const cityCols = schema99991.tableColumns('Tb_build_effect_city');
  const ac = cityCols.indexOf('energy_max_add');
  const ops = [];
  if (ac >= 0) {
    const cities = new Set([Number(char.cityWid), ...(char.subcities || []).map(c => Number(c.wid))]);
    for (const b of char.builds || []) if (Number(b.buildId) === 40) cities.add(Number(b.cityWid) || Number(char.cityWid));
    for (const wid of cities) if (wid) ops.push([2, 'Tb_build_effect_city', [0, wid, ac, energy.cityMaxAdd(char, wid)]]);
  }
  if (ec >= 0 && tc >= 0) for (const h of char.heroes || []) {
    if (!Number(h.armyId)) continue;
    const st = energy.snapshot(h, char);
    ops.push([2, 'Tb_hero', [0, Number(h.id), ec, st.value, tc, st.time]]);
  }
  return ops.length ? [[90005, ops, 0]] : [];
}
function barracksHpPush(char) {
  if (!char) return [];
  try {
    world.syncBarracksLv(char);
    const cols = schema99991.tableColumns('Tb_hero');
    const hpCol = cols.indexOf('hp');
    const maxCol = cols.indexOf('hp_max');
    if (maxCol < 0) return [];
    const ops = [];
    for (const h of char.heroes || []) {
      const max = world.heroHpMax(h, char);
      const over = (Number(h.hp) || 0) > max;
      if (Number(h.hpMax) === max && !over) continue;
      const pair = [0, Number(h.id), maxCol, max];
      h.hpMax = max;
      if (hpCol >= 0 && over) { h.hp = max; pair.push(hpCol, max); }
      ops.push([2, 'Tb_hero', pair]);
    }
    if (!ops.length) return [];
    world.saveCharsSoon(1000);
    return [[90005, ops, 30]];
  } catch (e) {
    return [];
  }
}

function resolveServerId(conn) {
  const list = servers.list();
  const base = (conn.cfg && conn.cfg.gameTcp) || 58209;
  if (publicGamePort && conn.localPort === publicGamePort && conn.publicServerId) {
    return conn.publicServerId;
  }
  // 公共入口没带区服号时的兜底：以前固定取列表下标 0（转季后 = 2 区群雄逐鹿），
  // 会让「上次在 3 区的号」重新登录后被塞回 2 区。改为优先该账号上次进入的区服。
  if (publicGamePort && conn.localPort === publicGamePort) {
    const last = Number(require('./last-server').get(conn.sdkuid)) || 0;
    if (last && list.some((s) => Number(s.id) === last)) return last;
    const open = list.find((s) => s.status !== 'maintenance' || require('./season-entry').maintenanceBypass(conn.sdkuid)) || list[0];
    return (open && open.id) || 1;
  }
  const idx = (conn.localPort || base) - base;
  return (list[idx] && list[idx].id) || (list[0] && list[0].id) || 1;
}

// 90005 批量里只要有 Tb_hero / Tb_hero_temp 的新增或删除（武将卡数量变化），
// 就补推一条 Tb_user_stuff_temp.card_count，让武将模块与抽卡界面的卡牌计数保持相等。
function cardCountSyncPush(pushes, uid, serverId) {
  try {
    if (!Array.isArray(pushes)) return false;
    let changed = false;
    for (const push of pushes) {
      if (!Array.isArray(push) || push[0] !== 90005 || !Array.isArray(push[1])) continue;
      if (push[1].some(op => Array.isArray(op) && (op[0] === 1 || op[0] === 3) &&
        (op[1] === 'Tb_hero' || op[1] === 'Tb_hero_temp'))) { changed = true; break; }
    }
    if (!changed) return false;
    const char = world.getCharacter(uid, serverId);
    const col = schema99991.tableColumns('Tb_user_stuff_temp').indexOf('card_count');
    if (!char || col < 0) return false;
    pushes.push([90005, [[2, 'Tb_user_stuff_temp', [0, Number(char.userid), col, schema99991.cardCountValue(char)]]], 0]);
    return true;
  } catch (e) {
    return false;
  }
}

// HTTP 探测偶尔会打到游戏 TCP 端口。按监听端口合并提示，保留真实拆帧错误。
const httpProbeWindows = new Map();
const httpPrefixes = new Set(['GET ', 'POST', 'HEAD', 'PUT ', 'OPTI', 'DELE', 'PATC', 'CONN', 'TRAC', 'PRI ']);
function recordHttpProbe(parser, conn, socket) {
  if (conn.framesIn || parser.buf.length < 4) return false;
  const prefix = parser.buf.subarray(0, 4).toString('ascii');
  if (!httpPrefixes.has(prefix)) return false;
  const port = socket.localPort;
  const time = Date.now();
  const previous = httpProbeWindows.get(port);
  if (!previous || time - previous.time >= 60000) {
    const suppressed = previous?.count || 0;
    logger.system('TCP ' + port + ' 收到 HTTP 请求，已关闭连接；来源 ' + conn.ip +
      (suppressed ? '，上分钟另有 ' + suppressed + ' 次' : ''), { level: 'warn', port });
    httpProbeWindows.set(port, { time, count: 0 });
  } else previous.count++;
  return true;
}

function handleConnection(socket, kind, cfg) {
  const id = ++connSeq;
  const remote = `${socket.remoteAddress || '?'}:${socket.remotePort || 0}`;
  const seqBase = Math.floor(Math.random() * 100000) + 1000;
  const conn = {
    id,
    kind,
    cfg,
    localPort: socket.localPort,
    remote,
    ip: socket.remoteAddress || '',
    seqBase,
    outSeq: seqBase,
    sdkuid: null,
    nickname: null,
    authed: false,
    framesIn: 0,
    framesOut: 0,
    openedAt: Date.now(),
    gameReady: false,
    socket,
  };

  CONNECTIONS.set(id, conn);
  socket.setNoDelay(true);
  socket.setKeepAlive(true, 30000);

  logger.system(`TCP #${id} 已连接 ${kind === 'login' ? '登录服' : '游戏服'} ${remote}`, {
    level: 'success',
    connId: id,
    port: socket.localPort,
  });
  logger.trace(kind === 'login' ? 'TCP_LOGIN_OPEN' : 'TCP_GAME_OPEN', { id, remote, localPort: socket.localPort });

  const loginWrite = kind === 'login' ? createLoginWriter(socket) : null;
  const parser = new FrameParser('up');
  const handlers = kind === 'login' ? loginHandlers(conn) : gameHandlers(conn);

  const send = (cmd, payload, note, sharedFrame=null) => {
    const measureSend = profiling.enabled && (cmd === 90005 || cmd === 5028);
    const encodeAt = measureSend ? profiling.start() : 0;
    const reuse=sharedFrames.matches(sharedFrame,cmd,payload);
    if(kind==='game' && cmd===5028 && conn.sdkuid && !reuse){
      const viewer=world.allChars()[Number(resolveUid(conn))+':'+Number(resolveServerId(conn))];
      if(viewer){
        const filterAt=measureSend?profiling.start():0;
        payload=require('./vision').filterChange(payload,viewer,world);
        if(measureSend)profiling.end('send_5028_filter',filterAt);
      }
    }
    // 客户端用 ujson.loads 解析所有回包，必须是合法 JSON（双引号、字符串键）
    let plainText;
    let frame;
    if (reuse) {
      frame=sharedFrame.frame;
      plainText=sharedFrame.preview;
    } else if (cmd === 98888) {
      // 98888 是原服二进制握手帧：[seq=0][session_id][seq_base][token:32][session_id]。
      const sessionId = crypto.randomBytes(4).readUInt32BE(0) || 1;
      const token = crypto.randomBytes(16).toString('hex');
      const payload = Buffer.alloc(48);
      payload.writeUInt32BE(0, 0);
      payload.writeUInt32BE(sessionId, 4);
      payload.writeUInt32BE(conn.seqBase >>> 0, 8);
      Buffer.from(token, 'ascii').copy(payload, 12);
      payload.writeUInt32BE(sessionId, 44);
      const header = Buffer.alloc(8);
      header.writeUInt32BE(4 + payload.length, 0);
      header.writeUInt32BE(cmd, 4);
      frame = Buffer.concat([header, payload]);
      conn.sessionId = sessionId;
      conn.sessionToken = token;
      plainText = '<98888 binary greeting>';
    } else {
      if (typeof payload === 'string') plainText = payload;
      else if (Buffer.isBuffer(payload)) plainText = payload;
      else plainText = JSON.stringify(payload);
      const plain = Buffer.isBuffer(plainText) ? plainText : Buffer.from(plainText, 'utf8');
      frame = encodeDown(cmd, 0, plain);
    }
    if (measureSend) {
      const elapsed=profiling.start()-encodeAt;
      profiling.record('send_encode',elapsed);
      profiling.record('send_encode_'+cmd,elapsed);
      if(cmd===5028){
        profiling.record(reuse?'send_5028_shared':'send_5028_private',elapsed);
        const known=['公共城池地图更新','国家城池地图刷新','领地归属同步','领地耐久变化同步',
          '推送（行军到达）','城池位置同步','城池耐久同步','城池耐久恢复','要塞耐久同步','城区归属同步'];
        profiling.record('send_source_'+(known.includes(note)?note:'other'),elapsed);
      }
    }
    const sessionAt = measureSend ? profiling.start() : 0;
    if(conn.sdkuid){try{
      if(cmd===90005)sessionState.remember(conn.sdkuid,resolveServerId(conn),payload);
      if(cmd===99991){const packet=typeof payload==='string'?JSON.parse(payload):payload;
        sessionState.remember(conn.sdkuid,resolveServerId(conn),initialRowOperations(packet));
      }
    }catch(e){logger.system('重连行历史保存失败：'+e.message,{level:'error'});}}
    if (measureSend) profiling.end('send_session', sessionAt);
    const seq = ++conn.outSeq; // 仅用于日志排序，不进帧
    try {
      if ([99991, 99992, 949, 900, 90005].includes(cmd) && frameTraceEnabled()) appendTrace('/tmp/out-frames.log', new Date().toISOString() + ' conn#' + id + ' ' + kind + ' cmd=' + cmd + ' bytes=' + frame.length + String.fromCharCode(10));
    } catch (_) {}
    try {
      if (loginWrite) loginWrite(frame, cmd);
      else socket.write(frame);
    } catch (e) {
      logger.system(`TCP #${id} 写失败：${e.message}`, { level: 'error', connId: id });
      return;
    }
    conn.framesOut++;
    const logAt = measureSend ? profiling.start() : 0;
    logger.tcp({
      direction: 'out',
      connId: id,
      port: socket.localPort,
      remote,
      cmd,
      cmdName: cmdName(cmd),
      seq,
      payload: plainText.length > 4000 ? plainText.slice(0, 4000) + '…' : plainText,
      bytes: frame.length,
      hex: reuse ? sharedFrame.hex : hexDump(frame),
      note,
    });
    if (measureSend) profiling.end('send_log', logAt);
  };

  // 游戏服连接只有完成 99991 登录后才登记到 LIVE；心跳连接不再当成在线角色，
  // 否则每次重连都会收到几百 KB 的旧状态回放并把 Send-Q 打爆。
  if (kind === 'game') {
    conn.idleKillTimer = setTimeout(() => {
      if (!conn.gameReady && !socket.destroyed) socket.destroy();
    }, 300000);
    if (conn.idleKillTimer.unref) conn.idleKillTimer.unref();
  }

  // 登录服和游戏服各自建立独立会话，连接后立即协商。
  if (kind === 'login' || kind === 'game') {
    conn.loginGreetingSent = true;
    send(98888, null, `序号协商（seq_base=${conn.seqBase}）`);
  }

  const activateGameConnection=()=>{
    if(conn.gameReady || socket.destroyed || !conn.sdkuid)return;
    conn.gameReady = true;
    if (conn.idleKillTimer) { clearTimeout(conn.idleKillTimer); conn.idleKillTimer = null; }
    for (const [oid, entry] of LIVE) {
      if (oid === id) continue;
      const oc = entry && entry.conn;
      if (oc && oc.kind === 'game' && Number(oc.sdkuid) === Number(conn.sdkuid) &&
          Number(resolveServerId(oc)) === Number(resolveServerId(conn))) {
        try {
          if (entry && entry.send) sendLoginInvalid(entry.send, '账号已在其他设备登录');
          if (oc.socket) {
            oc.socket.end();
            setTimeout(() => { try { oc.socket.destroy(); } catch (_) {} }, 1000).unref();
          }
        } catch (_) {}
        liveIndexRemove(entry);
        LIVE.delete(oid);
      }
    }
    const entry = { conn, send };
    LIVE.set(id, entry);
    liveIndexAdd(entry);
  };

  socket.on('data', (chunk) => {
    let frames;
    try {
      frames = parser.push(chunk);
    } catch (e) {
      if (!recordHttpProbe(parser, conn, socket))
        logger.system(`TCP #${id} 拆帧失败：${e.message}，端口 ${socket.localPort}，断开连接`, { level: 'error', connId: id });
      socket.destroy();
      return;
    }

    for (const f of frames) {
      conn.framesIn++;
      if (kind === 'login' && (f.cmd === 20008 || f.cmd === 20003)) conn.loginAcked = true;
      if (kind === 'login' && f.cmd === 20003) {
        if (conn.listFallbackTimer) clearTimeout(conn.listFallbackTimer);
        conn.listFallbackTimer = null;
        // 补发后迟到的同一次请求不再重复触发客户端选服。
        if (conn.listFallbackAt && Date.now() - conn.listFallbackAt < 3000) {
          conn.listFallbackAt = null;
          continue;
        }
      }
      // 公共入口使用登录帧中的区服编号固定本连接的区服。
      if (kind === 'game' && publicGamePort && socket.localPort === publicGamePort && f.cmd === 99991) {
        const selected = servers.get(f.serverId);
        if (!selected || (conn.publicServerId && conn.publicServerId !== selected.id)) {
          send(90007, null, '区服编号无效，请重新选择区服');
          continue;
        }
        conn.publicServerId = selected.id;
      }
      const parsed = tryParse(f.plainText);
      const authInfo = describeAuth(f, conn);
      // 维护期间拒绝新登录，也停止已连接角色继续操作。
      if (kind === 'game' && conn.sdkuid &&
          (!publicGamePort || socket.localPort !== publicGamePort || conn.publicServerId)) {
        const entryError = require('./season-entry').entryError(servers.get(resolveServerId(conn)), conn.sdkuid);
        if (entryError) {
          if (conn.gameReady) {
            sendLoginInvalid(send, '区服维护，登录状态失效');
          } else {
            send(90002, [f.cmd, entryError], '区服维护或不存在');
            send(90007, null, entryError);
          }
          socket.end();
          continue;
        }
      }
      // 已验证身份的来源角色在暂存后不能再执行游戏请求。
      if (kind === 'game' && conn.sdkuid &&
          (!publicGamePort || socket.localPort !== publicGamePort || conn.publicServerId) &&
          (require('./war-preparation').sourceLocked(resolveServerId(conn)) ||
           require('./war-preparation').targetPending(resolveServerId(conn),conn.sdkuid) ||
           require('./season-rollover').store().locked(resolveServerId(conn),conn.sdkuid) ||
           require('./season-merge').sourceLocked(resolveServerId(conn)) ||
           require('./season-merge').targetLocked(resolveServerId(conn)))) {
        send(90007,null,'区服正在合服或角色已转季，请稍后进入目标 S2 区服');
        socket.end();
        continue;
      }
      // 公共入口重连可能只发送心跳。验证票据后从帧头恢复区服。
      if (kind==='game' && publicGamePort && socket.localPort===publicGamePort &&
          !conn.publicServerId && conn.sdkuid && !conn.identityConflict &&
          [90008,90009,694,25,90006].includes(f.cmd)) {
        const selected=servers.get(f.serverId);
        if (selected) conn.publicServerId=selected.id;
      }

      logger.tcp({
        direction: 'in',
        connId: id,
        port: socket.localPort,
        remote,
        cmd: f.cmd,
        cmdName: cmdName(f.cmd),
        seq: f.seq,
        serverId: kind === 'login' ? f.serverId : f.serverId,
        payload: f.plainText.length > 4000 ? f.plainText.slice(0, 4000) + '…' : f.plainText,
        parsed: parsed.ok ? parsed.value : undefined,
        parseError: parsed.ok ? undefined : parsed.error,
        bytes: f.total,
        hex: hexDump(f.raw),
        auth: authInfo,
        note: parsed.ok ? undefined : '明文不是标准紧凑序列化，仅展示原文',
      });

      try {
        if ([99991, 99992, 20003, 20008, 98888].includes(f.cmd)) {
          logger.trace('TCP_IN', { connId: id, kind, cmd: f.cmd, head: String(f.plainText || '').slice(0, 420) });
        }
      } catch (_) {}
      // 兼容尚未发送握手的旧连接，正常登录连接已在建立时发送。
      if (kind === 'login' && f.cmd === 99992 && !conn.loginGreetingSent) {
        conn.loginGreetingSent = true;
        send(98888, null, `序号协商（seq_base=${conn.seqBase}）`);
      }

      // 心跳不读取角色数据，客户端可能在发送登录票据前先建立游戏连接。
      // 允许未绑定连接完成传输层心跳，其他游戏请求仍需有效票据。
      if(conn.identityConflict || (kind==='game'&&!conn.sdkuid&&![99991,99992,90008,90009].includes(f.cmd))){
        if(!conn.invalidNotified){send(90007,null,'会话失效，请重新登录');conn.invalidNotified=true;}
        continue;
      }
      try {
        if (f.cmd && frameTraceEnabled()) {
          appendTrace('/var/log/stzb-cmd-sniff.log',
            `${new Date().toISOString()} cmd=${f.cmd} name=${cmdName(f.cmd)} uid=${conn.sdkuid || ''} sid=${resolveServerId(conn) || ''} p=${String(JSON.stringify(parsed.ok ? parsed.value : null)).slice(0, 800)}\n`);
        }
      } catch (_) {}
      // 重复初始化不会重复生成全量角色数据。
      if (kind === 'game' && publicGamePort && socket.localPort === publicGamePort &&
          !conn.publicServerId && ![99991, 99992, 90008, 90009].includes(f.cmd)) {
        if (!conn.invalidNotified) { send(90007, null, '请先选择区服并登录'); conn.invalidNotified = true; }
        continue;
      }
      if (kind === 'game' && f.cmd === 99991 && conn.gameLoginAcceptedAt &&
          Date.now() - conn.gameLoginAcceptedAt < 5000) continue;
      // 仅记录尚未核实的兵种操作命令号，不记录账号和卡片数据。
      if (f.cmd >= 610 && f.cmd <= 625 && ![611, 612, 619].includes(f.cmd))
        logger.system('兵种协议诊断 cmd=' + f.cmd, { level: 'info', connId: id });
      let h = handlers[f.cmd];
      if (kind === 'game' && parsed.ok && Array.isArray(parsed.value) &&
          parsed.value[parsed.value.length-2] === '__stzb_provisions_v1__') {
        const action = parsed.value[parsed.value.length-1];
        if (action === 'recruit' || action === 'warehouse')
          h = () => handleInternalProvisions(conn, f.cmd, action, parsed.value.slice(0,-2));
      }
      if (kind === 'game' && parsed.ok && Array.isArray(parsed.value) && parsed.value.length >= 3 &&
          parsed.value[parsed.value.length-2] === '__stzb_share_fort_v1__') {
        const protocol = require('./shared-fort-protocol');
        const name = parsed.value[parsed.value.length-1];
        if (protocol.COMMANDS.has(name)) h = () => protocol.handle(
          world.getCharacter(resolveUid(conn),resolveServerId(conn)), f.cmd, name, parsed.value.slice(0,-2));
      }
      if (kind === 'game' && parsed.ok && Array.isArray(parsed.value) &&
          parsed.value.length === 5 && parsed.value[3] === '__stzb_hero_achieve_v1__') {
        const achieve=require('./hero-achievements');
        const [mode,target,value,,action]=parsed.value;
        if(achieve.COMMANDS.has(action))h=()=>{
          const c=world.getCharacter(resolveUid(conn),resolveServerId(conn));
          if(!c)return {reply:[90002,[f.cmd,'未登录']]};
          const before=new Set((c.facadeCards||[]).map(r=>Number(r.id)));
          const r=action==='UNLOCK_HERO_ACHIEVE'
            ? achieve.unlock(c,mode,target,value) : achieve.claim(c,mode,target,value);
          if(r.error)return {reply:[f.cmd,null],pushFirst:true,pushes:[[90002,[f.cmd,r.error],0]]};
          const ops=[[action==='UNLOCK_HERO_ACHIEVE'?1:2,'Tb_hero_achieve',
            action==='UNLOCK_HERO_ACHIEVE'?schema99991.heroAchieveRow(r.row):
              schema99991.updateRow('Tb_hero_achieve',schema99991.heroAchieveRow(r.row))[2]]];
          if(action==='UNLOCK_HERO_ACHIEVE' && Number(value)===1) {
            const col=schema99991.tableColumns('Tb_user').indexOf('yuan_bao_cur');
            ops.push([2,'Tb_user',[0,Number(c.userid),col,Number(c.res?.yufu)||0]]);
          }
          if(action==='UNLOCK_HERO_ACHIEVE' && Number(value)===2) {
            const col=schema99991.tableColumns('Tb_user_stuff').indexOf('honor');
            ops.push([2,'Tb_user_stuff',[0,Number(c.userid),col,Number(c.honor)||0]]);
          }
          if(r.item) {
            const item=(c.items||[]).find(x=>Number(x.id)===Number(r.item.id));
            ops.push(item?schema99991.updateRow('Tb_user_item',schema99991.itemRow(c,item)):[3,'Tb_user_item',Number(r.item.id)]);
          }
          for(const row of r.rows||[]) {
            const typed=schema99991.facadeCardRow(row);
            ops.push(before.has(Number(row.id))?schema99991.updateRow('Tb_user_facade_card',typed):[1,'Tb_user_facade_card',typed]);
          }
          world.saveCharsSoon();
          return {reply:[f.cmd,[]],pushFirst:true,pushes:[[90005,ops,0]],note:'武将成就操作成功'};
        };
      }
      if (kind === 'game' && parsed.ok && Array.isArray(parsed.value) &&
          parsed.value.length === 4 && parsed.value[2] === '__stzb_card_border_v1__') {
        const border = require('./hero-card-border');
        const [heroUid, value, , action] = parsed.value;
        if (border.COMMANDS.has(action)) h = () => {
          const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
          const existingRows = new Set((c?.facadeCards || []).map(row => Number(row.id)));
          const r = border.change(c, action, heroUid, value, world, resolveServerId(conn));
          if (r.error) return {reply:[f.cmd, null], pushFirst:true,
            pushes:[[90002,[f.cmd,r.error],0]], note:'卡框操作失败'};
          const ops = [];
          for (const uid of r.removed) ops.push([3,'Tb_hero',uid],[3,'Tb_hero_temp',uid]);
          for (const hero of r.refunded) {
            const row = schema99991.heroRow(c, hero);
            if (row) ops.push([1,'Tb_hero',row]);
          }
          const col = schema99991.tableColumns('Tb_hero').indexOf('card_border');
          ops.push([2,'Tb_hero',[0,Number(r.hero.id),col,Number(r.hero.cardBorder)||0]]);
          for (const row of r.rows) {
            const typed = schema99991.facadeCardRow(row);
            ops.push(existingRows.has(Number(row.id))
              ? schema99991.updateRow('Tb_user_facade_card', typed)
              : [1,'Tb_user_facade_card',typed]);
          }
          return {reply:[f.cmd, []], pushFirst:true, pushes:[[90005,ops,0]], note:'卡框操作成功'};
        };
      }
      // 绑定指令号随客户端版本变化时，以本角色拥有的外观卡和严格参数形状识别。
      if (kind === 'game' && parsed.ok && Array.isArray(parsed.value) &&
          (parsed.value.length === 4 || (!h && parsed.value.length === 3)) &&
          Number(parsed.value[0]) >= 1000000000) {
        const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
        const mod = require('./march-appearance');
        const req = mod.bindRequest(c, parsed.value);
        if (req) h = () => {
          const r = mod.bind(c, req);
          logger.system('行军外观绑定协议 cmd=' + f.cmd + ' type=' + req.skin.type +
            ' action=' + req.action + ' result=' + (r.ok ? 'ok' : r.error), { level:'info', connId:id });
          if (!r.ok) return { reply:[90002,[f.cmd,r.error]], note:r.error };
          return { reply:[f.cmd,r.reply], pushFirst:true, pushes:r.pushes, note:'行军外观绑定更新' };
        };
      }
      if (!h) {
        // 没专门实现：用真实会话里抓到的报文样本兜底（空数组会让客户端 IndexError）
        const sample = cmdSamples.get(f.cmd, { uid: conn.sdkuid, name: conn.nickname });
        if (sample !== null) {
          send(f.cmd, sample, `样本应答（${cmdName(f.cmd)}）`);
        } else {
          logger.system(`TCP #${id} 未实现的消息号 ${f.cmd}（${cmdName(f.cmd)}），无样本，空应答`, {
            level: 'warn',
            connId: id,
          });
          send(f.cmd, [], '未实现的消息号，空应答');
        }
        continue;
      }

      let res;
      try {
        const started = process.hrtime.bigint();
        res = require('./land-scope').run(resolveServerId(conn), () => h(parsed.ok ? parsed.value : []));
        const elapsedMs = Number(process.hrtime.bigint() - started) / 1e6;
        if (elapsedMs >= 250) logger.system(`TCP #${id} 消息 ${f.cmd} 处理耗时 ${elapsedMs.toFixed(1)}ms`, { level: 'warn', connId: id });
      } catch (e) {
        logger.system(`TCP #${id} 处理 ${f.cmd} 出错：${e.message}`, { level: 'error', connId: id });
        send(f.cmd, [], '处理异常');
        continue;
      }
      if (!res) continue;
      if(res.reply&&res.reply[0]===90007){send(90007,null,res.note);continue;}
      bindSession(conn);
      if(kind==='game'&&conn.sdkuid&&!conn.resynced&&(!publicGamePort||socket.localPort!==publicGamePort||conn.publicServerId)){
        const sync=()=>{
          conn.resyncTimer=null;
          if(conn.resynced||socket.destroyed)return;
          const replayKey=Number(resolveUid(conn))+':'+Number(resolveServerId(conn));
          const huge=(arr)=>arr.some(([,payload])=>{try{return Buffer.byteLength(JSON.stringify(payload))>32768;}catch(_){return true;}});
          try{
            const frames=reconnectFrames(conn);
            if(frames.length&&huge(frames)){
              const throttled=Date.now()-(LAST_REPLAY.get(replayKey)||0)<60000;
              if(!throttled)LAST_REPLAY.set(replayKey,Date.now());
              for(const [cmd,payload,note] of frames){
                // 心跳频繁重连时仍恢复队伍和地图，限制其余大范围回放。
                if(throttled && note!=='重连补同步队伍行军' && note!=='重连补地图部队模型')continue;
                let len=0;try{len=Buffer.byteLength(JSON.stringify(payload));}catch(_){len=999999;}
                if(len<=32768)send(cmd,payload,note);
                else logger.system('跳过超大的重连回放 '+cmd+' ('+len+'B)：避免心跳重连把客户端撑死',{level:'warn',connId:conn.id});
              }
            }else for(const [cmd,payload,note] of frames)send(cmd,payload,note);
            conn.resynced=true;
            // 仅已验证票据且存在角色的心跳重连进入在线推送集合。
            if(frames.length && [90008,90009,694,25,90006].includes(f.cmd))activateGameConnection();
          }
          catch(e){logger.system('重连补同步失败：'+e.message,{level:'error',connId:conn.id});}
        };
        // 新登录很快会发99991；给其优先完成原生初始化，纯心跳重连再补缓存。
        if([694,90006,25,90008,90009].includes(f.cmd)){if(!conn.resyncTimer)conn.resyncTimer=setTimeout(sync,500);}
        else sync();
      }
      if (kind === 'game' && [6,13,14,16,19,30,31,35,37,38,56,57,60,70,71,72,73,75,76,80,85,400].includes(f.cmd)) {
        const char = world.getCharacter(resolveUid(conn), resolveServerId(conn));
        if (char) res.pushes = (res.pushes || []).concat(renownProgressPushes(char));
      }
      if (kind === 'game' && [6,13,14,16,19,30,31,32,35,37,38,56,70,71,72,73,75,76,80,83,85,400].includes(f.cmd) && world.taskCfg().native) {
        const char = world.getCharacter(resolveUid(conn), resolveServerId(conn));
        if (char) res.pushes = (res.pushes || []).concat(taskProgressPushes(char).map(([cmd,payload])=>[cmd,payload,0]));
      }

      // 武将卡增减（抽卡/转化/拆解/觉醒/邮件/重置/典藏兑换等）后同步推送 Tb_user_stuff_temp.card_count：
      // 抽卡首页/抽卡途中界面的卡牌计数由客户端 HeroData.getHeroCount() 按 Tb_hero 实时统计，
      // 武将模块读 card_count 字段，不推送会停在登录时的旧值，两边计数不一致。
      if (kind === 'game' && res.pushes) cardCountSyncPush(res.pushes, resolveUid(conn), resolveServerId(conn));

      // Apply construction-related DB changes together so the client refreshes
      // its UI once for the building, resources, effects and task progress.
      if (kind === 'game' && [13, 14, 16, 19].includes(f.cmd) && res.pushes &&
          !res.pushes.some(([cmd]) => cmd === 90002)) {
        const updates = res.pushes.filter(([cmd, payload]) => cmd === 90005 && Array.isArray(payload))
          .flatMap(([, payload]) => payload);
        if (updates.length) {
          const other = res.pushes.filter(([cmd, payload]) => cmd !== 90005 || !Array.isArray(payload));
          res.pushes = [[90005, updates, 30], ...other];
        }
      }

      // 合并相邻同延迟的 90005（字符串 note 归一为 0 延迟）；不跨其他协议、不跨 insert/delete 合并。
      // 301 抽卡不合并 90005：各表独立成帧发送，避免单帧内某表监听器异常连坐导致后续
      // Tb_user(虎符)/Tb_hero/card_count 整批跳过（合并收益小，独立帧由热更 50ms 合并刷新抗卡顿）。
      if (res.pushes && f.cmd !== 301) res.pushes = require('./push-merge').mergePushList(res.pushes);
      const sendPushes = () => {
        for (const [pcmd, ppayload, delay] of res.pushes) {
          const fire = () => {
            if (!socket.destroyed) send(pcmd, ppayload, `推送（由 ${f.cmd} 触发）`);
          };
          typeof delay === 'number' && delay > 0 ? setTimeout(fire, delay) : fire();
        }
      };
      // 原服部分包是「先推 DB 变更、再回执」（如抽卡 301：90005 早约 150ms）。
      // 客户端在 onCallback 里会立刻读表，顺序反了就取不到刚写入的数据。
      if (res.pushFirst && res.pushes) sendPushes();
      if (res.reply) {
        const [rcmd, rpayload] = res.reply;
        send(rcmd, rpayload, res.note);
        if (kind === 'login' && rcmd === 20003) conn.loginListSent = true;
        if (kind === 'login' && rcmd === 99992 && conn.sdkuid && !conn.loginListSent) {
          // 部分客户端在登录回调内发送选服请求时，服务端未收到该帧。
          // 仅对已验证的登录连接补发公开区服表，正常请求优先。
          if (conn.listFallbackTimer) clearTimeout(conn.listFallbackTimer);
          conn.listFallbackTimer = setTimeout(() => {
            conn.listFallbackTimer = null;
            if (socket.destroyed || !socket.writable || !conn.sdkuid || conn.loginListSent) return;
            const list = handlers[20003]();
            send(list.reply[0], list.reply[1], '登录后补发区服列表');
            conn.loginListSent = true;
            conn.listFallbackAt = Date.now();
          }, 350);
          conn.listFallbackTimer.unref();
        }
      }
      if (!res.pushFirst && res.pushes) sendPushes();
      if (kind === 'game' && f.cmd === 99991 && res.reply && res.reply[0] === 99991 && conn.sdkuid) {
        conn.gameLoginAcceptedAt = Date.now();
        activateGameConnection();
        const c = world.getCharacter(resolveUid(conn), resolveServerId(conn));
        const u = unionSys.unionOfChar(c);
        if (u) {
          const timer = setTimeout(() => {
            if (!socket.destroyed) {
              try { send(3631, require('./union-military-strategy').payload(u, undefined), '同盟军略初始化'); } catch (_) {}
            }
          }, 1800);
          timer.unref();
        }
      }
    }
  });

  socket.on('error', (e) => {
    const reset = e.code === 'ECONNRESET';
    logger.system(`TCP #${id} ${reset ? '对端重置连接' : '连接错误：' + e.message}，端口 ${socket.localPort}`,
      { level: reset ? 'info' : 'error', connId: id });
  });

  socket.on('close', () => {
    CONNECTIONS.delete(id);
    if (conn.listFallbackTimer) clearTimeout(conn.listFallbackTimer);
    if (conn.idleKillTimer) { clearTimeout(conn.idleKillTimer); conn.idleKillTimer = null; }
    liveIndexRemove(LIVE.get(id));
    LIVE.delete(id);
    const secs = ((Date.now() - conn.openedAt) / 1000).toFixed(1);
    logger.trace(kind === 'login' ? 'TCP_LOGIN_CLOSE' : 'TCP_GAME_CLOSE', { id, framesIn: conn.framesIn, framesOut: conn.framesOut, secs: Number(secs) });
    logger.system(
      `TCP #${id} 断开 ${remote}（收 ${conn.framesIn} 帧 / 发 ${conn.framesOut} 帧 / 存活 ${secs}s）`,
      { connId: id }
    );
  });

  return conn;
}

/** 解析 36 字节身份证明 */
function describeAuth(frame,conn) {
  const auth=frame.auth,candidates=[auth.subarray(4,36),auth.subarray(8,36)].map(b=>b.toString('utf8').replace(/\0/g,'').trim()).filter(t=>/^[\x20-\x7e]{16,}$/.test(t));
  const first=auth.readUInt32BE(0)===0;
  conn.headerToken=candidates[0]||null;
  const authServerId=publicGamePort && conn.kind==='game' && conn.localPort===publicGamePort && !conn.publicServerId
    ? Number(frame.serverId)||0 : resolveServerId(conn);
  const rec=candidates.map(ticket=>store.findTokenByPrefix(ticket)||sessionState.find(ticket,authServerId)).find(Boolean);
  if(rec&&Number(rec.sdkuid||rec.uid)){
    const uid=Number(rec.sdkuid||rec.uid);
    if(conn.sdkuid&&Number(conn.sdkuid)!==uid){conn.identityConflict=true;return {mode:'conflict',verdict:'会话身份冲突'};}
    conn.sdkuid=uid;
  }
  return {mode:first?'first-frame':'session',verdict:conn.sdkuid?'有效票据/绑定会话身份已确认':'会话未知，需重新登录'};
}

/* ============================================================
 * 启动
 * ============================================================ */

function syncVisibleModels(){
  const vision=require('./vision'), now=Math.floor(Date.now()/1000);
  for(const {conn,send} of LIVE.values()){
    if(conn.kind!=='game'||!conn.sdkuid||!conn.visionRect)continue;
    try{
      const viewer=world.allChars()[Number(resolveUid(conn))+':'+Number(resolveServerId(conn))];
      if(!viewer)continue;
      const before=conn.visionState||{armies:new Map(),forts:new Map(),sites:new Map(),cities:new Map()};
      const next=vision.scan(viewer,conn.visionRect,now);
      const rows={};
      for(const id of before.armies.keys())if(!next.armies.has(id))rows[id]=world.marchClearRow();
      for(const [id,v] of next.armies){
        if(before.armies.get(id)?.sig===v.sig)continue;
        rows[id]=v.march ? world.marchSceneRow(v.march,v.char,v.army) :
          world.staySceneRow(v.char,v.army,v.wid);
      }
      if(Object.keys(rows).length){
        const scene=world.sceneChange(viewer.cityWid,0,0,{noLand:true,serverId:viewer.serverId});
        scene[6]=rows;send(5028,scene,'视野部队更新');
      }
      const changedForts=new Set([...before.forts.keys(),...next.forts.keys()]);
      for(const w of changedForts){
        if(before.forts.get(w)?.sig===next.forts.get(w)?.sig)continue;
        const land=world.getLand(w,viewer.serverId);
        send(5028,world.sceneChange(w,Number(land?.owner)||0,Number(land?.level)||1,
          {serverId:viewer.serverId}),'视野建筑更新');
      }
      const oldSites=before.sites||new Map();
      const changedSites=new Set([...oldSites.keys(),...next.sites.keys()]);
      for(const w of changedSites){
        if(oldSites.get(w)?.sig===next.sites.get(w)?.sig)continue;
        const scene=world.sceneChange(w,0,1,{noLand:true,serverId:viewer.serverId});
        const cells=[w,...require('./city-siege').siteTiles(next.sites.get(w)||oldSites.get(w))];
        for(const cell of cells){
          const land=world.getLand(cell,viewer.serverId);
          const change=world.sceneChange(cell,Number(land?.owner)||0,Number(land?.level)||1,{serverId:viewer.serverId});
          Object.assign(scene[14],change[14]||{});
          Object.assign(scene[1],change[1]||{});
          Object.assign(scene[3],change[3]||{});
        }
        send(5028,scene,'视野分城更新');
      }
      const oldCities=before.cities||new Map();
      const changedCities=new Set([...oldCities.keys(),...next.cities.keys()]);
      for(const w of changedCities){
        const old=oldCities.get(w),cur=next.cities.get(w);
        if(old?.sig===cur?.sig)continue;
        const city=(cur&&cur.char)||(old&&old.char);
        if(!city||!city.cityWid)continue;
        try{ send(5028,world.cityVisibilityScene(city,viewer,viewer.serverId),cur?'视野主城显现':'视野主城隐藏'); }
        catch(e){ logger.system('视野主城同步失败：'+e.message,{level:'error'}); }
      }
      conn.visionState=next;
    }catch(e){logger.system('视野同步失败：'+e.message,{level:'error'});}
  }
}

// 测试营地的队伍按服务器时间推进行军，重连与地图刷新使用同一时间轴。
function syncTaishiCamp(){
  const camp=require('./taishi-camp'),now=Math.floor(Date.now()/1000);
  for(const server of servers.list()){
    const sid=Number(server.id);
    if(server.status==='maintenance'||!camp.enabled(sid))continue;
    const scheduler=require('./taishi-worker');
    scheduler.setLogger((message,level)=>logger.system(message,{level:level||'error'}));
    scheduler.pulse(world,sid,(e,id)=>{
      if(e.kind==='city')broadcastNpcCity(e.wid,id,!!e.captured,true,!!e.captured);
      else if(e.kind==='district')broadcastDistrictChange(id,e.wid,null,Number(e.prevUid)||0);
      else if(e.kind==='player_city'){
        const victim=world.getCharacter(Number(e.uid),Number(id));
        if(victim){
          if(e.fallen){broadcastCityCollapse(Number(id),victim,e.collapsed);syncCityRole(victim);}
          else syncCityCenter(Number(id),victim);
        }
      }
      else broadcastLandOwnerChange(e.wid,e.uid||camp.CAMP.uid,world.landLevel(e.wid,id),id,0,0,[]);
    });
  }
  for(const {conn,send} of LIVE.values()){
    if(conn.kind!=='game'||!conn.resynced||!conn.visionRect)continue;
    const sid=Number(resolveServerId(conn));
    if(!camp.enabled(sid))continue;
    try{
      const vision=require('./vision'),before=conn.taishiCampState||new Map(),next=new Map(),rows={};
      const ids={players:{},unions:{}};
      for(const s of camp.squads(sid,now,world,conn.visionRect)){
        const visible=s.phase==='hold'?vision.inViewport(s.target,conn.visionRect):
          s.phase!=='home'&&vision.routeInViewport(s.march,conn.visionRect);
        if(visible){
          next.set(s.armyId,s.sig);
          if(before.get(s.armyId)!==s.sig){rows[s.armyId]=camp.sceneRow(s,world);camp.addIdentity(ids,s.home);}
        }
      }
      for(const id of before.keys())if(!next.has(id))rows[id]=world.marchClearRow();
      if(Object.keys(rows).length){
        const scene=world.sceneChange(camp.CAMP.wid,0,1,{noLand:true,serverId:sid});
        scene[1]=ids.players;scene[3]=ids.unions;
        scene[6]=rows;
        send(5028,scene,'太师测试营地行军');
      }
      conn.taishiCampState=next;
    }catch(e){logger.system('太师测试营地同步失败：'+e.message,{level:'error'});}
  }
}

// 敌军来袭预警增量同步：每 tick 按区服计算一次当前被攻击玩家的预警行，
// 与每个在线游戏连接上次同步的基线做 diff，通过 90005 发 [1] 新增 / [2] 更新 / [3] 删除。
// 不写盘、不广播给无关玩家；无变化的玩家不发任何帧。
function syncArmyAlerts() {
  const now = Math.floor(Date.now() / 1000);
  const peers = [];
  const sids = new Set();
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game' || !conn.resynced || !conn.sdkuid) continue;
    const sid = Number(resolveServerId(conn)) || 1;
    peers.push({ conn, send, sid, uid: Number(conn.sdkuid) });
    sids.add(sid);
  }
  if (!peers.length) return;
  let alert;
  try { alert = require('./army-alert'); } catch (e) {
    logger.system('敌军预警模块加载失败：' + e.message, { level: 'error' });
    return;
  }
  for (const sid of sids) {
    let owners;
    try { owners = alert.rowsByOwner(sid, now); } catch (e) {
      logger.system('敌军预警计算失败（区服 ' + sid + '）：' + e.message, { level: 'error' });
      continue;
    }
    for (const peer of peers) {
      if (peer.sid !== sid) continue;
      const rows = owners.get(peer.uid) || [];
      const cur = new Map();
      for (const row of rows) cur.set(Number(row[0]), row);
      const key = alertKey(peer.uid, sid);
      if (!peer.conn.armyAlertReady) {
        // 登录快照里已经带过当前行；记住基线，后续 tick 只推变化。
        peer.conn.armyAlertReady = true;
        peer.conn.armyAlertRows = cur;
        rememberAlertIds(peer.uid, sid, cur);
        continue;
      }
      const prev = peer.conn.armyAlertRows || new Map();
      const ops = [];
      for (const [id, row] of cur) {
        const old = prev.get(id);
        if (!old) ops.push([1, 'Tb_army_alert', row]);
        else if (JSON.stringify(old) !== JSON.stringify(row)) {
          try { ops.push(schema99991.updateRow('Tb_army_alert', row)); } catch (_) {}
        }
      }
      for (const id of prev.keys()) if (!cur.has(id)) ops.push([3, 'Tb_army_alert', id]);
      if (ops.length) {
        try { peer.send(90005, ops, '敌军来袭预警'); } catch (e) {
          logger.system('敌军预警推送失败：' + e.message, { level: 'warn', connId: peer.conn.id });
        }
      }
      peer.conn.armyAlertRows = cur;
      LAST_ALERT_IDS.set(key, new Set(cur.keys()));
    }
  }
}

// 大型战役世界播报：同一战役事件只发一次，避免 10 秒轮询重复刷屏。
const largeBattleNotified = new Set();
function notifyLargeBattle(sid, ev) {
  const id = Number(ev.id) || 0, begin = Number(ev.begin) || 0;
  const key = sid + ':' + id + ':' + begin;
  if (!id || largeBattleNotified.has(key)) return;
  largeBattleNotified.add(key);
  if (largeBattleNotified.size > 1000) {
    for (const k of Array.from(largeBattleNotified).slice(0, 300)) largeBattleNotified.delete(k);
  }
  const wid = Number(ev.wid) || 0;
  const x = Math.max(1, Math.floor(wid / 10000)), y = Math.max(1, wid % 10000);
  let region = '', regionId = 0;
  try { const rg = world.regionAt(x, y) || {}; region = String(rg.name || '').trim(); regionId = Number(rg.id) || 0; } catch (_) {}
  const flat = Array.isArray(ev.special && ev.special.partake_union) ? ev.special.partake_union : [];
  const names = [];
  const unionIds = new Map();
  for (let i = 0; i + 1 < flat.length; i += 6) {
    const name = String(flat[i + 1] || '').trim();
    if (!name || names.includes(name)) continue;
    names.push(name);
    if (!unionIds.has(name)) unionIds.set(name, Number(flat[i]) || 0);
  }
  const lead = names[0] || '参战各方';
  try {
    const msg = allianceChat.largeBattle(sid, wid, region, regionId, names, unionIds.get(lead) || 0,
      'large-battle:' + key);
    if (msg && msg.ok) deliverChat(msg);
  } catch (e) { logger.system('大型战役世界播报失败：' + e.message, { level: 'error' }); }
}

// 战役区域增量同步：每区服计算当前进行中的 Tb_fight_area 行，与各在线游戏连接
// 上次基线做 diff，通过 90005 发 [1] 新增 / [2] 更新 / [3] 删除；出战役区块后主界面叫阵按钮随之隐藏。
function syncFightAreas() {
  const now = Math.floor(Date.now() / 1000);
  const bySid = new Map();
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game' || !conn.resynced || !conn.sdkuid) continue;
    const sid = Number(resolveServerId(conn)) || 1;
    if (!bySid.has(sid)) bySid.set(sid, []);
    bySid.get(sid).push({ conn, send });
  }
  if (!bySid.size) return;
  let fightArea;
  try { fightArea = require('./fight-area'); } catch (e) {
    logger.system('战役区域模块加载失败：' + e.message, { level: 'error' });
    return;
  }
  for (const [sid, peers] of bySid) {
    let rows, events;
    try {
      events = fightArea.activeEvents(sid, now);
      rows = fightArea.rows(sid, now, events);
    } catch (e) {
      logger.system('战役区域计算失败（区服 ' + sid + '）：' + e.message, { level: 'error' });
      continue;
    }
    for (const ev of events) {
      if (Number(ev.fightType) !== 3) continue;
      try { notifyLargeBattle(sid, ev); } catch (e) { logger.system('大型战役播报失败：' + e.message, { level: 'error' }); }
    }
    const cur = new Map();
    for (const row of rows) cur.set(Number(row[0]), row);
    for (const peer of peers) {
      if (!peer.conn.fightAreaReady) {
        // 登录快照已带当前行；记住基线，后续只推变化。
        peer.conn.fightAreaReady = true;
        peer.conn.fightAreaRows = cur;
        continue;
      }
      const prev = peer.conn.fightAreaRows || new Map();
      const ops = [];
      for (const [id, row] of cur) {
        const old = prev.get(id);
        if (!old) ops.push([1, 'Tb_fight_area', row]);
        else if (JSON.stringify(old) !== JSON.stringify(row)) {
          try { ops.push(schema99991.updateRow('Tb_fight_area', row)); } catch (_e) {}
        }
      }
      for (const id of prev.keys()) if (!cur.has(id)) ops.push([3, 'Tb_fight_area', id]);
      if (ops.length) {
        try { peer.send(90005, ops, '战役区域同步'); } catch (e) {
          logger.system('战役区域推送失败：' + e.message, { level: 'warn', connId: peer.conn.id });
        }
      }
      peer.conn.fightAreaRows = cur;
    }
  }
}

function startTcpServers(cfg) {
  // 每个区服共用一次进度计算，变化后同步在线客户端。
  const progressSignatures = new Map();
  const progressTimer = setInterval(() => {
    const peers = new Map();
    for (const {conn, send} of LIVE.values()) {
      if (conn.kind !== 'game' || !conn.resynced || !conn.sdkuid) continue;
      const sid = Number(resolveServerId(conn));
      if (!peers.has(sid)) peers.set(sid, []);
      peers.get(sid).push(send);
    }
    for (const [sid, senders] of peers) {
      try {
        const open = servers.get(sid)?.openTime;
        const rows = bClass.seasonProgress(open, sid);
        const signature = JSON.stringify(rows);
        const completed = rows.filter(r => r.state === 1).map(r => r.progress_id).join(',');
        const previous = progressSignatures.get(sid);
        if (previous?.signature !== signature) {
          const updates = previous?.completed !== completed
            ? require('./tianxia-state').updates(open, sid) : null;
          for (const send of senders) {
            send(871, rows, '天下大势进度同步');
            if (updates) send(90005, updates, '天下大势解锁状态同步');
          }
          progressSignatures.set(sid, {signature, completed});
        }
      } catch (e) { logger.system('天下大势同步失败：' + e.message, {level:'error'}); }
    }
    for (const sid of progressSignatures.keys()) if (!peers.has(sid)) progressSignatures.delete(sid);
  }, 5000);
  progressTimer.unref();
  const demiseTimer=setInterval(()=>{
    try { unionSys.settleDemises(); } catch(e) { logger.system('禅让结算失败：'+e.message,{level:'error'}); }
    const sids=new Set([...LIVE.values()].filter(x=>x.conn.kind==='game').map(x=>Number(resolveServerId(x.conn))||1));
    try { nationSys.tick(); flushNationEvents(); } catch(e) { logger.system('国家事件结算失败：'+e.message,{level:'error'}); }
    for(const sid of sids)try{syncNationMap(sid);}catch(e){logger.system('国家地图同步失败：'+e.message,{level:'error'});}
    try { syncFightAreas(); } catch(e) { logger.system('战役区域同步失败：'+e.message,{level:'error'}); }
  },10000);
  demiseTimer.unref();
  // 行军到点结算（每秒扫一次；服务重启后也能补结算已过期的行军）
  let lastSettlementWarning = 0;
  const marchTimer = setInterval(() => {
    const start = process.hrtime.bigint();
    try { tickMarches(); syncVisibleModels(); syncTaishiCamp(); syncArmyAlerts(); }
    finally {
      const ms = Number(process.hrtime.bigint() - start) / 1e6;
      if (ms >= 150 && Date.now() - lastSettlementWarning >= 10000) {
        lastSettlementWarning = Date.now();
        logger.system('定时结算耗时 ' + ms.toFixed(1) + 'ms', { level: 'warn' });
      }
    }
  }, 1000);
  if (marchTimer.unref) marchTimer.unref();
  // 坚守到点后同步客户端状态，离线时由下次登录推进。
  const holdoutTimer = setInterval(() => {
    for (const {conn, send} of LIVE.values()) {
      if (conn.kind !== 'game' || !conn.resynced || !conn.sdkuid) continue;
      try {
        const c = world.getCharacter(conn.sdkuid, resolveServerId(conn));
        if (!c || !c.holdout) continue;
        const row = schema99991.holdoutRow(c), sig = row.join(',');
        if (conn.holdoutSignature === sig) continue;
        send(90005, [schema99991.updateRow('Tb_user_guard', row)], '坚守状态同步');
        conn.holdoutSignature = sig;
      } catch (e) { logger.system('坚守状态同步失败：' + e.message, {level: 'error'}); }
    }
  }, 1000);
  if (holdoutTimer.unref) holdoutTimer.unref();
  // 内政暂停期结束后刷新在线资源与城池预备兵，离线角色登录时结算。
  const provisionsTimer = setInterval(() => {
    const now = Math.floor(Date.now() / 1000);
    for (const {conn, send} of LIVE.values()) {
      if (conn.kind !== 'game' || !conn.resynced || !conn.sdkuid) continue;
      try {
        const c = world.getCharacter(conn.sdkuid, resolveServerId(conn));
        const s = c?.internalProvisions;
        if (!s) continue;
        const ops = [];
        if (s.warehouseTime && !s.warehouseNotified && now >= s.warehouseTime + 86400) {
          world.tickRes(c, {persist:false});
          ops.push(economyUpdate('Tb_user_res',schema99991.resRow(c),
            ['wood_cur','stone_cur','iron_cur','food_cur','wood_time','stone_time','iron_time','food_time',
             'wood_add','stone_add','iron_add','food_add']));
          s.warehouseNotified = true;
        }
        if (s.recruitTime && !s.recruitNotified && now >= s.recruitTime + 43200) {
          const wid = Number(s.recruitCity);
          const exists = require('./city-buildings').cityWids(c).includes(wid);
          if (exists) {
            const row = wid === Number(c.cityWid) ? world.userCityRow(c)
              : schema99991.fortUserCityRow(c, {wid});
            ops.push(economyUpdate('Tb_user_city',row,['redif_cur','redif_max','redif_add','redif_time','mu_bing_freeze']));
          }
          s.recruitNotified = true;
        }
        if (ops.length) send(90005, ops, '内政恢复产出同步');
      } catch (e) { logger.system('内政恢复同步失败：'+e.message,{level:'error'}); }
    }
  }, 10000);
  provisionsTimer.unref();
  // 时间名望在玩家停留地图时也要同步。
  const renownTimer = setInterval(() => {
    const seen = new Set();
    for (const {conn} of LIVE.values()) {
      if (!conn.resynced || !conn.sdkuid) continue;
      const sid = resolveServerId(conn), key = sid + ':' + conn.sdkuid;
      if (seen.has(key)) continue;
      seen.add(key);
      try {
        const char = world.getCharacter(conn.sdkuid, sid);
        if (char) pushFramesTo(char.userid, sid, renownProgressPushes(char)
          .map(([cmd, payload]) => [cmd, payload, '名望定时同步']));
      } catch (e) { logger.system('名望定时同步失败：' + e.message, {level: 'error'}); }
    }
  }, 60000);
  if (renownTimer.unref) renownTimer.unref();

  const make = (kind, port, label) => {
    const server = net.createServer((s) => handleConnection(s, kind, cfg));
    server.on('error', (e) => {
      logger.system(`TCP ${label}(${port}) 启动失败：${e.message}`, { level: 'error' });
      console.error(`[!] TCP ${label} ${port} 启动失败: ${e.message}`);
    });
    server.listen(port, cfg.host, () => {
      logger.system(`TCP ${label} 已监听 ${cfg.host}:${port}`, { level: 'success' });
    });
    return server;
  };

  // 每个大区一个游戏端口：gameTcp + i（20003 下发的 port 就是这么算的）
  const count = Math.max(Number(process.env.GAME_TCP_COUNT || 8), 1);
  const games = [];
  for (let i = 0; i < count; i++) {
    games.push(make('game', cfg.gameTcp + i, i === 0 ? '游戏服' : `游戏服#${i + 1}`));
  }

  if (publicGamePort && publicGamePort !== cfg.loginTcp &&
      !(publicGamePort >= cfg.gameTcp && publicGamePort < cfg.gameTcp + count)) {
    const endpoint = make('game', publicGamePort, '公共游戏入口');
    endpoint.on('listening', () => { publicGameReady = true; });
    endpoint.on('close', () => { publicGameReady = false; });
    games.push(endpoint);
  }
  return {
    login: make('login', cfg.loginTcp, '登录服'),
    games,
  };
}

/**
 * GM 发钱后主动刷客户端顶栏：把 Tb_user 整行推 90005。
 * 客户端离线时返回 0，值已落存档，下次 99991 同步依旧生效。
 */
function siegeBuildingPushes(c,b) {
  if(!c||!b||![10,12,100,61,62].includes(Number(b.buildId)))return [];
  const cs=require('./city-siege'), site=cs.at(Number(b.cityWid)||c.cityWid,c.serverId);
  if(!site)return [];
  const rows=[site.wid,...cs.siteTiles(site)].map(w=>world.siegeWorldRow(site,w));
  broadcastCityMove({char:c,oldWid:0,wid:site.wid});
  return [[90005,rows.map(row=>schema99991.updateRow('Tb_world_city',row)),'城池耐久上限同步']];
}
// 反叛或解救后刷新在线玩家的地图关系缓存。
/* ★ 地图广播异步队列（有上限）：攻城/领地结算里的全服 5028 从关键路径拆出。
 * 同 wid 合并（last-wins）、150ms 合并窗口、分片 drain；包内容与接收人不做任何改变。 */
const mapBroadcastQ = new Map(); // `${sid}:${wid}` -> {scene, skipConn}
const MAPQ_MAX = 300, MAPQ_PER_TICK = 16, MAPQ_FLUSH_MS = 150;
let mapQActive = false;
function mapBroadcastRecipients(serverId, wid, skipConn, prepare) {
  const sid = Number(serverId), w = Number(wid);
  const vision = require('./vision');
  const list = [];
  let anyRect = false;
  for (const { conn, send } of LIVE.values()) {
    if (conn === skipConn) continue;
    if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== sid) continue;
    if (conn.visionRect) anyRect = true;
    list.push({ conn, send });
  }
  // 有连接进入过地图（带视野矩形）时，5028 只推给视野覆盖该格的玩家；
  // 没有任何视野矩形时保持旧行为，避免未发 5025 的兼容场景丢更新。
  if (anyRect && w > 0) {
    return list.filter(({ conn }) => {
      if (!conn.visionRect) return false;
      return vision.inViewport(w, conn.visionRect);
    });
  }
  return list;
}
function enqueueMapBroadcast(serverId, wid, scene, skipConn = null) {
  if (!scene) return;
  const sid = Number(serverId), w = Number(wid);
  // 视野外没有任何接收者时不必入队，避免后续无意义的队列/序列化/发送。
  if (w > 0 && !mapBroadcastRecipients(sid, w, skipConn).length) return;
  const key = sid + ':' + w;
  if (!mapBroadcastQ.has(key) && mapBroadcastQ.size >= MAPQ_MAX) {
    mapBroadcastQ.delete(mapBroadcastQ.keys().next().value); // 丢最旧：地图状态由下一次 5025 全量兜底
  }
  mapBroadcastQ.set(key, { serverId: sid, wid: w, scene, skipConn });
  if (!mapQActive) { mapQActive = true; setTimeout(drainMapBroadcastQ, MAPQ_FLUSH_MS); }
}
function drainMapBroadcastQ() {
  let done = 0;
  for (const [key, entry] of mapBroadcastQ) {
    const sid = entry.serverId, w = entry.wid;
    const recipients = mapBroadcastRecipients(sid, w, entry.skipConn);
    if (recipients.length) {
      const sharedScene = sharedFrames.canShareScene(entry.scene) ? sharedFrames.prepare(5028, entry.scene) : null;
      for (const { send } of recipients) {
        try { send(5028, entry.scene, '地图广播队列', sharedScene); } catch (_) {}
      }
    }
    mapBroadcastQ.delete(key);
    if (++done >= MAPQ_PER_TICK) break;
  }
  mapQActive = mapBroadcastQ.size > 0;
  if (mapQActive) setImmediate(drainMapBroadcastQ);
}
function broadcastCityRelations(c) {
  if(!c?.cityWid)return;
  try { enqueueMapBroadcast(c.serverId, c.cityWid, world.sceneChange(c.cityWid,c.userid,1,{serverId:c.serverId})); } catch (_) {}
}
// 军略发动后给同服在线玩家推一帧只带顶层索引 4 的 5028，地图立即刷新军略范围。
function broadcastMilitaryMap(serverId) {
  const sid = Number(serverId);
  if (!sid) return;
  let info = {};
  try { info = require('./union-military-strategy').mapData(sid); } catch (_) { return; }
  const scene = world.sceneChange(0, 0, 0, { serverId: sid, noLand: true, militaryStrategies: info });
  const shared = sharedFrames.canShareScene(scene) ? sharedFrames.prepare(5028, scene) : null;
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== sid) continue;
    try { send(5028, scene, '军略范围更新', shared); } catch (_) {}
  }
}
function syncCityRole(c) {
  if(!c)return;
  pushFramesTo(c.userid,c.serverId,[[90005,[schema99991.updateRow('Tb_user',world.userRow(c)),
    schema99991.updateRow('Tb_user_res',schema99991.resRow(c))],'沦陷状态同步']]);
}
// 太师/玩家打掉主城耐久（未沦陷）：同步主城中心行与场景。
function syncCityCenter(serverId,c) {
  const center=Number(c.cityWid);if(!center)return;
  const cs=require('./city-siege'),site=cs.at(center,serverId);if(!site||!site.main)return;
  pushFramesTo(c.userid,serverId,[[90005,[[1,'Tb_world_city',world.siegeWorldRow(site,center)]],'主城耐久同步']]);
  try { enqueueMapBroadcast(serverId,center,world.sceneChange(center,Number(c.userid),1,{serverId})); } catch(_) {}
}
// 主城沦陷收缩为 1 格：删掉原主/原城区占领者的 8 条 Tb_world_city 行，场景清掉 8 块城区。
function broadcastCityCollapse(serverId,c,collapsed) {
  const center=Number(c.cityWid);if(!center)return;
  const cs=require('./city-siege'),site={char:c,site:c,wid:center,main:true},tiles=cs.siteTiles(site);
  const ops=[[1,'Tb_world_city',world.siegeWorldRow(site,center)]];
  for(const w of tiles)ops.push([3,'Tb_world_city',Number(w)]);
  pushFramesTo(c.userid,serverId,[[90005,ops,'主城沦陷收缩为1格']]);
  const byUid=new Map();
  for(const x of collapsed||[]) {
    const uid=Number(x.ownerUid)||0;if(!uid||uid===Number(c.userid))continue;
    if(!byUid.has(uid))byUid.set(uid,[]);
    byUid.get(uid).push(Number(x.wid));
  }
  for(const [uid,list] of byUid) pushFramesTo(uid,serverId,[[90005,list.map(w=>[3,'Tb_world_city',w]),'城区释放同步']]);
  try { enqueueMapBroadcast(serverId,center,world.sceneChange(center,Number(c.userid),1,{serverId})); } catch(_) {}
  for(const w of tiles) try { enqueueMapBroadcast(serverId,w,world.sceneChange(w,0,1,{serverId})); } catch(_) {}
}
function broadcastDistrictChange(sid,w,skipConn,prevOwnerUid) {
  const cs=require('./city-siege'), site=cs.at(w,sid), owner=site?cs.view(site,w).ownerUid:0;
  const prev=Number(prevOwnerUid)||0;
  const scene=world.sceneChange(w,owner,1,{serverId:sid});
  const row=site?world.siegeWorldRow(site,w):null;
  for(const {conn,send} of LIVE.values()) {
    if(conn===skipConn||conn.kind!=='game'||Number(resolveServerId(conn))!==Number(sid))continue;
    try {
      if(row&&Number(conn.sdkuid)===owner)send(90005,[[1,'Tb_world_city',row]],'城区重新占领');
      // 城区被太师等非玩家连接占领时，旧城主收不到新归属行，必须删掉本地缓存的旧城区行，否则城池面板仍显示城区归自己。
      else if(prev&&prev!==Number(owner)&&Number(conn.sdkuid)===prev)send(90005,[[3,'Tb_world_city',Number(w)]],'城区丢失同步');
    } catch(_) {}
  }
  try { enqueueMapBroadcast(sid, w, scene, skipConn); } catch(_) {}
}
function broadcastLandOwnerChange(wid, newOwnerUid, level, serverId, prevOwnerUid, skipUid, evicted) {
  const w=Number(wid), owner=Number(newOwnerUid)||0, prev=Number(prevOwnerUid)||0;
  const vision=require('./vision');
  // ★ 性能：太师营地 AI 每秒会新占 1~2 格地，原来每占一格就给本服所有在线玩家广播一条 5028
  //   （约 3.4KB，含全量玩家表），在线客户端每秒被强制刷新场景，主线程也跟着反复组装 sceneChange。
  //   现在只给当前视野覆盖该格的连接推 5028；本人归属行（90005）照旧不受视野限制。
  const targets=[]; let anyInView=false;
  for(const {conn,send} of LIVE.values()){
    if(conn.kind!=='game'||Number(resolveServerId(conn))!==Number(serverId))continue;
    const inView=!!conn.visionRect&&vision.inViewport(w,conn.visionRect);
    if(inView)anyInView=true;
    targets.push({send,uid:Number(conn.sdkuid),inView});
  }
  let scene=null, sharedScene=null;
  if(anyInView){
    scene=world.sceneChange(w,owner,Number(level)||1,{serverId});
    sharedScene=sharedFrames.canShareScene(scene)?sharedFrames.prepare(5028,scene):null;
  }
  let ownerRow=null;
  const nc=owner?world.getCharacter(owner,serverId):null;
  if(nc){ownerRow=(world.worldCityRows(nc)||[]).find(r=>Number(r[0])===w)||null;}
  for(const {send,uid,inView} of targets){
    try{
      if(uid===owner){
        if(ownerRow&&uid!==Number(skipUid))send(90005,[[1,'Tb_world_city',ownerRow]],'领地归属同步');
        if(inView&&uid!==Number(skipUid))send(5028,scene,'领地归属同步',sharedScene);
      }else if(uid===prev){
        send(90005,[[3,'Tb_world_city',w]],'领地丢失同步');
        if(inView)send(5028,scene,'领地归属同步',sharedScene);
      }else if(inView){
        send(5028,scene,'领地归属同步',sharedScene);
      }
    }catch(_){}
  }
  broadcastEvictedArmies(w,owner,level,serverId,evicted);
}
function broadcastEvictedArmies(w,owner,level,serverId,evicted) {
  // 被赶离该格的敌方停留/驻守部队：推部队行和返程行军。
  for(const ev of evicted||[]){
    const ch=ev.char; if(!ch)continue;
    const frames=[];
    const row=schema99991.armyRow(ch,ev.army);
    if(row)frames.push([90005,[schema99991.updateRow('Tb_army',row)],'停留部队被遣返']);
    if(ev.retreat&&ev.retreat.march){
      frames.push([90005,[[1,'Tb_real_march',world.marchRowOf(ev.retreat.march)],[1,'Tb_real_march_path',world.marchPathRowOf(ev.retreat.march)]],'遣返行军']);
      frames.push([5028,world.sceneChange(w,owner,Number(level)||1,{noLand:true,marchCleared:[ev.army.armyId],serverId}),'遣返清场']);
      frames.push([5028,world.sceneChange(w,owner,Number(level)||1,{noLand:true,serverId,char:ch,marches:[{march:ev.retreat.march,army:ev.army}]}),'遣返返程']);
    }
    if(frames.length)pushFramesTo(ch.userid,ch.serverId,frames);
  }
}
/** 普通土地守军残兵/恢复倒计时同步：同服在线玩家共享同一份剩余守军与恢复时限（Tb_user_npc_army）。 */
function broadcastLandDefender(wid, serverId, recoverAt, level){
  const w=Number(wid); if(!w||world.npcCityAt(w))return;
  const lv=Number(level)||world.landLevel(w);
  let army='';
  if(Number(recoverAt)>0){
    const e=world.defenderOf(w,lv);
    army=(e.armyIds||[]).join(',');
  }
  for(const {conn,send} of LIVE.values()){
    if(conn.kind!=='game'||Number(resolveServerId(conn))!==Number(serverId))continue;
    try{
      send(90005,[[army?1:3,'Tb_user_npc_army',army?[w,Number(resolveUid(conn))||0,w,0,army,Number(recoverAt)||0]:w]],'土地守军恢复同步');
    }catch(_){}
  }
}

/* 连胜播报通过地图部队行的 battle_effect 下发。 */
function broadcastStreakNotice(info) {
  const sid = Number(info.serverId) || 0, wid = Number(info.wid) || 0;
  const uid = Number(info.uid) || 0, count = Number(info.count) || 0;
  if (!sid || !wid || !uid || count < 2) return 0;
  const char = world.getCharacter(uid, sid);
  if (!char) return 0;
  const armies = char.armies || [];
  const army = Number(info.armyId) > 0
    ? armies.find(a => Number(a.armyId) === Number(info.armyId))
    : armies.find(a => Number(a.resideWid) === wid) || armies[0];
  if (!army || !Number(army.armyId)) return 0;
  const key = `${sid}:${Number(info.joinId) || 0}:${uid}`;
  if (!info.force && count <= (Number(streakNoticeSent.get(key)) || 0)) return 0;
  const scene = require('./streak-map-effect').mapScene(world, info, char, army);
  streakNoticeSent.set(key, count);
  if (streakNoticeSent.size > 600) {
    for (const k of Array.from(streakNoticeSent.keys()).slice(0, 200)) streakNoticeSent.delete(k);
  }
  let n = 0;
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== sid) continue;
    try {
      const viewerUid = resolveUid(conn);
      if (!viewerUid) continue;
      let visible = viewerUid === uid || (Number(info.enemyUid) > 0 && viewerUid === Number(info.enemyUid));
      if (!visible) {
        const viewer = world.getCharacter(viewerUid, sid);
        visible = !!viewer && require('./vision').sees(viewer, wid);
      }
      if (!visible) continue;
      send(5028, scene, '地图连胜播报');
      n++;
    } catch (_) {}
  }
  try { logger.system(`地图连胜播报 ${sid}@${wid} ×${count} 送达 ${n} 人`, { level: 'info' }); } catch (_) {}
  return n;
}

/** 同一次交战按最新连胜数广播，保留战报原有字段。 */
function announceStreakOf(battleIds, ctx) {
  let best = null, target = null;
  for (const id of battleIds || []) {
    const b = world.getBattle(id);
    if (!b) continue;
    const s = world.battleStreakBanner ? world.battleStreakBanner(b) : null;
    if (s && (!best || s.count > best.count)) { best = s; target = b; }
  }
  if (!best || !target || !Number(target.armyId)) return 0;
  const pvp = target.pvp || {};
  const info = {
    serverId: ctx.serverId, wid: target.wid, joinId: target.joinId || target.id,
    uid: Number(target.userid) || Number(ctx.userid) || 0, armyId: target.armyId,
    enemyUid: Number(target.defenderView ? pvp.attackerUid : pvp.defenderUid) || 0,
    count: best.count,
  };
  // 等到到达帧完成后再推特效，避免被同次到达的部队行覆盖。
  const timer = setTimeout(() => {
    try { broadcastStreakNotice(info); }
    catch (e) { logger.system('地图连胜播报失败：' + e.message, { level: 'error' }); }
  }, 300);
  if (timer.unref) timer.unref();
  return 0;
}

/** 连战播报（地图内）联调：直接把一条带 battle_effect 的部队行推给在线客户端 */
function broadcastArmyEffectTest(info) {
  const sid = Number(info.serverId) || 1;
  const wid = Number(info.wid) || 0;
  const DBG = { live: LIVE.size, seen: [], err: '', n: 0 };
  if (!wid) { DBG.err = 'no wid'; return DBG; }
  const armyId = Number(info.armyId) || (900000 + (Date.now() % 99999));
  let row;
  try {
    row = world.buildTestArmyRow({ uid: Number(info.uid) || 0, wid, armyId,
      battleEffect: info.battleEffect, index: info.index });
  } catch (e) { DBG.err = 'row: ' + String((e && e.stack) || e); return DBG; }
  for (const { conn, send } of LIVE.values()) {
    try { DBG.seen.push((conn.kind || '?') + ':' + String(resolveServerId(conn)) + ':' + String(conn.sdkuid || 0)); } catch (_) {}
    if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== sid) continue;
    try {
      const scene = world.sceneChange(wid, Number(info.uid) || 0, world.landLevel(wid), { serverId: sid });
      const q = Object.assign({}, (scene[6] && typeof scene[6] === 'object') ? scene[6] : {});
      q[String(armyId)] = row;
      scene[6] = q;
      send(5028, scene, '连战播报测试');
      DBG.n++;
    } catch (e) { DBG.err = String((e && e.stack) || e); }
  }
  DBG.row = JSON.stringify(row).slice(0, 240);
  return DBG;
}

/** 用 Tb_army 行（battle_show 列）推连战播报，给地图内所有在线端 */
function broadcastArmyBattleShow(info) {
  const sid = Number(info.serverId) || 1;
  const uid = Number(info.uid) || 0;
  const char = world.getCharacter(uid, sid);
  const DBG = { live: 0, n: 0, err: '', armyId: 0 };
  if (!char) { DBG.err = 'no char'; return DBG; }
  const armies = char.armies || [];
  if (!armies.length) { DBG.err = 'no armies'; return DBG; }
  let army = null;
  if (info.armyId) army = armies.find(a => Number(a.armyId) === Number(info.armyId));
  if (!army) army = armies.find(a => Number(a.resideWid) && Number(a.resideWid) !== Number(char.cityWid)) || armies[0];
  army.battleShow = info.clear ? '' : String(info.battleShow || '');
  DBG.armyId = Number(army.armyId) || 0;
  let row = null;
  try { row = schema99991.updateRow('Tb_army', schema99991.armyRow(char, army)); }
  catch (e) { DBG.err = 'row: ' + String((e && e.stack) || e).slice(0, 300); return DBG; }
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game') continue;
    DBG.live++;
    if (Number(resolveServerId(conn)) !== sid) continue;
    try { send(90005, [row], '连战播报(army.battle_show)'); DBG.n++; } catch (e) { DBG.err = String(e).slice(0, 200); }
  }
  try { require('fs').writeFileSync('/tmp/army-battle-show.last', JSON.stringify({ armyId: DBG.armyId, n: DBG.n, live: DBG.live, len: row ? row.length : 0, idx135: row ? String(row[135]).slice(0, 80) : '', err: DBG.err })); } catch (_) {}
  return DBG;
}

/** 连战播报演示：把一支部队临时摆到野地 → 推 5028 → 写 battle_show 推 Tb_army → 还原 */
function streakDemo(info) {
  const sid = Number(info.serverId) || 1;
  const uid = Number(info.uid) || 0;
  const char = world.getCharacter(uid, sid);
  const DBG = { steps: [], err: '' };
  if (!char) { DBG.err = 'no char'; return DBG; }
  const army = (char.armies || []).find(a => Number(a.armyId) === Number(info.armyId)) || (char.armies || [])[0];
  if (!army) { DBG.err = 'no army'; return DBG; }
  const wid = Number(info.wid) || 4470181;
  const old = { state: army.state, resideWid: army.resideWid, stayWid: army.stayWid };
  const send2 = (scene, note) => {
    let n = 0;
    for (const { conn, send } of LIVE.values()) {
      if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== sid) continue;
      try { send(5028, scene, note); n++; } catch (_) {}
    }
    return n;
  };
  // 1) 摆到野地
  army.state = 5; army.resideWid = wid; army.stayWid = wid;
  let scene = world.sceneChange(wid, uid, world.landLevel(wid), { serverId: sid, char,
    stayArmies: [{ char, army }] });
  DBG.steps.push(['place', send2(scene, '演示：部队摆到野地')]);
  // 2) 3 秒后写 battle_show
  setTimeout(() => {
    try {
      army.battleShow = String(info.battleShow || '');
      const row = schema99991.updateRow('Tb_army', schema99991.armyRow(char, army));
      let n = 0;
      for (const { conn, send } of LIVE.values()) {
        if (conn.kind !== 'game' || Number(resolveServerId(conn)) !== sid) continue;
        try { send(90005, [row], '演示：battle_show'); n++; } catch (_) {}
      }
      DBG.steps.push(['battle_show', n]);
      const scene2 = world.sceneChange(wid, uid, world.landLevel(wid), { serverId: sid, char,
        stayArmies: [{ char, army }] });
      DBG.steps.push(['scene2', send2(scene2, '演示：再次推 5028')]);
      require('fs').writeFileSync('/tmp/streak-demo.last', JSON.stringify(DBG));
    } catch (e) { DBG.err = String((e && e.stack) || e).slice(0, 300); }
  }, 3000);
  // 3) 25 秒后还原
  setTimeout(() => {
    try {
      army.state = old.state; army.resideWid = old.resideWid; army.stayWid = old.stayWid;
      army.battleShow = '';
      send2(world.sceneChange(wid, uid, world.landLevel(wid), { serverId: sid, char }), '演示：还原野地');
      send2(world.sceneChange(Number(char.cityWid) || 0, uid, world.landLevel(char.cityWid), { serverId: sid, char }), '演示：还原主城');
      try { require('fs').writeFileSync('/tmp/streak-demo.done', 'ok'); } catch (_) {}
    } catch (_) {}
  }, Number(info.restoreMs) || 25000);
  return DBG;
}

/** 试探：seg6 行用「字段名字典」形式携带 battle_effect */
function armyEffectDictTest(info) {
  const sid = Number(info.serverId) || 1;
  const wid = Number(info.wid) || 4470181;
  const uid = Number(info.uid) || 571286;
  const armyId = Number(info.armyId) || 998877;
  const eff = String(info.battleEffect || '');
  const row = {
    armyID: armyId, state: 25, userID: uid, userName: String(info.name || '无敌的我'), unionName: '',
    widFrom: wid, widTo: wid, beginTime: 0, endTime: 0, armyGroupID: 0, centerWid: 0,
    alertDeceaseRate: 0, targetType: 0, force: 0, relation: 0, unionID: 0,
    waterBattlePath: '', resideWid: wid, waterBattlePathTime: 0, stayWid: wid,
    facadeInfo: '', clanID: 0, extraRelation: 0, userTag: 0,
    army_hero_type: '23,23;13,13;21,21;', shop_cancel_move: 0, main_pos: '',
    army_facade_list: [], invited_user_id: 0, emotion: '', battle_effect: eff,
    tech_jianjun_value: 0, tech_quanxiang_value: 0, serious_injury_time: 0,
    armyGroupName: '', fort_army_group: 0, reside_time: 0,
    siege_camp_next_attack_time: 0, attack_heart_shiqi_down: 0, countdown_facade: null,
  };
  const DBG = { live: 0, n: 0, err: '' };
  for (const { conn, send } of LIVE.values()) {
    if (conn.kind !== 'game') continue;
    DBG.live++;
    if (Number(resolveServerId(conn)) !== sid) continue;
    try {
      const scene = world.sceneChange(wid, uid, world.landLevel(wid), { serverId: sid });
      const q = Object.assign({}, (scene[6] && typeof scene[6] === 'object') ? scene[6] : {});
      q[String(armyId)] = row;
      scene[6] = q;
      send(5028, scene, '连战播报(字典行)');
      DBG.n++;
    } catch (e) { DBG.err = String((e && e.stack) || e).slice(0, 200); }
  }
  try { require('fs').writeFileSync('/tmp/army-dict.last', JSON.stringify(DBG)); } catch (_) {}
  return DBG;
}

function broadcastCityMove(r) {
  const cs=require('./city-siege'), c=r.char;
  const newSite=cs.at(r.wid,c.serverId);
  for(const w of [...(r.oldWid?[r.oldWid,...(r.oldTiles||cs.tiles(r.oldWid))]:[]),...(r.wid?[r.wid,...(newSite?cs.siteTiles(newSite):cs.tiles(r.wid))]:[])]) {
    const site=cs.at(w,c.serverId), owner=site?cs.view(site,w).ownerUid:0;
    const scene=world.sceneChange(w,owner,1,{serverId:c.serverId});
    for(const {conn,send} of LIVE.values())if(conn.kind==='game'&&Number(resolveServerId(conn))===Number(c.serverId))
      try{send(5028,scene,'城池位置同步');}catch(_){}
  }
}
function pushUserRow(userid, serverId, char) {
  let row;
  try {
    row = world.userRow(char);
  } catch (e) {
    logger.system(`GM 推送 Tb_user 失败：${e.message}`, { level: 'error' });
    return 0;
  }
  return pushFramesTo(userid, serverId, [[90005, [schema99991.updateRow('Tb_user', row)], 'GM 发放货币']]);
}

/** GM 发战法经验后主动刷客户端 Tb_user_res（列91） */
function pushResRow(userid, serverId, char) {
  let row;
  try {
    row = schema99991.resRow(char);
  } catch (e) {
    logger.system(`GM 推送 Tb_user_res 失败：${e.message}`, { level: 'error' });
    return 0;
  }
  if (!row) return 0;
  return pushFramesTo(userid, serverId, [
    [90005, [schema99991.updateRow('Tb_user_res', row)], 'GM 发放战法经验'],
  ]);
}


/** 管理台测试：触发一次立国/成功立国世界播报（2100 模板37/39 + 2200 跑马灯），不落国家事件队列。 */
function testNationNotice(serverId, kind, unionId = 1001) {
  const sid = Number(serverId) || 1;
  const k = kind === 'success' ? 'success' : 'start';
  const unionSys = require('./union');
  const n = nationSys.ofUnion(Number(unionId), sid) || (nationSys.activeNations ? nationSys.activeNations(sid)[0] : null);
  if (!n) return { ok: false, error: 'nation_not_found' };
  const u = unionSys.getUnion(n.unionId);
  const leader = world.getCharacter(n.establishLeaderUid || u?.leaderUid, sid);
  const city = world.npcCityAt(n.capitalWid);
  const event = { key: 'nationtest:' + sid + ':' + Date.now() + ':' + k, kind: k, sid,
    unionId: Number(n.unionId), unionName: String(u?.name || n.unionName || ''),
    leaderName: String(leader?.name || ''), title: nationSys.TITLE_NAMES[Number(n.title)] || ('国号' + Number(n.title)),
    cityName: String(city?.name || ''), x: Math.floor(Number(n.capitalWid) / 10000), y: Number(n.capitalWid) % 10000, days: 1 };
  const result = allianceChat.nationEvent(event);
  if (!result.ok) return { ok: false, error: 'chat_event_failed', result };
  let delivered = 0;
  for (const { conn: peer, send } of LIVE.values()) {
    if (peer.kind !== 'game') continue;
    const who = allianceChat.identity(resolveUid(peer), resolveServerId(peer));
    if (!allianceChat.visible(result.message, who)) continue;
    try { send(2100, result.payload, '立国播报测试'); delivered++; } catch (_) {}
  }
  const marquee = sendRollingNotice(sid,
    [5, '国家', event.unionName, k === 'start' ? '立国' : '成功立国', '国号', event.title, 0], '立国跑马灯');
  return { ok: true, event, content: result.message.content, delivered, marquee };
}

/** 管理台测试：重新触发一次 NPC 城池占领世界播报（2100 占城卡片 + 2200 跑马灯）。 */
function testWorldOccupation(serverId, wid, uid) {
  const sid = Number(serverId) || 1;
  const city = world.npcCityAt(Number(wid));
  if (!city) return { ok: false, error: 'city not found' };
  const attacker = world.getCharacter(Number(uid), sid);
  if (!attacker) return { ok: false, error: 'character not found' };
  let union = null;
  try { union = unionSys.unionOfChar(attacker); } catch (_) {}
  const result = { captured: true, firstCapture: true, revision: Date.now() };
  broadcastWorldOccupation(city, result, attacker, union, sid);
  return { ok: true, city: city.name, wid: Number(wid), union: union && union.name, uid: Number(uid) };
}
module.exports = { reconnectFrames, applyMailHeroes, syncCityRole, broadcastCityRelations, startTcpServers, pushFramesTo, pushUserRow, pushResRow, heroReturnPayload, skillResearchResponse, barracksHpPush };module.exports = { reconnectFrames, applyMailHeroes, syncCityRole, broadcastCityRelations, startTcpServers, pushFramesTo, pushUserRow, pushResRow, heroReturnPayload, skillResearchResponse, barracksHpPush, broadcastStreakNotice, announceStreakOf, broadcastArmyEffectTest, broadcastArmyBattleShow, streakDemo, armyEffectDictTest, testWorldOccupation, cardCountSyncPush };

/* 联调：/tmp/army-effect-test 存在且有在线游戏连接时，按 steps 推连战播报样例 */
const _armyEffectWatch = setInterval(function () {
  try {
    const fsx = require('fs');
    if (!fsx.existsSync('/tmp/army-effect-test')) return;
    let cfg = {};
    try { cfg = JSON.parse(fsx.readFileSync('/tmp/army-effect-test', 'utf8') || '{}'); } catch (_) {}
    let live = 0, uid0 = 0;
    for (const it of LIVE.values()) { if (it.conn && it.conn.kind === 'game') { live++; uid0 = uid0 || Number(it.conn.sdkuid) || 0; } }
    if (!live) return;
    fsx.renameSync('/tmp/army-effect-test', '/tmp/army-effect-test.done-' + Date.now());
    if (cfg.mode === 'table') {
      const d = broadcastArmyBattleShow({ serverId: Number(cfg.serverId) || 1, uid: Number(cfg.uid) || uid0 || 571286,
        armyId: Number(cfg.armyId) || 0, clear: !!cfg.clear,
        battleShow: cfg.battleShow == null ? JSON.stringify({
          type: 1, time: Math.floor(Date.now() / 1000), wid: Number(cfg.wid) || 4470181,
          hero: cfg.hero || [100035, 100028, 100023], solider: cfg.solider || [5000, 5000, 5000],
          name: cfg.name || '无敌的我', num: Number(cfg.num) || 2,
          user_id: Number(cfg.uid) || uid0 || 571286, union_id: 0, force: 0, bg_num: Number(cfg.bg) || 101636,
        }) : String(cfg.battleShow) });
      logger.system('连战播报(table) ' + JSON.stringify(d).slice(0, 260), { level: 'info' });
      return;
    }
    const steps = Array.isArray(cfg.steps) ? cfg.steps : [cfg];
    steps.forEach(function (st, i) {
      setTimeout(function () {
        try {
          const wid = Number(st.wid) || Number(cfg.wid) || 4470178;
          const uid = Number(cfg.uid) || uid0 || 571286;
          const payload = JSON.stringify({
            type: 1, time: Math.floor(Date.now() / 1000), wid,
            hero: st.hero || [100035, 100028, 100023],
            solider: st.solider || [5000, 5000, 5000],
            name: cfg.name || '无敌的我', num: Number(st.num) || 2,
            user_id: uid, union_id: 0, force: 0, bg_num: Number(st.bg) || 101636,
          });
          const d = broadcastArmyEffectTest({ serverId: Number(cfg.serverId) || 1, wid, uid,
            index: st.index, battleEffect: payload });
          logger.system('连战播报测试 step' + i + ' idx=' + st.index + ' ' + JSON.stringify(d).slice(0, 260), { level: 'info' });
        } catch (_) {}
      }, Number(st.delay) || 0);
    });
  } catch (_) {}
}, 5000);
if (_armyEffectWatch && _armyEffectWatch.unref) _armyEffectWatch.unref();

try { module.exports.testNationNotice = testNationNotice; } catch (_) {}

// 转季暂存时拒绝仍在线的来源角色，避免快照与在线操作交叉。
module.exports.isSeasonCharacterOnline = function(uid, sid) {
  return [...LIVE.values()].some(({conn}) => conn.kind === 'game' &&
    Number(conn.sdkuid) === Number(uid) && Number(resolveServerId(conn)) === Number(sid));
};

// 账号交付后断开全部旧连接，登录服连接也包含在内。
module.exports.disconnectAccount = function(uid) {
  let count = 0;
  for (const conn of CONNECTIONS.values()) {
    if (Number(conn.sdkuid) !== Number(uid)) continue;
    try { conn.socket.destroy(); count++; } catch (_) {}
  }
  return count;
};
