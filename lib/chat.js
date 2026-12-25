'use strict';

/**
 * 聊天系统（官方 S1 口径）
 * 频道（客户端真实值，2026-12-20 抓包校准）：
 *   0 世界 / 1 本州 / 3 同盟 / 24 本县 / 37 联系人私聊 / 38 好友私聊 / >=100 自定义频道（团频）
 * 规则：世界每日 10 条免费，超出每条 5 玉符；单条 ≤90 字；
 *      本州仅同州可见，本县仅同县可见，同盟仅同盟可见，自定义频道仅成员可见。
 */
const fs = require('fs');
const path = require('path');
const world = require('./world');
const { avatar } = require('./avatar');
const unions = require('./union');

const FILE = path.join(__dirname, '..', 'data', 'chat_messages.json');
const REPORT_FILE = path.join(__dirname, '..', 'data', 'chat_reports.json');
const LIMIT = 200;
const MAX_TEXT = 90;
const PRIVATE_MAX = 200;
const WORLD_FREE_PER_DAY = 10;
const WORLD_COST_YUFU = 5;
const CUSTOM_MIN = 100;

const CH = { WORLD: 0, STATE: 1, UNION: 3, COUNTY: 24, PRIVATE: 37 };

let state;

function blank() {
  return {
    v: 3,
    lastId: 0,
    customSeq: 0,
    messages: [],
    customs: {},
    private: [],
    privateSeq: 0,
  };
}

function load() {
  if (state) return state;
  try {
    const cached = require('./db-state').get(FILE);
    const data = cached !== undefined ? cached : JSON.parse(fs.readFileSync(FILE, 'utf8'));
    state = Object.assign(blank(), data);
    if (!Array.isArray(state.messages)) state.messages = [];
    if (!Array.isArray(state.private)) state.private = [];
    if (!state.customs || typeof state.customs !== 'object') state.customs = {};
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
    state = blank();
  }
  return state;
}

function save() {
  const data = load();
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(data), 'utf8');
  fs.renameSync(FILE + '.tmp', FILE);
  require('./db-state').set(FILE, data);
}

function now() { return Math.floor(Date.now() / 1000); }
function dayKey() {
  const d = new Date(Date.now() + 8 * 3600 * 1000);
  return d.toISOString().slice(0, 10);
}
function num(v, d = 0) { return Number.isFinite(Number(v)) ? Number(v) : d; }

function identity(uid, sid) {
  if (!uid || !sid) return null;
  const char = world.getCharacter(uid, sid);
  if (!char) return null;
  const union = unions.unionOfChar(char);
  return { char, union, uid: Number(uid), sid: Number(sid), name: String(char.name || ''),
    countyId: countyOf(char) };
}

/** 本县：优先按郡县矩形；老地图没有县数据时按 20×20 地块做稳定分区。 */
function countyOf(char) {
  const wid = Number(char.cityWid) || 0;
  const x = Math.floor(wid / 10000);
  const y = wid % 10000;
  try {
    const j = world.junxianAt(x, y);
    if (j && Number(j.junxian_id)) return Number(j.junxian_id);
  } catch (_) { /* 地图数据缺失时走兜底 */ }
  return (Number(char.regionId) || 0) * 10000 + Math.floor(x / 20) * 100 + Math.floor(y / 20);
}

function customOf(id) {
  const c = load().customs[String(id)];
  return c && Number(c.id) === Number(id) ? c : null;
}

function isCustomMember(channel, who) {
  const c = customOf(channel);
  return !!c && !!who && Number(c.sid) === who.sid && (c.members || []).map(Number).includes(who.uid);
}

function visible(m, who) {
  if (!who || Number(m.sid) !== who.sid) return false;
  const black = (who.char.chatBlacklist || []).map(Number);
  if (black.includes(Number(m.uid))) return false;
  const ch = Number(m.channel);
  if (ch === CH.WORLD) return true;
  if (ch === CH.STATE) return Number(m.regionId) === Number(who.char.regionId);
  if (ch === CH.COUNTY) return Number(m.countyId) > 0 && Number(m.countyId) === Number(who.countyId);
  if (ch === CH.UNION) return !!who.union && Number(m.unionId) === Number(who.union.id);
  if (ch >= CUSTOM_MIN) return isCustomMember(ch, who);
  return false;
}

function chatPacket(channel, subtype, uid, name, content, region, unionName, unionId, param, cityWid, headIcon, headFrame = '0,0') {
  const packet = [channel, subtype, uid, name, content, now(),
    region, unionName, unionId, param, 0, 1, 0, 0, '', 0, 0, '', 0, '', '', 0, 0,
    '', 0, 0, 0, 0, '', 0, '', 0, 0, 0, 0, '', '', '', 0, '', '', 0, 0, 0, '', 0];
  // The wire packet prepends the message ID. Native indices 19, 20 and 21
  // contain the portrait, frame string and role ID respectively.
  packet[18] = Number(headIcon) || 301;
  packet[19] = headFrame;
  packet[20] = String(uid);
  packet[39] = name;
  packet[40] = Number(cityWid) || 0;
  return packet;
}

function appendMessage(message) {
  const data = load();
  data.lastId = Math.max(Date.now() * 10, data.lastId + 1);
  message.id = data.lastId;
  message.v2 = 1;
  data.messages.unshift(message);
  let count = 0;
  data.messages = data.messages.filter((m) => {
    const same = Number(m.sid) === Number(message.sid) && Number(m.channel) === Number(message.channel) &&
      Number(m.unionId || 0) === Number(message.unionId || 0) &&
      Number(m.regionId || 0) === Number(message.regionId || 0) &&
      Number(m.countyId || 0) === Number(message.countyId || 0);
    if (!same) return true;
    return ++count <= LIMIT;
  });
  save();
  return { ok: true, message, payload: [message.id, ...message.packet] };
}

function validScenicId(v) {
  const id = Number(v) || 0;
  return (id >= 1 && id <= 66) || id === 1084;
}

function currentChatPacket(message) {
  const packet = Array.isArray(message.packet) ? message.packet.slice() : [];
  // Older scenic announcements stored only scenic_id. The client also reads wid.
  if (Number(packet[1]) === 29) {
    const param = Array.isArray(packet[9]) ? packet[9] : [];
    if (!validScenicId(param[0])) {
      // 太师军营/要塞（type 9/10）曾误走名胜古迹 subtype 29，scenic_id=0 时客户端
      // ChatCellItemScenicInfo 的图标资源查不到，loadTexture(None) 反复抛异常；降级普通系统公告。
      let card = null;
      try { card = JSON.parse(packet[4]); } catch (_) {}
      packet[1] = 0;
      packet[4] = Array.isArray(card) && card.length >= 5
        ? `${card[1]}占领了${card[4]}(${card[2]},${card[3]})` : String(packet[4] || '');
      packet[9] = [null, []];
    } else if (param.length === 1) {
      const wid = Number(packet[40]) || Number(message.cityWid) || 0;
      packet[9] = [param[0], wid];
    }
  }
  if (!Number(message.uid) || !packet.length) return packet;
  const char = world.getCharacter(Number(message.uid), Number(message.sid));
  if (char) {
    const { icon, frame } = avatar(char);
    packet[18] = icon;
    packet[19] = frame;
    packet[20] = String(message.uid);
  }
  return packet;
}

function history(uid, sid) {
  const who = identity(uid, sid);
  // 711 按客户端固定频道槽位返回（18 组，0 基）：
  // 0 世界、1 同盟、2 本州、11 本县；其它槽位客户端按各自活动频道读取。
  const rows = Array.from({ length: 18 }, () => []);
  if (!who) return rows;
  const slot = (ch) => ch === CH.WORLD ? 0 : ch === CH.UNION ? 1 : ch === CH.STATE ? 2 : ch === CH.COUNTY ? 11 : -1;
  for (const m of load().messages) {
    const index = slot(Number(m.channel));
    if (index >= 0 && visible(m, who) && rows[index].length < LIMIT)
      rows[index].push([m.id, currentChatPacket(m)]);
  }
  for (const row of rows) row.reverse();
  return rows;
}

function validateText(content) {
  const text = String(content == null ? '' : content).replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
  if (!text) return { ok: false, error: 'empty' };
  if (Array.from(text).length > MAX_TEXT) return { ok: false, error: 'too_long' };
  return { ok: true, text };
}

function worldDaily(who) {
  const char = who.char;
  const day = dayKey();
  if (!char.chatWorld || char.chatWorld.date !== day) char.chatWorld = { date: day, count: 0 };
  return char.chatWorld;
}

// 玩家可主动分享到聊天频道的结构化卡片（武将 33/战报 11,102 另有专门校验）。
// 其余类型由客户端按对应 subtype 解析 param，服务端透传并做体积/空值校验。
const SHARE_SUBTYPES = new Set([
  13, 16, 23, 27, 49, 60, 62, 63, 73, 81, 110, 112,
  140, 141, 202, 204, 205, 213,
]);
const SHARE_LABELS = {
  13: '阵容分享', 16: '分享', 23: '兵种分享', 27: '宝物分享', 49: '组队分享',
  60: '部队收藏分享', 62: '招募邀请', 63: '招募结果', 73: '武将分析',
  81: '部队咨询', 110: '战法分享', 112: '部队咨询分享',
  140: '招募分享', 141: '招募分享', 202: '城池阵容分享',
  204: '喇叭分享', 205: '赛季招募分享', 213: '招募分享',
};
const SHARE_MAX_PARAM = 24000;

function shareParam(input) {
  if (input === undefined || input === null) return null;
  let raw;
  try { raw = JSON.stringify(input); } catch (_) { return null; }
  if (typeof raw !== 'string' || raw.length < 2 || raw.length > SHARE_MAX_PARAM) return null;
  try { return JSON.parse(raw); } catch (_) { return null; }
}

function shareContent(content, subtype) {
  const text = String(content == null ? '' : content)
    .replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim();
  return Array.from(text).slice(0, MAX_TEXT).join('') || SHARE_LABELS[subtype] || '分享';
}

function add(uid, sid, request) {
  const who = identity(uid, sid);
  if (!who || !Array.isArray(request)) return { ok: false, error: 'bad_request' };
  let channel = num(request[0], -1);
  const subtype = num(request[1], -1);
  const customHint = num(request[5], 0);
  if (channel < CUSTOM_MIN && customHint >= CUSTOM_MIN) channel = customHint;
  if (channel === CH.UNION && !who.union) return { ok: false, error: 'union_required' };
  if (channel >= CUSTOM_MIN && !isCustomMember(channel, who)) return { ok: false, error: 'not_member' };
  if (![CH.WORLD, CH.STATE, CH.UNION, CH.COUNTY].includes(channel) && channel < CUSTOM_MIN) return { ok: false, error: 'bad_channel' };

  let content = typeof request[2] === 'string' ? request[2] : '';
  let param;
  if (subtype === 0) {
    const v = validateText(content);
    if (!v.ok) return v;
    content = v.text;
    param = [null, []];
  } else if (subtype === 33) {
    param = heroParam(request[3], who.char);
    content = '武将分享';
  } else if (subtype === 11 || subtype === 102) {
    param = battleParam(request[3], subtype, who);
    content = String(content || '').slice(0, MAX_TEXT);
  } else if (SHARE_SUBTYPES.has(subtype)) {
    param = shareParam(request[3]);
    content = shareContent(content, subtype);
  } else {
    return { ok: false, error: 'bad_subtype' };
  }
  if (!param) return { ok: false, error: 'bad_param' };

  // 世界频道：每日 10 条免费，超出每条 5 玉符（官方口径）。
  if (channel === CH.WORLD && subtype === 0) {
    const daily = worldDaily(who);
    // 官方：普通玩家每日 10 条免费，同盟管理（盟主/副盟）有更多额度。
    const freeLimit = canManageUnion(who.union, who.uid) ? 20 : WORLD_FREE_PER_DAY;
    if (daily.count >= freeLimit) {
      const res = world.ensureRes(who.char);
      const yufu = Number(res.yufu) || 0;
      if (yufu < WORLD_COST_YUFU) return { ok: false, error: 'yufu_not_enough', need: WORLD_COST_YUFU, yufu };
      res.yufu = yufu - WORLD_COST_YUFU;
      world.saveChars(who.char);
    }
    daily.count += 1;
    who.char.chatWorld = daily;
    world.saveChars(who.char);
  }

  const unionId = channel === CH.UNION ? Number(who.union.id) : 0;
  const regionId = (channel === CH.STATE || channel === CH.COUNTY) ? Number(who.char.regionId) || 0 : 0;
  const countyId = channel === CH.COUNTY ? Number(who.countyId) || 0 : 0;
  const { icon: head, frame } = avatar(who.char);
  const packet = chatPacket(channel, subtype, who.uid, who.name, content,
    Number(who.char.regionId) || 0, channel === CH.UNION ? String(who.union.name || '') : String(who.union?.name || ''),
    unionId, param, who.char.cityWid, head, frame);
  return appendMessage({
    sid: who.sid, channel, unionId, regionId, countyId, packet,
    uid: who.uid, name: who.name, subtype, content,
  });
}

function heroParam(input, char) {
  if (!Array.isArray(input) || input.length < 7 || !Array.isArray(input[0]) ||
      input[0].length < 35 || JSON.stringify(input).length > 16000) return null;
  const row = input[0];
  const matches = (char.heroes || []).filter(h => Number(h.heroId) === Number(row[1]) && Number(h.level) === Number(row[2]));
  if (!matches.length) return null;
  const h = matches.find(x => Number(x.id) === Number(row[33])) || matches[0];
  const cfg = require('../data/hero_cfg.json')[String(h.heroId)] || {};
  const out = JSON.parse(JSON.stringify(input));
  const card = out[0];
  card[1] = Number(h.heroId);
  card[2] = Number(h.level) || 1;
  for (let i = 0; i < 5; i++) card[3 + i] = world.heroStatAdd(h, i);
  card[8] = (h.skills || []).map(s => `${s.id},${s.level};`).join('');
  // 客户端 HeroShareData.fillShareHeroData 的字段顺序（0 基）：
  // 0 heroid_u, 1 heroid, 2 level, 3~7 属性加成, 8 skill, 9 gearid_u,
  // 10 awake_state, 11 advance_num, 12 hero_type, 13 hero_type_ext,
  // 14 hero_type_availible, 15 hero_type_feature, 16 hero_type_advance, 17 hero_features
  card[10] = Number(h.awakeState) || 0;
  card[11] = Number(h.advanceNum) || 0;
  card[12] = Number(h.heroType) || Number(cfg.f6) || 1;
  card[13] = String(h.heroTypeExt || '');
  card[14] = String(h.heroTypeAvailable || '');
  card[15] = String(h.heroTypeFeatures || '');
  card[16] = Number(h.heroTypeAdvance) || 0;
  if (card[17] == null || typeof card[17] === 'number') card[17] = '';
  return out;
}

function ownedBattle(id, who) {
  if (!Number.isSafeInteger(Number(id)) || Number(id) <= 0) return null;
  const b = world.getBattle(Number(id));
  if (!b || Number(b.userid) !== who.uid) return null;
  const sid = Number(b.serverId || b.pvp?.serverId) || 0;
  if (sid && sid !== who.sid) return null;
  if (!sid && world.listCharacters().filter(c => Number(c.userid) === who.uid).length !== 1) return null;
  return b;
}

function battleParam(input, subtype, who) {
  if (!Array.isArray(input) || input.length < 20 || JSON.stringify(input).length > 16000) return null;
  const ids = subtype === 102 ? input[0] : [input[0]];
  if (!Array.isArray(ids) || !ids.length || ids.length > 100 || new Set(ids.map(Number)).size !== ids.length) return null;
  if (!ids.every(id => ownedBattle(id, who))) return null;
  return JSON.parse(JSON.stringify(input));
}

function canViewBattle(uid, sid, battleId) {
  const who = identity(uid, sid);
  if (!who) return false;
  return load().messages.some(m => {
    if (!visible(m, who)) return false;
    const subtype = m.packet[1], param = m.packet[9];
    if (subtype === 11) return Number(param?.[0]) === Number(battleId);
    if (subtype === 102 && Array.isArray(param?.[0])) return param[0].some(id => Number(id) === Number(battleId));
    return false;
  });
}

// 国家事件仅由服务端生成。重复投递时保留原有聊天记录。
function nationEvent(event) {
  if (!event || !event.key || !Number(event.sid) || !['start','success'].includes(event.kind)) return { ok: false };
  if (load().messages.some(m => m.eventKey === event.key)) return { ok: true, duplicate: true };
  // 官方客户端模板：37=【盟主】@leader@将$国家$@union@定都@城@(x,y)，取国号为@title@，N天后将完成立国
  //                39=【盟主】@leader@将$国家$@union@定都@城@(x,y)，成功立国为@title@。称霸天下指日可待
  const x = Number(event.x) || 0, y = Number(event.y) || 0;
  const days = Math.max(1, Number(event.days) || 1);
  const card = event.kind === 'start'
    ? [37, String(event.leaderName || ''), '国家', String(event.unionName || ''), String(event.cityName || ''), x, y, String(event.title || ''), days]
    : [39, String(event.leaderName || ''), '国家', String(event.unionName || ''), String(event.cityName || ''), x, y, String(event.title || '')];
  const content = JSON.stringify(card);
  const packet = chatPacket(CH.WORLD, 9, 0, '系统公告', content, 0, event.unionName, Number(event.unionId), [null, []], 0);
  return appendMessage({ sid: Number(event.sid), channel: CH.WORLD, unionId: 0, regionId: 0,
    eventKey: event.key, packet, uid: 0, name: '系统公告', subtype: 9, content, card });
}

/** 攻城/占领全服播报：官方 subtype=2（同盟占领NPC城池）结构化卡片 + 2200跑马灯。 */
function occupation(city, result, attacker, union, sid) {
  if (!city || city.wildFort || Number(city.city_type) !== 8 || !result?.captured ||
      !attacker || !Number(sid) || !Number(result.revision)) return { ok: false };
  const cname = String(city.name || '').trim();
  if (!cname || cname === '沃土' || cname === '攻城营垒') return { ok: false };
  const eventKey = `occupation:${Number(sid)}:${Number(city.wid)}:${Number(result.revision)}`;
  if (load().messages.some(m => m.eventKey === eventKey)) return { ok: false };
  const wid = Number(city.wid), x = Math.floor(wid / 10000), y = wid % 10000;
  const unionName = String(union?.name || attacker.name || '玩家');
  const unionId = Number(union?.id) || 0;
  // 立国后前缀改显示【国家旗帜图标 + 国号】，未立国仍为【同盟图标 + 同盟名】。
  let badgeType = '同盟', displayName = unionName;
  try {
    const nationSys = require('./nation');
    const nat = nationSys.ofUnion(unionId, Number(sid));
    if (nat) {
      badgeType = '国家';
      displayName = String((nationSys.TITLE_NAMES[Number(nat.title)] || nat.unionName || unionName));
    }
  } catch (_) {}
  let level = 1, contrib = {};
  try {
    level = Number(require('./city-defenders').defender(city).level) || 1;
    const d = require('./npc-siege').display(city, Number(sid));
    contrib = (d && d.state && d.state.contributions) || {};
  } catch (_) {}
  let ranks = { attack: [], siege: [] };
  try { ranks = require('./siege-presentation').rankings(contrib, uid => world.getCharacter(uid, Number(sid))); } catch (_) {}
  const topName = (list) => (list && list.length && list[0][0]) ? String(list[0][0]) : '无';
  const killMaxName = topName(ranks.attack);
  const durabilityMaxName = topName(ranks.siege);
  let regionName = '', regionId = 0;
  try { const rg = world.regionAt(x, y) || {}; regionName = rg.name || ''; regionId = Number(rg.id) || 0; } catch (_) {}
  const desc = String(city.description || '');
  const kind = Number(city.city_type) === 6 ? '关卡'
    : desc.includes('国都') ? '国都'
    : desc.includes('州府') ? '州府'
    : desc.includes('郡城') ? '郡城'
    : '城池';
  const action = result.firstCapture ? '首次占领' : '占领';
  // 官方客户端按首项 help/模板 id 选本地文案模板：
  // 20=首次占领+城池类型变量, 21=占领/首次占领+固定“州府”, 22=动作+城池类型双变量。
  const card = kind === '州府'
    ? [21, '', badgeType, displayName, action, regionName, cname, level, x, y]
    : result.firstCapture
      ? [20, '', badgeType, displayName, regionName, kind, cname, level, x, y]
      : [22, '', badgeType, displayName, action, regionName, kind, cname, level, x, y];
  const content = JSON.stringify(card);
  // 官方 subtype=2 参数字段：npc_wid, union_id, union_name, 灭敌首功, 攻城首功, 是否首占, 囚犯
  const param = [wid, unionId, unionName, killMaxName, durabilityMaxName, result.firstCapture ? 1 : 0, ''];
  const packet = chatPacket(CH.WORLD, 2, 0, '系统公告', content, Number(attacker.regionId) || 0,
    unionName, unionId, param, wid, 0);
  return appendMessage({
    sid: Number(sid), channel: CH.WORLD, unionId: 0, regionId: 0, eventKey, packet,
    uid: 0, name: '系统公告', subtype: 2, content, card, param,
  });
}

/** 名胜古迹占领全服播报：官方 subtype=29（CHANNEL_SUBTYPE_SCENIC_DENGLIN）+ 模板47。
 *  模板47：@%s@^在^(%d,%d)^登临名胜古迹^@%s@；param=[scenic_id,wid]。 */
function scenic(city, result, attacker, union, sid) {
  if (!city || !attacker || !Number(sid) || !result?.captured) return { ok: false };
  const wid = Number(city.wid) || 0, ct = Number(city.city_type);
  if (!wid || ![28, 9, 10].includes(ct)) return { ok: false };
  const eventKey = `scenic:${Number(sid)}:${wid}:${Number(result.revision) || 0}`;
  if (load().messages.some(m => m.eventKey === eventKey)) return { ok: false };
  let map = {};
  try { map = require('../data/scenic_map.json'); } catch (_) {}
  const scenicId = Number((map.byWid && map.byWid[String(wid)]) || (map.byName && map.byName[String(city.name || '').replace(/-营地$/, '')]) || 0);
  if (!validScenicId(scenicId)) return { ok: false };
  const x = Math.floor(wid / 10000), y = wid % 10000;
  const scenicName = String(city.name || '').replace(/-营地$/, '');
  const playerName = String(attacker.name || '玩家');
  const card = [47, playerName, x, y, scenicName];
  const content = JSON.stringify(card);
  const param = [scenicId, wid];
  const packet = chatPacket(CH.WORLD, 29, 0, '系统公告', content, Number(attacker.regionId) || 0,
    String(union?.name || ''), Number(union?.id) || 0, param, wid, 0);
  return appendMessage({
    sid: Number(sid), channel: CH.WORLD, unionId: 0, regionId: 0, eventKey, packet,
    uid: 0, name: '系统公告', subtype: 29, content, card, param,
  });
}

/** 同盟军略发动：官服 subtype 35 世界频道通知（param=[wid, world_city_name]）。 */
function militaryStrategy(record, char, union, sid) {
  const r = record || {};
  const uid = Number(r.user_id || char?.userid) || 0;
  const wid = Number(r.wid) || 0;
  if (!Number(sid) || !wid || !Number(r.id)) return { ok: false };
  const key = 'military:' + Number(sid) + ':' + Number(r.id);
  if (load().messages.some((m) => m.eventKey === key)) return { ok: false };
  const rule = require('./union-military-strategy').rules[Number(r.strategy_id)] || {};
  const unionName = String(r.union_name || union?.name || '');
  const unionId = Number(r.union_id || union?.id) || 0;
  const x = Math.floor(wid / 10000), y = wid % 10000;
  const content = `$同盟$@【${unionName}】@^对^ (${x},${y}) ^发动了军略^@【${rule.name || '军略'}】@`;
  const param = [wid, String(r.world_city_name || '')];
  const packet = chatPacket(CH.WORLD, 35, uid, String(r.user_name || char?.name || ''), content,
    Number(char?.regionId) || 0, unionName, unionId, param, wid, 0);
  return appendMessage({
    sid: Number(sid), channel: CH.WORLD, unionId: 0, regionId: 0, eventKey: key, packet,
    uid, name: String(r.user_name || char?.name || ''), subtype: 35, content, param, cityWid: wid,
  });
}

/** 大型战役全服播报：官服 subtype=14（战役信息横幅卡片，非 2200 跑马灯）。
 *  文案模板 CHAT_SERVER_PUSH_LOG_100/101：#州名#~（x，y）~^发生了大型战役^^，参战方：^#首个参战方#( ^等^) */
function largeBattle(sid, wid, regionName, regionId, names, leadUnionId, eventKey) {
  const sidN = Number(sid) || 0, w = Number(wid) || 0;
  const x = Math.floor(w / 10000), y = w % 10000;
  if (!sidN || !x || !y) return { ok: false };
  const key = eventKey || ('large-battle:' + sidN + ':' + w);
  if (load().messages.some((m) => m.eventKey === key)) return { ok: false };
  const list = Array.isArray(names) ? names.map(n => String(n || '').trim()).filter(Boolean) : [];
  const lead = list[0] || '参战各方';
  const region = String(regionName || '').trim() || '战场';
  const content = `#${region}#~（${x}，${y}）~^发生了大型战役^^，参战方：^#${lead}#${list.length > 1 ? ' ^等^' : ''}`;
  const param = [w];
  const packet = chatPacket(CH.WORLD, 14, 0, '系统公告', content, Number(regionId) || 0,
    lead, Number(leadUnionId) || 0, param, w, 0);
  return appendMessage({
    sid: sidN, channel: CH.WORLD, unionId: 0, regionId: 0, eventKey: key, packet,
    uid: 0, name: '系统公告', subtype: 14, content, param, cityWid: w,
  });
}

/** 事件类系统公告：与「事件」页同步一条世界频道公告（文本去掉高亮标记）。 */
function systemEvent(sid, content, unionName, unionId, cityWid, eventKey) {
  const text = String(content == null ? '' : content).replace(/[@#]/g, '').trim();
  if (!text || !Number(sid)) return { ok: false };
  const key = eventKey || ('worldevent:' + Number(sid) + ':' + text);
  if (load().messages.some((m) => m.eventKey === key)) return { ok: false };
  const packet = chatPacket(CH.WORLD, 0, 0, '系统公告', text, 0,
    String(unionName || ''), Number(unionId) || 0, [null, []], Number(cityWid) || 0, 0);
  return appendMessage({
    sid: Number(sid), channel: CH.WORLD, unionId: 0, regionId: 0, eventKey: key,
    packet, uid: 0, name: '系统公告', subtype: 0, content: text,
  });
}

/* ---------------- 自定义频道（团频） ---------------- */

function customName(v) {
  const name = String(v == null ? '' : v).trim();
  const len = Array.from(name).length;
  if (len < 2 || len > 8) return null;
  return name;
}

function canManageUnion(u, uid) {
  return !!u && (Number(u.leaderUid) === Number(uid) || (Number(u.viceUid) && Number(u.viceUid) === Number(uid)));
}

function customCreate(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !who.union) return { ok: false, error: 'union_required' };
  if (!canManageUnion(who.union, uid)) return { ok: false, error: 'no_permission' };
  const name = customName(Array.isArray(p) ? p[0] : p);
  if (!name) return { ok: false, error: 'bad_name' };
  const members = Array.isArray(p && p[1]) ? p[1].map(Number) : [];
  const unionMembers = unions.membersOf(who.union.id).map(c => Number(c.userid));
  const list = [who.uid, ...members.filter(x => unionMembers.includes(x) && x !== who.uid)];
  const data = load();
  const id = CUSTOM_MIN + (++data.customSeq);
  data.customs[String(id)] = {
    id, sid: who.sid, unionId: Number(who.union.id), name, ownerUid: who.uid,
    members: Array.from(new Set(list)), createdAt: now(),
  };
  save();
  return { ok: true, id, channel: data.customs[String(id)] };
}

function customUpdate(uid, sid, p, fn) {
  const id = num(Array.isArray(p) ? p[0] : p, 0);
  const c = customOf(id);
  const who = identity(uid, sid);
  if (!c || !who || Number(c.sid) !== who.sid) return { ok: false, error: 'not_found' };
  const allowed = Number(c.ownerUid) === who.uid || (who.union && Number(c.unionId) === Number(who.union.id) && canManageUnion(who.union, uid));
  return fn(c, who, allowed) || { ok: false, error: 'no_permission' };
}

function customDestroy(uid, sid, p) {
  return customUpdate(uid, sid, p, (c, who, allowed) => {
    if (!allowed) return null;
    delete load().customs[String(c.id)];
    save();
    return { ok: true, id: c.id };
  });
}

function customRename(uid, sid, p) {
  let id = num(Array.isArray(p) ? p[0] : p, 0);
  let rawName = Array.isArray(p) ? p[1] : '';
  if (!id && Array.isArray(p) && num(p[1], 0) > 0) { id = num(p[1], 0); rawName = p[0]; }
  const name = customName(rawName);
  if (!name) return { ok: false, error: 'bad_name' };
  const c = customOf(id);
  const who = identity(uid, sid);
  if (!c || !who) return { ok: false, error: 'not_found' };
  if (Number(c.ownerUid) !== who.uid) return { ok: false, error: 'no_permission' };
  c.name = name;
  save();
  return { ok: true, id: c.id, name };
}

function customMembers(uid, sid, p) {
  const id = num(Array.isArray(p) ? p[0] : p, 0);
  const c = customOf(id);
  const who = identity(uid, sid);
  if (!c || !who || !isCustomMember(id, who)) return { ok: false, error: 'not_member' };
  const rows = (c.members || []).map((u) => {
    const ch = world.getCharacter(u, who.sid);
    return [Number(u), String(ch?.name || ''), 0];
  });
  return { ok: true, channel: c, rows };
}

function customAddMembers(uid, sid, p) {
  return customUpdate(uid, sid, p, (c, who, allowed) => {
    if (!allowed) return null;
    const raw = Array.isArray(p && p[1]) ? p[1] : [p && p[1]];
    const unionMembers = unions.membersOf(c.unionId).map(x => Number(x.userid));
    for (const v of raw) {
      const u = Number(v);
      if (unionMembers.includes(u) && !(c.members || []).map(Number).includes(u)) c.members.push(u);
    }
    save();
    return { ok: true, members: c.members };
  });
}

function customDelMembers(uid, sid, p) {
  return customUpdate(uid, sid, p, (c, who, allowed) => {
    if (!allowed) return null;
    const raw = Array.isArray(p && p[1]) ? p[1] : [p && p[1]];
    const del = new Set(raw.map(Number).filter(x => x !== Number(c.ownerUid)));
    c.members = (c.members || []).filter(x => !del.has(Number(x)));
    save();
    return { ok: true, members: c.members };
  });
}

function customQuit(uid, sid, p) {
  return customUpdate(uid, sid, p, (c, who) => {
    if (Number(c.ownerUid) === who.uid) return { ok: false, error: 'owner_cannot_quit' };
    c.members = (c.members || []).filter(x => Number(x) !== who.uid);
    save();
    return { ok: true, members: c.members };
  });
}

/* ---------------- 黑名单 ---------------- */

function friendRow(who, target, time) {
  return [Number(target.userid), Number(target.userid), 0, `${target.name}#${target.userid}`,
    who.sid, avatar(target).icon, '', '', Number(time) || 0, now(),
    Number(target.unionId) || 0, 0, 0, '', '', '', 0];
}

function blacklistGet(uid, sid) {
  const who = identity(uid, sid);
  if (!who) return [];
  return (who.char.chatBlacklist || []).map((u) => {
    const t = world.getCharacter(u, sid);
    return t ? friendRow(who, t, 0) : null;
  }).filter(Boolean);
}

function blacklistAdd(uid, sid, targetUid) {
  const who = identity(uid, sid);
  const t = targetUid && world.getCharacter(targetUid, sid);
  if (!who || !t || Number(t.userid) === who.uid) return { ok: false, error: 'bad_target' };
  const list = (who.char.chatBlacklist || []).map(Number);
  if (!list.includes(Number(t.userid))) list.push(Number(t.userid));
  who.char.chatBlacklist = list;
  world.saveChars(who.char);
  return { ok: true, rows: blacklistGet(uid, sid) };
}

function blacklistDel(uid, sid, targetUid) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char' };
  who.char.chatBlacklist = (who.char.chatBlacklist || []).map(Number).filter(x => x !== Number(targetUid));
  world.saveChars(who.char);
  return { ok: true, rows: blacklistGet(uid, sid) };
}

/* ---------------- @ 提醒名单 ---------------- */

function mentionRows(uid, sid) {
  const who = identity(uid, sid);
  if (!who || !who.union) return [];
  return unions.membersOf(who.union.id).map(c => [Number(c.userid), String(c.name || ''), Number(unions.officialId(c)) || 0]);
}

/* ---------------- 举报 ---------------- */

function report(uid, sid, payload) {
  const who = identity(uid, sid);
  let list = [];
  try { list = JSON.parse(fs.readFileSync(REPORT_FILE, 'utf8')); } catch (_) { list = []; }
  if (!Array.isArray(list)) list = [];
  list.unshift({ id: Date.now(), time: now(), uid: uid || 0, name: who ? who.name : '', payload: JSON.stringify(payload).slice(0, 4000) });
  if (list.length > 2000) list.length = 2000;
  fs.writeFileSync(REPORT_FILE + '.tmp', JSON.stringify(list, null, 1), 'utf8');
  fs.renameSync(REPORT_FILE + '.tmp', REPORT_FILE);
  return { ok: true };
}

/* ---------------- 私聊 ---------------- */

function parseUid(raw, sid) {
  if (raw == null) return 0;
  if (typeof raw === 'number') return raw > 0 ? raw : 0;
  if (Array.isArray(raw)) {
    for (const x of raw) { const u = parseUid(x, sid); if (u) return u; }
    return 0;
  }
  const text = String(raw).trim();
  if (!text) return 0;
  const hash = /#(\d+)\s*$/.exec(text);
  if (hash) return Number(hash[1]);
  if (/^\d+$/.test(text)) return Number(text);
  const hit = world.listCharacters(sid).find(c => String(c.name) === text);
  return hit ? Number(hit.userid) : 0;
}

function privatePacket(m) {
  const { icon, frame } = avatar(world.getCharacter(m.from, m.sid));
  const fromName = `${m.fromName}#${m.from}`;
  const toName = `${m.toName}#${m.to}`;
  const rawParam = m.param == null ? [null, []] : m.param;
  const param = typeof rawParam === 'string' ? rawParam : JSON.stringify(rawParam);
  const packet = chatPacket(m.channel === 38 ? 38 : 37, Number(m.subtype) || 0, m.from, fromName, m.content,
    Number(m.regionId) || 0, String(m.unionName || ''), Number(m.unionId) || 0, param,
    Number(m.cityWid) || 0, icon, frame);
  // The client reads receiver_name at wire index 40 (the message ID is prepended).
  packet[39] = toName;
  // Keep the extended packet long enough for the client's receiver-name branch.
  while (packet.length < 45) packet.push(0);
  packet[5] = Number(m.time) || now();
  return packet;
}

function resolvePeer(p, sid, selfUid) {
  const arr = Array.isArray(p) ? p : [p];
  // A role label is unambiguous even when multiple players share a name.
  for (const x of arr) {
    if (typeof x !== 'string') continue;
    const match = /#(\d+)\s*$/.exec(x.trim());
    if (match && Number(match[1]) !== Number(selfUid))
      return { uid: Number(match[1]), label: x };
  }
  for (const x of arr) {
    if (typeof x !== 'string') continue;
    const hit = world.listCharacters(sid).find(c => String(c.name) === x.trim());
    if (hit && Number(hit.userid) !== Number(selfUid)) return { uid: Number(hit.userid), label: x };
  }
  for (const x of arr) {
    if (Array.isArray(x)) {
      const hit = resolvePeer(x, sid, selfUid);
      if (hit.uid) return hit;
    }
  }
  for (const x of arr) {
    if (typeof x !== 'number') continue;
    const c = world.getCharacter(x, sid);
    if (c && Number(x) !== Number(selfUid)) return { uid: Number(x), label: '' };
  }
  return { uid: 0, label: '' };
}

function privateSend(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who || !Array.isArray(p)) return { ok: false, error: 'bad_request' };
  // Native SEND_PERSONL_CHAT: channel, type, text, param, ..., userId, peerName.
  const native = (Number(p[0]) === 37 || Number(p[0]) === 38) && p.length >= 12;
  let peer;
  let content;
  if (native) {
    const explicit = Number(p[10]);
    peer = explicit > 0 ? { uid: explicit } : resolvePeer([p[11]], sid, who.uid);
    content = typeof p[2] === 'string' ? p[2] : '';
  } else {
    // Compatibility with older test clients sending [roleName, text].
    peer = resolvePeer(p, sid, who.uid);
    content = p.find(x => typeof x === 'string' && x !== peer.label) || '';
  }
  const target = peer.uid && Number(peer.uid) !== who.uid && world.getCharacter(peer.uid, sid);
  if (!target) return { ok: false, error: 'no_target' };
  if ((target.chatBlacklist || []).map(Number).includes(who.uid)) return { ok: false, error: 'blocked' };
  const subtype = native ? Number(p[1]) : 0;
  let param = [null, []];
  if (subtype === 0) {
    const v = validateText(content);
    if (!v.ok) return v;
    content = v.text;
  } else if (subtype === 33) {
    param = heroParam(p[3], who.char);
    content = '武将分享';
  } else if (subtype === 11 || subtype === 102) {
    param = battleParam(p[3], subtype, who);
    content = String(content || '').slice(0, MAX_TEXT);
  } else if (SHARE_SUBTYPES.has(subtype)) {
    param = shareParam(p[3]);
    content = shareContent(content, subtype);
  } else return { ok: false, error: 'bad_subtype' };
  if (!param) return { ok: false, error: 'bad_param' };
  const data = load();
  const id = Math.max(Date.now() * 10, data.lastId + 1);
  data.lastId = id;
  data.privateSeq = (data.privateSeq || 0) + 1;
  const msg = {
    id, sid: who.sid, from: who.uid, fromName: who.name, to: Number(target.userid), toName: String(target.name || ''),
    channel: native ? Number(p[0]) : 37, subtype, param, content, time: now(), read: false,
    regionId: Number(who.char.regionId) || 0,
    unionId: Number(who.union?.id) || 0, unionName: String(who.union?.name || ''),
    cityWid: Number(who.char.cityWid) || 0,
  };
  data.private.unshift(msg);
  let count = 0;
  data.private = data.private.filter(m => {
    if (Number(m.sid) !== who.sid || !((m.from === who.uid && m.to === msg.to) || (m.from === msg.to && m.to === who.uid))) return true;
    return ++count <= 200;
  });
  save();
  return { ok: true, message: msg, payload: [id, ...privatePacket(msg)], targetUid: msg.to };
}

function privateHistory(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char' };
  const raw = Array.isArray(p) ? p[0] : p;
  // The client can request the current role's history while opening a profile.
  // Return a valid empty conversation for that role.
  const selfLabel = String(raw || '').trim() === `${who.name}#${who.uid}`;
  const targetUid = selfLabel ? who.uid : resolvePeer([raw], sid, who.uid).uid;
  const target = targetUid && world.getCharacter(targetUid, sid);
  if (!target) return { ok: false, error: 'no_target' };
  const list = load().private.filter(m => targetUid !== who.uid && Number(m.sid) === who.sid &&
      ((m.from === who.uid && m.to === targetUid) || (m.from === targetUid && m.to === who.uid)))
    .slice(0, 100).reverse().map(m => [m.id, ...privatePacket(m)]);
  return { ok: true, targetUid, roleName: `${target.name}#${targetUid}`, rows: list };
}

function privateRead(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char' };
  // REQUEST_READ_PERSONAL_CHAT carries message IDs, possibly several peers.
  const raw = Array.isArray(p) && Array.isArray(p[0]) ? p[0] : p;
  const ids = new Set((Array.isArray(raw) ? raw : [raw]).map(Number).filter(Number.isSafeInteger));
  const changed = [];
  for (const m of load().private) {
    if (Number(m.sid) === who.sid && m.to === who.uid && ids.has(m.id) && !m.read) {
      m.read = true;
      changed.push(m);
    }
  }
  if (changed.length) save();
  return { ok: true, changed };
}

function friendUserData(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return [0];
  const raw = Array.isArray(p) ? p : [p];
  let qtype = 0;
  let qval = raw[0];
  if (raw.length >= 2 && typeof raw[0] === 'number' && raw[0] >= 1 && raw[0] <= 4) {
    qtype = raw[0];
    qval = raw[1];
  }
  let targetUid = 0;
  const text = qval == null ? '' : String(qval).trim();
  if (qtype === 1 || qtype === 3) {
    targetUid = parseUid(text, sid);
  } else {
    const hash = /#(\d+)\s*$/.exec(text);
    if (hash) targetUid = Number(hash[1]);
    else if (/^\d+$/.test(text)) targetUid = Number(text);
    if (!targetUid && text) {
      const name = text.split('#')[0].trim();
      const hit = world.listCharacters(sid).find(c => String(c.name) === name);
      if (hit) targetUid = Number(hit.userid);
    }
  }
  const target = targetUid && world.getCharacter(targetUid, sid);
  if (!target) return [0];
  const { icon, frame, hero } = avatar(target);
  const roleName = `${String(target.name || '')}#${Number(target.userid)}`;
  const heroHead = `${Number(hero) || 0},${Number(icon) || 301}`;
  return [1, [Number(target.userid), Number(target.userid), roleName, heroHead, frame]];
}

/** 220 MAIL_GET_CONTACTS 联系人：最近私聊对象（原服 13 列格式），供客户端建联系人/会话缓存。 */
function privateContacts(uid, sid, selfName) {
  const who = identity(uid, sid);
  const black = new Set(((who && who.char && who.char.chatBlacklist) || []).map(Number));
  const rows = [];
  const seen = new Set();
  for (const m of load().private) {
    if (Number(m.sid) !== Number(sid)) continue;
    if (Number(m.from) !== Number(uid) && Number(m.to) !== Number(uid)) continue;
    const peerUid = Number(m.from) === Number(uid) ? Number(m.to) : Number(m.from);
    if (!peerUid || peerUid === Number(uid) || seen.has(peerUid) || black.has(peerUid)) continue;
    const target = world.getCharacter(peerUid, sid);
    if (!target) continue;
    seen.add(peerUid);
    const label = `${String(target.name || '')}#${peerUid}`;
    const { icon } = avatar(target);
    const union = unions.unionOfChar(target);
    rows.push([peerUid, Number(sid), label, Number(icon) || 0, '', label, String(peerUid),
      Number(union && union.id) || 0, 0, '', Number(m.time) || 0, '', 0]);
  }
  return rows;
}

function privateIndexRow(m, receiving) {
  const role = receiving ? m.from : m.to;
  const char = world.getCharacter(role, m.sid);
  const name = char ? String(char.name || '') : (receiving ? m.fromName : m.toName);
  const label = `${name}#${role}`;
  return receiving
    ? [m.id, m.id, m.to, label, m.read ? 1 : 0, 0, 0, Number(m.time) || 0]
    : [m.id, m.id, m.from, label, 0, Number(m.unionId) || 0, 0, Number(m.time) || 0];
}

/** 登录时恢复私聊索引，字段顺序与登录表头一致。 */
function tables(char) {
  const uid = Number(char.userid), sid = Number(char.serverId) || 1;
  const send = [], receive = [];
  for (const m of load().private) {
    if (Number(m.sid) !== sid) continue;
    if (m.from === uid && send.length < 50) send.push(privateIndexRow(m, false));
    else if (m.to === uid && receive.length < 50) receive.push(privateIndexRow(m, true));
  }
  return { send, receive };
}

module.exports = {
  CH, add, occupation, scenic, nationEvent, militaryStrategy, largeBattle, systemEvent, history, identity, visible, canViewBattle, ownedBattle,
  blacklistGet, blacklistAdd, blacklistDel, mentionRows, report,
  customCreate, customDestroy, customRename, customAddMembers, customDelMembers, customQuit, customMembers, customOf,
  privateSend, privateHistory, privateRead, privateIndexRow, privateContacts, friendUserData, tables, parseUid,
};
