'use strict';

/*
 * 抽卡概率分池（v2）
 *
 *   fiveStarRate  单抽出 5★ 的总概率（核心档 + 普通 5★ 合计）。
 *                 原服 8.3.8 抓包：名将系 3★74% / 4★18% / 5★8%。
 *   coreShare     5★ 里「核心档」占比：核心档只从 bigCore/core 名单里出，
 *                 剩下的 5★ 走普通档（fiveOther），3★/4★ 走 material。
 *   smallLimit    连续 N 抽没出 5★ 时强制出一张 5★（客户端 raw[6]=30）。
 *   bigCost       累计消耗虎符达到该值必出一张 bigCore（大保底）。
 *   overrides     按卡包覆写上述参数（天下卡包 901-907 单独压低）。
 *
 * v1 的 coreChance 是「核心档概率」，且 material 里仍混着未登记 5★，
 * 按 8% 星级权重再抽一次 → 5★ 实际约 15.4%，这就是「爆率太高」的来源。
 * v2 把 fiveStarRate 当总概率，material 只剩 3★/4★，5★ 只由 fiveStarRate 产生。
 */
const cfg = require('../data/gacha_pity.json');
const globalBig = new Set(cfg.bigCore);
const globalCore = new Set(cfg.core);
const packs = new Set(cfg.packs);

// 大核心/核心档按卡包定义（packCore）：每个卡包的主推卡不同，
// 例如 907 南蛮入侵的大核心是文鸯、901 黄天当立是公孙瓒、903 天下大乱含赵云。
// 没有显式配置的卡包（520/727/801 及子池）沿用全局 bigCore/core。
const packTiers = new Map();
for (const [pid, t] of Object.entries(cfg.packCore || {})) {
  packTiers.set(Number(pid), {
    big: new Set((t.big || []).map(Number)),
    core: new Set((t.core || []).map(Number)),
  });
}
function tiersFor(packId) {
  return packTiers.get(Number(packId)) || { big: globalBig, core: globalCore };
}

const clamp01 = (v) => Math.min(1, Math.max(0, Number(v) || 0));
const intAtLeast1 = (v) => Math.max(1, Math.trunc(Number(v) || 0));

const base = {
  fiveStarRate: clamp01(cfg.fiveStarRate == null ? (cfg.coreChance == null ? 0.08 : cfg.coreChance) : cfg.fiveStarRate),
  coreShare: clamp01(cfg.coreShare == null ? 1 : cfg.coreShare),
  smallLimit: intAtLeast1(cfg.smallLimit == null ? 30 : cfg.smallLimit),
  bigCost: intAtLeast1(cfg.bigCost == null ? 50000 : cfg.bigCost),
};
for (const [scope, t] of [['global', { big: globalBig, core: globalCore }], ...packTiers]) {
  if ([...t.big].some(id => t.core.has(id))) {
    throw new Error('Invalid gacha pity configuration: bigCore overlaps core (' + scope + ')');
  }
}

function enabled(packId) { return packs.has(Number(packId)); }

function numOr(v, d) { return v == null || v === '' || !Number.isFinite(Number(v)) ? d : Number(v); }

/** 按卡包取概率参数：先取 overrides[packId]，缺省回落全局值。 */
function confFor(packId) {
  const ov = (cfg.overrides || {})[String(Number(packId))] || {};
  return {
    fiveStarRate: clamp01(numOr(ov.fiveStarRate, base.fiveStarRate)),
    coreShare: clamp01(numOr(ov.coreShare, base.coreShare)),
    smallLimit: intAtLeast1(numOr(ov.smallLimit, base.smallLimit)),
    bigCost: intAtLeast1(numOr(ov.bigCost, base.bigCost)),
  };
}

/**
 * 候选拆档：big（大保底）/ core（核心档）/ fiveOther（普通 5★）/ material（3★-4★）。
 * v2 起 material 不再包含 5★，否则 material 的星级权重会再抽出一批 5★，
 * 等于把 fiveStarRate 又加一遍。
 */
function splitPool(ids, stars, packId) {
  const { big: bigIds, core: coreIds } = tiersFor(packId);
  const big = [], core = [], fiveOther = [], material = [];
  for (const id of new Set(ids.map(Number))) {
    const star = Number(stars[String(id)]) || 0;
    if (star === 5 && bigIds.has(id)) big.push(id);
    else if (star === 5 && coreIds.has(id)) core.push(id);
    else if (star === 5) fiveOther.push(id);
    else material.push(id);
  }
  return { big, core, fiveOther, material };
}

function readProgress(raw, conf = base) {
  return {
    small: Math.max(0, Math.min(conf.smallLimit - 1, Math.trunc(Number(raw?.small) || 0))),
    spent: Math.max(0, Math.min(Number.MAX_SAFE_INTEGER - conf.bigCost, Math.trunc(Number(raw?.spent) || 0)))
  };
}

// Cost is the actual hufu deduction for the batch. Letters cover the first
// draws; distribute the remaining integer cost without losing rounding.
function drawCosts(count, letters, hufu) {
  const costs = Array(count).fill(0);
  const paid = count - Math.max(0, Math.min(count, letters));
  if (!paid || !hufu) return costs;
  for (let i = 0; i < paid; i++) {
    costs[count - paid + i] =
      Math.floor(hufu * (i + 1) / paid) - Math.floor(hufu * i / paid);
  }
  return costs;
}

function choose(pool, progress, cost, pickMaterial, random = Math.random, conf = base) {
  const next = readProgress(progress, conf);
  const spent = next.spent + Math.max(0, Math.trunc(Number(cost) || 0));
  const pick = ids => ids[Math.floor(random() * ids.length)];
  // 出 5★ 时按 coreShare 决定核心档还是普通 5★；池里没有普通 5★ 才回落核心档。
  // 硬保底只保证「5★」，不直接发核心档——原服公示是「N 次必出五星」，
  // 以前保底强制核心档，等于每 30 抽白送一张核心，核心出现率被硬保底顶到 2.8%。
  const resolveFive = () => {
    if (!pool.fiveOther || !pool.fiveOther.length || random() < conf.coreShare) {
      return { tier: 'core', id: pick(pool.core) };
    }
    return { tier: 'five', id: pick(pool.fiveOther) };
  };
  let tier, id;
  if (spent >= conf.bigCost) {
    tier = 'big';
    id = pick(pool.big);
    // Preserve any guarantees earned under the previous, higher threshold.
    next.spent = spent - conf.bigCost;
    next.small = 0;
  } else if (next.small + 1 >= conf.smallLimit) {
    const five = resolveFive();
    tier = five.tier; id = five.id;
    next.spent = spent;
    next.small = 0;
  } else if (random() < conf.fiveStarRate) {
    const five = resolveFive();
    tier = five.tier; id = five.id;
    next.spent = spent;
    next.small = 0;
  } else {
    tier = 'material';
    id = pickMaterial(pool.material);
    next.spent = spent;
    next.small += 1;
  }
  return { id, tier, progress: next };
}

module.exports = { enabled, confFor, splitPool, tiersFor, readProgress, drawCosts, choose, config: cfg, baseConfig: base };
