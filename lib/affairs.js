'use strict';
// 内政·政务（陈情）服务端模型：刷新 + 执行结算 + 政策加成。
// 协议层暂缓，先提供可被后续 tcp handler 调用的纯逻辑。
const cfg = require('../data/affair_cfg.json');
const W = () => require('./world');
const farm = require('./farm');
const pe = require('./policy-effects');
const recruitment = require('./recruitment');
const nowSec = () => Math.floor(Date.now() / 1000);

// UTC+8 日期序号
function dayOf(t) { return Math.floor((t + 28800) / 86400); }

// 确保今日政务已按刷新点生成（12:00、18:00 各一批）。
function ensure(c, now = nowSec()) {
  if (!c.affairs || typeof c.affairs !== 'object') c.affairs = { day: 0, batches: [], list: [] };
  const a = c.affairs;
  if (!Array.isArray(a.batches)) a.batches = [];
  if (!Array.isArray(a.list)) a.list = [];
  const day = dayOf(now);
  if (a.day !== day) { a.day = day; a.batches = []; a.list = []; }
  const todaySec = (now + 28800) % 86400;
  const due = cfg.refreshTimes.map((_, i) => i).filter((_, i) => todaySec >= cfg.refreshTimes[i]);
  for (const b of due) {
    if (a.batches.includes(b)) continue;
    a.batches.push(b);
    for (const [type] of Object.entries(cfg.types)) {
      a.list.push({ id: type + '_' + day + '_' + b, type, batch: b, state: 'pending', genTime: now });
    }
  }
  return a;
}

function list(c, now = nowSec()) {
  return ensure(c, now).list.map(x => ({ ...x }));
}

// 执行政务：扣政令 → 结算奖励 → 标记完成。
function execute(c, affairId, opts = {}, now = nowSec()) {
  const a = ensure(c, now);
  const aff = a.list.find(x => x.id === affairId);
  if (!aff) return { ok: false, error: 'affair_not_found' };
  if (aff.state === 'done') return { ok: false, error: 'affair_done' };
  const type = cfg.types[aff.type];
  if (!type) return { ok: false, error: 'bad_type' };
  if (!farm.spendDecree(c, cfg.decreeCost, now)) return { ok: false, error: 'decree_not_enough' };
  const reward = settle(c, aff.type, opts);
  aff.state = 'done';
  W().saveChars(c);
  return { ok: true, type: aff.type, reward, decree: farm.ensureFarm(c, now).cur };
}

// 按类型结算奖励（含政策加成）。opts.heroId 用于指定目标武将。
function settle(c, type, opts = {}) {
  const w = W();
  const heroId = Number(opts.heroId) || Number(opts.hero) || 0;
  const findHero = () => (c.heroes || []).find(x => Number(x.id) === heroId || Number(x.heroId) === heroId);
  if (type === 'soldier_recruit') {
    // 5001 立即征召 + 5030 额外预备兵，合计为本次征召兵力。
    const bonus = Math.floor(cfg.types.soldier_recruit.baseReserve + pe.affairSoldierRecruitBonus(c));
    const h = findHero();
    let recruited = 0;
    if (h) {
      const max = Math.max(0, Number(h.hpMax) || w.heroHpMax(h, c) || 0);
      const room = Math.max(0, max - (Number(h.hp) || 0));
      recruited = Math.min(room, bonus);
      h.hp = (Number(h.hp) || 0) + recruited;
    } else {
      recruited = bonus;
      const r = recruitment.reserve(c);
      r.count = Math.min(r.max, r.count + recruited);
    }
    return { reserve: recruited, heroId: heroId || 0, toReserve: !h };
  }
  if (type === 'army_exercise') {
    const eb = pe.affairExerciseExpBonus(c); // {flat, ratio}
    const gain = Math.floor((cfg.types.army_exercise.baseExp + eb.flat) * (1 + eb.ratio));
    const h = findHero();
    if (h) w.grantHeroExp(h, gain, c);
    return { exp: gain, heroId: heroId || 0 };
  }
  if (type === 'hero_visit') {
    const bonus = Math.floor(cfg.types.hero_visit.baseRes + pe.affairVisitRewardBonus(c));
    const res = w.ensureRes(c);
    const gains = {};
    for (const k of ['wood', 'stone', 'iron', 'food']) {
      const mx = Number(res[k + 'Max']) || Infinity;
      const g = Math.max(0, Math.min(mx - (Number(res[k]) || 0), bonus));
      res[k] = (Number(res[k]) || 0) + g;
      gains[k] = g;
    }
    return { res: gains };
  }
  return {};
}

module.exports = { cfg, ensure, list, execute, settle, dayOf };
