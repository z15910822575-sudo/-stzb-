'use strict';
const world = require('./world');
// ★ 每日登录奖励：固定每天 2 万虎符（用户 2026-12-24 指定）。
//   仍保留按日期覆盖能力：data/login_rewards.json 的 days["YYYY-MM-DD"] 里
//   写 {heroId} 会额外送武将，写 {hufu} 会覆盖当天虎符数量。
const rewards = require('../data/login_rewards.json');
const DAYS = (rewards && rewards.days) || {};
const DAILY_HUFU = 10000;
// 用户 2026-12-25 口径：每日登录另送 2 万预备兵
const DAILY_RESERVE = 20000;

// 日切按北京时间（客户端的“今天”也是 UTC+8）
function dayKey(now = Date.now()) { return new Date(now + 8 * 3600000).toISOString().slice(0, 10); }

function claim(userid, serverId, now = Date.now()) {
  const c = world.getCharacter(userid, serverId);
  if (!c || !c.createTime || c.nameConfirmed !== true) return { claimed: false };
  const day = dayKey(now);
  c.loginRewards = c.loginRewards || {};
  if (c.loginRewards[day]) return { claimed: false, record: c.loginRewards[day] }; // 一天只发一次
  const plan = DAYS[day] || {};
  const record = {
    day,
    time: Math.floor(now / 1000),
    cycle: Number(plan.cycle) || 1,
    cycleDays: Number(plan.cycleDays) || 5,
    loginDays: Number(plan.loginDays) || 5,
  };
  // 可选：当天额外送武将（原逻辑保留）
  const heroId = Number(plan.heroId) || 0;
  if (heroId) {
    const hero = world.addHero(userid, serverId, heroId, { deferSave: true });
    if (hero) { record.heroId = heroId; record.heroUid = hero.hero.id; }
  }
  // 虎符：默认 2 万/天，配置里给了 hufu 就按配置（0 表示当天不发）
  const hufu = Number.isFinite(Number(plan.hufu)) ? Number(plan.hufu) : DAILY_HUFU;
  if (hufu > 0) {
    const r = world.addRes(userid, serverId, { hufu });
    record.hufu = (r && r.got && r.got.hufu) || 0;
    record.hufuAfter = (r && r.res && r.res.hufu) || 0;
  }
  // 预备兵：直接加进主城预备兵库存（允许超过上限，与官方活动赠兵一致）
  if (DAILY_RESERVE > 0) {
    const r = c.reserve || (c.reserve = { count: 0, time: Math.floor(now / 1000), rate: 582, max: 24600 });
    r.count = Math.max(0, Number(r.count) || 0) + DAILY_RESERVE;
    record.reserve = DAILY_RESERVE;
  }
  c.loginRewards[day] = record;
  c.lastLoginReward = record;
  world.saveChars(c); // 奖励与“今日已领”标记一次落盘，避免重复发
  return { claimed: true, record };
}
module.exports = { claim, dayKey, DAILY_HUFU };
