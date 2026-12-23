'use strict';
/**
 * 大地图事件（展示级）。
 *
 * 客户端「事件」按钮 → 协议 3807（入参 []，原服无样本）→ 期望一份事件列表；
 * 点击事件领取 → 协议 4894 USER_MAP_EVENT_GET_REWARD，入参 [eventId]，
 * 原服回包 [ {id,event_id,refresh_type,refresh_sub_type,wid,is_finish}, [2,6000] ]。
 * 事件本体存在 Tb_user_map_event，列：
 *   id,wid,user_id,refresh_type,refresh_sub_type,event_id,show_info,reward_ratio,
 *   begin_time,end_time,is_finish,user_map_event_server_id,affair_idu,
 *   mini_game_record,army_id,baodi_event_info
 *
 */

// 287/28/2 and its reward are confirmed by the captured 4894 sample.
// 279/24/1 and 288/0/0 are additional compatibility examples from the local
// test-client log. Their generation rates and rewards are project defaults.
const TAGS = require('../data/world_event_tags.json');
const SIZE_TAGS = Object.values(TAGS).filter(t => Number(t.tag_type) === 1)
  .map(t => ({ id: Number(t.id), subtype: Number(String(t.conditions).split(',')[2].replace(';','')), name: t.name }))
  .sort((a,b) => a.subtype - b.subtype);
const TEMPLATES = [
  { eventId: 287, refreshType: 28, subType: 2, reward: 6000 },
  { eventId: 279, refreshType: 24, subType: 1, reward: 4200 },
  { eventId: 288, refreshType: 0, subType: 0, reward: 4200 },
];
const OFFSETS = [[2, 1], [3, -2], [-2, 2], [1, 3], [-3, -1]];
const REWARD_MONEY = 6000;

function num(v) { return Number(v) || 0; }

function build(char) {
  const cw = num(char && char.cityWid);
  if (!cw) return [];
  const cx = Math.floor(cw / 10000), cy = cw % 10000;
  const base = 900000 + (num(char.userid) % 90000);
  const now = Math.floor(Date.now() / 1000);
  const seed = Math.abs(num(char.userid)) % TEMPLATES.length;
  return OFFSETS.map((o, i) => {
    const t = TEMPLATES[(i + seed) % TEMPLATES.length];
    const x = Math.max(1, Math.min(1000, cx + o[0]));
    const y = Math.max(1, Math.min(1000, cy + o[1]));
    return { id: base + i, wid: x * 10000 + y, ...t,
      beginTime: now, endTime: 0, isFinish: 0 };
  });
}

/** Preserve claimed records and IDs when upgrading the old placeholder set. */
function list(char, serverId) {
  if (!char) return [];
  if (!Array.isArray(char.mapEvents) || !char.mapEvents.length) {
    char.mapEvents = build(char);
  } else if (char.mapEvents.every(e => Number(e.eventId) === 313 && Number(e.refreshType) === 24)) {
    const replacement = build(char);
    char.mapEvents = char.mapEvents.map((e, i) => e.isFinish || !replacement[i] ? e :
      { ...e, eventId: replacement[i].eventId, refreshType: replacement[i].refreshType,
        subType: replacement[i].subType, reward: replacement[i].reward });
  }
  return char.mapEvents;
}

/** Tb_user_map_event 行（按表列顺序） */
function rowsOf(char, serverId) {
  if (!char) return [];
  return list(char, serverId).map((e) => ([
    e.id, e.wid, num(char.userid), e.refreshType, e.subType, e.eventId,
    '', 1, e.beginTime, e.endTime || 0, e.isFinish ? 1 : 0,
    num(serverId), 0, '', 0, '',
  ]));
}

/** 客户端 3807 列表用的精简字典（字段名取自 4894 原服回包） */
function viewOf(char, serverId) {
  return list(char, serverId).map((e) => ({
    id: e.id,
    event_id: e.eventId,
    refresh_type: e.refreshType,
    refresh_sub_type: e.subType,
    wid: e.wid,
    is_finish: e.isFinish ? 1 : 0,
  }));
}

function claim(char, serverId, id) {
  const ev = list(char, serverId).find((e) => Number(e.id) === Number(id));
  if (!ev) return { ok: false, error: 'not_found' };
  if (ev.isFinish) return { ok: false, error: 'already' };
  ev.isFinish = 1;
  ev.endTime = Math.floor(Date.now() / 1000);
  return { ok: true, event: viewOf({ ...char, mapEvents: [ev] }, serverId)[0], endTime: ev.endTime,
    reward: [2, ev.reward || REWARD_MONEY] };
}

/** 90005 更新已有事件行，触发客户端的完成状态监听。 */
function finishUpdate(id, endTime) {
  const columns = require('./schema99991').tableColumns('Tb_user_map_event');
  return [2, 'Tb_user_map_event', [0, Number(id), columns.indexOf('is_finish'), 1,
    columns.indexOf('end_time'), Number(endTime)]];
}


/** Public battle markers are independent of personal 4894 reward records. */
function battleEvents(records, serverId, now = Math.floor(Date.now() / 1000), lookup = () => null) {
  const groups = new Map();
  for (const b of records || []) {
    if (!b || b.defenderView || b.sweep || b.develop ||
        Number(b.serverId || b.pvp?.serverId) !== Number(serverId) ||
        !Number(b.wid) || Number(b.time) < now - 86400 || Number(b.time) > now) continue;
    const id = Number(b.joinId) || Number(b.id);
    if (!id) continue;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(b);
  }
  return [...groups.entries()].filter(([, waves]) => waves.some(b => !b.intermediate)).sort((a,b) => Math.max(...b[1].map(x=>Number(x.time))) -
      Math.max(...a[1].map(x=>Number(x.time)))).slice(0, 50).map(([id, waves], i) => {
    const first = waves[0];
    const troops = Math.max(...waves.map(b => num(b.myPower))) +
      waves.reduce((n,b) => n + num(b.enemyPower), 0);
    // Project size estimates. The official tag file names the three sizes but
    // does not establish the troop thresholds.
    const rank = troops >= 100000 ? 3 : troops >= 30000 ? 2 : 1;
    const size = SIZE_TAGS.find(t => t.subtype === rank)?.subtype || rank;
    const unionId = num(lookup(first.userid, serverId)?.unionId);
    const time = Math.max(...waves.map(b => num(b.time)));
    const special = { type: 0, fight_type: 0, land_level: 1, union_id: unionId,
      clan_id: 0, union_name: '', strategy_id: 0, partake_union: [], partake_clan: [] };
    // Native MiniMapEventData reads index 6 as JSON, 7 as numeric heat,
    // 8..10 as counters, and 11 as the JSON tag dictionary.
    const tag = { scale: [size], situation: [0], user_count: [0], personal: [0] };
    return [id, 1, size, num(first.wid), time, time + 86400,
      JSON.stringify(special), 0, 0, 0, 0, JSON.stringify(tag), '', 0, 0];
  });
}

function worldEvents(char, serverId) {
  const world = require('./world');
  return battleEvents(world.recentMapBattles(serverId), serverId, Math.floor(Date.now()/1000),
    (uid, sid) => world.getCharacter(uid, sid));
}

module.exports = { list, rowsOf, viewOf, worldEvents, battleEvents, claim, finishUpdate, TEMPLATES };
