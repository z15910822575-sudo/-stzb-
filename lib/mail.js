'use strict';
/**
 * 邮箱（202 / 203 / 204 / 208 / 221 / 226）
 *
 * 存 data/mail.json：{ "uid:sid": { mails: [...] } }
 * 每个角色初始 3 封带附件的新手邮件
 */

const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'mail.json');

let store = null;

function load() {
  if (store) return store;
  try {
    const cached = require('./db-state').get(FILE);
    store = cached !== undefined ? cached : JSON.parse(fs.readFileSync(FILE, 'utf8'));
  } catch (e) {
    store = {};
  }
  return store;
}

function save() {
  try {
    flush();
  } catch (e) { /* 忽略写盘失败 */ }
}

// Persist before acknowledging a durable reward delivery.
function flush() {
  const tmp = FILE + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(load(), null, 2));
  fs.renameSync(tmp, FILE);
  require('./db-state').set(FILE, load());
}

const key = (uid, sid) => `${Number(uid)}:${Number(sid)}`;
// Legacy S1 settlement mail remains in the ledger for migration, but cannot
// be viewed or claimed in S1.
function deferred(m,sid) {
  if(!String(m?.sourceKey||'').startsWith('season-settlement:'))return false;
  const s=require('./servers').get(sid);
  return !!s && require('./season-rules').rulesFor(s).settlementDelivery !== 'current';
}

const STARTER = () => {
  const now = Math.floor(Date.now() / 1000);
  return [
    {
      id: 900000001, title: '欢迎加入游戏', from: '', time: now, body: '欢迎来到三国乱世，愿主公早日成就霸业。',
      reward: [[1, 20000], [5, 5000]], hasAttach: 1, read: 0, claimed: 0,
    },
    // ⚠️ reward 里 <1000 的 id 是**资源域**（tb_cfg_res），>=1000 的才是道具域（tb_cfg_item）。
    // 资源域：1木 2石 3铁 4粮 5铜钱 18战法经验 33五铢 58功勋 98虎符 99玉符。
    // 道具域必须同时过 item_whitelist，否则领取后写进 Tb_user_item 会让客户端崩在关 loading。
    {
      id: 900000002, title: '新手礼包', from: '', time: now - 60, body: '开局资源补给，请查收。',
      reward: [[4, 30000], [3, 5000]], hasAttach: 1, read: 0, claimed: 0,
    },
    {
      id: 900000003, title: '赛季开启公告', from: '', time: now - 120, body: '新赛季已开启，祝武运昌隆。',
      reward: [], hasAttach: 0, read: 1, claimed: 0,
    },
  ];
};

function box(uid, sid) {
  // 身份没解析出来（重连后未发 99991 等情况）时绝不落盘：
  // 否则会用 uid=0 新建一个「0:1」空邮箱，下次真实请求读到的就是空箱。
  const n = Number(uid) || 0;
  if (n <= 0) return { mails: [], seq: 1 };
  const s = load();
  const k = key(n, sid);
  if (!s[k]) {
    s[k] = { mails: STARTER(), seq: 4 };
    save();
  }
  for (const m of s[k].mails || []) normalizeAttachmentBody(m);
  return s[k];
}

/** 初始邮件与 GM 邮件共用附件展示格式，修复旧初始邮件缺少标签。 */
function normalizeAttachmentBody(m) {
  if (!m || m.claimed || !Array.isArray(m.reward) || !m.reward.length) return m;
  if (String(m.body || '').includes('<grant_mail_attachments>')) return m;
  const itemIds = { 98: 2000000098, 99: 2000000099 };
  const text = m.reward.map(([id, count]) => Number(id) >= 1000 || itemIds[id]
    ? 'item,' + (itemIds[id] || id) + ',' + count
    : 'resource,' + id + ',' + count).join(';') + ';';
  m.body = String(m.body || '') + '<grant_mail_attachments>' + text + '</grant_mail_attachments>';
  return m;
}

/** 邮箱内全部邮件（99991 生成 Tb_mail_send / Tb_mail_receive 行用） */
function list(uid, sid) {
  const n = Number(uid) || 0;
  if (n <= 0) return [];
  return box(n, sid).mails.map((m) => Object.assign({}, m));
}
function visibleList(uid,sid) {return list(uid,sid).filter(m=>!deferred(m,sid));}

/** 202 收件箱：22 列
 *
 * 列语义（对照原服 92 行实抓，logs/log_old_0.txt）：
 *   [0] 标题  [1] 发件人  [2] 时间  [3] 恒 1  [4] 邮件 id  [5] 恒 0
 *   [6] 是否有附件   [7] 恒 1   [8] 附件是否已领取
 *   其余列在原服 92 行里恒为 0/''。
 *
 * 客户端 MailInfo.has_attach / got_attach 实机探针确认分别来自 [6] / [8]。
 * 新邮件必须下发 (1,0)，领取后才是 (1,1)；否则按钮直接显示「已领取」。
 */
function inbox(uid, sid) {
  const b = box(uid, sid);
  return b.mails.filter(m=>!deferred(m,sid))
    .slice()
    .sort((x, y) => y.time - x.time)
    .map((m) => {
      const attach = (m.reward || []).length || m.hasAttach ? 1 : 0;
      const got = attach && m.claimed ? 1 : 0;
      return [
        m.title, m.from, m.time, 1, m.id, 0,
        attach,          // [6] 是否有附件
        1,
        got,             // [8] got_attach，领取前必须是 0
        0, 0, 0, 0, '', 0, '', '', '', '', 0, 0, 0,
      ];
    });
}

/** 3758 通知邮件（私聊 / 战报分享）：[[邮件id, 发件人名, 标题/内容, 时间], ...]
 *
 * 原服实抓（logs/log_old_0.txt）：
 *   [[5589311, '九亿丨少女梦', '搬家', 1795588214],
 *    [5522194, '九亿丨山河梦', '结束了', 1795521142]]
 * 注意是 **4 个字段的行数组**，不是 [id列表, 数量]。
 * 之前回 [[id1, id2], 2] → 客户端遍历时 r[2] 越界抛异常 → 无限重刷。
 * 私聊/分享我们暂不产生，因此合法空数组即可（原服空样本也是 []）。
 */
function notify(uid, sid) {
  const b = box(uid, sid);
  return (b.notifies || []).map((n) => [
    Number(n.id), String(n.from || ''), String(n.title || ''), Number(n.time) || 0,
  ]);
}

/** 203 发件箱：空 */
function outbox() { return []; }

/** 204 邮件正文：同时标记已读
 *
 * ⚠️ 附件串 [2] 只放**资源域 id（客户端 tb_cfg_res，<1000）**，格式 `res_id,count;`。
 * 铁证：原服 [450791352, '恭喜同盟首次占领濮阳,这是您的30000虎符奖励', '98,30000;', …]
 * —— 正文说 30000 虎符，附件串就是 98（tb_cfg_res 里 98=虎符）。
 *
 * 道具域 id（tb_cfg_item，>=2000000000）**绝不能**出现在 [2] 里：
 * 客户端会按 res 域去解析，查不到就把整封邮件的附件判成"已领取"/空。
 * 道具只能走正文的 <grant_mail_attachments>item,id,count;</grant_mail_attachments>。
 */
function info(uid, sid, mailId) {
  const b = box(uid, sid);
  const m = b.mails.find((x) => Number(x.id) === Number(mailId));
  if (!m || deferred(m,sid)) return [Number(mailId), '', '', '', '', '', 0, 0, 0, '', '', '[]', '', 0, 0, ''];
  m.read = 1;
  save();
  const resPart = (m.reward || []).filter(([i]) => Number(i) > 0 && Number(i) < 1000);
  const rewardStr = resPart.map(([i, c]) => `${i},${c}`).join(';') + (resPart.length ? ';' : '');
  // Attachment metadata belongs to the server ledger. The client already
  // receives resource attachments in column 2 and renders body as plain text.
  const body = String(m.body || '').replace(/(?:\r?\n[ \t]*)*<grant_mail_attachments>[\s\S]*?<\/grant_mail_attachments>/g, '');
  return [m.id, body, rewardStr, '', '', '', 0, 0, 0, '', '', '[]', '', 0, 0, ''];
}

/** 取某封邮件的附件（未领取时返回 reward，否则 []） */
function rewardsOf(uid, sid, mailId) {
  const b = box(uid, sid);
  const m = b.mails.find((x) => Number(x.id) === Number(mailId));
  if (!m || deferred(m,sid) || m.claimed || m.mallDelivery) return [];
  return (m.reward || []).map(([i, c]) => [Number(i), Number(c)]);
}

/** 208 领取单封 */
function claim(uid, sid, mailId, mallFulfilled = false) {
  const b = box(uid, sid);
  const m = b.mails.find((x) => Number(x.id) === Number(mailId));
  if (m && !deferred(m,sid) && (!m.mallDelivery || mallFulfilled)) {
    m.claimed = 1;
    m.read = 1;
    m.heroRewards = [];
    m.reward = [];        // 清空附件 = 已领取
    m.mallDelivery = undefined;
    m.grant = undefined;  // 货币补偿同样只能领一次
    save();
  }
  return [Number(mailId)];
}

/** 226 一键领取查询：[[物品], [], 数量] */
function claimAllQuery(uid, sid) {
  const b = box(uid, sid);
  const items = [];
  let n = 0;
  for (const m of b.mails) {
    if (deferred(m,sid) || m.claimed || (!m.mallDelivery && !(m.reward || []).length && !(m.heroRewards || []).length)) continue;
    n += 1;
    for (const [i, c] of m.reward || []) items.push([i, c]);
  }
  return [items, [], n];
}

/** 221 一键领取 */
function claimAll(uid, sid) {
  const b = box(uid, sid);
  const ids = [];
  const items = [];
  for (const m of b.mails) {
    if (deferred(m,sid) || m.claimed || m.mallDelivery || (!(m.reward || []).length && !(m.heroRewards || []).length)) continue;
    m.claimed = 1;
    m.read = 1;
    ids.push(m.id);
    for (const [i, c] of m.reward || []) items.push([i, c]);   // 逐封累加，不合并
    m.heroRewards = [];
    m.reward = [];
    m.grant = undefined;
  }
  save();
  return [ids, items, []];
}

/** 211 邮件全部已读：只改 read，不动 award（不影响「可领取」判定） */
function markAllRead(uid, sid) {
  const b = box(uid, sid);
  const ids = [];
  for (const m of b.mails) {
    if (m.read) continue;
    m.read = 1;
    ids.push(Number(m.id));
  }
  if (ids.length) save();
  return ids;
}

/** 207 / 220 邮件联系人：13 列
 *
 * 原服实抓（logs/log_old_0.txt）：
 *   [10037, 3209, '九亿丨山河梦#10037', 11022301, '', '九亿丨山河梦#10037',
 *    '10037', 1005, 0, '', 1795348717, '', 0]
 * = [uid, serverId, '名字#uid', 同盟id, '', '名字#uid', 'uid', 头像id, 0, '', 最后通信时间, '', 0]
 * 我们没有好友系统，只放自己一条，保证「写信」界面不是空的。
 */
function contacts(uid, sid, name) {
  const n = String(name || `玩家#${uid}`);
  const label = n.includes('#') ? n : `${n}#${uid}`;
  const self = [
    Number(uid), Number(sid), label, 0, '', label, String(uid), 1005, 0, '',
    Math.floor(Date.now() / 1000), '', 0,
  ];
  let peers = [];
  try { peers = require('./chat').privateContacts(uid, sid, n) || []; } catch (_) { peers = []; }
  return peers.concat([self]);
}

/** 未领取邮件数（3758 通知用） */
function unclaimedCount(uid, sid) {
  const b = box(uid, sid);
  return b.mails.filter((m) => !deferred(m,sid) && (m.mallDelivery || (m.reward || []).length || (m.heroRewards || []).length) && !m.claimed).length;
}

function reset(uid, sid) {
  const s = load();
  delete s[key(uid, sid)];
  save();
}

/**
 * GM 发信。
 *
 * 附件有两种落地方式，别混：
 *   reward = [[itemId, num], ...]  真附件，客户端按它渲染附件区（原服虎符就是 item 2000000098）；
 *   grant  = { hufu, yufu }         不渲染的货币补偿，领取时由服务端直接加 Tb_user.hufu_cur / yuan_bao_cur。
 *
 * 玉符（yuan_bao_cur）在客户端没有附件形态（原服邮件里从未出现过），
 * 硬塞进 reward 会让附件区出现未知物品，所以只走 grant，正文写清楚。
 *
 * @param {{title?:string,from?:string,body?:string,reward?:Array,attachText?:string,grant?:object}} opt
 */
function send(uid, sid, opt) {
  const b = box(uid, sid);
  const o = opt || {};
  if (o.sourceKey) {
    const existing = b.mails.find(m => m.sourceKey === String(o.sourceKey));
    if (existing) return existing;
  }
  const now = Math.floor(Date.now() / 1000);
  let id = Number(o.id) || now;
  while (b.mails.some((m) => Number(m.id) === id)) id += 1;
  // 收件箱按 time 倒序，跟新手邮件同一秒会排不出最上面，这里保证比现有都新
  let time = now;
  const latest = b.mails.reduce((mx, m) => Math.max(mx, Number(m.time) || 0), 0);
  if (time <= latest) time = latest + 1;

  const reward = (o.reward || [])
    .map(([i, c]) => [Number(i), Number(c)])
    .filter(([i, c]) => i > 0 && c > 0);

  const heroRewards = (o.heroRewards || []).map(([id, count]) => [Number(id), Number(count)])
    .filter(([id, count]) => Number.isSafeInteger(id) && id > 0 && Number.isSafeInteger(count) && count > 0);
  const grant = {};
  if (o.grant) {
    if (Number(o.grant.hufu) > 0) grant.hufu = Math.trunc(Number(o.grant.hufu));
    if (Number(o.grant.yufu) > 0) grant.yufu = Math.trunc(Number(o.grant.yufu));
  }

  let body = String(o.body == null ? '' : o.body);
  // ★ 2026-12-03 铁证（原服 99991 全量 94 封交叉验证）：
  //   202 标「有附件」的 37 封，Tb_mail_send 正文 **100%** 带
  //   <grant_mail_attachments>；57 封无附件邮件 **0 封**带。
  //   客户端就是靠这个标签判断「有东西可领」，只给 204 的 [2] 附件串不够 ——
  //   表现正是「邮件打开就显示已领取、按钮灰」。
  //   标签里用**道具域 id**：虎符 98→2000000098、玉符 99→2000000099
  //   （原服虎符铁证 `item,2000000098,5000`），其余资源用 `resource,id,count`。
  //   标签只影响客户端展示/领取判断，服务端发奖仍按 reward 的资源域 id 走 applyRewards，
  //   两边是同一份奖励的两种编码，不会重复发放。
  const RES_TO_ITEM = { 96: 2000000096, 98: 2000000098, 99: 2000000099 };
  const itemPart = reward
    .map(([i, c]) => {
      const n = Number(i);
      if (n >= 1000) return `item,${n},${c}`;
      if (RES_TO_ITEM[n]) return `item,${RES_TO_ITEM[n]},${c}`;
      return `resource,${n},${c}`;
    })
    .join(';');
  const heroPart = heroRewards.map(([id, count]) => `hero,${id},${count}`);
  const attachments = [itemPart, ...heroPart].filter(Boolean).join(';');
  const autoAttach = o.attachText || (attachments ? `${attachments};` : '');
  if (autoAttach && !body.includes('<grant_mail_attachments>')) {
    body += `\n\n<grant_mail_attachments>${autoAttach}</grant_mail_attachments>`;
  }

  const m = {
    id,
    title: String(o.title || '系统邮件'),
    from: String(o.from || ''),
    time,
    body,
    reward,
    hasAttach: reward.length || heroRewards.length || Object.keys(grant).length || o.mallDelivery ? 1 : 0,
    read: 0,
    claimed: 0,
  };
  if (o.mallDelivery) m.mallDelivery = { ...o.mallDelivery };
  if (heroRewards.length) m.heroRewards = heroRewards;
  if (o.sourceKey) m.sourceKey = String(o.sourceKey);
  if (Object.keys(grant).length) m.grant = grant;

  b.mails.push(m);
  b.seq = Number(b.seq || 1) + 1;
  // Batch callers must explicitly flush before acknowledging delivery.
  if (!o.deferSave) save();
  return m;
}

/** 单封邮件的货币补偿（未领取时有效） */
function grantOf(uid, sid, mailId) {
  const b = box(uid, sid);
  const m = b.mails.find((x) => Number(x.id) === Number(mailId));
  if (!m || deferred(m,sid) || m.claimed || !m.grant) return {};
  return Object.assign({}, m.grant);
}

/** 全部未领取邮件的货币补偿汇总 */
function grantAll(uid, sid) {
  const b = box(uid, sid);
  const sum = {};
  for (const m of b.mails) {
    if (deferred(m,sid) || m.claimed || !m.grant) continue;
    for (const k of ['hufu', 'yufu']) {
      const v = Number(m.grant[k]) || 0;
      if (v > 0) sum[k] = (sum[k] || 0) + v;
    }
  }
  return sum;
}

/** 删一封邮件（GM 清理测试邮件用，客户端没有删信协议） */
function remove(uid, sid, mailId) {
  const b = box(uid, sid);
  const i = b.mails.findIndex((m) => Number(m.id) === Number(mailId));
  if (i < 0) return false;
  b.mails.splice(i, 1);
  save();
  return true;
}

function mallDeliveries(uid, sid, mailId) {
  return box(uid, sid).mails.filter(m => !m.claimed && m.mallDelivery &&
    (mailId == null || Number(m.id) === Number(mailId)))
    .map(m => ({ id: m.id, delivery: { ...m.mallDelivery } }));
}

function heroRewardsOf(uid, sid, mailId) {
  const m = box(uid, sid).mails.find(x => Number(x.id) === Number(mailId));
  return !m || deferred(m,sid) || m.claimed ? [] : (m.heroRewards || []).map(pair => pair.slice());
}
function heroRewardsAll(uid, sid) {
  return box(uid, sid).mails.filter(m => !deferred(m,sid) && !m.claimed).flatMap(m => m.heroRewards || []).map(pair => pair.slice());
}

module.exports = {
  heroRewardsOf, heroRewardsAll, mallDeliveries,
  inbox, outbox, info, claim, claimAll, claimAllQuery, rewardsOf, markAllRead,
  notify, contacts, unclaimedCount, reset, send, flush, grantOf, grantAll, remove, list, visibleList, FILE,
};
