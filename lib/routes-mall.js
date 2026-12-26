'use strict';
/**
 * B. 充值商城侧（文档 ⑯–⑱，端口 5092）
 *
 *   GET  /mall                    玩家中心（商品列表 + 下单 + 模拟收银台 + 到账状态）
 *   GET  /api/goods               商品列表（带账号参数时返回该角色的限购/解锁状态）
 *   GET  /api/heroes              可选五星武将目录（给「满红指定武将」用）
 *   POST /api/order/create        创建订单（校验商品 / 角色 / 限购 / 解锁 / 指定武将）
 *   POST /api/pay/mock            模拟支付平台确认支付 → 回调 /api/pay/notify
 *   POST /api/pay/notify          支付平台回调：写 Tb_user_pay_notify（read=0）
 *   GET  /api/order/:sn           查订单状态（pending → paid → delivered / failed）
 *   GET  /api/orders              某账号最近订单
 *   GET  /api/pay-notifies        Tb_user_pay_notify 表内容
 *
 * 到账链路（文档 ⑱）：支付回调落库（read=0） → 游戏服轮询（server.js 定时器每 1.5s 调
 * deliverPendingPay） → 按 goodsid 发货 → read=1 并推 90005。
 */

const crypto = require('crypto');
const { Router } = require('./http');
const pages = require('./pages');
const store = require('./store');
const logger = require('./logger');
const servers = require('./servers');
const world = require('./world');
const shujie = require('./shujiepay');
const payAuth = require('./shujie-auth');
const wallet = require('./mall-wallet');
const mallSso = require('./mall-sso');
const cdk = require('./cdk');

const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

/* ================= 商城商品配置 =================
 * 价格单位：元；amount 为到账数量。
 *   dailyLimit → 每日限购 N 次（按北京时间自然日 0 点重置）
 *   once       → 永久限购 1 次
 *   都不填     → 不限购（仅 0 元测试商品）
 *   requireGoodId → 需先购买过该 goodId 才解锁
 *   kind: reserve 预备兵 / res 单项资源 / resall 四项资源各若干 / hufu 虎符 / yufu 玉符 / skill 战法经验 / hero 满红指定武将(进阶5)
 */
function skinMallGoods() {
  try {
    return require('./city-skin').skins().map((s, i) => ({
      goodId: Number(s.goodId) || (20 + i),
      name: s.goodName || ('城池皮肤·' + (s.name || s.id)),
      price: Number(s.price) || 0,
      kind: 'skin',
      skinType: 'city',
      skinId: String(s.id),
      skinName: String(s.name || s.id),
      once: s.once !== false,
      test: !!s.test,
    }));
  } catch (_e) { return []; }
}
function appearanceMallGoods() {
  try { return require('./appearance-skin').mallGoods(); } catch (_e) { return []; }
}

const MALL_GOODS = [
  { goodId: 90002, name: '1000预备兵', price: 0.10, kind: 'reserve', amount: 1000, dailyLimit: 6 },
  // 2026-12-24 四通玉符充值档位（正价数量 + 首次购买双倍额外赠送）
  { goodId: 1, name: '600四通玉符',   price: 6,   kind: 'yufu', amount: 600,   firstBonus: 600 },
  { goodId: 2, name: '3000四通玉符',  price: 30,  kind: 'yufu', amount: 3000,  firstBonus: 3000 },
  { goodId: 3, name: '9800四通玉符',  price: 98,  kind: 'yufu', amount: 9800,  firstBonus: 9800 },
  { goodId: 4, name: '19800四通玉符', price: 198, kind: 'yufu', amount: 19800, firstBonus: 19800 },
  { goodId: 5, name: '32800四通玉符', price: 328, kind: 'yufu', amount: 32800, firstBonus: 32800 },
  { goodId: 6, name: '64800四通玉符', price: 648, kind: 'yufu', amount: 64800, firstBonus: 64800 },
  { goodId: 7,  name: '100万虎符',        price: 60,  kind: 'hufu',    amount: 1000000, once: true },
  { goodId: 8,  name: '100万玉符',        price: 99,  kind: 'yufu',    amount: 1000000, dailyLimit: 3 },
  // ↓ 测试期间开放的 0 元商品（不限购）
  { goodId: 9,  name: '100万虎符',        price: 0,   kind: 'hufu',    amount: 1000000, test: true },
  { goodId: 10, name: '10万预备兵',       price: 0,   kind: 'reserve', amount: 100000,  test: true },
  { goodId: 11, name: '10万战法经验',     price: 0,   kind: 'skill',   amount: 100000,  test: true },
  { goodId: 12, name: '200万各项资源',    price: 0,   kind: 'resall',  amount: 2000000, test: true },
  // 2026-12-24 下架 14「全拆解战法」：0 元测试商品一键解锁全部可拆解战法，先停售。
  // { goodId: 14, name: '全拆解战法', price: 0, kind: 'all_skills', amount: 1, once: true, test: true },
  // 2026-12-23 下架 90003「S1全五星武将·二红测试礼包」：一次发 278 张五星卡，
  // 买两三次就把号灌到 500+ 张，客户端卡库撑爆、「武将」面板点不开，先停售。
  // { goodId: 90003, name: 'S1全五星武将·二红测试礼包', price: 0, kind: 'hero_bundle', amount: 1, test: true, season: 's1' },

  // 2026-12-24 下架 13「自选五星武将」：0 元测试商品直接领满进阶 5 五星武将，先停售。
  // { goodId: 13, name: '自选五星武将',     price: 0,   kind: 'hero',    amount: 1,       test: true },
  { goodId: 90001, name: '御龙卡框', price: 0, kind: 'border' },
  // ↓ 城邑外观（data/city_skins.json 配置，goodId 从 20 起）
  ...skinMallGoods(),
  // ↓ 连胜播报 / 要塞外观（data/appearance_skins.json 配置，goodId 从 26 起）
  ...appearanceMallGoods(),
];

const RES_NAME = { wood: '木材', stone: '石头', iron: '铁', food: '粮食' };
/* 阵营编码：hero_cfg.f3 —— 1 汉 2 魏 3 蜀 4 吴 5 群 6 晋（同名武将靠阵营区分，如吕布有 7 张同名卡） */
const CAMP_NAME = { 0: '未定', 1: '汉', 2: '魏', 3: '蜀', 4: '吴', 5: '群', 6: '晋' };
const campNameOf = (code) => CAMP_NAME[Number(code) || 0] || '未定';
const RES_KEYS = ['wood', 'stone', 'iron', 'food'];

function fmtNum(n) {
  return String(Math.floor(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

/* ---------------- 五星武将目录 ---------------- */
let heroCatCache = null;
function heroCatalog() {
  if (heroCatCache) return heroCatCache;
  let cfg = {}, stars = {}, custom = { isCustom: () => false };
  try { cfg = require('../data/hero_cfg.json'); } catch (_) {}
  try { stars = require('../data/hero_star.json'); } catch (_) {}
  try { custom = require('./custom-heroes'); } catch (_) {}
  const ids = [...new Set(Object.keys(cfg))].filter((id) => {
    const h = cfg[id];
    if (!h || !h.name) return false;
    try { if (custom.isCustom(id)) return false; } catch (_) {}
    try { if (!world.isRealHero(id)) return false; } catch (_) {}
    return Number(stars[id] || Number(h.f4) + 1) === 5;
  }).map(Number);
  const CAMP_ORDER = { 2: 0, 3: 1, 4: 2, 5: 3, 1: 4, 6: 5, 0: 6 };
  heroCatCache = ids
    .map((id) => {
      const camp = Number(cfg[id].f3) || 0;
      return { id, name: String(cfg[id].name), camp, campName: campNameOf(camp) };
    })
    .sort((a, b) => (CAMP_ORDER[a.camp] - CAMP_ORDER[b.camp]) || a.name.localeCompare(b.name, 'zh-Hans-CN') || a.id - b.id);
  return heroCatCache;
}
function heroNameOf(heroId) {
  const h = heroCatalog().find((x) => Number(x.id) === Number(heroId));
  return h ? h.name : String(heroId || '');
}
/** 带阵营的全名，用于到账文案与订单，避免同名武将看不出是哪一张 */
function heroFullName(heroId) {
  const h = heroCatalog().find((x) => Number(x.id) === Number(heroId));
  return h ? `${h.name}·${h.campName}` : String(heroId || '');
}

/* ---------------- 商品视图 ---------------- */
function s1BundleIds() {
  const config = require('../config/s1-mall-heroes.json');
  const ids = config.heroIds.map(Number);
  const stars = require('../data/hero_star.json');
  if (!ids.length || new Set(ids).size !== ids.length ||
      ids.some(id => !world.isRealHero(id) || Number(stars[id]) !== 5))
    throw new Error('S1 武将礼包名单配置无效');
  return ids;
}
function bundleAllowed(g, server) {
  return !g.season || (!!server && require('./season-rules').seasonId(server) === g.season);
}
function localServerInfo(sid) { return servers.list()[Number(sid) - 1] || null; }

function rewardTextOf(g, heroName, firstBonus, totalAmount) {
  const bonus = Math.max(0, Math.trunc(Number(firstBonus) || 0));
  const amount = totalAmount != null ? Math.max(0, Math.trunc(Number(totalAmount) || 0)) : (Number(g.amount) || 0) + bonus;
  const n = fmtNum(amount);
  switch (g.kind) {
    case 'reserve': return `预备兵 +${n}`;
    case 'res': return `${RES_NAME[g.resKey] || g.resKey} +${n}`;
    case 'resall': return `木材/石头/铁/粮食 各 +${n}`;
    case 'hufu': return `虎符 +${n}`;
    case 'yufu': return `四通玉符 +${n}` + (bonus > 0 ? `（含首次购买双倍奖励 +${fmtNum(bonus)}）` : '');
    case 'all_skills': return '全部可拆解战法解锁并完成研究，保留已有学习记录';
    case 'skill': return `战法经验 +${n}`;
    case 'item': {
      let nm = '';
      try { nm = require('./item-whitelist').nameOf(g.itemId); } catch (_) {}
      return `道具 ${nm || g.itemId} ×${n}`;
    }
    case 'border': return (heroName ? '御龙卡框·' + heroName : '御龙卡框') + '（选择武将直接解锁）';
    case 'hero_bundle': return 'S1 五星武将每位 1 张，均为 2 红（进阶 2 阶），共 ' + s1BundleIds().length + ' 张';
    case 'hero': return heroName ? `满红武将·${heroName}（进阶 5 阶）×1` : '自选五星武将 ×1（阵营自选 · 到账满进阶 5）';
    case 'skin': {
      const marchLabel = {march_line:'行军线',march_flag:'行军旗',march_plate:'行军铭牌'}[g.skinType];
      if (marchLabel) return marchLabel + '：' + (g.skinName || g.name) + (g.skinType === 'march_plate' ? '（领取后使用）' : '（领取后在待命部队中绑定）');
      const label = g.skinType === 'winning' ? '连胜播报'
        : (g.skinType === 'fort' ? '要塞外观'
        : (g.skinType === 'hero_dynamic' ? '武将动态皮肤' : '城邑外观'));
      const auto = g.skinType === 'winning' ? '领取后自动使用'
        : (g.skinType === 'hero_dynamic' ? '领取后自动解锁并装配到对应武将' : '领取后自动应用');
      return `${label}：${g.skinName || g.name}（${auto}，可在商城随时切换已拥有外观）`;
    }
    default: return '';
  }
}

/** 北京时间自然日 YYYY-MM-DD */
function todayCST() {
  return new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
}

function goodsList(c, orderServerId) {
  const pay = c ? readPay(c) : null;
  const boughtMap = (pay && pay.goods) || {};
  return MALL_GOODS.filter(g => bundleAllowed(g, servers.get(orderServerId))).map((g) => {
    const boughtTotal = Number(boughtMap[String(g.goodId)] || 0);
    const boughtToday = c && g.dailyLimit ? dailyBoughtOf(c, g.goodId) : 0;
    const firstBonus = firstBonusAvailableOf(g, pay);
    let remain = null;
    let soldOut = false;
    if (g.dailyLimit) { remain = Math.max(0, g.dailyLimit - boughtToday); soldOut = remain <= 0; }
    else if (g.once) { remain = Math.max(0, 1 - boughtTotal); soldOut = remain <= 0; }
    const owned = g.kind === 'skin' && boughtTotal >= 1 && !(c?.mallPendingSkins?.[String(g.goodId)]);
    let applied = false;
    if (g.kind === 'skin' && c) {
      applied = (['winning','fort','hero_dynamic','march_line','march_flag','march_plate'].includes(g.skinType))
        ? require('./appearance-skin').applied(c, g.skinId)
        : String(c.citySkin || '') === String(g.skinId || '');
    }
    // 已拥有的皮肤不再售罄：点击可再次应用（切换外观）
    if (owned) soldOut = false;

    let locked = false;
    let lockReason = '';
    let reqName = '';
    if (g.requireGoodId) {
      const req = MALL_GOODS.find((x) => x.goodId === g.requireGoodId);
      reqName = req ? req.name : ('商品#' + g.requireGoodId);
      const reqBought = Number(boughtMap[String(g.requireGoodId)] || 0);
      if (reqBought < 1) { locked = true; lockReason = `需先购买「${reqName}」解锁`; }
    }

    const parts = [];
    if (g.dailyLimit) parts.push(`每日限购 ${g.dailyLimit} 次`);
    else if (g.once) parts.push('永久限购 1 次');
    else parts.push('不限购');
    if (g.requireGoodId) parts.push(`需先购买「${reqName}」解锁`);
    if (g.test) parts.push('测试期间开放');
    if (g.firstBonus) parts.push(firstBonus > 0 ? '首次购买双倍' : '首次双倍已使用');

    return {
      goodId: g.goodId,
      name: g.name,
      price: g.price,
      kind: g.kind,
      amount: g.amount || 0,
      firstBonus: firstBonus,
      firstBonusAvailable: firstBonus > 0,
      test: !!g.test,
      pickHero: g.kind === 'hero' || g.kind === 'border',
      skinType: g.skinType || '',
      skinId: g.skinId || '',
      skinName: g.skinName || '',
      skinItemId: g.itemId || '',
      owned,
      pendingDelivery: !!c?.mallPendingSkins?.[String(g.goodId)],
      applied,
      limitType: g.dailyLimit ? 'daily' : (g.once ? 'once' : 'none'),
      limit: g.dailyLimit || (g.once ? 1 : 0),
      boughtToday,
      boughtTotal,
      remain,
      soldOut,
      locked,
      lockReason,
      requireGoodId: g.requireGoodId || 0,
      rewardText: rewardTextOf(g, '', firstBonus),
      desc: parts.join('，'),
    };
  });
}

function balancesOf(c) {
  if (!c) return { yufu: 0, hufu: 0, skill: 0, wood: 0, stone: 0, iron: 0, food: 0, reserve: 0 };
  const r = c.res || {};
  return {
    yufu: Number(r.yufu) || 0,
    hufu: Number(r.hufu) || 0,
    skill: Number(r.skill) || 0,
    wood: Number(r.wood) || 0,
    stone: Number(r.stone) || 0,
    iron: Number(r.iron) || 0,
    food: Number(r.food) || 0,
    reserve: Number((c.reserve && c.reserve.count) || 0),
  };
}

/**
 * 区服 id → 存档 serverId。
 * 2026-12 转季后区服列表的 id 直接就是存档 serverId（2=群雄逐鹿 / 3=功在当代 / 4=备战区），
 * 以前「按列表序号 +1」的换算会让整条链路错开一个区服（S1 的号被查到 S2 上，新号直接查不到角色）。
 * 仍兼容旧订单：id 不在当前列表里时按历史序号 1..N 或原值处理。
 */
function localServerId(orderId) {
  const list = servers.list();
  const n = Number(orderId) || 0;
  if (list.some((s) => Number(s.id) === n)) return n;
  if (!n) return Number((list[0] || {}).id) || 1;
  if (n >= 1 && n <= list.length) return Number(list[n - 1].id);
  return n;
}

/** 默认区服：优先调用方指定，其次该账号有角色的开放区服，再次第一个开放区服 */
function defaultServerIdFor(accountId, preferred) {
  const list = servers.list();
  const want = Number(preferred) || 0;
  if (want && list.some((s) => Number(s.id) === want)) return want;
  const uid = Number(accountId) || 0;
  if (uid) {
    // 该账号上次成功进入的区服最可信（曾因恒取第一个开放区服，S1 玩家被默认成 S2）
    const last = Number(require('./last-server').get(uid)) || 0;
    if (last && list.some((s) => Number(s.id) === last)) return last;
  }
  if (uid) {
    for (const s of list) {
      if (s.status === 'maintenance') continue;
      try { if (world.getCharacter(uid, Number(s.id))) return Number(s.id); } catch (e) { /* ignore */ }
    }
  }
  const open = list.find((s) => s.status !== 'maintenance') || list[0] || {};
  return Number(open.id) || 1;
}

/** 取真实角色：昵称/等级一律以存档为准，不再写死原服玩家 */
function roleOf(sdkuid, orderServerId) {
  const uid = Number(sdkuid) || 0;
  if (!uid) return null;
  try { return world.getCharacter(uid, localServerId(orderServerId)) || null; } catch (e) { return null; }
}

function yufuOf(c) {
  return (c && c.res && Number(c.res.yufu)) || 0;
}

/**
 * 角色上的充值记录：c.recharge = { rmb, count, goods:{goodId:累计次数}, firstBonus:{}, daily:{date,goods:{goodId:当日次数}}, lastAt }
 * daily 只记北京时间当天；跨天读取时 dailyBoughtOf 会视为 0，charPay 时重置。
 */
function readPay(c) {
  return (c && c.recharge && typeof c.recharge === 'object') ? c.recharge : { rmb: 0, count: 0, goods: {} };
}
function charPay(c) {
  if (!c.recharge || typeof c.recharge !== 'object') c.recharge = { rmb: 0, count: 0, goods: {} };
  const p = c.recharge;
  if (!p.goods || typeof p.goods !== 'object') p.goods = {};
  if (!p.firstBonus || typeof p.firstBonus !== 'object') p.firstBonus = {};
  const day = todayCST();
  if (!p.daily || typeof p.daily !== 'object' || p.daily.date !== day || !p.daily.goods || typeof p.daily.goods !== 'object') {
    p.daily = { date: day, goods: {} };
  }
  return p;
}
function firstBonusAvailableOf(good, pay) {
  if (!good || !(Number(good.firstBonus) > 0)) return 0;
  const gid = String(good.goodId);
  const used = pay && pay.firstBonus && pay.firstBonus[gid];
  if (used) return 0;
  const bought = Number((pay && pay.goods && pay.goods[gid]) || 0);
  return bought === 0 ? Math.trunc(Number(good.firstBonus)) : 0;
}

function dailyBoughtOf(c, goodId) {
  const d = c && c.recharge && c.recharge.daily;
  if (!d || d.date !== todayCST()) return 0;
  return Number((d.goods || {})[String(goodId)] || 0);
}

function newOrderSn() {
  let sn;
  do { sn = 'SN' + crypto.randomBytes(16).toString('hex'); } while (store.orders.has(sn));
  return sn;
}

let notifySeq = 0;
function nextPayNotifyId() {
  const used = new Set(store.payNotifies.map((r) => Number(r.id)));
  do { notifySeq = Math.max(notifySeq, Number(store.payNotifySeq) || 0) + 1; store.payNotifySeq = notifySeq; } while (used.has(notifySeq));
  return notifySeq;
}

function orderView(o, c) {
  const v = {
    orderSn: o.orderSn,
    kind: o.kind || '',
    payChannel: o.payChannel || '',
    session: o.session,
    status: o.status || (o.paid ? 'paid' : 'pending'),
    goodId: o.goodId,
    name: o.name || '',
    price: o.price || 0,
    rewardText: o.rewardText || '',
    heroId: o.heroId || 0,
    heroName: o.heroName || '',
    consumesn: o.consumesn || '',
    createdAt: o.createdAt || 0,
    paidAt: o.paidAt || 0,
    deliveredAt: o.deliveredAt || 0,
    deliverDesc: o.deliverDesc || '',
    makeup: !!o.makeup,
    error: o.error || '',
  };
  if (c) v.balance = balancesOf(c);
  return v;
}

/* ---------------- 发货：按商品类型写存档并生成 90005 推送帧 ---------------- */
/**
 * 给角色发放商品，返回 { desc, frames, extra }。
 * frames 形如 [[90005, ops, note], ...]，由上层 pushFramesTo 推送。
 */
function grantGood(c, sid, good, heroId) {
  const uid = c.userid;
  const schema = require('./schema99991');
  const amount = Math.trunc(Number(good.amount) || 0);
  const frames = [];
  const extra = {};
  let desc = rewardTextOf(good, heroId ? heroNameOf(heroId) : '');

  if (good.kind === 'reserve') {
    // 预备兵在主城 Tb_user_city（redif_cur / redif_max）；加库存的同时抬高上限，避免被容量裁掉
    const reserve = require('./recruitment').reserve(c);
    reserve.count = Number(reserve.count || 0) + amount;
    if (reserve.count > Number(reserve.max || 0)) {
      reserve.max = reserve.count;
      reserve.baseMax = Math.max(Number(reserve.baseMax) || 0, reserve.max - (Number(reserve.added) || 0));
    }
    world.saveChars(c);
    frames.push([90005, [schema.updateRow('Tb_user_city', world.userCityRow(c))], '商城到账：预备兵']);
    desc = `预备兵 +${fmtNum(amount)}（累计 ${fmtNum(reserve.count)}）`;
    extra.reserve = reserve.count;
  } else if (good.kind === 'res') {
    const k = good.resKey;
    const r0 = world.ensureRes(c);
    const capKey = k + 'Max';
    const target = Number(r0[k] || 0) + amount;
    if (target > (Number(r0[capKey]) || 0)) r0[capKey] = target;
    const r = world.addRes(uid, sid, { [k]: amount });
    const row = r && r.char ? schema.resRow(r.char) : null;
    if (row) frames.push([90005, [schema.updateRow('Tb_user_res', row)], '商城到账：' + RES_NAME[k]]);
    desc = `${RES_NAME[k]} +${fmtNum(amount)}（当前 ${fmtNum(r0[k])}）`;
  } else if (good.kind === 'resall') {
    const r0 = world.ensureRes(c);
    const delta = {};
    for (const k of RES_KEYS) {
      delta[k] = amount;
      const capKey = k + 'Max';
      const target = Number(r0[k] || 0) + amount;
      if (target > (Number(r0[capKey]) || 0)) r0[capKey] = target;
    }
    const r = world.addRes(uid, sid, delta);
    const row = r && r.char ? schema.resRow(r.char) : null;
    if (row) frames.push([90005, [schema.updateRow('Tb_user_res', row)], '商城到账：四项资源']);
    desc = `木材/石头/铁/粮食 各 +${fmtNum(amount)}`;
  } else if (good.kind === 'hufu') {
    const g = world.giveCurrency(uid, sid, { hufu: amount });
    if (!g || !g.ok) throw new Error('giveCurrency 失败');
    frames.push([90005, [schema.updateRow('Tb_user', g.userRow)], '商城到账：虎符']);
    desc = `虎符 +${fmtNum(amount)}（当前 ${fmtNum(g.hufu)}）`;
    extra.hufu = amount;
  } else if (good.kind === 'yufu') {
    // 玉符（充值货币）写 Tb_user.yuan_bao_cur，顶栏立即刷新
    const g = world.giveCurrency(uid, sid, { yufu: amount });
    if (!g || !g.ok) throw new Error('giveCurrency 失败');
    frames.push([90005, [schema.updateRow('Tb_user', g.userRow)], '商城到账：玉符']);
    desc = `玉符 +${fmtNum(amount)}（当前 ${fmtNum(g.yufu)}）`;
    extra.yufu = amount;
  } else if (good.kind === 'all_skills') {
    const result = require('./test-grants').grantAllSkills(c);
    frames.push(...result.frames);
    desc = `已解锁并完成研究 ${result.count} 个可拆解战法`;
    extra.skillCount = result.count;
  } else if (good.kind === 'skill') {
    const r0 = world.ensureRes(c);
    r0.skill = Number(r0.skill || 0) + amount;
    world.saveChars(c);
    const row = schema.resRow(c);
    if (row) frames.push([90005, [schema.updateRow('Tb_user_res', row)], '商城到账：战法经验']);
    desc = `战法经验 +${fmtNum(amount)}（当前 ${fmtNum(r0.skill)}）`;
    extra.skill = amount;
  } else if (good.kind === 'item') {
    const iid = Number(good.itemId) || 0;
    let known = false;
    try { known = require('./item-whitelist').isKnown(iid); } catch (_) { known = false; }
    if (!known) throw new Error('道具未在客户端白名单中：' + iid);
    const r = world.addItem(uid, sid, iid, amount);
    if (!r || !r.ok) throw new Error('道具发放失败');
    const c2 = r.char || world.getCharacter(uid, sid) || c;
    const row = schema.itemRow(c2, r.item);
    if (row) {
      frames.push([90005, [r.created ? [1, 'Tb_user_item', row] : schema.updateRow('Tb_user_item', row)], 'CDK到账：道具']);
    }
    desc = `道具 ${iid} ×${fmtNum(amount)}（当前 ${fmtNum(r.item.num)}）`;
    extra.itemId = iid;
  } else if (good.kind === 'hero') {
    const added = world.addHero(uid, sid, heroId, { level: 1, deferSave: true });
    if (!added || !added.hero) throw new Error('addHero 失败');
    const h = added.hero;
    const c2 = added.char || world.getCharacter(uid, sid);
    h.advanceNum = 5;                     // 满红：进阶 5 阶
    h.hpMax = world.heroHpMax(h, c2);
    world.saveChars(c);
    const ops = [];
    for (const row of schema.heroRows(c2, [h])) ops.push([1, 'Tb_hero', row]);
    const tempRow = schema.heroTempRow(c2, h);
    if (tempRow) ops.push([1, 'Tb_hero_temp', tempRow]);
      if (ops.length) frames.push([90005, ops, '商城到账：满红武将 ' + heroFullName(heroId)]);
    desc = `满红武将·${heroFullName(heroId)}（武将ID ${h.id}，进阶 5 阶）×1`;
    extra.heroId = heroId;
    extra.herouid = h.id;
  } else if (good.kind === 'skin') {
    const isNewAppearance = ['winning','fort','hero_dynamic','march_line','march_flag','march_plate'].includes(good.skinType);
    const res = isNewAppearance
      ? require('./appearance-skin').apply(c, sid, good.skinId)
      : require('./city-skin').applySkin(c, sid, good.skinId);
    for (const f of res.frames) frames.push(f);
    desc = res.desc;
    extra.skinId = good.skinId;
    extra.skinType = good.skinType || 'city';
  } else {
    throw new Error('未知商品类型 ' + good.kind);
  }
  return { desc, frames, extra };
}

/* 商城订单先投递邮件。邮件附件只展示，实际发奖由领取处理。 */
function sendMallMail(c, sid, good, heroId, count, sourceKey, firstBonus = 0) {
  const mail = require('./mail');
  const n = Math.max(1, Math.trunc(Number(count) || 1));
  if (!Number.isSafeInteger(n) || n > 1000 || (['skin', 'all_skills'].includes(good.kind) && n !== 1)) throw new Error('商品数量无效');
  const bonus = Math.max(0, Math.trunc(Number(firstBonus) || 0));
  const amount = (Number(good.amount) || 0) * n + bonus;
  const ids = { reserve: 10, hufu: 98, yufu: 99, skill: 18 };
  const resIds = { wood: 1, stone: 2, iron: 3, food: 4 };
  let reward = [];
  if (ids[good.kind]) reward = [[ids[good.kind], amount]];
  else if (good.kind === 'res') reward = [[resIds[good.resKey], amount]];
  else if (good.kind === 'resall') reward = Object.values(resIds).map(id => [id, amount]);
  if (!bundleAllowed(good, localServerInfo(sid))) throw new Error('商品仅限 S1 赛季');
  if (good.kind === 'hero_bundle' && n !== 1) throw new Error('礼包数量无效');
  const attachText = good.kind === 'hero_bundle' ? s1BundleIds().map(id => `hero,${id},1`).join(';') + ';'
    : good.kind === 'hero' ? `hero,${heroId},${n};`
    : good.kind === 'skin' && Number(good.itemId) > 0 ? `hero,${good.itemId},1;` : undefined;
  const m = mail.send(c.userid, sid, { sourceKey, title: '商城购买奖励', from: '商城',
    body: `您购买的「${good.name}」×${n} 已送达，请点击领取。
${rewardTextOf(good, heroId ? heroNameOf(heroId) : '', bonus, amount)}` +
      (['skin', 'all_skills'].includes(good.kind) && !attachText ? '\n<grant_mail_attachments></grant_mail_attachments>' : ''),
    reward, attachText, mallDelivery: Object.assign({ goodId: good.goodId, heroId: Number(heroId) || 0, count: n },
      bonus > 0 ? { amount, firstBonus: bonus } : {}) });
  if (good.kind === 'skin' && !m.claimed) {
    c.mallPendingSkins ||= {};
    c.mallPendingSkins[String(good.goodId)] = true;
  }
  world.saveChars(c);
  return m;
}

function pushMallMail(c, sid, m) {
  try {
    const rows = require('./mail-rows');
    require('./tcp').pushFramesTo(c.userid, sid, [
      [90005, [[1, 'Tb_mail_send', rows.sendRow(m)], [1, 'Tb_mail_receive', rows.recvRow(m, c.userid)]], '商城奖励邮件'],
      [3758, [[m.id, m.from, m.title, m.time]], '商城邮件通知'],
    ]);
  } catch (e) { logger.system('商城邮件推送失败：' + e.message, { level: 'warn' }); }
}

/* 邮件领取时复用原商品发奖逻辑，保留资源上限、满红和外观处理。 */
function fulfillMallMail(uid, sid, delivery) {
  const c = world.getCharacter(uid, sid);
  const good = MALL_GOODS.find(g => Number(g.goodId) === Number(delivery?.goodId));
  const count = Number(delivery?.count);
  if (!c || !good || !Number.isSafeInteger(count) || count < 1 || count > 1000) throw new Error('商城附件无效');
  const heroId = Number(delivery.heroId) || 0;
  if (good.kind === 'hero' && !heroCatalog().some(h => h.id === heroId)) throw new Error('武将无效');
  if (['skin', 'all_skills'].includes(good.kind) && count !== 1) throw new Error('商品数量无效');
  if (!bundleAllowed(good, localServerInfo(sid))) throw new Error('商品仅限 S1 赛季');
  if (good.kind === 'hero_bundle' && count !== 1) throw new Error('礼包数量无效');
  const frames = [];
  let desc = '';
  if (good.kind === 'hero_bundle') {
    const ids = s1BundleIds();
    const added = [];
    for (const id of ids) {
      const r = world.addHero(uid, sid, id, { level: 1, deferSave: true });
      if (!r || !r.hero) throw new Error('添加武将失败');
      r.hero.advanceNum = 2;
      r.hero.hpMax = world.heroHpMax(r.hero, c);
      added.push(r.hero);
    }
    const schema = require('./schema99991');
    const rows = schema.heroRowsWithTemp(c, added);
    const ops = rows.heroRows.map(row => [1, 'Tb_hero', row]);
    for (const row of rows.heroTempRows) ops.push([1, 'Tb_hero_temp', row]);
    frames.push([90005, ops, '商城到账：S1 二红武将礼包']);
    desc = `S1 五星武将 ${added.length} 张，均为 2 红`;
  } else if (good.kind === 'hero') {
    for (let i = 0; i < count; i++) {
      const r = grantGood(c, sid, good, heroId);
      frames.push(...r.frames); desc = r.desc;
    }
  } else {
    const paidAmount = Number(delivery && delivery.amount);
    const amount = Number.isSafeInteger(paidAmount) && paidAmount >= 0
      ? paidAmount : (Number(good.amount) || 0) * count;
    const r = grantGood(c, sid, { ...good, amount }, heroId);
    frames.push(...r.frames); desc = r.desc;
  }
  if (good.kind === 'skin' && c.mallPendingSkins) delete c.mallPendingSkins[String(good.goodId)];
  world.saveChars(c);
  return { got: [desc], pushes: frames };
}

/* ---------------- ⑱ 游戏服轮询发货 ---------------- */

/** 找回调记录对应的角色：优先后台订单里的 serverId，其次遍历区服 */
function pickCharForPay(rec, order) {
  const uid = Number(rec.userid) || 0;
  if (!uid) return null;
  const tried = {};
  if (Number(order?.goodId) === 90003) {
    if (!servers.get(order.serverId)) return null;
    const sid = localServerId(order.serverId);
    const c = world.getCharacter(uid, sid);
    return c ? { c, sid } : null;
  }
  const cands = [];
  if (order && order.serverId) cands.push(Number(order.serverId));
  if (rec.serverId) cands.push(Number(rec.serverId));
  servers.list().forEach((s) => cands.push(localServerId(s.id)));
  for (const sid of cands) {
    if (!sid || tried[sid]) continue;
    tried[sid] = 1;
    let c = null;
    try { c = world.getCharacter(uid, sid); } catch (_) { c = null; }
    if (c) return { c, sid };
  }
  return null;
}

function failDeliver(rec, order, reason) {
  if (order && order.paymentProvider === 'balance') wallet.refund(order.orderSn);
  rec.read = 1;
  rec.lastError = reason;
  rec.deliveredAt = Date.now();
  if (order) { order.status = 'failed'; order.error = reason; }
  store.saveMall();
  logger.system(`⑱ 充值回调 ${rec.sn || '#' + rec.id} 商品 ${rec.goodsid} 未发货：${reason}`, { level: 'warn' });
}

function deliverOnePay(rec) {
  if (Number(rec.read) === 1) return;
  const order = rec.sn ? store.orders.get(String(rec.sn)) : null;
  const found = pickCharForPay(rec, order);
  if (!found) {
    rec.lastError = '找不到角色';
    if (rec._loggedMissing !== 1) {
      rec._loggedMissing = 1;
      logger.system(`⑱ 充值回调 ${rec.sn || '#' + rec.id} 未找到账号 ${rec.userid} 的角色，read 保持 0 等待重试`, { level: 'warn' });
    }
    return;
  }
  const { c, sid } = found;
  const good = MALL_GOODS.find((g) => Number(g.goodId) === Number(rec.goodsid));
  if (!good) return failDeliver(rec, order, '未知商品 ID ' + rec.goodsid);

  const gid = String(good.goodId);
  const cnt = Math.max(1, Number(rec.goodscount) || 1);
  const pay = charPay(c); // 顺便把跨天的 daily 计数重置
  const boughtTotal = Number(pay.goods[gid] || 0);
  const boughtToday = Number((pay.daily.goods || {})[gid] || 0);
  const firstBonus = firstBonusAvailableOf(good, pay);

  if (!bundleAllowed(good, localServerInfo(sid)))
    return failDeliver(rec, order, '商品仅限 S1 赛季');
  // 发货前再校验一遍（防止绕过下单直接回调）
  if (good.requireGoodId) {
    const req = MALL_GOODS.find((x) => x.goodId === good.requireGoodId);
    if (!(Number(pay.goods[String(good.requireGoodId)] || 0) >= 1)) {
      return failDeliver(rec, order, `未解锁：需先购买「${req ? req.name : '商品#' + good.requireGoodId}」`);
    }
  }
  if (good.once && boughtTotal >= 1) return failDeliver(rec, order, '超过限购（永久限购 1 次）');
  if (good.dailyLimit && boughtToday >= good.dailyLimit) return failDeliver(rec, order, `今日已购满（每日限购 ${good.dailyLimit} 次）`);

  let heroId = 0;
  let heroName = '';
  if (good.kind === 'hero') {
    heroId = Number(order && order.heroId) || 0;
    const hh = heroId ? heroCatalog().find((h) => h.id === heroId) : null;
    if (!hh) return failDeliver(rec, order, '未指定有效的五星武将');
    heroName = hh.name;
  }

  if (!Number.isSafeInteger(cnt) || cnt > 1000 || (good.once && boughtTotal + cnt > 1) ||
      (good.dailyLimit && boughtToday + cnt > good.dailyLimit) || (['skin', 'all_skills'].includes(good.kind) && cnt !== 1)) {
    return failDeliver(rec, order, '购买数量超过限购');
  }
  let rewardMail;
  try {
    rewardMail = sendMallMail(c, sid, good, heroId, cnt, 'mall-pay:' + rec.id + ':' + (rec.sn || ''), firstBonus);
  } catch (e) {
    logger.system('商城发信失败：' + e.message, { level: 'error' });
    return;
  }
  const result = { desc: '奖励已发送至游戏邮件，请领取', extra: {}, frames: [] };
  pushMallMail(c, sid, rewardMail);

  // 记账（累计 + 当日）
  if (firstBonus > 0) { pay.firstBonus ||= {}; pay.firstBonus[gid] = 1; }
  pay.goods[gid] = boughtTotal + cnt;
  if (good.dailyLimit) pay.daily.goods[gid] = boughtToday + cnt;
  pay.count = Number(pay.count || 0) + cnt;
  pay.rmb = Number(pay.rmb || 0) + Number(good.price || 0) * cnt;
  pay.lastAt = Date.now();
  world.saveChars(c);

  rec.read = 1;
  rec.deliveredAt = Date.now();
  rec.delivered = result.desc;
  rec.deliveredYufu = 0;
  rec.deliveredHufu = result.extra.hufu || 0;
  rec.heroId = heroId || 0;
  rec.herouid = result.extra.herouid || 0;
  rec.serverId = sid;
  delete rec.lastError;
  if (order) {
    order.status = 'delivered';
    order.deliveredAt = rec.deliveredAt;
    order.deliverDesc = result.desc;
    order.consumesn = order.consumesn || rec.consumesn;
    if (heroName) order.heroName = heroName;
  }

  try {
    const tcp = require('./tcp');
    if (result.frames && result.frames.length) {
      tcp.pushFramesTo(c.userid, sid, result.frames.map(([cmd, ops, note]) => [cmd, ops, note || ('商城到账：' + good.name)]));
    }
  } catch (e) {
    logger.system(`⑱ 充值到账推送失败：${e.message}`, { level: 'error' });
  }

  store.saveMall();
  logger.system(
    `⑱ 充值到账：账号 ${c.userid}（${c.name || ''}）订单 ${rec.sn || '-'}「${good.name}」→ ${result.desc}，read=1`,
    { level: 'success' }
  );
}

function walletOwner(o) {
  return o && /^[a-f0-9]{64}$/.test(o.paymentProfile || '') &&
    /^\d{1,16}$/.test(String(o.accountId)) && /^\d{1,10}$/.test(String(o.serverId))
    ? o.paymentProfile + ':' + o.accountId + ':' + o.serverId : '';
}
function finishBalanceOrder(o) {
  const entry = wallet.get(o.orderSn);
  if (!entry || entry.kind !== 'spend' || entry.owner !== walletOwner(o) ||
      entry.cents !== Math.round(Number(o.price) * 100)) throw new Error('余额流水不匹配');
  if (o.status !== 'pending') return;
  const now = Date.now();
  const rec = { id: nextPayNotifyId(), userid: String(o.accountId), sn: o.orderSn,
    consumesn: 'BAL' + o.orderSn, pay_channel: 'balance', app_channel: 'wallet',
    goodsid: o.goodId, goodscount: 1, read: 0, createdAt: now, serverId: o.serverId };
  o.status = 'paid'; o.paidAt = now; o.payChannel = 'balance'; o.consumesn = rec.consumesn;
  store.payNotifies.unshift(rec);
  try { store.saveMallStrict(); } catch (e) {
    store.payNotifies.splice(store.payNotifies.indexOf(rec), 1);
    o.status = 'pending'; delete o.paidAt; delete o.payChannel; delete o.consumesn;
    throw e;
  }
}

/** 扫 Tb_user_pay_notify：把 read=0 的记录逐条发货（server.js 每 1.5s 调一次） */
function deliverPendingPay() {
  // 崩溃发生在余额扣款后、发货通知保存前时，按流水恢复订单。
  for (const o of store.orders.values()) {
    if (o.paymentProvider !== 'balance' || o.status !== 'pending') continue;
    try {
      if (wallet.get(o.orderSn)) finishBalanceOrder(o);
      else if (Date.now() - o.createdAt > 60000) { o.status = 'expired'; store.saveMallStrict(); }
    } catch (e) { logger.system('余额订单恢复失败：' + e.message, { level: 'error' }); }
  }
  const list = store.payNotifies.slice().reverse(); // 从旧到新
  let n = 0;
  for (const rec of list) {
    if (Number(rec.read) === 1) continue;
    try { deliverOnePay(rec); n += 1; } catch (e) {
      logger.system(`⑱ 充值发货异常：${e.message}`, { level: 'error' });
    }
  }
  return n;
}

/* ---------------- 路由 ---------------- */

function buildMallRouter(cfg) {
  const payment = shujie.config();
  const confirming = new Map();
  const r = new Router('mall');
  require('./trade-platform').mount(r, cfg);

  // 固定商城主视觉，浏览器可缓存图片。
  r.get('/mall-art/imperial-palace-v1.jpg', (ctx) => {
    const file = require('path').join(__dirname, '..', 'public', 'mall-art', 'imperial-palace-v1.jpg');
    require('fs').readFile(file, (err, data) => {
      if (err) return ctx.text('Not found', 'text/plain', 404);
      ctx.res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'public, max-age=86400' });
      ctx.res.end(data);
    });
  });

  // 商城排行榜与游戏内共用同一份统计和结算数据。
  r.get('/mall/rankings', (ctx) => ctx.html(require('./leaderboard-page').page()));
  r.get('/api/leaderboard', (ctx) => {
    const q = ctx.query;
    const sid = Number(q.serverId) || Number(servers.list()[0]?.id);
    const server = servers.get(sid);
    if (!server) return ctx.json({ code: 404, msg: '区服不存在' }, 404);
    const metric = String(q.metric || 'power'), period = String(q.period || 'daily');
    if (!['power','merit','siege','land'].includes(metric) || !['daily','season'].includes(period))
      return ctx.json({ code: 400, msg: '排行榜参数无效' }, 400);
    try {
      const view = require('./leaderboard').get().view(sid, metric, period);
      const role = roleOf(q.accountId || q.userId, sid);
      const uid = Number(role?.userid) || 0;
      const me = uid ? view.rows.find(row => row.uid === uid) : null;
      ctx.res.setHeader('Cache-Control', 'no-store');
      return ctx.json({ code: 200, msg: 'ok', data: {
        serverName: server.name, day: view.day,
        seasonName: require('./season-rules').rulesFor(server).displayName,
        rows: view.rows.slice(0, 300).map(({rank,name,value,uid:id}) => ({rank,name,value,mine:!!uid && id === uid})),
        me: me ? {rank:me.rank,value:me.value} : null
      }});
    } catch (e) {
      logger.system('商城排行榜读取失败：' + e.message, {level:'error'});
      return ctx.json({ code: 503, msg: '排行榜暂不可用' }, 503);
    }
  });

  /* ---------- ⑯ 商城页面 ---------- */
  r.get('/mall', (ctx) => {
    const q = ctx.query;
    if (payment.enabled && !payAuth.transportSecure(ctx.req)) {
      const dest = new URL('/mall', payment.origin);
      dest.search = ctx.url.search;
      return ctx.redirect(dest.toString());
    }
    const secure = payment.enabled || payAuth.transportSecure(ctx.req);
    // 游戏 /pay/recharge 签发的短时效票据：校验通过后换成本域持久会话 cookie，URL 变干净。
    const ssoToken = String(q.sso || '').trim();
    if (ssoToken) {
      const t = mallSso.ticketOf(ssoToken);
      if (t) {
        const sid = Number(t.s) || defaultServerIdFor(String(t.r || t.a), Number(q.serverId) || 0);
        const ticketRole = roleOf(t.r || t.a, sid) || roleOf(t.a, sid);
        const ticketAccount = String((ticketRole && ticketRole.userid) || t.r || t.a);
        const token = mallSso.issueSession({
          accountId: ticketAccount,
          serverId: sid,
          roleId: (ticketRole && ticketRole.userid) || t.r || t.a,
        });
        ctx.res.setHeader('Set-Cookie', mallSso.sessionCookie(token, secure));
        ctx.note(`商城 SSO 登录成功 accountId=${ticketAccount} serverId=${sid} 角色=${ticketRole ? ticketRole.name + '(' + ticketRole.userid + ')' : '未找到'}`);
        const dest = '/mall' + (Number(t.g) ? `?goodId=${Number(t.g)}` : '');
        return ctx.redirect(dest);
      }
      ctx.note('商城 SSO 票据无效或已过期，尝试会话 cookie');
    }
    const sess = mallSso.sessionOf(ctx.req);
    if (!sess) {
      ctx.note('商城访问缺少有效登录会话，已拒绝默认账号兜底');
      return ctx.html('<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>请从游戏内进入商城</title></head><body style="margin:0;background:#0d1319;color:#f5d796;font:16px/1.7 -apple-system,BlinkMacSystemFont,PingFang SC,sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;padding:24px;text-align:center"><div>请从游戏内「充值中心 / 商城」入口进入<br><span style="color:#aaa394;font-size:14px">商城登录已失效，请回到游戏重新打开商城</span></div></body></html>', 400);
    }
    const sid0 = Number(sess.s) || defaultServerIdFor(String(sess.r || sess.a), 0);
    const role = roleOf(sess.r || sess.a, sid0) || roleOf(sess.a, sid0);
    const accountId = String((role && role.userid) || sess.r || sess.a);
    const srv = servers.get(sid0);
    const bal = balancesOf(role);
    ctx.note(`商城会话登录 accountId=${accountId} serverId=${sid0} goodId=${q.goodId || '-'}；角色=${role ? role.name + '(' + role.userid + ')' : '未找到'}，玉符=${bal.yufu} 虎符=${bal.hufu}`);
    ctx.html(
      pages.mallPage({
        query: q,
        paymentEnabled: payment.enabled,
        demoRole: !!role && store.isBuiltinUid(role.userid),
        goods: goodsList(role, sid0),
        heroes: heroCatalog(),
        accountId,
        serverId: sid0,
        userId: (role && role.userid) || Number(sess.r) || 0,
        goodId: Number(q.goodId) || 0,
        role: {
          roleName: (role && role.name) || '未找到角色',
          serverName: srv ? srv.name : `S${sid0}`,
          level: (role && role.level) || 0,
        },
        balance: bal,
        pay: role ? (() => { const p = readPay(role); return { count: Number(p.count || 0), goods: p.goods || {}, rmb: Number(p.rmb || 0), daily: p.daily || null }; })() : null,
      })
    );
  });

  /* ---------- 商城自己的登录 ---------- */
  r.post('/api/auth/login', (ctx) => {
    const b = ctx.body || {};
    const account = String(b.username || b.account || b.phone || '').trim();
    const pwd = String(b.password || '');
    const user = store.findByPhone(account);
    if (!user || (pwd && user.password !== pwd)) {
      ctx.note('商城登录失败');
      return ctx.json({ code: 401, msg: '账号或密码错误' }, 401);
    }
    const token = 'mall_' + md5(account + Date.now()).slice(0, 24);
    ctx.note(`商城登录成功 sdkuid=${user.sdkuid}（与游戏侧是两套登录体系）`);
    ctx.json({ code: 200, msg: 'ok', data: { token, accountId: user.sdkuid, nickname: user.nickname } });
  });

  /* ---------- 查角色所在区服 ---------- */
  r.get('/api/role-servers', (ctx) => {
    const accountId = String(ctx.query.accountId || '').trim();
    if (!accountId) return ctx.json({ code: 400, msg: '缺少 accountId' }, 400);
    const list = servers.list().map((s, i) => {
      const c = roleOf(accountId, s.id);
      return {
        serverId: s.id,
        serverName: s.name,
        serverStatus: s.status,
        roles: c
          ? [{
            roleId: c.userid,
            roleName: c.name || '玩家',
            level: c.level || 1,
            union: '无',
            yufu: yufuOf(c),
            lastLogin: Math.floor(Date.now() / 1000) - 3600,
          }]
          : [],
      };
    });
    ctx.note(`按账号 ${accountId} 查出 ${list.length} 个区服（与区服管理同步）`);
    ctx.json({ code: 200, msg: 'ok', data: list });
  });

  /* ---------- 选角色 / 选区 ---------- */
  r.post('/api/role-servers/select', (ctx) => {
    const b = ctx.body || {};
    const serverId = Number(b.serverId || b.server_id || 0);
    const roleId = Number(b.roleId || b.userId || 0);
    if (!serverId || !roleId) {
      ctx.note('缺少 serverId / roleId');
      return ctx.json({ code: 400, msg: 'serverId 与 roleId 必填' }, 400);
    }
    const entryError = require('./season-entry').entryError(servers.get(serverId));
    if (entryError) return ctx.json({ code: 403, msg: entryError }, 403);
    ctx.note(`已选定 serverId=${serverId} roleId=${roleId}`);
    ctx.json({ code: 200, msg: 'ok', data: { serverId, roleId, selected: true } });
  });

  /* ---------- 获取支付会话（原反查接口，保留） ---------- */
  r.get('/api/auth/paylite-session', (ctx) => {
    const orderSn = newOrderSn();
    const session = 'pl_' + md5(orderSn).slice(0, 28);
    store.orders.set(orderSn, { orderSn, session, createdAt: Date.now(), paid: false, status: 'pending', kind: 'session' });
    ctx.note(`生成支付会话 ${session}，订单号 ${orderSn}`);
    ctx.json({
      code: 200,
      msg: 'ok',
      data: {
        orderSn,
        session,
        payChannel: 'paylite',
        expireAt: Math.floor(Date.now() / 1000) + 900,
        notifyUrl: `http://127.0.0.1:${cfg.mallPort}/api/pay/notify`,
      },
    });
  });

  /* ---------- 商品列表 ---------- */
  r.get('/api/goods', (ctx) => {
    const accountId = String(ctx.query.accountId || ctx.query.userId || '').trim();
    const serverId = Number(ctx.query.serverId || ctx.query.server_id || 0) || ((servers.list()[0] || {}).id || 1);
    const role = accountId ? roleOf(accountId, serverId) : null;
    ctx.json({ code: 200, msg: 'ok', data: goodsList(role, serverId), balance: role ? balancesOf(role) : undefined });
  });

  /* ---------- CDK 兑换码：玩家在商城输入兑换码，奖励直接到当前角色 ---------- */
  r.post('/api/cdk/redeem', (ctx) => {
    const b = ctx.body || {};
    const sess = mallSso.sessionOf(ctx.req);
    if (!sess) return ctx.json({ code: 401, msg: '登录已失效，请从游戏内重新进入商城' }, 401);
    const sid0 = Number(sess.s) || defaultServerIdFor(String(sess.r || sess.a), 0);
    const role = roleOf(sess.r || sess.a, sid0) || roleOf(sess.a, sid0);
    if (!role) return ctx.json({ code: 404, msg: '未找到当前角色' }, 404);
    const code = String(b.code || '').trim().toUpperCase();
    const checked = cdk.checkRedeem(code, role.userid, sid0);
    if (!checked.ok) return ctx.json({ code: 400, msg: checked.msg || '兑换失败' }, 400);
    const entry = checked.entry;
    try {
      const c = world.getCharacter(role.userid, sid0);
      if (!c) return ctx.json({ code: 404, msg: '未找到当前角色' }, 404);
      const frames = [];
      const descs = [];
      for (const rawReward of entry.rewards || []) {
        const r = grantGood(c, sid0, Object.assign({}, rawReward, { name: 'CDK 兑换奖励' }));
        frames.push(...(r.frames || []));
        if (r.desc) descs.push(r.desc);
      }
      world.saveChars(c);
      cdk.markUsed(entry.code, { userid: c.userid, serverId: sid0, name: c.name || '' });
      try {
        const ops = [];
        const rest = [];
        for (const f of frames) {
          if (Array.isArray(f) && f[0] === 90005 && Array.isArray(f[1])) ops.push(...f[1]);
          else rest.push(f);
        }
        const out = [];
        if (ops.length) out.push([90005, ops, 'CDK 兑换到账']);
        out.push(...rest);
        if (out.length) require('./tcp').pushFramesTo(c.userid, sid0, out);
      } catch (e) {
        logger.system('CDK 推送失败：' + e.message, { level: 'warn' });
      }
      logger.system(`CDK 兑换成功 ${c.userid}:${sid0}「${c.name || ''}」${entry.code}：${entry.rewardText}`, { level: 'success' });
      const rewardText = descs.length ? descs.join(' + ') : entry.rewardText;
      ctx.json({ code: 200, msg: '兑换成功', data: { code: entry.code, rewardText, balance: balancesOf(c) } });
    } catch (e) {
      logger.system('CDK 兑换失败 ' + entry.code + '：' + e.message, { level: 'error' });
      ctx.json({ code: 500, msg: '发放失败：' + e.message }, 500);
    }
  });

  /* ---------- 应用已拥有的城邑外观（无需重复下单） ---------- */
  r.post('/api/skin/apply', (ctx) => {
    const b = ctx.body || {};
    const goodId = Number(b.goodId || b.good_id || 0);
    const good = MALL_GOODS.find((g) => Number(g.goodId) === goodId && g.kind === 'skin');
    if (!good) return ctx.json({ code: 400, msg: '外观商品不存在' }, 400);
    let accountId = String(b.accountId || b.userId || b.account || '').trim();
    if (!accountId) return ctx.json({ code: 400, msg: '缺少 accountId' }, 400);
    const serverId = Number(b.serverId || b.server_id || 0) || ((servers.list()[0] || {}).id || 1);
    let role = roleOf(accountId, serverId);
    const bUid = Number(b.userId || b.user_id || 0);
    if (Number(good.price) <= 0 && bUid && bUid !== Number(accountId)) {
      const byUid = roleOf(bUid, serverId);
      if (byUid) { accountId = String(bUid); role = byUid; }
    }
    if (!role) return ctx.json({ code: 404, msg: '该区服下没有角色' }, 404);
    const skinSess = mallSso.sessionOf(ctx.req);
    if (Number(good.price) <= 0 && (!skinSess || Number(skinSess.s) !== Number(serverId) || String(skinSess.r || skinSess.a) !== String(role.userid)))
      return ctx.json({ code: 403, msg: '请从游戏内充值中心/商城入口重新进入' }, 403);
    const pay = readPay(role);
    const bought = Number((pay.goods || {})[String(goodId)] || 0);
    if (bought < 1 || role.mallPendingSkins?.[String(goodId)]) return ctx.json({ code: 400, msg: '请先在游戏邮件中领取外观' }, 400);
    try {
      const isNewAppearance = ['winning','fort','hero_dynamic','march_line','march_flag','march_plate'].includes(good.skinType);
      const res = isNewAppearance
        ? require('./appearance-skin').apply(role, serverId, good.skinId)
        : require('./city-skin').applySkin(role, serverId, good.skinId);
      try {
        const tcp = require('./tcp');
        if (res.frames && res.frames.length) {
          tcp.pushFramesTo(role.userid, serverId, res.frames.map(([cmd, ops, note]) => [cmd, ops, note || '城邑外观切换']));
        }
      } catch (_e) { /* 推送失败不影响存档 */ }
      ctx.note(`应用城邑外观：账号 ${accountId} 角色 ${role.name || ''}(${role.userid}) → ${good.name}`);
      return ctx.json({ code: 200, msg: 'ok', data: { applied: true, goodId, skinType: good.skinType || 'city', skinId: good.skinId, rewardText: rewardTextOf(good) } });
    } catch (e) {
      return ctx.json({ code: 500, msg: '应用外观失败：' + e.message }, 500);
    }
  });

  /* ---------- 五星武将目录（满红指定武将用） ---------- */
  r.get('/api/heroes', (ctx) => {
    ctx.json({ code: 200, msg: 'ok', data: heroCatalog() });
  });

  // 御龙按武将领取，免费商品直接入库。
  r.post('/api/border/claim', (ctx) => {
    const b=ctx.body||{}, accountId=String(b.accountId||'').trim();
    const sid=Number(b.serverId||0), heroId=Number(b.heroId||0);
    const role=roleOf(accountId,sid);
    if(!role)return ctx.json({code:404,msg:'该区服下没有角色'},404);
    if(!heroCatalog().some(h=>h.id===heroId))return ctx.json({code:400,msg:'请选择有效的五星武将'},400);
    const border=require('./hero-card-border');
    const result=border.grantMallBorder(role,heroId);
    if(result.error)return ctx.json({code:400,msg:result.error},400);
    world.saveChars(role);
    try {
      const schema=require('./schema99991');
      require('./tcp').pushFramesTo(role.userid,localServerId(sid),[[90005,[[1,'Tb_user_facade_card',schema.facadeCardRow(result.row)]],'御龙卡框解锁']]);
    } catch (_e) {}
    return ctx.json({code:200,msg:'ok',data:{rewardText:'御龙卡框已解锁'}});
  });

  /* ---------- 创建订单 ---------- */
  r.post('/api/order/create', (ctx) => {
    const b = ctx.body || {};
    const goodId = Number(b.goodId || b.good_id || 0);
    const good = MALL_GOODS.find((g) => Number(g.goodId) === goodId);
    if (!good) return ctx.json({ code: 400, msg: '商品不存在' }, 400);
    if (good.kind === 'border') return ctx.json({code:400,msg:'请使用卡框直接领取入口'},400);
    let accountId = String(b.accountId || b.userId || b.account || '').trim();
    if (!accountId) return ctx.json({ code: 400, msg: '缺少 accountId' }, 400);
    const serverId = Number(b.serverId || b.server_id || 0) || ((servers.list()[0] || {}).id || 1);
    let role = roleOf(accountId, serverId);
    // ★ 请求里 userId 明确指向另一个角色时以 userId 为准，防止 accountId 被内置号污染
    const bUid = Number(b.userId || b.user_id || 0);
    if (bUid && bUid !== Number(accountId)) {
      const byUid = roleOf(bUid, serverId);
      if (byUid) { accountId = String(bUid); role = byUid; }
    }
    if (Number(good.price) > 0 && b.paymentMethod && !['platform','balance'].includes(b.paymentMethod))
      return ctx.json({ code: 400, msg: '支付方式无效' }, 400);
    if (Number(good.price) > 0 && !payAuth.owner(ctx, payment, accountId, serverId))
      return ctx.json({ code: 403, msg: payment.enabled ? '请先验证支付密码' : '支付通道尚未开通' }, 403);
    if (!bundleAllowed(good, servers.get(serverId)))
      return ctx.json({ code: 400, msg: '商品仅限 S1 赛季' }, 400);
    if (!role) {
      ctx.note(`下单失败：账号 ${accountId} 在区服 ${serverId} 没有角色`);
      return ctx.json({ code: 404, msg: '该区服下没有角色' }, 404);
    }
    // 0 元测试商品没有支付鉴权，必须带本商城入口签发的账号 cookie，防止外部/旧页面替其他账号下单。
    const orderSess = mallSso.sessionOf(ctx.req);
    if (Number(good.price) <= 0 && (!orderSess || Number(orderSess.s) !== Number(serverId) || String(orderSess.r || orderSess.a) !== String(role.userid))) {
      ctx.note(`下单被拒：0 元商品缺少商城入口账号校验，账号 ${accountId}`);
      return ctx.json({ code: 403, msg: '请从游戏内充值中心/商城入口重新进入' }, 403);
    }
    const pay = readPay(role);
    const bought = Number((pay.goods || {})[String(goodId)] || 0);

    if (good.requireGoodId) {
      const req = MALL_GOODS.find((x) => x.goodId === good.requireGoodId);
      if (!(Number((pay.goods || {})[String(good.requireGoodId)] || 0) >= 1)) {
        ctx.note(`下单被拒：${good.name} 未解锁，账号 ${accountId} 尚未购买「${req ? req.name : good.requireGoodId}」`);
        return ctx.json({ code: 400, msg: `未解锁：需先购买「${req ? req.name : '前置商品'}」` }, 400);
      }
    }
    if (good.once && bought >= 1) {
      ctx.note(`下单被拒：${good.name} 永久限购 1 次，账号 ${accountId} 已购 ${bought} 次`);
      return ctx.json({ code: 400, msg: '该商品永久限购 1 次，已购满' }, 400);
    }
    if (good.dailyLimit) {
      const todayBought = dailyBoughtOf(role, goodId);
      if (todayBought >= good.dailyLimit) {
        ctx.note(`下单被拒：${good.name} 今日已购 ${todayBought}/${good.dailyLimit} 次，账号 ${accountId}`);
        return ctx.json({ code: 400, msg: `今日已购满（每日限购 ${good.dailyLimit} 次）` }, 400);
      }
    }

    // 已发起支付的订单保留购买名额，避免付款后因并发限购无法发货。
    if (Number(good.price) > 0 && (good.once || good.dailyLimit)) {
      let reserved = 0;
      const now = Date.now();
      for (const previous of store.orders.values()) {
        if (String(previous.accountId) !== accountId || Number(previous.serverId) !== serverId ||
            Number(previous.goodId) !== goodId) continue;
        if (previous.status === 'pending' && !previous.paymentProvider && now - previous.createdAt > 900000) {
          previous.status = 'expired'; continue;
        }
        if (previous.status === 'pending' || previous.status === 'paid') reserved++;
      }
      if ((good.once && bought + reserved >= 1) ||
          (good.dailyLimit && dailyBoughtOf(role, goodId) + reserved >= good.dailyLimit))
        return ctx.json({ code: 409, msg: '购买名额已被待支付或待发货订单占用' }, 409);
    }

    let heroId = 0;
    let heroName = '';
    if (good.kind === 'hero') {
      heroId = Number(b.heroId || b.hero_id || 0);
      const hh = heroId ? heroCatalog().find((x) => x.id === heroId) : null;
      if (!hh) return ctx.json({ code: 400, msg: '请先选择要指定的五星武将' }, 400);
      heroName = hh.name;
    }

    const firstBonus = firstBonusAvailableOf(good, pay);
    const rewardText = rewardTextOf(good, heroName ? heroFullName(heroId) : '', firstBonus);
    const orderSn = newOrderSn();
    const o = {
      orderSn,
      session: 'pl_' + md5(orderSn).slice(0, 28),
      accountId,
      serverId,
      roleId: role.userid,
      roleName: role.name || '',
      goodId: good.goodId,
      name: good.name,
      price: good.price,
      rewardText,
      heroId,
      heroName,
      status: 'pending',
      createdAt: Date.now(),
    };
    if (Number(good.price) > 0) {
      const profile = payAuth.bindOrder(ctx, payment, accountId, serverId, orderSn);
      if (!profile) return ctx.json({ code: 403, msg: '请重新验证支付密码' }, 403);
      o.paymentProfile = profile;
      if (b.paymentMethod === 'balance') o.paymentProvider = 'balance';
    }
    store.orders.set(orderSn, o);
    if (Number(good.price) > 0) {
      try { store.saveMallStrict(); } catch (_) {
        store.orders.delete(orderSn);
        return ctx.json({ code: 503, msg: '订单保存失败，请稍后重试' }, 503);
      }
    } else store.saveMall();
    if (Number(good.price) > 0 && b.paymentMethod === 'balance') {
      try {
        // 订单已持久化，扣款后可按订单号恢复。
        wallet.record(orderSn, walletOwner(o), 'spend', Math.round(Number(good.price) * 100));
      } catch (e) {
        store.orders.delete(orderSn);
        try { store.saveMallStrict(); } catch (_) {}
        return ctx.json({ code: e.code === 'INSUFFICIENT' ? 409 : 503,
          msg: e.code === 'INSUFFICIENT' ? '余额不足，请充值或选择支付平台' : '余额支付暂不可用' }, e.code === 'INSUFFICIENT' ? 409 : 503);
      }
      try { finishBalanceOrder(o); }
      catch (_) { return ctx.json({ code: 503, msg: '余额已扣除，订单正在恢复，请查看订单记录' }, 503); }
      try { deliverPendingPay(); } catch (_) {}
    }
    ctx.note(`创建订单 ${orderSn}：${good.name} ￥${good.price} → ${rewardText}${heroName ? '（指定武将 ' + heroName + ' #' + heroId + '）' : ''}；账号 ${accountId} 区服 ${serverId} 角色 ${role.name}(${role.userid})`);
    ctx.json({ code: 200, msg: 'ok', data: orderView(o, role) });
  });

  /* ---------- 查订单 ---------- */
  r.get('/api/order/:sn', (ctx) => {
    const o = store.orders.get(String(ctx.params.sn || ''));
    if (!o) return ctx.json({ code: 404, msg: '订单不存在' }, 404);
    let c = null;
    try { if (o.accountId) c = roleOf(o.accountId, o.serverId); } catch (_) {}
    ctx.json({ code: 200, msg: 'ok', data: orderView(o, c) });
  });

  /* ---------- 某账号最近订单 ---------- */
  r.get('/api/orders', ctx => ctx.json({ code: 403, msg: '请通过个人首页查看订单' }, 403));
  r.post('/api/wallet/orders', ctx => {
    const b = ctx.body || {};
    if (!payment.enabled || !payAuth.secure(ctx.req, payment))
      return ctx.json({ code: 403, msg: '请使用安全支付页面' }, 403);
    const owner = payAuth.profileScope(ctx, payment, b.accountId, b.serverId);
    if (!owner) return ctx.json({ code: 200, data: [] });
    const list = [...store.orders.values()].filter(o => walletOwner(o) === owner)
      .sort((a,b) => b.createdAt - a.createdAt).slice(0,20).map(o => orderView(o));
    ctx.res.setHeader('Cache-Control', 'no-store');
    return ctx.json({ code: 200, data: list });
  });

  /* ---------- 数捷 PAY V1 ---------- */
  r.post('/api/wallet/summary', ctx => {
    const b = ctx.body || {};
    if (!payment.enabled || !payAuth.secure(ctx.req, payment))
      return ctx.json({ code: 403, msg: '请使用安全支付页面' }, 403);
    const owner = payAuth.profileScope(ctx, payment, b.accountId, b.serverId);
    try {
      // 补记仍保留且已核验的历史平台支付订单。
      if (owner) for (const o of store.orders.values()) {
        if (walletOwner(o) !== owner || o.paymentProvider !== 'shujie' || !o.paidAt || !o.consumesn ||
            !['paid','delivered','failed'].includes(o.status)) continue;
        if (!wallet.get(o.orderSn)) wallet.record(o.orderSn, owner,
          o.kind === 'wallet_topup' ? 'topup' : 'external', Math.round(Number(o.price) * 100));
      }
      ctx.res.setHeader('Cache-Control', 'no-store');
      return ctx.json({ code: 200, data: { ...wallet.summary(owner), configured: !!owner } });
    } catch (_) { return ctx.json({ code: 503, msg: '钱包暂不可用' }, 503); }
  });
  r.post('/api/wallet/topup', ctx => {
    const b = ctx.body || {}, accountId = String(b.accountId || ''), serverId = Number(b.serverId);
    const amount = shujie.cents(String(b.amount || ''));
    if (amount == null || amount < 10 || amount > 500000)
      return ctx.json({ code: 400, msg: '充值金额须为 0.10 至 5000 元，最多两位小数' }, 400);
    const role = roleOf(accountId, serverId);
    if (!role) return ctx.json({ code: 404, msg: '该区服下没有角色' }, 404);
    const orderSn = newOrderSn();
    const profile = payAuth.bindOrder(ctx, payment, accountId, serverId, orderSn);
    if (!profile) return ctx.json({ code: 403, msg: '请先验证支付密码' }, 403);
    const o = { orderSn, kind: 'wallet_topup', accountId, serverId, roleId: role.userid,
      roleName: role.name, paymentProfile: profile, name: '商城余额充值', price: amount / 100,
      rewardText: '商城余额 +' + (amount / 100).toFixed(2) + ' 元', status: 'pending', createdAt: Date.now() };
    store.orders.set(orderSn, o);
    try { store.saveMallStrict(); } catch (_) {
      store.orders.delete(orderSn);
      return ctx.json({ code: 503, msg: '充值订单保存失败' }, 503);
    }
    return ctx.json({ code: 200, data: orderView(o) });
  });
  r.post('/api/shujie/profile-export', ctx => payAuth.exportProfile(ctx, payment));
  r.post('/api/shujie/profile-restore', ctx => payAuth.restoreProfile(ctx, payment));
  r.post('/api/shujie/password-status', ctx => payAuth.status(ctx, payment));
  r.post('/api/shujie/password-verify', ctx => payAuth.authenticate(ctx, payment));
  r.post('/api/shujie/checkout', ctx => {
    const b = ctx.body || {}, o = store.orders.get(String(b.orderSn || ''));
    if (!o || !o.paymentProfile || payAuth.owner(ctx, payment, o.accountId, o.serverId, o.orderSn) !== o.paymentProfile)
      return ctx.json({ code: 403, msg: '请重新验证支付密码' }, 403);
    if (o.status !== 'pending' || o.paymentProvider === 'balance' || Number(o.price) <= 0)
      return ctx.json({ code: 409, msg: '订单状态不可支付' }, 409);
    if (!['wxpay', 'alipay'].includes(b.type) || (o.paymentType && o.paymentType !== b.type))
      return ctx.json({ code: 400, msg: '支付方式无效，请重新下单' }, 400);
    try {
      const result = shujie.checkout(o, b.type, payment);
      o.paymentProvider = 'shujie'; o.paymentType = b.type;
      store.saveMallStrict();
      return ctx.json({ code: 200, msg: 'ok', data: result });
    } catch (_) { return ctx.json({ code: 503, msg: '支付订单保存失败' }, 503); }
  });

  async function shujieNotify(ctx) {
    const raw = ctx.req.method === 'GET' ? ctx.url.searchParams : new URLSearchParams(ctx.rawBody || '');
    const p = Object.create(null);
    for (const [k, v] of raw) {
      if (Object.prototype.hasOwnProperty.call(p, k)) return ctx.text('fail', undefined, 400);
      p[k] = v;
    }
    const sn = String(p.out_trade_no || '');
    const o = store.orders.get(sn);
    if (!payment.enabled || !o || !shujie.verify(p, payment.key) ||
        o.paymentProvider !== 'shujie' || p.pid !== payment.pid ||
        shujie.cents(p.money) !== Math.round(Number(o.price) * 100) ||
        p.trade_status !== 'TRADE_SUCCESS' || p.type !== o.paymentType ||
        !/^[A-Za-z0-9_-]{1,100}$/.test(p.trade_no || ''))
      return ctx.text('fail', undefined, 400);
    if (['paid', 'delivered', 'failed'].includes(o.status))
      return ctx.text(o.consumesn === p.trade_no ? 'success' : 'fail');
    if (o.status !== 'pending') return ctx.text('fail', undefined, 409);
    try {
      const taskKey = sn + ":" + p.trade_no;
      let task = confirming.get(taskKey);
      if (!task) {
        task = shujie.confirm(p, o, payment);
        confirming.set(taskKey, task);
      }
      const ok = await task;
      if (!ok) return ctx.text('fail', undefined, 503);
      // 查询期间可能收到重复通知。只允许第一次提交。
      if (o.status !== 'pending') return ctx.text(o.consumesn === p.trade_no ? 'success' : 'fail');
      require('./agent-affiliates').affiliates.record(o, store.findBySdkUid(o.accountId), 'verified', 'shujie:' + p.trade_no);
      const now = Date.now();
      const owner = walletOwner(o);
      if (owner) wallet.record(sn, owner, o.kind === 'wallet_topup' ? 'topup' : 'external',
        Math.round(Number(o.price) * 100));
      if (o.kind === 'wallet_topup') {
        if (!owner) return ctx.text('fail', undefined, 503);
        o.status = 'delivered'; o.paidAt = now; o.deliveredAt = now;
        o.payChannel = 'shujie'; o.consumesn = p.trade_no; o.deliverDesc = '余额已到账';
        try { store.saveMallStrict(); } catch (e) {
          o.status = 'pending'; delete o.paidAt; delete o.deliveredAt;
          delete o.payChannel; delete o.consumesn; delete o.deliverDesc; throw e;
        }
        return ctx.text('success');
      }
      const rec = { id: nextPayNotifyId(), userid: String(o.accountId), sn, consumesn: p.trade_no,
        pay_channel: 'shujie', app_channel: 'gateway', goodsid: o.goodId, goodscount: 1,
        read: 0, createdAt: now, serverId: o.serverId };
      o.status = 'paid'; o.paidAt = now; o.payChannel = 'shujie'; o.consumesn = p.trade_no;
      store.payNotifies.unshift(rec);
      try { store.saveMallStrict(); } catch (e) {
        store.payNotifies.splice(store.payNotifies.indexOf(rec), 1);
        o.status = 'pending'; delete o.paidAt; delete o.payChannel; delete o.consumesn;
        throw e;
      }
      return ctx.text('success');
    } catch (_) {
      logger.system('数捷支付确认失败，等待平台重试', { level: 'error' });
      return ctx.text('fail', undefined, 503);
    } finally { confirming.delete(sn + ":" + p.trade_no); }
  }
  r.get('/api/shujie/notify', shujieNotify);
  r.post('/api/shujie/notify', shujieNotify);
  r.get('/api/shujie/return', ctx => {
    const o = store.orders.get(String(ctx.query.order || ''));
    if (!payment.enabled) return ctx.text('支付通道暂不可用', undefined, 503);
    const dest = new URL('/mall', payment.origin);
    if (o && o.paymentProvider === 'shujie') {
      dest.searchParams.set('accountId', o.accountId);
      dest.searchParams.set('serverId', o.serverId);
      dest.searchParams.set('paidOrder', o.orderSn);
    }
    return ctx.redirect(dest.toString());
  });

  /* ---------- 模拟收银台：确认支付 → 走 ⑱ 回调 ---------- */
  r.post('/api/pay/mock', (ctx) => {
    const b = ctx.body || {};
    const orderSn = String(b.orderSn || b.sn || '');
    const o = store.orders.get(orderSn);
    if (!o) return ctx.json({ code: 404, msg: '订单不存在' }, 404);
    if (!o.orderSn || o.kind === 'session' || Number(o.price) > 0)
      return ctx.json({ code: 403, msg: '付费订单必须通过真实支付通道' }, 403);

    if (o.status === 'pending') {
      // 模拟支付单独记账，永不计入可结算佣金。
      try {
        if (Number(o.price) > 0) require('./agent-affiliates').affiliates.record(
          o, store.findBySdkUid(o.accountId), 'simulation', 'mock:' + o.orderSn);
      } catch (e) { return ctx.json({ code: 503, msg: '推广账本保存失败，请稍后重试' }, 503); }
      const now = Date.now();
      o.status = 'paid';
      o.paidAt = now;
      o.payChannel = String(b.channel || 'paylite');
      o.consumesn = 'TP' + now + String(Math.floor(Math.random() * 900 + 100));
      // ⑱ 支付平台回调商城 → 写 Tb_user_pay_notify（read=0），由游戏服轮询发货
      const rec = {
        id: nextPayNotifyId(),
        userid: String(o.accountId),
        sn: o.orderSn,
        consumesn: o.consumesn,
        pay_channel: o.payChannel,
        app_channel: 'netease',
        goodsid: o.goodId,
        goodscount: 1,
        read: 0,
        createdAt: now,
        serverId: o.serverId,
      };
      store.addPayNotify(rec);
      logger.system(`⑱ 模拟支付成功：订单 ${orderSn}「${o.name}」￥${o.price}，consumeSn=${o.consumesn} → 写入 Tb_user_pay_notify id=${rec.id} read=0`, { level: 'success' });
      ctx.note(`模拟收银台支付成功 → 回调落库 Tb_user_pay_notify id=${rec.id} (read=0)，等待游戏服轮询发货`);
      // 立刻扫一次（不等 1.5s 定时器）；找不到角色时留给定时器重试
      try { deliverPendingPay(); } catch (e) { logger.system(`⑱ 即时发货异常：${e.message}`, { level: 'error' }); }
    } else {
      ctx.note(`订单 ${orderSn} 当前状态 ${o.status}，无需重复支付`);
    }
    let c = null;
    try { c = roleOf(o.accountId, o.serverId); } catch (_) {}
    ctx.json({ code: 200, msg: 'ok', data: orderView(o, c) });
  });

  /* 可信支付网关确认。签名覆盖原始 JSON，模拟支付和旧回调不具备结算资格。 */
  r.post('/api/pay/agent-confirm', (ctx) => {
    const { affiliates, verifyPayment, paymentSecret } = require('./agent-affiliates');
    const b = ctx.body || {};
    if (!verifyPayment(ctx.rawBody, ctx.req.headers['x-agent-signature'], b.timestamp, paymentSecret()))
      return ctx.json({ code: 401, msg: '支付签名无效或已过期' }, 401);
    const sn = String(b.orderSn || ''), tx = String(b.transactionId || '');
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(sn) || !/^[a-zA-Z0-9_.:-]{8,128}$/.test(tx))
      return ctx.json({ code: 400, msg: '订单号或支付流水号无效' }, 400);
    const o = store.orders.get(sn);
    if (!o || o.kind === 'session' || o.paymentProvider === 'shujie' || !o.accountId || !store.findBySdkUid(o.accountId))
      return ctx.json({ code: 404, msg: '订单不存在' }, 404);
    const amount = Math.round(Number(o.price) * 100);
    if (!Number.isSafeInteger(b.amountCents) || b.amountCents !== amount || amount <= 0)
      return ctx.json({ code: 400, msg: '支付金额与订单不符' }, 400);
    try {
      const prior = affiliates.read().orders[sn];
      if (o.status !== 'pending' && (!prior || prior.source !== 'verified'))
        return ctx.json({ code: 409, msg: '订单已由其他方式处理' }, 409);
      affiliates.record(o, store.findBySdkUid(o.accountId), 'verified', tx);
    } catch (e) { return ctx.json({ code: 409, msg: e.message }, 409); }
    // 重试时补齐发货通知，已发货的订单不会重复发货。
    if (o.status === 'pending') {
      const now = Date.now();
      o.status = 'paid'; o.paidAt = now; o.payChannel = 'verified'; o.consumesn = tx;
      if (!store.payNotifies.some(x => x.sn === sn)) store.addPayNotify({
        id: nextPayNotifyId(), userid: String(o.accountId), sn, consumesn: tx,
        pay_channel: 'verified', app_channel: 'gateway', goodsid: o.goodId, goodscount: 1,
        read: 0, createdAt: now, serverId: o.serverId
      });
      store.saveMallNow();
    }
    return ctx.json({ code: 200, msg: 'ok' });
  });

  /* ---------- ⑱ 支付平台回调（外部直接调用） ---------- */
  r.post('/api/pay/notify', ctx => ctx.json({ code: 410, msg: '旧回调入口已停用' }, 410));

  /* ---------- 查看 Tb_user_pay_notify（演示用） ---------- */
  r.get('/api/pay-notifies', (ctx) => {
    if (!adminOk(ctx)) return ctx.json({ code: 401, msg: '需要管理员认证' }, 401);
    ctx.note(`Tb_user_pay_notify 共 ${store.payNotifies.length} 行`);
    ctx.json({ code: 200, data: store.payNotifies });
  });

  /* ---------- 后台：待发货查询 + 人工补单 ---------- */
  const adminKey = process.env.MALL_ADMIN_KEY || '';
  const adminOk = (ctx) => {
    const supplied = String(ctx.req.headers['x-mall-key'] || '');
    if (adminKey.length < 32 || !supplied) return false;
    const digest = x => crypto.createHash('sha256').update(x).digest();
    return crypto.timingSafeEqual(digest(supplied), digest(adminKey));
  };

  r.get('/api/admin/pending', (ctx) => {
    if (!adminOk(ctx)) return ctx.json({ code: 401, msg: '需要 x-mall-key' }, 401);
    const pending = store.payNotifies
      .filter((x) => Number(x.read) !== 1)
      .map((x) => ({ id: x.id, userid: x.userid, sn: x.sn, goodsid: x.goodsid, createdAt: x.createdAt, lastError: x.lastError || '' }));
    const failed = store.payNotifies
      .filter((x) => Number(x.read) === 1 && x.lastError)
      .map((x) => ({ id: x.id, userid: x.userid, sn: x.sn, goodsid: x.goodsid, lastError: x.lastError }));
    ctx.json({ code: 200, msg: 'ok', data: { orders: store.orders.size, pending, failed } });
  });

  r.post('/api/admin/makeup', (ctx) => {
    if (!adminOk(ctx)) return ctx.json({ code: 401, msg: '需要 x-mall-key' }, 401);
    const b = ctx.body || {};
    const uid = Number(b.userid || b.userId || 0);
    const goodId = Number(b.goodId || b.good_id || 0);
    const count = Math.max(1, Number(b.count || 1));
    const good = MALL_GOODS.find((g) => Number(g.goodId) === goodId);
    if (!uid || !good) return ctx.json({ code: 400, msg: 'userid / goodId 必填' }, 400);
    let sid = Number(b.serverId || 0);
    let c = null;
    if (sid) { try { c = world.getCharacter(uid, sid); } catch (_) { c = null; } }
    if (!c) { const f = pickCharForPay({ userid: uid }, null); if (f) { c = f.c; sid = f.sid; } }
    if (!c) return ctx.json({ code: 404, msg: '账号 ' + uid + ' 没有角色' }, 404);

    if (!Number.isSafeInteger(count) || count > 1000 || (['skin', 'all_skills'].includes(good.kind) && count !== 1))
      return ctx.json({ code: 400, msg: '数量无效' }, 400);
    const heroId = Number(b.heroId) || 0;
    if (good.kind === 'hero' && !heroCatalog().some(h => h.id === heroId))
      return ctx.json({ code: 400, msg: '请选择有效五星武将' }, 400);
    const sn = 'MK' + Date.now();
    const pay = charPay(c);
    const gid = String(good.goodId);
    const makeupFirstBonus = firstBonusAvailableOf(good, pay);
    let m;
    try { m = sendMallMail(c, sid, good, heroId, count, 'mall-makeup:' + sn + ':' + c.userid, makeupFirstBonus); }
    catch (e) { return ctx.json({ code: 500, msg: '补发邮件失败：' + e.message }, 500); }
    pushMallMail(c, sid, m);
    const descs = ['奖励已发送至游戏邮件，请领取'];
    const lastExtra = {};
    if (makeupFirstBonus > 0) { pay.firstBonus ||= {}; pay.firstBonus[gid] = 1; }
    pay.goods[gid] = Number(pay.goods[gid] || 0) + count;
    pay.count = Number(pay.count || 0) + count;
    pay.rmb = Number(pay.rmb || 0);
    pay.lastAt = Date.now();
    world.saveChars(c);

    const now = Date.now();
    // 补单编号与邮件来源一致。
    store.addPayNotify({
      id: nextPayNotifyId(), userid: String(c.userid), sn, consumesn: 'MK' + now,
      pay_channel: 'makeup', app_channel: 'admin', goodsid: good.goodId, goodscount: count,
      read: 1, createdAt: now, deliveredAt: now, delivered: descs.join(' / '), serverId: sid,
      makeup: true, note: String(b.note || ''),
    });
    store.orders.set(sn, {
      orderSn: sn, accountId: String(c.userid), serverId: sid, roleId: c.userid, roleName: c.name || '',
      goodId: good.goodId, name: good.name, price: good.price, rewardText: good.name,
      status: 'delivered', createdAt: now, paidAt: now, deliveredAt: now,
      deliverDesc: descs.join(' / '), makeup: true,
    });
    store.saveMallNow();
    logger.system('补单成功：账号 ' + c.userid + '（' + (c.name || '') + '）「' + good.name + '」x' + count + ' → ' + descs.join(' / '), { level: 'success' });
    ctx.json({ code: 200, msg: 'ok', data: { userid: c.userid, name: c.name, serverId: sid, goodId: good.goodId, count, desc: descs.join(' / '), extra: lastExtra } });
  });

  /* ---------- 前端静态资源（文档 ⑰，只有路径没内容） ---------- */
  r.get('/assets/*', (ctx) => {
    ctx.note('文档里是 Vite 打包产物，这里没有真实前端资源');
    ctx.text('asset not bundled in this mock', 'text/plain; charset=utf-8', 404);
  });

  r.get('/favicon.ico', (ctx) => {
    ctx.noContent();
  });

  r.get('/', (ctx) => {
    // 不再默认跳到 GM 571286；/mall 缺参数时会给出来源提示页。
    ctx.redirect('/mall');
  });

  return r;
}

module.exports = { buildMallRouter, deliverPendingPay, goodsList, MALL_GOODS, fulfillMallMail, sendMallMail };
