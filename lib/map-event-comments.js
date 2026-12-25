'use strict';

/**
 * 大地图「事件」评论 / 回复 / 点赞（第三层）
 *
 * 客户端 NetCommandDef（2026-12-25 从客户端热更脚本 NetCommandDef 还原）：
 *   3808 WORLD_EVENT_GET_EVENT_COMMENT  入参 [event_id, sortType, curNum, num]
 *       回包 [总评论数, [20字段评论, ...]]
 *   3809 WORLD_EVENT_COMMENT_EVENT      入参 [event_id, reply_id, content, silenceFlag]
 *       回包 [总评论数, 20字段新评论]；客户端 NetObserver 监听并追加到列表
 *   3810 WORLD_EVENT_ZAN_COMMENT        入参 [chat_id]
 *       客户端不看 3810 回包，而是监听 DB 表 Tb_world_event_comment_zan 的
 *       Add/Update（90005 推送 [id, userid, content_id]）标记已赞
 *
 * 官方客户端 config_data 口径：
 *   WORLDEVENT_COMMENT_LENGTH_LIMIT = 60
 *   WORLDEVENT_COMMENT_CD = 10
 *   WORLDEVENT_FREE_COMMENT_COUNT_DAILY = 10
 *   WORLDEVENT_COMMENT_COST_HUFU = (98, 5) -> 免费次数用尽后每条 5 虎符
 *   BattleFieldCommentData.getFreeCount 读 Tb_user_stuff_temp_ex 的
 *   last_world_event_comment_time / free_world_event_comment（当日已用次数）。
 *
 * 评论 20 字段（客户端 BattleFieldCommentUI._generateChatInfo 读取）：
 *   0 chat_id, 1 保留(0), 2 quote_id, 3 timestamp, 4 content, 5 like_num,
 *   6 is_hot, 7 user_id, 8 user_name, 9 force, 10 head_icon_id,
 *   11 "head_frame_id,head_frame_time", 12 union_id, 13 union_name, 14 0,
 *   15 clan_id, 16 clan_name, 17 reply_id(0=主评论, 非0=归属主评论), 18 reply_count,
 *   19 silence(1 时除自己外其他玩家过滤掉)
 *
 * 数据落盘：data/map_event_comments.json（MAP_EVENT_COMMENTS_FILE 可覆盖，测试用）
 */
const fs = require('fs');
const path = require('path');
const world = require('./world');
const unions = require('./union');

const FILE = process.env.MAP_EVENT_COMMENTS_FILE || path.join(__dirname, '..', 'data', 'map_event_comments.json');
const MAX_LEN = 60;
const FREE_DAILY = 10;
const COST_HUFU = 5;
const HOT_LIKE_MIN = 3;
const MAX_COMMENTS_PER_EVENT = 1000;
const PAGE_MAX = 50;

let cache = null;

function now() { return Math.floor(Date.now() / 1000); }
function num(v, d = 0) { const n = Number(v); return Number.isFinite(n) ? n : d; }
function dayOf(ts) { return Math.floor((num(ts) + 8 * 3600) / 86400); }
function keyOf(sid, eventId) { return `${num(sid)}:${num(eventId)}`; }

function blank() {
  return { seq: 100000, likeSeq: 1, events: {}, likeRows: {} };
}

function normalize(data) {
  const out = Object.assign(blank(), data || {});
  if (!out.events || typeof out.events !== 'object' || Array.isArray(out.events)) out.events = {};
  if (!out.likeRows || typeof out.likeRows !== 'object' || Array.isArray(out.likeRows)) out.likeRows = {};
  for (const list of Object.values(out.events)) {
    if (!Array.isArray(list)) continue;
    for (const c of list) if (!Array.isArray(c.likes)) c.likes = [];
  }
  return out;
}

function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = normalize(raw);
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('[MAP_EVENT_COMMENTS] 读取失败：' + e.message);
    cache = blank();
  }
  return cache;
}

function save() {
  const data = load();
  try {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE + '.tmp', JSON.stringify(data), 'utf8');
    fs.renameSync(FILE + '.tmp', FILE);
  } catch (e) {
    console.error('[MAP_EVENT_COMMENTS] 保存失败：' + e.message);
  }
}

function clean(v) {
  return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
}

function identity(uid, sid) {
  const u = num(uid), s = num(sid);
  if (!u || !s) return null;
  const char = world.getCharacter(u, s);
  if (!char) return null;
  let union = null;
  try { union = unions.unionOfChar(char); } catch (_) { union = null; }
  return { uid: u, sid: s, char, union, name: String(char.name || '') };
}

function normalizeFrame(v) {
  const parts = String(v == null ? '' : v).split(',');
  const a = num(parts[0], 0), b = num(parts[1], 0);
  return `${a},${b}`;
}

function isHot(c) {
  return (Array.isArray(c.likes) ? c.likes.length : 0) >= HOT_LIKE_MIN;
}

function formatItem(c, replyCount) {
  const likes = Array.isArray(c.likes) ? c.likes.length : 0;
  return [
    num(c.id), 0, num(c.quoteId), num(c.time), String(c.content || ''), likes,
    isHot(c) ? 1 : 0, num(c.uid), String(c.name || ''), num(c.force),
    num(c.headIcon), normalizeFrame(c.headFrame), num(c.unionId), String(c.unionName || ''), 0,
    num(c.clanId), String(c.clanName || ''), num(c.replyId),
    num(replyCount, 0), num(c.silence) ? 1 : 0,
  ];
}

function sortMains(list, sortType) {
  const st = sortType === 2 ? 2 : (sortType === -1 ? -1 : 1);
  return list.slice().sort((a, b) => {
    const ha = isHot(a) ? 1 : 0, hb = isHot(b) ? 1 : 0;
    if (ha !== hb) return hb - ha;
    if (st === 2) {
      const d = (b.likes || []).length - (a.likes || []).length;
      if (d) return d;
      return num(b.time) - num(a.time) || num(b.id) - num(a.id);
    }
    const d = st * (num(a.time) - num(b.time));
    if (d) return d;
    return num(a.id) - num(b.id);
  });
}

function eventList(sid, eventId) {
  const data = load();
  const key = keyOf(sid, eventId);
  if (!Array.isArray(data.events[key])) data.events[key] = [];
  return data.events[key];
}

/** 事件列表（3807）角标：评论数与评论获赞数。 */
function stats(sid, eventId) {
  const list = load().events[keyOf(sid, eventId)] || [];
  let zan = 0;
  for (const c of list) zan += Array.isArray(c.likes) ? c.likes.length : 0;
  return { commentCount: list.length, zanCount: zan };
}

function parseReq(p) {
  let flat = Array.isArray(p) ? p : [p];
  if (flat.length && Array.isArray(flat[0])) flat = flat[0];
  return flat;
}

/** 3808 拉取评论：按主评论分页，返回该页主评论及其全部回复。 */
function getComments(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  const q = parseReq(p);
  const eventId = num(q[0]);
  if (eventId <= 0) return { ok: false, error: 'bad_event', msg: '事件不存在' };
  let sortType = num(q[1], 1);
  if (![1, -1, 2].includes(sortType)) sortType = 1;
  const offset = Math.max(0, Math.floor(num(q[2], 0)));
  const count = Math.max(1, Math.min(PAGE_MAX, Math.floor(num(q[3], 10) || 10)));

  const all = eventList(who.sid, eventId);
  const mains = all.filter(c => !num(c.replyId));
  const replies = new Map();
  for (const c of all) {
    const root = num(c.replyId);
    if (!root) continue;
    if (!replies.has(root)) replies.set(root, []);
    replies.get(root).push(c);
  }
  const sorted = sortMains(mains, sortType);
  const page = sorted.slice(offset, offset + count);
  const items = [];
  for (const main of page) {
    const list = (replies.get(num(main.id)) || []).slice().sort((a, b) => num(a.time) - num(b.time) || num(a.id) - num(b.id));
    items.push(formatItem(main, list.length));
    for (const r of list) items.push(formatItem(r, 0));
  }
  return { ok: true, payload: [all.length, items], note: `拉取事件 ${eventId} 评论 page=${offset}/${count}，共 ${all.length}` };
}

function addComment(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  const q = parseReq(p);
  const eventId = num(q[0]);
  if (eventId <= 0) return { ok: false, error: 'bad_event', msg: '事件不存在' };
  const replyTo = Math.max(0, Math.floor(num(q[1], 0)));
  const content = clean(q[2]);
  if (!content) return { ok: false, error: 'empty', msg: '评论内容不能为空' };
  if (Array.from(content).length > MAX_LEN) return { ok: false, error: 'too_long', msg: `评论最多 ${MAX_LEN} 字` };
  const silence = num(q[3]) ? 1 : 0;

  const list = eventList(who.sid, eventId);
  let rootId = 0, quoteId = 0;
  if (replyTo) {
    const target = list.find(c => num(c.id) === replyTo);
    if (!target) return { ok: false, error: 'reply_not_found', msg: '回复的评论不存在' };
    rootId = num(target.replyId) ? num(target.replyId) : num(target.id);
    quoteId = num(target.id);
    const root = list.find(c => num(c.id) === rootId && !num(c.replyId));
    if (!root) rootId = 0;
  }

  const data = load();
  const ts = now();
  const sameDay = dayOf(who.char.lastWorldEventCommentTime) === dayOf(ts);
  const used = sameDay ? Math.max(0, num(who.char.freeWorldEventComment)) : 0;
  const freeRemain = Math.max(0, FREE_DAILY - used);
  let hufuSpent = 0;
  if (freeRemain <= 0) {
    const res = world.ensureRes(who.char);
    const have = num(res.hufu);
    if (have < COST_HUFU) {
      return { ok: false, error: 'hufu_not_enough', msg: `虎符不足（需要${COST_HUFU}，当前${have}）`, need: COST_HUFU, have };
    }
    res.hufu = have - COST_HUFU;
    hufuSpent = COST_HUFU;
  }
  who.char.lastWorldEventCommentTime = ts;
  who.char.freeWorldEventComment = Math.min(FREE_DAILY, freeRemain > 0 ? used + 1 : used);
  try { world.saveChars(who.char); } catch (_) {}

  const c = {
    id: ++data.seq,
    sid: who.sid,
    eventId,
    uid: who.uid,
    name: who.name,
    force: num(who.char.force),
    headIcon: num(who.char.headIcon),
    headFrame: normalizeFrame(who.char.headFrame),
    unionId: who.union ? num(who.union.id) : 0,
    unionName: who.union ? String(who.union.name || '') : '',
    clanId: 0,
    clanName: '',
    replyId: rootId,
    quoteId,
    content,
    time: ts,
    silence,
    likes: [],
  };
  list.push(c);
  if (list.length > MAX_COMMENTS_PER_EVENT) {
    const drop = list.findIndex(x => !num(x.replyId) && !isHot(x));
    if (drop >= 0) {
      const dropId = num(list[drop].id);
      list.splice(drop, 1);
      for (let i = list.length - 1; i >= 0; i--) if (num(list[i].replyId) === dropId) list.splice(i, 1);
    } else {
      list.splice(0, list.length - MAX_COMMENTS_PER_EVENT);
    }
  }
  save();
  return {
    ok: true,
    payload: [list.length, formatItem(c, 0)],
    comment: c,
    hufuSpent,
    lastCommentTime: ts,
    freeUsed: num(who.char.freeWorldEventComment),
    note: `事件 ${eventId} 评论 ${c.id}${rootId ? ` 回复 ${rootId}` : ''}${hufuSpent ? `（扣 ${hufuSpent} 虎符）` : ''}`,
  };
}

/** 3810 点赞评论：同一用户对同一评论只生效一次；返回需要推给客户端的 Tb_world_event_comment_zan 行。 */
function likeComment(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  const q = parseReq(p);
  let chatId = 0;
  for (const v of q) {
    const n = Math.floor(num(v));
    if (n > 0) { chatId = n; break; }
  }
  if (!chatId) return { ok: false, error: 'bad_comment', msg: '评论不存在' };
  const data = load();
  let found = null;
  for (const [key, list] of Object.entries(data.events)) {
    if (!key.startsWith(num(who.sid) + ':')) continue;
    const c = (list || []).find(x => num(x.id) === chatId);
    if (c) { found = c; break; }
  }
  if (!found) return { ok: false, error: 'not_found', msg: '评论不存在' };
  if (!Array.isArray(found.likes)) found.likes = [];
  let changed = false;
  if (!found.likes.map(Number).includes(who.uid)) {
    found.likes.push(who.uid);
    changed = true;
  }
  const rowKey = `${chatId}:${who.uid}`;
  let newRow = false;
  if (!data.likeRows[rowKey]) { data.likeRows[rowKey] = ++data.likeSeq; newRow = true; }
  const row = [num(data.likeRows[rowKey]), who.uid, chatId];
  if (changed || newRow) save();
  return { ok: true, count: found.likes.length, row, changed, note: `评论 ${chatId} 点赞，共 ${found.likes.length}` };
}

/** 登录 99991 下发给当前玩家的已赞记录（客户端 _initData 用它恢复 m_likedList）。 */
function likeRowsFor(uid, sid) {
  const u = num(uid), s = num(sid), data = load(), rows = [];
  if (!u || !s) return rows;
  for (const [key, list] of Object.entries(data.events)) {
    if (!key.startsWith(s + ':') || !Array.isArray(list)) continue;
    for (const c of list) {
      if (!Array.isArray(c.likes) || !c.likes.map(Number).includes(u)) continue;
      const id = num(data.likeRows[`${num(c.id)}:${u}`]);
      if (id) rows.push([id, u, num(c.id)]);
    }
  }
  rows.sort((a, b) => a[0] - b[0]);
  return rows;
}

module.exports = {
  getComments, addComment, likeComment, likeRowsFor, stats, formatItem,
  MAX_LEN, FREE_DAILY, COST_HUFU, HOT_LIKE_MIN,
};