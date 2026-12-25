'use strict';
/**
 * 敌军来袭预警（Tb_army_alert）。
 *
 * 客户端左侧部队列表的红色敌军项来自 AllTableData.army_alert：
 * ArmyListUI / ArmyListPopup 按 to_wid、begin_time、end_time、force、union_id、
 * union_relationship 渲染红色条目和到达倒计时。官方这张表是服务端按被攻击玩家
 * 动态下发的，不落盘。
 *
 * 这里直接从两类当前状态派生：
 *   1) 同服玩家正在进行的出征行军（marchType=1），目标格归属该玩家；
 *   2) 太师（董卓）正在途中的进攻任务（player_city / player_district /
 *      player_fort / player_land），目标格归属该玩家。
 * 目标格归属通过土地 owner、玩家主城/分城/城区、要塞归属统一解析。
 * 行主键 id 与 armyid 使用按「攻方用户 * 100000 + 行军/槽位」派生的唯一编号，
 * 避免不同玩家的 armyId 撞号，同时登录表与 90005 增量共用同一编号便于增删。
 */

// 与 data/table_schema_99991.txt 的 Tb_army_alert 列顺序严格一致。
const COLUMNS = [
  'id', 'armyid', 'userid_alert', 'base_heroid', 'user_name', 'union_name',
  'union_id', 'union_relationship', 'state', 'from_wid', 'to_wid',
  'water_battle_path', 'water_battle_path_time', 'begin_time', 'end_time',
  'army_group_id', 'force', 'user_id',
];

const FORCE_DONG_ZHUO = 2; // common_data.UserForceType.DONG_ZHUO
const ARMY_STATE_IN_EXPEDITION = 1;
const UNION_RELATIONSHIP_ENEMY = 2;

function ownerOfWid(wid, sid) {
  const w = Number(wid) || 0;
  if (!w) return 0;
  try {
    const land = require('./world').getLand(w, sid);
    if (land && Number(land.owner) > 0) return Number(land.owner);
  } catch (_) { /* 继续检查城池/要塞归属 */ }
  try {
    const siege = require('./city-siege');
    const site = siege.at(w, sid);
    if (site) {
      const view = siege.view(site, w);
      if (view && Number(view.ownerUid) > 0) return Number(view.ownerUid);
    }
  } catch (_) { /* 继续检查要塞归属 */ }
  try {
    const fort = require('./fort').at(w, sid);
    if (fort && fort.char) return Number(fort.char.userid) || 0;
  } catch (_) { /* 无归属 */ }
  return 0;
}

function unionOf(c) {
  try {
    return require('./union').unionOfChar(c) || null;
  } catch (_) {
    return null;
  }
}

function baseHeroIdOf(c, armyId) {
  const a = (c.armies || []).find((x) => Number(x.armyId) === Number(armyId));
  if (!a) return 0;
  const uid = Number(a.base) || Number(a.middle) || Number(a.front) || 0;
  if (!uid) return 0;
  const h = (c.heroes || []).find((x) => Number(x.id) === uid);
  return h ? Number(h.heroId || h.id) || 0 : 0;
}

function makeRow(receiverUid, t) {
  const armyid = Number(t.armyid) || 0;
  const values = {
    id: armyid,
    armyid,
    userid_alert: Number(receiverUid) || 0,
    base_heroid: Number(t.baseHero) || 0,
    user_name: String(t.attackerName || ''),
    union_name: String(t.unionName || ''),
    union_id: Number(t.unionId) || 0,
    union_relationship: UNION_RELATIONSHIP_ENEMY,
    state: ARMY_STATE_IN_EXPEDITION,
    from_wid: Number(t.fromWid) || 0,
    to_wid: Number(t.toWid) || 0,
    water_battle_path: '',
    water_battle_path_time: 0,
    begin_time: Number(t.beginTime) || 0,
    end_time: Number(t.endTime) || 0,
    army_group_id: 0,
    force: Number(t.force) || 0,
    user_id: Number(t.attackerUid) || 0,
  };
  return COLUMNS.map((k) => (values[k] === undefined ? null : values[k]));
}

function visibleToDefender(defender, attacker, march, now) {
  if (!defender) return false;
  try {
    // 与地图敌军模型一致：出发地/目的地视野 + 10 分钟（含烽火台加成）预警窗口。
    return require('./vision').seesMarch(defender, attacker, march, now);
  } catch (_) {
    return true; // 视野模块异常时不误杀预警
  }
}

function alertArmyId(attackerUid, seq) {
  // 太师营地 uid 约 19 亿，乘 10 万仍在 Number 安全整数范围内（约 1.9e14）。
  // 玩家行军取 march.id（单角色严格递增），太师取槽位 i+1，均能稳定标识本次行军。
  return Number(attackerUid) * 100000 + Math.max(1, Number(seq) || 1);
}

function buildThreats(sid, now) {
  const chars = require('./world').listCharacters(sid);
  const charByUid = new Map();
  for (const c of chars) {
    const uid = Number(c && c.userid) || 0;
    if (uid) charByUid.set(uid, c);
  }
  const ownerCache = new Map();
  const ownerOf = (wid) => {
    const w = Number(wid) || 0;
    if (!w) return 0;
    if (!ownerCache.has(w)) ownerCache.set(w, ownerOfWid(w, sid));
    return ownerCache.get(w);
  };
  const threats = [];
  const seen = new Set();
  const add = (owner, t) => {
    const o = Number(owner) || 0;
    if (!o || o >= 1900000000) return; // 太师/系统势力不是玩家接收方
    const armyid = Number(t.armyid) || 0;
    if (!armyid) return;
    const key = o + ':' + armyid;
    if (seen.has(key)) return;
    seen.add(key);
    threats.push({ owner: o, ...t });
  };

  // 1) 玩家出征军：marchType=1（外派行军），排除练兵/开发、调动。
  for (const c of chars) {
    const attackerUid = Number(c.userid) || 0;
    if (!attackerUid) continue;
    const attackerUnion = unionOf(c);
    for (const m of c.marches || []) {
      if (Number(m.marchType) !== 1) continue;
      if (m.develop || m.transfer) continue;
      const toWid = Number(m.targetWid) || 0;
      const endTime = Number(m.endTime) || 0;
      const beginTime = Number(m.beginTime) || 0;
      if (!toWid || !endTime || endTime <= now) continue;
      const owner = ownerOf(toWid);
      if (!owner || owner === attackerUid) continue;
      const defender = charByUid.get(owner);
      if (!defender) continue;
      const defenderUnion = unionOf(defender);
      if (attackerUnion && defenderUnion &&
          Number(attackerUnion.id) > 0 && Number(attackerUnion.id) === Number(defenderUnion.id)) continue;
      if (!visibleToDefender(defender, c, m, now)) continue;
      add(owner, {
        armyid: alertArmyId(attackerUid, Number(m.id) || Number(m.armyId) || 1),
        attackerUid,
        attackerName: c.name || '',
        unionId: attackerUnion ? Number(attackerUnion.id) || 0 : 0,
        unionName: attackerUnion ? String(attackerUnion.name || '') : '',
        baseHero: baseHeroIdOf(c, m.armyId),
        force: 0,
        fromWid: Number(m.lastWid) || 0,
        toWid,
        beginTime,
        endTime,
      });
    }
  }

  // 2) 太师行进中的进攻：仅 phase=out（已出发、未到达）生成红色预警。
  try {
    const camp = require('./taishi-camp');
    if (camp.enabled(sid)) {
      const single = require('./taishi-runtime');
      const multi = require('./taishi-multi-runtime');
      const CAMP = camp.CAMP;
      const addTaishi = (home, i, p) => {
        if (!p || p.phase !== 'out') return;
        const toWid = Number(p.wid) || 0;
        const endTime = Number(p.arrive) || 0;
        const beginTime = Number(p.depart) || 0;
        if (!toWid || !endTime || endTime <= now) return;
        const owner = ownerOf(toWid);
        const defender = charByUid.get(owner);
        if (!defender) return;
        const pseudo = { userid: Number(home.uid) || 0, serverId: Number(sid) || 0, name: home.name || '董卓军' };
        const fakeMarch = { lastWid: Number(home.wid) || 0, targetWid: toWid, beginTime, endTime, marchType: 1 };
        if (!visibleToDefender(defender, pseudo, fakeMarch, now)) return;
        const unionId = Number(home.unionId) || 0;
        let unionName = '';
        try { unionName = camp.unionName(camp.nativeUnion(home)) || ''; } catch (_) { /* 忽略 */ }
        add(owner, {
          armyid: alertArmyId(Number(home.uid) || 0, Number(i) + 1),
          attackerUid: Number(home.uid) || 0,
          attackerName: home.name || '董卓军',
          unionId,
          unionName,
          baseHero: 0,
          force: FORCE_DONG_ZHUO,
          fromWid: Number(home.wid) || 0,
          toWid,
          beginTime,
          endTime,
        });
      };
      if (camp.active(sid, CAMP)) {
        for (const p of single.positions(now, sid)) addTaishi(CAMP, p.i, p);
      }
      for (const p of multi.visible(now, null, sid)) {
        if (!p || !p.base || !camp.active(sid, p.base)) continue;
        addTaishi(p.base, p.i, p);
      }
    }
  } catch (e) {
    // 太师运行时不可用时，至少保留玩家行军预警。
    try { require('./logger').system('敌军预警读取太师队列失败：' + e.message, { level: 'warn' }); } catch (_) {}
  }
  return threats;
}

/** 某区服当前所有被攻击玩家的预警行：Map<userid, row[]>。 */
// 按秒缓存计算结果：登录 rowsFor 与每秒 syncArmyAlerts 并发调用时，同区服同秒只全量计算一次行军/太师威胁。
let _rowsCacheSecKey = '', _rowsCache = new Map();
function rowsByOwner(serverId, now = Math.floor(Date.now() / 1000)) {
  const sid = Number(serverId) || 1, sec = Number(now) || Math.floor(Date.now() / 1000);
  const cacheKey = sec + '';
  if (_rowsCacheSecKey !== cacheKey) { _rowsCacheSecKey = cacheKey; _rowsCache = new Map(); }
  if (_rowsCache.has(sid)) return _rowsCache.get(sid);
  const byOwner = buildRowsByOwner(sid, sec);
  _rowsCache.set(sid, byOwner);
  return byOwner;
}
function buildRowsByOwner(sid, now) {
  const byOwner = new Map();
  for (const t of buildThreats(sid, now)) {
    let rows = byOwner.get(t.owner);
    if (!rows) byOwner.set(t.owner, rows = []);
    rows.push(makeRow(t.owner, t));
  }
  for (const rows of byOwner.values()) rows.sort((a, b) => Number(a[0]) - Number(b[0]));
  return byOwner;
}

/** 登录表 Tb_army_alert 用：当前角色作为被攻击方的全部预警行。 */
function rowsFor(char, serverId, now = Math.floor(Date.now() / 1000)) {
  if (!char) return [];
  const uid = Number(char.userid) || 0;
  if (!uid) return [];
  return rowsByOwner(Number(serverId) || Number(char.serverId) || 1, now).get(uid) || [];
}

module.exports = { COLUMNS, rowsByOwner, rowsFor, ownerOfWid };
