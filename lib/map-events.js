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
// 官方客户端 config_data：FIGHT_AREA_WIDTH=10，FIGHT_AREA_FIGHT_TIME=86400，
// FIGHT_AREA_MAX=15，FIGHT_AREA_TYPE=(80000,1,400000,2,1000000,3)。
// 战役按 10×10 格战区块聚合，规模门槛为投入兵力 8万/40万/100万。
const FIGHT_AREA_WIDTH = 10;
const FIGHT_AREA_FIGHT_TIME = 86400;
const FIGHT_AREA_MAX = 15;
const FIGHT_AREA_HISTORY_WINDOW = 7 * 86400;
const FIGHT_AREA_HISTORY_MAX = 15;
const FIGHT_AREA_MIN_HP = 80000;
const NPC_FORCE = 48; // 客户端 UserForceType.TSLH_DZ_AI（董卓势力）

const TAGS_BY_NAME = Object.values(TAGS);
function tagIdByName(name, fallback) {
  return num(TAGS_BY_NAME.find(t => t.name === name)?.id) || fallback;
}
const WAR_TAG = {
  troops200: tagIdByName('大军压境', 7),
  troops400: tagIdByName('举国之力', 8),
  troops600: tagIdByName('全民皆兵', 9),
  merit: tagIdByName('策勋勒石', 10),
  siege: tagIdByName('破寨先登', 11),
};

function battleHp(b) { return num(b.myPower) + num(b.enemyPower); }
function battleKill(b) { return num(b.mySoldierLoss ?? b.myLoss) + num(b.enemySoldierLoss ?? b.enemyLoss); }
function battleTime(b) { return num(b.time); }

/** 与客户端 MiniMapEventData.getBlockIDByWid 相同的 10×10 格区块编号。 */
function blockIdOf(wid) {
  const w = num(wid);
  const x = Math.max(1, Math.floor(w / 10000));
  const y = Math.max(1, w % 10000);
  return Math.floor((x - 1) / FIGHT_AREA_WIDTH) * 1000 + Math.floor((y - 1) / FIGHT_AREA_WIDTH) + 1;
}

/** 参战方（同盟/无同盟玩家/董卓太师）按首次出现顺序去重，partake_union 是 6 字段扁平数组。 */
function collectBattleUnions(engagements, serverId, lookup) {
  let unions = null;
  try { unions = require('./union'); } catch (_) { /* 单测环境可无同盟存储 */ }
  const seen = new Map();
  function add(key, id, name, force) {
    if (!seen.has(key)) seen.set(key, { id: num(id), name: String(name || ''), force: num(force) });
  }
  function addUid(uid, fallbackName) {
    uid = num(uid);
    fallbackName = String(fallbackName || '');
    if (uid >= 1900000000 || /^董/.test(fallbackName)) {
      add('npc:48', 0, '董卓·飞熊军', NPC_FORCE);
      return;
    }
    if (!uid) return;
    const c = lookup(uid, serverId);
    const unionId = num(c && c.unionId);
    if (unionId) {
      let u = null;
      try { u = unions && unions.getUnion(unionId); } catch (_) {}
      if (u && Number(u.serverId || serverId) === Number(serverId)) {
        add('u:' + unionId, unionId, u.name || (c && c.name) || fallbackName, 0);
        return;
      }
    }
    add('p:' + uid, 0, (c && c.name) || fallbackName || ('玩家' + uid), 0);
  }
  for (const eng of engagements) {
    if (eng.pvp) {
      addUid(eng.pvp.attackerUid, eng.pvp.attackerName);
      addUid(eng.pvp.defenderUid, eng.pvp.defenderName);
    } else {
      for (const w of eng.waves) addUid(w.userid, '');
    }
  }
  const list = [...seen.values()].slice(0, 10);
  const flat = [];
  for (const u of list) flat.push(u.id, u.name, u.force, 0, 0, 0);
  return { flat, union_id: list[0] ? list[0].id : 0, union_name: list[0] ? list[0].name : '' };
}

/** 个人战功标签（按当前请求玩家统计；无数据时保持 0）。 */
function personalTagOf(engagements, viewerUid) {
  if (!num(viewerUid)) return 0;
  let merit = 0, siege = 0;
  for (const eng of engagements) {
    for (const w of eng.waves) {
      if (num(w.userid) !== num(viewerUid)) continue;
      merit += num(w.pvpMerit);
      siege += num(w.siegeValue);
    }
  }
  if (merit >= 20000) return WAR_TAG.merit;
  if (siege >= 1000) return WAR_TAG.siege;
  return 0;
}

function battleEvents(records, serverId, now = Math.floor(Date.now() / 1000), lookup = () => null, viewerUid = 0) {
  // 先按 joinId 合并同一场战斗：玩家对玩家时库里同时存攻/守两份战报，只保留攻方视角。
  const joins = new Map();
  for (const b of records || []) {
    if (!b || Number(b.serverId || (b.pvp && b.pvp.serverId)) !== Number(serverId) ||
        !num(b.wid) || b.sweep || b.develop) continue;
    const t = battleTime(b);
    if (!t || t > now + 60 || t < now - FIGHT_AREA_HISTORY_WINDOW) continue;
    const jid = num(b.joinId) || num(b.id);
    if (!jid) continue;
    if (!joins.has(jid)) joins.set(jid, []);
    joins.get(jid).push(b);
  }
  const engagements = [];
  for (const [jid, rows] of joins) {
    const waves = rows.some(b => !b.defenderView) ? rows.filter(b => !b.defenderView) : rows;
    if (!waves.some(b => !b.intermediate)) continue;
    const times = waves.map(battleTime);
    const widCount = new Map();
    for (const w of waves) {
      const wid = num(w.wid);
      widCount.set(wid, (widCount.get(wid) || 0) + 1);
    }
    const wid = [...widCount.entries()].sort((a, b) => b[1] - a[1])[0][0];
    engagements.push({
      jid, waves, wid,
      hp: Math.max(...waves.map(b => num(b.myPower))) + waves.reduce((n, b) => n + num(b.enemyPower), 0),
      kill: waves.reduce((n, b) => n + battleKill(b), 0),
      pvp: waves.map(w => w.pvp).find(Boolean) || null,
      timeFirst: Math.min(...times),
      timeLast: Math.max(...times),
      block: blockIdOf(wid),
    });
  }

  const blocks = new Map();
  for (const eng of engagements) {
    if (!blocks.has(eng.block)) blocks.set(eng.block, []);
    blocks.get(eng.block).push(eng);
  }
  // 近 24 小时该战区块内玩家获得的总武勋（含攻守双方视角，已去重战役外记录），
  // 对应客户端 loadDetailBattleEvent 读取的 event_special_data.recent_wuxun。
  const recentWuxunByBlock = new Map();
  for (const b of records || []) {
    if (!b || Number(b.serverId || (b.pvp && b.pvp.serverId)) !== Number(serverId) ||
        !num(b.wid) || b.sweep || b.develop) continue;
    const t = battleTime(b);
    if (!t || t > now + 60 || t < now - FIGHT_AREA_FIGHT_TIME) continue;
    const bl = blockIdOf(b.wid);
    recentWuxunByBlock.set(bl, (recentWuxunByBlock.get(bl) || 0) + num(b.pvpMerit));
  }
  const events = [];
  for (const [block, list] of blocks.entries()) {
    list.sort((a, b) => a.timeFirst - b.timeFirst || a.timeLast - b.timeLast);
    const episodes = [];
    let cur = [], curLast = 0;
    for (const eng of list) {
      if (cur.length && eng.timeFirst - curLast > FIGHT_AREA_FIGHT_TIME) {
        episodes.push(cur);
        cur = []; curLast = 0;
      }
      cur.push(eng);
      curLast = Math.max(curLast, eng.timeLast);
    }
    if (cur.length) episodes.push(cur);

    for (const ep of episodes) {
      const rawHp = ep.reduce((n, e) => n + e.hp, 0);
      if (rawHp < FIGHT_AREA_MIN_HP) continue; // 官方最小规模：小型战役 8 万兵力
      const rawKill = ep.reduce((n, e) => n + e.kill, 0);
      const begin = Math.min(...ep.map(e => e.timeFirst));
      const last = Math.max(...ep.map(e => e.timeLast));
      if (now - last > FIGHT_AREA_HISTORY_WINDOW) continue;
      const active = now - last <= FIGHT_AREA_FIGHT_TIME;
      const end = active ? 0 : last;
      const scaleRank = rawHp >= 1000000 ? 3 : rawHp >= 400000 ? 2 : 1;
      const scaleId = num(SIZE_TAGS.find(t => t.subtype === scaleRank)?.id) || scaleRank;
      const troopTag = rawHp >= 6000000 ? WAR_TAG.troops600
        : rawHp >= 4000000 ? WAR_TAG.troops400
        : rawHp >= 2000000 ? WAR_TAG.troops200 : 0;
      const sides = collectBattleUnions(ep, serverId, lookup);
      const personal = personalTagOf(ep, viewerUid);
      const widScores = new Map();
      for (const eng of ep) for (const b of eng.waves) {
        const wid = num(b.wid);
        widScores.set(wid, (widScores.get(wid) || 0) + Math.max(1, battleHp(b)));
      }
      const wid = [...widScores.entries()].sort((a, b) => b[1] - a[1])[0][0];
      const special = {
        type: 0, fight_type: 0, land_level: 1,
        union_id: sides.union_id, clan_id: 0, union_name: sides.union_name, strategy_id: 0,
        partake_union: sides.flat, partake_clan: [],
        total_hp: Math.max(1, Math.round(rawHp / 10000)),
        total_kill: Math.round(rawKill / 10000),
        recent_wuxun: Math.max(0, Math.round(recentWuxunByBlock.get(block) || 0)),
      };
      const tag = { scale: [scaleId], situation: [0], user_count: [troopTag], personal: [personal] };
      const id = blockIdOf(wid) * 10000 + (begin % 10000);
      const row = [id, 1, scaleRank, wid, begin, end, JSON.stringify(special),
        Math.round(rawHp / 10000), 0, 0, 0, JSON.stringify(tag), '', 0, 0];
      events.push({ row, active, last, hp: rawHp });
    }
  }
  events.sort((a, b) => Number(b.active) - Number(a.active) || b.last - a.last || b.hp - a.hp);
  const activeRows = events.filter(e => e.active).slice(0, FIGHT_AREA_MAX).map(e => e.row);
  const historyRows = events.filter(e => !e.active).slice(0, FIGHT_AREA_HISTORY_MAX).map(e => e.row);
  return activeRows.concat(historyRows);
}

const EVENT_TYPE_OCCUPY_CITY = 2;
const EVENT_TYPE_OTHERS = 3;
const SUB_OCCUPY_NORMAL = 4;
const SUB_OCCUPY_JUN_FU = 5;
const SUB_OCCUPY_ZHOU_FU = 6;
const SUB_CREATE_NATION = 7;
const SUB_DISSOLVE_NATION = 8;
const SUB_UNION_AFFILIATE = 9;
const CITY_EVENT_MAX = 100;
const OTHER_EVENT_MAX = 60;

function otherEventRow(id, subtype, wid, begin, end, special) {
  return [id, EVENT_TYPE_OTHERS, subtype, Number(wid) || 0, begin, end,
    JSON.stringify(special || {}), 0, 0, 0, 0, '{}', '', 0, 0];
}

function occupySubtype(city) {
  const desc = String((city && city.description) || '');
  if (desc.includes('州府') || desc.includes('国都')) return SUB_OCCUPY_ZHOU_FU;
  if (desc.includes('郡城') || desc.includes('郡治')) return SUB_OCCUPY_JUN_FU;
  return SUB_OCCUPY_NORMAL;
}

/** 第二层：攻占 NPC 城池事件（数据直接来自 npc_sieges 的 capturedAt 快照）。 */
function cityOccupationEvents(serverId, now, world) {
  let states = [];
  try { states = require('./npc-siege').touched(serverId) || []; } catch (_) {}
  const unionStore = (() => { try { return require('./union'); } catch (_) { return null; } })();
  const rows = [];
  for (const st of states) {
    if (!st || Number(st.serverId) !== Number(serverId) || !st.capturedAt) continue;
    const t = Number(st.capturedAt) || 0;
    if (!t || t > now + 60 || t < now - FIGHT_AREA_HISTORY_WINDOW) continue;
    // 只取同盟占领的 NPC 城池（个人占领的码头/军营/营垒不进入攻占城池事件）
    if (Number(st.ownerUid) || !Number(st.unionId)) continue;
    const city = world.npcCityAt(st.wid);
    if (!city || Number(city.city_type) !== 8 || city.wildFort) continue;
    const cname = String(city.name || '').trim();
    if (!cname || cname === '沃土' || cname === '攻城营垒') continue;
    const unionId = Number(st.unionId) || 0;
    let union = null;
    try { union = unionStore && unionStore.getUnion(unionId); } catch (_) {}
    let capturer = null;
    try { capturer = world.getCharacter(st.capturedBy, serverId); } catch (_) {}
    const first = st.firstOccupy && typeof st.firstOccupy === 'object' ? 1 : 0;
    const special = {
      fight_type: unionId ? 0 : 5,
      union_id: unionId, union_name: String((union && union.name) || ''),
      force: 0, clan_id: 0, clan_name: '',
      user_id: Number(st.capturedBy) || 0, user_name: String((capturer && capturer.name) || ''),
      occupy_record: [0, 0, first], first_occupy: first,
      kill_rank: String((st.firstOccupy && st.firstOccupy.kill_rank) || ''),
      duribility_rank: String((st.firstOccupy && st.firstOccupy.duribility_rank) || ''),
    };
    const begin = t;
    rows.push({
      t, row: [2000000000 + Number(st.wid), EVENT_TYPE_OCCUPY_CITY, occupySubtype(city),
        Number(st.wid), begin, begin + FIGHT_AREA_FIGHT_TIME, JSON.stringify(special),
        0, 0, 0, 0, '{}', '', 0, 0],
    });
  }
  rows.sort((a, b) => b.t - a.t);
  return rows.slice(0, CITY_EVENT_MAX).map(x => x.row);
}

/** 第二层：立国 / 国家解体 / 全盟沦陷。立国当前态 + 历史记录合并去重。 */
function nationUnionEvents(serverId, now, world) {
  const rows = [];
  const seen = new Set();
  let unionStore = null;
  try { unionStore = require('./union'); } catch (_) {}
  let allChars = null;
  const leaderNameOf = (uid) => {
    if (!Number(uid)) return '';
    try {
      let c = world.getCharacter(uid, serverId);
      if (!c && typeof world.allChars === 'function') {
        if (!allChars) allChars = Object.values(world.allChars());
        c = allChars.find(x => Number(x.userid) === Number(uid));
      }
      return String((c && c.name) || '');
    } catch (_) { return ''; }
  };
  const addNationCreated = (ev) => {
    const unionId = Number(ev.unionId) || 0, begin = Number(ev.time) || 0;
    if (!unionId || !begin) return;
    const key = `create:${unionId}:${begin}`;
    if (seen.has(key)) return;
    seen.add(key);
    let union = null;
    try { union = unionStore && unionStore.getUnion(unionId); } catch (_) {}
    const special = {
      union_id: unionId, union_name: String(ev.unionName || (union && union.name) || ''),
      force: 0, title: Number(ev.title) || 1, color: Number(ev.color) || 1,
      wid: Number(ev.capitalWid) || 0,
      nation_leader_username: String(ev.leaderName || leaderNameOf(ev.leaderUid)),
      nation_leader_role_id: Number(ev.leaderUid) || 0,
      occupy_record: [0, 0, 0],
    };
    const end = Number(ev.end_time) || 0;
    const id = 2100000000 + (unionId % 100000) * 1000 + (begin % 1000);
    rows.push({ t: end || now, row: otherEventRow(id, SUB_CREATE_NATION, special.wid, begin, end, special) });
  };
  const addNationDissolved = (ev) => {
    const unionId = Number(ev.unionId) || 0, begin = Number(ev.time) || 0;
    if (!unionId || !begin || begin < now - FIGHT_AREA_HISTORY_WINDOW) return;
    const key = `dissolve:${unionId}:${begin}`;
    if (seen.has(key)) return;
    seen.add(key);
    const reasonCode = ev.reason === 'union_dissolved' ? 0 : ev.reason === 'leader_disband' ? 1 : 2;
    const special = {
      union_id: unionId, union_name: String(ev.unionName || ''),
      force: 0, title: Number(ev.title) || 1, color: Number(ev.color) || 1,
      wid: Number(ev.capitalWid) || 0,
      nation_leader_username: String(ev.leaderName || leaderNameOf(ev.leaderUid)),
      nation_leader_role_id: Number(ev.leaderUid) || 0,
      disintegrate_reason: reasonCode,
    };
    const id = 2300000000 + (unionId % 100000) * 1000 + (begin % 1000);
    rows.push({ t: begin, row: otherEventRow(id, SUB_DISSOLVE_NATION, special.wid, begin,
      begin + FIGHT_AREA_FIGHT_TIME, special) });
  };
  const addUnionFallen = (ev) => {
    const unionId = Number(ev.unionId) || 0, begin = Number(ev.time) || 0;
    if (!unionId || !begin || begin < now - FIGHT_AREA_HISTORY_WINDOW) return;
    const key = `fallen:${unionId}:${begin}`;
    if (seen.has(key)) return;
    seen.add(key);
    const special = {
      union_id: unionId, union_name: String(ev.unionName || ''),
      force: 0, title: 0, color: 0, wid: Number(ev.wid) || 0,
      joined_union_id: Number(ev.joinedUnionId) || 0,
      final_attack_user_name: String(ev.attackerName || ''),
      final_attack_user_role_id: Number(ev.attackerUid) || 0,
    };
    const id = 2400000000 + (unionId % 100000) * 1000 + (begin % 1000);
    rows.push({ t: begin, row: otherEventRow(id, SUB_UNION_AFFILIATE, special.wid, begin,
      begin + FIGHT_AREA_FIGHT_TIME, special) });
  };

  // 当前仍在立国状态的国家（含刚建立未写入历史的旧数据）
  let nations = [];
  try { nations = require('./nation').publicNations(serverId) || []; } catch (_) {}
  for (const n of nations) {
    const begin = Number(n.establishAt) || Number(n.readyAt) || Number(n.startedAt) || 0;
    if (begin && begin >= now - FIGHT_AREA_HISTORY_WINDOW) {
      addNationCreated({
        unionId: n.unionId, unionName: '', title: n.title, color: n.color,
        capitalWid: n.capitalWid, leaderUid: n.establishLeaderUid || 0, time: begin,
      });
    }
  }
  let history = [];
  try { history = require('./map-event-history').list(serverId, now - FIGHT_AREA_HISTORY_WINDOW); } catch (_) {}
  for (const ev of history) {
    if (ev.kind === 'nation_created') addNationCreated(ev);
    else if (ev.kind === 'nation_dissolved') addNationDissolved(ev);
    else if (ev.kind === 'union_fallen') addUnionFallen(ev);
  }
  rows.sort((a, b) => b.t - a.t);
  return rows.slice(0, OTHER_EVENT_MAX).map(x => x.row);
}

function worldEvents(char, serverId) {
  const world = require('./world');
  const now = Math.floor(Date.now() / 1000);
  const feed = typeof world.mapBattleFeed === 'function'
    ? world.mapBattleFeed(serverId, now, FIGHT_AREA_HISTORY_WINDOW)
    : world.recentMapBattles(serverId, now);
  const battleRows = battleEvents(feed, serverId, now,
    (uid, sid) => world.getCharacter(uid, sid), char && char.userid);
  const rows = battleRows.concat(cityOccupationEvents(serverId, now, world),
    nationUnionEvents(serverId, now, world));
  // 第三层：3807 事件行第 9/10 项带评论数与评论获赞数。
  let comments = null;
  try { comments = require("./map-event-comments"); } catch (_) { comments = null; }
  if (!comments) return rows;
  return rows.map(row => {
    const st = comments.stats(serverId, row[0]);
    if (!st.commentCount && !st.zanCount) return row;
    const out = row.slice();
    out[9] = st.commentCount;
    out[10] = st.zanCount;
    return out;
  });
}

module.exports = { list, rowsOf, viewOf, worldEvents, battleEvents, cityOccupationEvents, nationUnionEvents, occupySubtype, claim, finishUpdate, TEMPLATES };
