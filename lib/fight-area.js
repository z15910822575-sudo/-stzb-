'use strict';

/**
 * 战役区域表（Tb_fight_area）与战场叫阵所需数据。
 * 客户端主界面「叫阵」按钮是否显示，取决于屏幕中心所在 10×10 区块是否命中
 * Tb_fight_area.belong_block_ids（BattleFieldBarrageData.getScreenBattleFieldID）。
 * 数据直接复用 3807 战役事件，只保留仍在进行中的战役（event end_time == 0）。
 */

const FIGHT_AREA_HISTORY_WINDOW = 7 * 86400;

function rawBattleRows(serverId, now) {
  if (now === undefined) now = Math.floor(Date.now() / 1000);
  const world = require('./world');
  const mapEvents = require('./map-events');
  const feed = typeof world.mapBattleFeed === 'function'
    ? world.mapBattleFeed(serverId, now, FIGHT_AREA_HISTORY_WINDOW)
    : world.recentMapBattles(serverId, now);
  return mapEvents.battleEvents(feed, serverId, now,
    (uid, sid) => world.getCharacter(uid, sid), 0) || [];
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

/** 参战同盟条目：[union_id, union_name, force, is_clan, groups_and_strategies] */
function unionItemsOf(special) {
  const items = [];
  const seen = new Set();
  const flat = Array.isArray(special && special.partake_union) ? special.partake_union : [];
  for (let i = 0; i + 1 < flat.length; i += 6) {
    const id = Number(flat[i]) || 0;
    if (id <= 0 || seen.has(id)) continue;
    seen.add(id);
    items.push([id, String(flat[i + 1] || ''), Number(flat[i + 2]) || 0, 0, []]);
  }
  const primary = Number(special && special.union_id) || 0;
  if (primary > 0 && !seen.has(primary)) {
    items.push([primary, String(special.union_name || ''), 0, 0, []]);
  }
  return items;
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

function rows(serverId, now) {
  const seen = new Set();
  const out = [];
  for (const ev of activeEvents(serverId, now)) {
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
      if (!uid || seen.has(uid)) continue;
      seen.add(uid);
      flat.push(it[0], it[1], it[2], it[3], it[4]);
    }
  }
  return id ? [id, flat] : [0, flat, [], {}];
}

module.exports = { rows, unionReply, activeEvents, eventByBlock };
