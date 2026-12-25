'use strict';

/**
 * 檄文（天下大势 → 檄文）服务端实现
 * 协议（客户端 NetCommandDef 枚举）：
 *   3786 DENUNCIATION_SEND             发布 [title, content, "paperId,fontColorId,layoutId", canDiscuss]
 *   3787 DENUNCIATION_GET_ALL_BRIEF_INFO 列表 → [[count, lastTime], brief[]]
 *   3788 DENUNCIATION_GET              详情 → 20 字段数组
 *   3789 DENUNCIATION_COMMENT_SEND     发评论 → 单条 19 字段评论
 *   3790 DENUNCIATION_COMMENT_GET_ALL  评论列表 → [commentNum, lastCommentTime, comment[]]
 *   3791/3792 DENUNCIATION_LIKE / DISLIKE          赞/取消赞檄文 → 新赞数
 *   3793/3794 DENUNCIATION_COMMENT_LIKE / DISLIKE  赞/取消赞评论 → 新赞数
 *
 * 数据落盘：data/denunciations.json（可用 DENUNCIATION_FILE 覆盖，测试用）
 */
const fs = require('fs');
const path = require('path');
const world = require('./world');
const unions = require('./union');
const nationSys = require('./nation');

const FILE = process.env.DENUNCIATION_FILE || path.join(__dirname, '..', 'data', 'denunciations.json');

// 官方同口径配置项（客户端 config_data 同名）：
// DENUNCIATION_SEND_COST_YUFU / DENUNCIATION_COMMENT_SEND_COST_HUFU
const SEND_COST_YUFU = 50;
const COMMENT_COST_HUFU = 10;
const MAX_TITLE = 30;
const MAX_CONTENT = 5000;
const MAX_COMMENT = 200;
const MAX_LIST = 100;
const MAX_COMMENTS_SHOWN = 100;

// 国号 ID 与 nation.js 保持一致（1..13）；客户端 nationTitle 传 ID，nationTitleStr 传名称。
const NATION_TITLE_NAMES = ['', '燕', '晋', '凉', '赵', '齐', '宋', '吴', '楚', '蜀', '卫', '魏', '秦', '汉'];

let cache = null;

function now() { return Math.floor(Date.now() / 1000); }
function num(v, d = 0) { return Number.isFinite(Number(v)) ? Number(v) : d; }
function blank() { return { v: 1, seq: 1000, commentSeq: 900000, items: [] }; }

function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    cache = Object.assign(blank(), raw);
    if (!Array.isArray(cache.items)) cache.items = [];
    for (const item of cache.items) {
      if (!Array.isArray(item.likes)) item.likes = [];
      if (!Array.isArray(item.comments)) item.comments = [];
      for (const c of item.comments) if (!Array.isArray(c.likes)) c.likes = [];
    }
  } catch (e) {
    if (e.code !== 'ENOENT') console.error('[DENUNCIATION] 读取失败：' + e.message);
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
    console.error('[DENUNCIATION] 保存失败：' + e.message);
  }
}

function clean(v, max) {
  let s = String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim();
  if (max && Array.from(s).length > max) s = Array.from(s).slice(0, max).join('');
  return s;
}

function normalizeLayout(v) {
  const s = String(v == null ? '' : v).trim();
  if (/^\d+,\d+,\d+$/.test(s) && s.length <= 32) return s;
  return '1,1,1';
}

function identity(uid, sid) {
  if (!uid || !sid) return null;
  const char = world.getCharacter(Number(uid), Number(sid));
  if (!char) return null;
  const union = unions.unionOfChar(char);
  let nation = null;
  try { nation = union ? nationSys.ofUnion(union.id, Number(sid)) : null; } catch (_) { nation = null; }
  return { char, union, nation, uid: Number(uid), sid: Number(sid), name: String(char.name || '') };
}

function unionMeta(who) {
  const union = who.union;
  const nation = who.nation && Number(who.nation.state) === 1 ? who.nation : null;
  const unionType = nation ? 2 : 1; // 1 同盟、2 国家、3 世族、4 聚义
  const nationTitle = nation ? num(nation.title, 1) : 0;
  const nationColor = nation ? num(nation.color, 1) : 0;
  return {
    unionType,
    unionId: union ? Number(union.id) : 0,
    unionName: union ? String(union.name || '') : '',
    nationTitle,
    nationColor,
    nationTitleStr: nation ? (NATION_TITLE_NAMES[nationTitle] || '') : '',
    force: 0,
  };
}

function isDissolved(item) {
  const u = unions.getUnion(Number(item.unionId));
  if (!u) return 1;
  return Number(u.serverId) === Number(item.sid) ? 0 : 1;
}

function briefOf(item) {
  return [
    Number(item.id), String(item.title || ''), num(item.unionType, 1), num(item.unionId, 0),
    isDissolved(item), String(item.unionName || ''), num(item.nationTitle, 0),
    num(item.nationColor, 0), num(item.sendTime, 0), num(item.force, 0),
  ];
}

function detailOf(uid, sid, id) {
  const item = load().items.find(x => Number(x.id) === Number(id) && Number(x.sid) === Number(sid));
  if (!item) return null;
  const likes = Array.isArray(item.likes) ? item.likes : [];
  const comments = Array.isArray(item.comments) ? item.comments : [];
  // 20 字段：14 留给 hasZan（客户端会按本地记录表重算），15 canDiscuss，16 discussCount
  return [
    Number(item.id), String(item.title || ''), num(item.unionType, 1), num(item.unionId, 0),
    isDissolved(item), String(item.unionName || ''), num(item.nationTitle, 0),
    num(item.nationColor, 0), num(item.sendTime, 0), String(item.content || ''),
    num(item.userId, 0), String(item.userName || ''), String(item.layoutParam || '1,1,1'),
    likes.length, likes.map(Number).includes(Number(uid)) ? 1 : 0,
    item.canDiscuss == null ? 1 : num(item.canDiscuss, 0), comments.length,
    num(item.force, 0), num(item.roleId || item.userId, 0), String(item.nationTitleStr || ''),
  ];
}

function listPayload(sid) {
  const items = load().items
    .filter(x => Number(x.sid) === Number(sid))
    .sort((a, b) => num(b.sendTime) - num(a.sendTime) || num(b.id) - num(a.id));
  const lastTime = items.length ? Math.max(...items.map(x => num(x.sendTime))) : 0;
  return [[items.length, lastTime], items.slice(0, MAX_LIST).map(briefOf)];
}

function send(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  if (!Array.isArray(p) || p.length < 2) return { ok: false, error: 'bad_request', msg: '檄文参数异常' };
  const title = clean(p[0], MAX_TITLE);
  const content = clean(p[1], MAX_CONTENT);
  if (!title) return { ok: false, error: 'empty_title', msg: '檄文标题不能为空' };
  if (!content) return { ok: false, error: 'empty_content', msg: '檄文内容不能为空' };
  if (!who.union) return { ok: false, error: 'no_union', msg: '请先加入同盟' };
  if (Number(who.union.leaderUid) !== who.uid) return { ok: false, error: 'not_leader', msg: '只有盟主可以发布檄文' };

  const res = world.ensureRes(who.char);
  const have = num(res.yufu);
  if (have < SEND_COST_YUFU) return { ok: false, error: 'yufu_not_enough', msg: `玉符不足（需要${SEND_COST_YUFU}，当前${have}）`, need: SEND_COST_YUFU, have };
  res.yufu = have - SEND_COST_YUFU;
  world.saveChars(who.char);

  const data = load();
  data.seq = Math.max(num(data.seq, 1000) + 1, 1001);
  const meta = unionMeta(who);
  const item = {
    id: data.seq,
    sid: who.sid,
    title,
    content,
    unionType: meta.unionType,
    unionId: meta.unionId,
    unionName: meta.unionName,
    nationTitle: meta.nationTitle,
    nationColor: meta.nationColor,
    nationTitleStr: meta.nationTitleStr,
    sendTime: now(),
    userId: who.uid,
    userName: who.name,
    roleId: who.uid,
    layoutParam: normalizeLayout(p[2]),
    canDiscuss: p[3] == null ? 1 : (num(p[3]) ? 1 : 0),
    force: meta.force,
    zanCount: 0,
    likes: [],
    comments: [],
  };
  data.items.push(item);
  if (data.items.length > 500) data.items = data.items.slice(-500);
  save();
  return { ok: true, item, yufuLeft: res.yufu, note: `发布檄文「${title}」，消耗 ${SEND_COST_YUFU} 玉符` };
}

function commentArray(item, c) {
  const likes = Array.isArray(c.likes) ? c.likes : [];
  // 19 字段：0评论id 1檄文id 2同盟名 3玩家id 4头像 5头像框 6官位 7昵称 8内容 9时间
  // 10点赞数 11 roleId 12世族名 13所在州 14阵营 15爵位 16同盟id 17世族职位 18静默标记
  return [
    num(c.id), num(item.id), String(c.unionName || ''), num(c.uid), num(c.headIcon, 0),
    num(c.headFrame, 0), num(c.unionPosition, 0), String(c.name || ''), String(c.content || ''),
    num(c.time, 0), likes.length, num(c.roleId || c.uid), String(c.clanName || ''),
    num(c.regionId, 0), num(c.force, 0), num(c.playerTitle, 0), num(c.unionId, 0),
    String(c.clanPosition || ''), 0,
  ];
}

function findItemForRequest(p, data) {
  const seq = Array.isArray(p) ? p : [p];
  const flat = [];
  for (const v of seq) {
    if (Array.isArray(v)) flat.push(...v); else flat.push(v);
  }
  for (const v of flat) {
    const n = Number(v);
    if (Number.isInteger(n) && data.items.some(x => Number(x.id) === n)) return data.items.find(x => Number(x.id) === n);
  }
  const first = Number(flat[0]);
  if (Number.isInteger(first)) return data.items.find(x => Number(x.id) === first) || null;
  return null;
}

function addComment(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  const data = load();
  const item = findItemForRequest(p, data);
  if (!item || Number(item.sid) !== who.sid) return { ok: false, error: 'not_found', msg: '檄文不存在' };
  if (!num(item.canDiscuss, 0)) return { ok: false, error: 'discuss_closed', msg: '该檄文未开启评论' };

  const seq = Array.isArray(p) ? p : [];
  let text = '';
  for (const v of seq) {
    if (typeof v === 'string') {
      const t = clean(v, MAX_COMMENT);
      if (t && !/^\d+$/.test(t)) { text = t; break; }
    }
  }
  if (!text) {
    // 兼容 [pid, comment, ...] 以外的位置：取最长的非数字字符串
    for (const v of seq) if (typeof v === 'string') text = text.length >= clean(v, MAX_COMMENT).length ? text : clean(v, MAX_COMMENT);
  }
  if (!text) return { ok: false, error: 'empty', msg: '评论内容不能为空' };
  if (Array.from(text).length > MAX_COMMENT) return { ok: false, error: 'too_long', msg: `评论最多 ${MAX_COMMENT} 字` };

  const res = world.ensureRes(who.char);
  const haveHufu = num(res.hufu);
  if (haveHufu < COMMENT_COST_HUFU) return { ok: false, error: 'hufu_not_enough', msg: `虎符不足（需要${COMMENT_COST_HUFU}，当前${haveHufu}）`, need: COMMENT_COST_HUFU, have: haveHufu };
  res.hufu = haveHufu - COMMENT_COST_HUFU;
  world.saveChars(who.char);

  data.commentSeq = Math.max(num(data.commentSeq, 900000) + 1, 900001);
  const meta = unionMeta(who);
  const c = {
    id: data.commentSeq,
    pid: item.id,
    uid: who.uid,
    name: who.name,
    roleId: who.uid,
    unionId: meta.unionId,
    unionName: meta.unionName,
    unionPosition: who.union ? (Number(who.union.leaderUid) === who.uid ? 1 : (Number(who.union.viceUid) === who.uid ? 2 : 0)) : 0,
    clanName: '',
    clanPosition: '',
    regionId: num(who.char.regionId, 0),
    force: num(who.char.force, 0),
    playerTitle: 0,
    headIcon: num(who.char.headIcon, 0),
    headFrame: num(who.char.headFrame, 0),
    content: text,
    time: now(),
    likes: [],
  };
  item.comments.push(c);
  if (item.comments.length > 500) item.comments = item.comments.slice(-500);
  save();
  return { ok: true, item, comment: c, payload: commentArray(item, c), hufuLeft: res.hufu, note: `评论檄文 ${item.id}` };
}

function getComments(uid, sid, p) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  const data = load();
  const item = findItemForRequest(p, data);
  if (!item || Number(item.sid) !== who.sid) return { ok: false, error: 'not_found', msg: '檄文不存在' };
  const raw = Array.isArray(p) ? p : [p];
  const flat = [];
  for (const v of raw) if (Array.isArray(v)) flat.push(...v); else flat.push(v);
  let sort = 0;
  for (const v of flat) {
    const n = Number(v);
    if (Number(v) !== Number(item.id) && Number.isInteger(n) && n >= 0 && n <= 2) { sort = n; break; }
  }
  const comments = (item.comments || []).slice();
  if (sort === 1) comments.sort((a, b) => num(b.time) - num(a.time));
  else if (sort === 2) comments.sort((a, b) => (Number(b.uid) === who.uid ? 1 : 0) - (Number(a.uid) === who.uid ? 1 : 0) || num(b.time) - num(a.time));
  else comments.sort((a, b) => (b.likes || []).length - (a.likes || []).length || num(b.time) - num(a.time));
  const list = comments.slice(0, MAX_COMMENTS_SHOWN).map(c => commentArray(item, c));
  const own = comments.filter(c => Number(c.uid) === who.uid).sort((a, b) => num(b.time) - num(a.time));
  const lastCommentTime = own.length ? num(own[0].time) : num(who.char.lastDenunciationCommentAt, 0);
  return { ok: true, payload: [item.comments.length, lastCommentTime, list] };
}

function like(uid, sid, id, on, comment) {
  const who = identity(uid, sid);
  if (!who) return { ok: false, error: 'no_char', msg: '角色尚未登录' };
  const data = load();
  const n = Number(id);
  if (!Number.isInteger(n) || n <= 0) return { ok: false, error: 'bad_id' };
  if (comment) {
    let found = null;
    for (const item of data.items) {
      if (Number(item.sid) !== who.sid) continue;
      const c = (item.comments || []).find(x => Number(x.id) === n);
      if (c) { found = c; break; }
    }
    if (!found) return { ok: false, error: 'not_found' };
    if (!Array.isArray(found.likes)) found.likes = [];
    const pos = found.likes.map(Number).indexOf(who.uid);
    if (on && pos < 0) found.likes.push(who.uid);
    if (!on && pos >= 0) found.likes.splice(pos, 1);
    save();
    return { ok: true, count: found.likes.length };
  }
  const item = data.items.find(x => Number(x.id) === n && Number(x.sid) === who.sid);
  if (!item) return { ok: false, error: 'not_found' };
  if (!Array.isArray(item.likes)) item.likes = [];
  const pos = item.likes.map(Number).indexOf(who.uid);
  if (on && pos < 0) item.likes.push(who.uid);
  if (!on && pos >= 0) item.likes.splice(pos, 1);
  item.zanCount = item.likes.length;
  save();
  return { ok: true, count: item.likes.length };
}

module.exports = {
  FILE,
  SEND_COST_YUFU,
  COMMENT_COST_HUFU,
  load,
  save,
  listPayload,
  detailOf,
  send,
  addComment,
  getComments,
  like,
  commentArray,
  briefOf,
  identity,
  unionMeta,
  _resetForTest() { cache = null; },
};