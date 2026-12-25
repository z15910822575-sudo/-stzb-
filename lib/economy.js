'use strict';
// The server owns all balances and daily limits. Client amounts are never trusted.
const W = () => require('./world');
const market = require('./market-settings');
const DAY = 86400, OFFSET = 28800, TAX_INTERVAL = 7200;
const MARKET_VERSION = 2;
const dayOf = t => Math.floor((t + OFFSET) / DAY);
const midnight = t => (dayOf(t) + 1) * DAY - OFFSET;
const nowSec = () => Math.floor(Date.now() / 1000);
const completed = b => Math.max(0, Number(Number(b.state) ? b.previousLevel : b.level) || 0);
const cityOf = (c, b) => Number(b.cityWid) || Number(c.cityWid);
// 城内设施税收（基础值，不含政策加成）：主城/分城基础 + 民居 + 满级仓库 + 钱庄 + 扩建。
function cityTaxBase(c, wid = c.cityWid) {
  const gb = require('./city-buildings');
  const main = Number(wid) === Number(c.cityWid);
  let amount = main ? 5000 : 2000;   // 城主府 / 都督府 基础税收
  let residence = 0;
  for (const b of c.builds || []) {
    if (cityOf(c, b) === Number(wid) && Number(b.buildId) === 13)
      residence += completed(b) * (main ? 150 : 300);
  }
  amount += residence + require('./policy-effects').residenceTaxBonus(c,wid,residence);
  // 仓库满级技：税收 +1000（主城 20 级 / 分城 10 级）
  if (gb.level(c, wid, 20) >= (main ? 20 : 10)) amount += 1000;
  // 钱庄(81，分城)：税收 +320/级（由官方 6 级地分城税收表反推：5 级 +1600）
  if (!main) amount += gb.bankTaxAdd(c, wid);
  // 扩建税收：每次扩建 +10%（主城按已扩建城区数；分城都督府 3 级起每级 2 次、满 5 级 8 次）
  const ext = main
    ? Math.min(8, (c.extendedWids || []).length)
    : Math.min(8, Math.max(0, (gb.level(c, wid, 12) - 1) * 2));
  if (ext > 0) amount = Math.round(amount * (1 + 0.10 * ext));
  return amount;
}
// 单城税收（城内设施基础 × 该城/势力政策加成）
function cityTax(c, wid = c.cityWid) {
  return require('./policy').taxAmount(c, cityTaxBase(c, wid), wid);
}
/* 计入每日税收的城池：主城 + 已完工都督府的分城。 */
function cityList(c) {
  const ids = new Set([Number(c.cityWid)]);
  for (const s of c.subcities || []) {
    if(s.garrisonConfigId)continue;
    const wid = Number(s.wid);
    if (!wid || ids.has(wid)) continue;
    const dudu = (c.builds || []).find(b => cityOf(c, b) === wid && Number(b.buildId) === 12);
    if (!dudu || completed(dudu) > 0) ids.add(wid);
  }
  return [...ids].filter(Boolean);
}
/* 守军城区（城皮）税收 —— 官方口径：占领城池中心以外的城区可提升每日税收，
 *   基础值按归属城池等级给，城池被本同盟占领后 ×3。
 *   3~6 级每级 +50（150/200/250/300），7 级 400、8 级 600、9 级 1000、10 级 1500。 */
const DISTRICT_TAX = { 1: 50, 2: 100, 3: 150, 4: 200, 5: 250, 6: 300, 7: 400, 8: 600, 9: 1000, 10: 1500 };
function districtTax(c) {
  let states;
  try { states = require('./npc-siege').owned(Number(c.serverId) || 1); } catch (_) { return 0; }
  const W2 = W();
  let sum = 0;
  for (const s of states) {
    if (Number(s.ownerUid) !== Number(c.userid)) continue;
    const city = W2.npcCityAt(Number(s.wid));
    if (!city || Number(city.city_type) !== 7) continue; // 只算城区，城池中心归同盟
    const parent = W2.npcCityAt(Number(city.belong_city)) || city;
    const lv = Math.max(1, Math.min(10, Number(W2.cityLevelByDurability(parent)) || 1));
    const base = Number(DISTRICT_TAX[lv]) || lv * 50;
    const ps = states.find(x => Number(x.wid) === Number(parent.wid));
    const capturedByMyUnion = ps && ps.capturedAt && Number(c.unionId) && Number(ps.unionId) === Number(c.unionId);
    sum += capturedByMyUnion ? base * 3 : base;
  }
  return sum;
}
/* 每日税收 = 各城税收（城内设施含各自政策）+ 守军城区税收。
 * 注：cityTax 内部已经过 policy.taxAmount，这里不再重复叠一次势力政策。 */
function revenueAmount(c) {
  let total = 0;
  for (const wid of cityList(c)) total += cityTax(c, wid);
  total += districtTax(c); // 城皮税收不计扩建/钱庄，按城区等级直接计入每日税收
  return require('./policy').taxAmount(c, total, 0);
}
/* 「税收统计」弹窗四项：城内设施（主城+分城）/ 城外设施 / 守军城市 / 政策加成 + 当前总税收。
 * 城内设施 = 各城基础税收（民居/仓库/钱庄/扩建，未计政策）；
 * 守军城市 = 占领城区税收；政策加成 = 总税收 − 前述两项；
 * percent 为 Tb_build_effect_city.tax_policy_percent_add：10000=无政策（100%）。 */
function taxStats(c) {
  let inner = 0;
  for (const wid of cityList(c)) inner += cityTaxBase(c, wid);
  const district = districtTax(c);
  const total = revenueAmount(c);
  const policy = total - inner - district;
  let percent = 10000;
  if (inner > 0 && policy) percent = 10000 + Math.round(policy / inner * 10000);
  return { inner, district, policy, percent, total };
}
function exchangeRate(c) {
  const markets = (c.builds || []).filter(b => Number(b.buildId) === 25 && completed(b) > 0).length;
  return markets ? Math.min(100, Math.min(60, 30 + 10 * markets) + 100 * require('./policy-effects').scalar(c, 1010)) : 0;
}
function revenueState(c, t = nowSec()) {
  let s = c.economyRevenue;
  if (!s || s.day !== dayOf(t)) {
    s = c.economyRevenue = { day: dayOf(t), claims: [], forced: 0, lastFree: 0 };
  }
  return s;
}
function revenueRow(c, t = nowSec()) {
  const s = revenueState(c, t), claims = s.claims || [];
  const visible = claims.slice(-3);
  const log = claims.filter(x => !x.forced).map(x => x.time + ',' + x.amount + ';').join('');
  const forced = claims.filter(x => x.forced).map(x => x.time + ',' + x.amount + ';').join('');
  const flags = visible.map(x => x.amount + ',0,' + (x.doubled ? 1 : 0) + ';').join('');
  return [c.userid, log, s.lastFree || 0, midnight(t), s.forced || 0, forced, flags, ''];
}
function addMoney(res, amount) {
  res.money = (Number(res.money) || 0) + amount;
  res.moneyAccumulated = (Number(res.moneyAccumulated) || 0) + amount;
  res.loginMoney = amount;
}
function collect(c, mode, t = nowSec()) {
  const s = revenueState(c, t), forced = Number(mode) === 1;
  if (mode !== undefined && Number(mode) !== 0 && !forced) return { error: 'invalid' };
  const freeCount = s.claims.filter(x => !x.forced).length;
  if (forced ? s.forced >= 3 : freeCount >= 3) return { error: 'daily_limit' };
  if (!forced && s.lastFree && t < s.lastFree + TAX_INTERVAL) return { error: 'cooldown' };
  const res = W().ensureRes(c);
  if (forced && Number(res.hufu) < 20) return { error: 'hufu_not_enough' };
  const amount = revenueAmount(c);
  if (forced) { res.hufu -= 20; s.forced++; }
  else s.lastFree = t;
  s.claims.push({ time: t, amount, forced, doubled: false });
  addMoney(res, amount);
  W().saveChars(c);
  return { amount, user: forced, res: true, revenue: true };
}
function doubleRevenue(c, index, t = nowSec()) {
  const s = revenueState(c, t), n = Number(index);
  const visible = s.claims.slice(-3);
  if (!Number.isInteger(n) || n < 0 || !visible[n] || visible[n].doubled) return { error: 'invalid' };
  const claim = visible[n];
  addMoney(W().ensureRes(c), claim.amount);
  claim.doubled = true;
  W().saveChars(c);
  return { amount: claim.amount, res: true, revenue: true };
}
function stockString(stock) { return stock.map(x => x.id + ',' + x.bought + ';').join(''); }
function pickStock(c, generation, t, excluded = new Set()) {
  const config = market.settings();
  if (!generation && !excluded.size) return config.initialIds
    .filter(id => !require('./qunxiong-zhulu').reserved(c.serverId, id)).map(id => ({ id, bought: 0 }));
  let seed = (Number(c.userid) + dayOf(t) * 7919 + generation * 104729) >>> 0;
  function shuffle(list) {
    for (let i = list.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      const j = seed % (i + 1);
      [list[i], list[j]] = [list[j], list[i]];
    }
    return list;
  }
  const theme = require('./qunxiong-zhulu');
  const available = config.poolIds.filter(id => !excluded.has(id) && !theme.reserved(c.serverId, id));
  const coins = shuffle(available.filter(id => market.product(id, config).type === 5)).slice(0, config.coinSlots);
  const skills = shuffle(available.filter(id => market.product(id, config).type === 18)).slice(0, config.skillSlots);
  return shuffle([...coins, ...skills]).map(id => ({ id, bought: 0 }));
}
function marketState(c, t = nowSec()) {
  let s = c.economyMarket;
  if (!s || s.day !== dayOf(t)) {
    s = c.economyMarket = { day: dayOf(t), version: MARKET_VERSION, refreshes: 0, stock: pickStock(c, 0, t) };
  } else if (s.version !== MARKET_VERSION) {
    // 旧版误发虎符及内政点商品。已购买记录保留，未购买槽位补充资源商品。
    const bought = (s.stock || []).filter(x => x.bought);
    const excluded = new Set(bought.map(x => Number(x.id)));
    const fresh = pickStock(c, Number(s.refreshes) || 0, t, excluded);
    s.stock = [...bought, ...fresh.slice(0, Math.max(0, 6 - bought.length))];
    s.version = MARKET_VERSION;
  }
  return s;
}
function marketRow(c, t = nowSec()) {
  const s = marketState(c, t);
  const special = require('./qunxiong-zhulu').marketItem(c, dayOf(t));
  return require('./schema99991').typedEconomyRow('Tb_user_black_market', {
    userid: c.userid, good_info: stockString(s.stock) + stockString(special ? [special] : []) +
      stockString(require('./nation-strategies').marketPacks(c, t)), honor_prop: '0',
    manual_refresh_count: s.refreshes, manual_refresh_reset_time: midnight(t),
    next_auto_refresh_time: midnight(t), total_refresh_count: s.refreshes,
  });
}
function refreshMarket(c, t = nowSec()) {
  const s = marketState(c, t), res = W().ensureRes(c), cost = require('./qunxiong-zhulu').refresh(c, market.settings().refreshCost);
  if (Number(res.hufu) < cost) return { error: 'hufu_not_enough' };
  res.hufu -= cost;
  s.refreshes++;
  s.stock = pickStock(c, s.refreshes, t);
  W().saveChars(c);
  return { market: true, user: cost > 0 };
}
function purchase(c, id, quantity, t = nowSec()) {
  const nationPack = require('./nation-strategies').buyMarketPack(c, id, quantity, t);
  if (nationPack) return nationPack;
  const theme = require('./qunxiong-zhulu');
  const special = theme.reserved(c.serverId, id);
  const s = marketState(c, t), item = special
    ? theme.marketItem(c, dayOf(t)) : s.stock.find(x => x.id === Number(id));
  const g = special ? (item?.id === Number(id) ? item.good : null) : market.product(id);
  if (!item || !g || Number(quantity) !== 1 || item.bought) return { error: 'invalid' };
  const res = W().tickRes(c, { persist: false });
  const keys = { 1: 'wood', 2: 'stone', 3: 'iron', 4: 'food', 5: 'money', 98: 'hufu' };
  const key = keys[g.costType], reward = ({ 5: 'money', 18: 'skill', 63: 'policy' })[g.type];
  if (!key || !reward || Number(res[key] || 0) < g.cost) return { error: 'resource_not_enough' };
  if (reward in { wood: 1, stone: 1, iron: 1, food: 1 } && res[reward] + g.amount > res[reward + 'Max'])
    return { error: 'storage_full' };
  res[key] -= g.cost;
  if (reward === 'money') addMoney(res, g.amount);
  else res[reward] = (Number(res[reward]) || 0) + g.amount;
  if (special) c.qunxiongMarketDay = dayOf(t);
  else item.bought = 1;
  W().saveChars(c);
  return { market: true, user: key === 'hufu', res: true };
}
function exchange(c, args) {
  const [from, amount, to, received] = Array.isArray(args) ? args.map(Number) : [];
  const keys = { 1: 'wood', 2: 'stone', 3: 'iron', 4: 'food' };
  if (!exchangeRate(c)) return { error: 'market_required' };
  const rate=exchangeRate(c), day=dayOf(nowSec());
  const used=c.policyExchangeDay===day ? Math.max(0,Number(c.policyExchangeUsed)||0) : 0;
  const quota=require('./policy-effects').exchangeQuota(c);
  const boosted=Math.min(Math.max(0,quota-used),Math.max(0,amount||0));
  const expected=boosted+Math.floor((amount-boosted)*rate/100);
  if (!keys[from] || !keys[to] || from === to || !Number.isSafeInteger(amount) || amount <= 0 ||
      !Number.isSafeInteger(received) || ![expected,Math.floor(amount*rate/100)].includes(received) || expected <= 0)
    return { error: 'invalid' };
  const res = W().tickRes(c, { persist: false }), src = keys[from], dst = keys[to];
  if (res[src] < amount) return { error: 'resource_not_enough' };
  if (res[dst] + expected > res[dst + 'Max']) return { error: 'storage_full' };
  res[src] -= amount; res[dst] += expected;
  c.policyExchangeDay=day; c.policyExchangeUsed=used+amount;
  W().saveChars(c);
  return { res: true };
}
module.exports = { cityTax, cityTaxBase, cityList, taxStats, revenueAmount, districtTax, exchangeRate, revenueRow, marketRow, collect,
  doubleRevenue, refreshMarket, purchase, exchange, midnight };
