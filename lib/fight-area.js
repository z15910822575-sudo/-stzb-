'use strict';

/**
 * 战役区域表（Tb_fight_area）与战场叫阵所需数据。
 * 客户端主界面「叫阵」按钮是否显示，取决于屏幕中心所在 10×10 区块是否命中
 * Tb_fight_area.belong_block_ids（BattleFieldBarrageData.getScreenBattleFieldID）。
 * 数据直接复用 3807 战役事件，只保留仍在进行中的战役（event end_time == 0）。
 */

const FIGHT_AREA_HISTORY_WINDOW = 7 * 86400;
const FIGHT_AREA_WIDTH = 10;

function blockIdOf(wid) {
  const w = Number(wid) || 0;
  const x = Math.max(1, Math.floor(w / 10000));
  const y = Math.max(1, w % 10000);
  return Math.floor((x - 1) / FIGHT_AREA_WIDTH) * 1000 + Math.floor((y - 1) / FIGHT_AREA_WIDTH) + 1;
}

function rawBattleRows(serverId, now) {
  if (now === undefined) now = Math.floor(Date.now() / 1000);
  const world = require('./world');
  const mapEvents = require('./map-events');
  const feed = typeof world.mapBattleFeed === 'function'
    ? world.mapBattleFeed(serverId, now, FIGHT_AREA_HISTORY_WINDOW)
    : world.recentMapBattles(serverId, now);
  // 战役事件只读取玩家/同盟名称，不能走 getCharacter（会触发登录阵容与体力修复，
  // 每 10 秒对全部历史战报重算时造成主线程高 CPU）。优先用只读 peekCharacter。
  const lookup = typeof world.peekCharacter === 'function'
    ? (uid, sid) => world.peekCharacter(uid, sid)
    : (uid, sid) => world.getCharacter(uid, sid);
  return mapEvents.battleEvents(feed, serverId, now, lookup, 0) || [];
}

function activeEvents(serverId, now) {
  if (now === undefined) now = Math.floor(Date.now() / 1000);
  const out = [];
  for (const ev of rawBattleRows(serverId, now)) {
    if (!Array.isArray(ev) || Number(ev[5]) !== 0) continue;
    const id = Number(ev[0]) || 0;
    const blockId = Math.floor(id / 10000);
    if (!blockId) continue;
    let special = {};
    try { special = JSON.parse(ev[6] || '{}') || {}; } catch (_e) { special = {}; }
    out.push({
      id,
      blockId,
      wid: Number(ev[3]) || 0,
      begin: Number(ev[4]) || 0,
      fightType: Number(ev[2]) || 1,
      totalHp: Math.max(1, Number(ev[7]) || 0),
      special,
      row: ev,
    });
  }
  return out;
}

/**
 * 3811 WORLDEVENT_GET_WAR_EVENT_BY_BLOCKID 回包：
 * 客户端从主界面按钮打开战役窗口时只带 blockID，需要返回该区块的战役事件对象
 * （字段名对应 BattleFieldChatUI._receiveEventData 读取的 AttrDict 键）。
 */
function eventByBlock(serverId, blockId, now) {
  const id = Number(blockId) || 0;
  if (!id) return null;
  let pick = null;
  for (const r of rawBattleRows(serverId, now)) {
    if (!Array.isArray(r)) continue;
    if (Math.floor((Number(r[0]) || 0) / 10000) !== id) continue;
    if (Number(r[5]) === 0) { pick = r; break; }
    if (!pick) pick = r;
  }
  if (!pick) return null;
  return {
    event_id: Number(pick[0]) || 0,
    event_type: Number(pick[1]) || 0,
    event_subtype: Number(pick[2]) || 0,
    wid: Number(pick[3]) || 0,
    begin_time: Number(pick[4]) || 0,
    end_time: Number(pick[5]) || 0,
    event_data: pick[6] || '{}',
    heat_index: Number(pick[7]) || 0,
    state: Number(pick[8]) || 0,
    comment_count: Number(pick[9]) || 0,
    zan_count: Number(pick[10]) || 0,
    tag: pick[11] || '{}',
    img_url: pick[12] || '',
    img_time: Number(pick[13]) || 0,
    share_event: Number(pick[14]) || 0,
  };
}

/** 参战同盟条目：[union_id, union_name, force, is_clan, groups_and_strategies]
 * 无同盟玩家与董卓太师等 union_id=0 的条目也必须保留，否则战役窗口“参展方”缺项。 */
function unionItemsOf(special) {
  const items = [];
  const seen = new Set();
  const flat = Array.isArray(special && special.partake_union) ? special.partake_union : [];
  for (let i = 0; i + 1 < flat.length; i += 6) {
    const id = Number(flat[i]) || 0;
    const name = String(flat[i + 1] || '');
    const force = Number(flat[i + 2]) || 0;
    const isClan = Number(flat[i + 3]) === 1 ? 1 : 0;
    const key = id > 0 ? 'u:' + id : 'p:' + name + ':' + force;
    if (seen.has(key)) continue;
    seen.add(key);
    items.push([id, name, force, isClan, []]);
  }
  const primary = Number(special && special.union_id) || 0;
  if (primary > 0 && !items.some(it => Number(it[0]) === primary)) {
    items.push([primary, String(special.union_name || ''), 0, 0, []]);
  }
  return items;
}

/** 5207 单行 battleInfo（JSON 数组，客户端 BattleFieldReportComponent 按固定下标读取）。 */
function battleInfoOf(rep, streak, serverId) {
  const world = require('./world');
  const uid = Number(rep.userid) || 0;
  let char = null;
  try { char = world.getCharacter(uid, Number(serverId)); } catch (_e) { char = null; }
  const pvp = rep.pvp || {};
  const fallbackName = rep.defenderView ? pvp.defenderName : pvp.attackerName;
  const userName = String((char && char.name) || fallbackName || '').trim() || ('玩家' + uid);
  const unionId = Number(char && char.unionId) || 0;
  let union = null;
  if (unionId) {
    try {
      const u = require('./union').getUnion(unionId);
      if (u && Number(u.serverId || serverId) === Number(serverId)) union = u;
    } catch (_e) { union = null; }
  }
  const unionName = union ? String(union.name || '') : '';
  let nation = null;
  if (unionId && unionName) {
    try { nation = require('./nation').ofUnion(unionId, Number(serverId)); } catch (_e) { nation = null; }
  }
  let facadeId = 0;
  if (char) {
    try { facadeId = Number(require('./appearance-skin').winningValue(char)) || 0; } catch (_e) { facadeId = 0; }
  }
  let snap = Array.isArray(rep.heroSnapshot) && rep.heroSnapshot.length ? rep.heroSnapshot : [];
  if (!snap.length) snap = (((rep.detail || {}).my || {}).heroes || []).slice(0, 3);
  const heroes = snap.some(h => h && h.pos)
    ? ['base', 'middle', 'front'].map(pos => snap.find(h => h && h.pos === pos) || null)
    : snap.slice(0, 3);
  const slots = [];
  for (let i = 0; i < 3; i++) {
    const h = heroes[i];
    const heroId = Number(h && h.heroId) || 0;
    if (heroId > 0) slots.push(0, heroId);
    else slots.push(-1, 0);
  }
  const isAttack = rep.defenderView ? 0 : 1;
  const wuxun = Math.max(0, Math.round((Number(streak && streak.xwc) || 0) / 100));
  return [
    uid, Number(rep.time) || 0, 0, userName, unionId, unionName, 0,
    nation ? Number(nation.title) || 0 : 0,
    nation ? Number(nation.color) || 0 : 0,
    '', uid >= 1900000000 ? 48 : (Number(char && char.force) || 0), isAttack,
    Number(streak && streak.count) || 0, wuxun,
    slots[0], slots[1], slots[2], slots[3], slots[4], slots[5],
    facadeId, 0,
  ];
}

/** 5207 战役战况/连胜纪录：按同一次交战（joinId+部队+视角）聚合连胜 >=2 的玩家记录。 */
function winRecords(serverId, eventId, now) {
  if (now === undefined) now = Math.floor(Date.now() / 1000);
  const eid = Number(eventId) || 0;
  const events = activeEvents(serverId, now);
  let ev = events.find(e => e.id === eid);
  if (!ev && eid) ev = events.find(e => e.blockId === Math.floor(eid / 10000));
  if (!ev) return [];
  const world = require('./world');
  const feed = typeof world.mapBattleFeed === 'function'
    ? world.mapBattleFeed(serverId, now, FIGHT_AREA_HISTORY_WINDOW)
    : world.recentMapBattles(serverId, now);
  const groups = new Map();
  const lo = Math.max(1, ev.begin - 60);
  for (const f of feed || []) {
    if (!f || f.sweep || f.develop) continue;
    if (blockIdOf(f.wid) !== ev.blockId) continue;
    const t = Number(f.time) || 0;
    if (t < lo || t > now + 60) continue;
    const b = world.getBattle(f.id);
    if (!b) continue;
    const join = Number(b.joinId) || Number(b.id) || 0;
    const key = [Number(b.userid) || 0, Number(b.armyId) || 0, join, b.defenderView ? 1 : 0].join(':');
    let list = groups.get(key);
    if (!list) { list = []; groups.set(key, list); }
    list.push(b);
  }
  const rows = [];
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => (Number(a.time) || 0) - (Number(b.time) || 0) || Number(a.id) - Number(b.id));
    const rep = list[list.length - 1];
    const streak = world.battleStreakBanner ? world.battleStreakBanner(rep) : null;
    if (!streak || Number(streak.count) < 2) continue;
    rows.push(battleInfoOf(rep, streak, serverId));
  }
  rows.sort((a, b) => Number(b[1]) - Number(a[1]) || Number(b[12]) - Number(a[12]));
  return rows.map(row => JSON.stringify(row));
}

function rowOf(ev, serverId) {
  const sp = ev.special || {};
  const items = unionItemsOf(sp);
  const unionIds = items.map(it => Number(it[0])).filter(Boolean);
  const wuxun = Math.max(0, Number(sp.recent_wuxun) || 0);
  const totalKill = Math.max(0, Number(sp.total_kill) || 0);
  return [
    ev.blockId,
    ev.blockId + ',',
    unionIds.length ? unionIds.join(',') + ',' : '',
    '',
    ev.fightType,
    ev.begin,
    ev.totalHp,
    totalKill,
    0,
    0,
    wuxun,
    0,
    0,
    `${ev.blockId},${wuxun};`,
    '{}',
    '{}',
    Number(serverId) || 0,
  ];
}

function rows(serverId, now, events) {
  const seen = new Set();
  const out = [];
  for (const ev of (Array.isArray(events) ? events : activeEvents(serverId, now))) {
    if (seen.has(ev.blockId)) continue;
    seen.add(ev.blockId);
    out.push(rowOf(ev, serverId));
  }
  return out;
}

/**
 * 725 CHAT_GET_FIGHT_AREA_INFO 回包：
 * blockID=0 回全局参战同盟 [0, flat, [], {}]；
 * 具体战场回 [blockID, flat]，写入客户端 m_spcUnionDataDict[blockID]。
 */
function unionReply(serverId, blockId, now) {
  const id = Number(blockId) || 0;
  const flat = [];
  const seen = new Set();
  for (const ev of activeEvents(serverId, now)) {
    if (id && ev.blockId !== id) continue;
    for (const it of unionItemsOf(ev.special)) {
      const uid = Number(it[0]) || 0;
      const key = uid > 0 ? 'u:' + uid : 'p:' + it[1] + ':' + it[2];
      if (seen.has(key)) continue;
      seen.add(key);
      flat.push(it[0], it[1], it[2], it[3], it[4]);
    }
  }
  return id ? [id, flat] : [0, flat, [], {}];
}

module.exports = { rows, unionReply, activeEvents, eventByBlock, winRecords };
