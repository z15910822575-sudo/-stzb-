'use strict';

// The lists are project balance choices. Only heroes actually in the selected
// pack are eligible. Unknown heroes remain material cards.
const cfg = require('../data/gacha_pity.json');
const bigIds = new Set(cfg.bigCore);
const coreIds = new Set(cfg.core);
const packs = new Set(cfg.packs);
if (!(cfg.coreChance >= 0 && cfg.coreChance <= 1) ||
    !Number.isInteger(cfg.smallLimit) || cfg.smallLimit < 1 ||
    !Number.isInteger(cfg.bigCost) || cfg.bigCost < 1 ||
    [...bigIds].some(id => coreIds.has(id))) {
  throw new Error('Invalid gacha pity configuration');
}

function enabled(packId) { return packs.has(Number(packId)); }

function splitPool(ids, stars) {
  const big = [], core = [], material = [];
  for (const id of new Set(ids.map(Number))) {
    if (Number(stars[String(id)]) === 5 && bigIds.has(id)) big.push(id);
    else if (Number(stars[String(id)]) === 5 && coreIds.has(id)) core.push(id);
    else material.push(id);
  }
  return { big, core, material };
}

function readProgress(raw) {
  return {
    small: Math.max(0, Math.min(cfg.smallLimit - 1, Math.trunc(Number(raw?.small) || 0))),
    spent: Math.max(0, Math.min(Number.MAX_SAFE_INTEGER - cfg.bigCost, Math.trunc(Number(raw?.spent) || 0)))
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

function choose(pool, progress, cost, pickMaterial, random = Math.random) {
  const next = readProgress(progress);
  const spent = next.spent + Math.max(0, Math.trunc(Number(cost) || 0));
  let tier, id;
  const pick = ids => ids[Math.floor(random() * ids.length)];
  if (spent >= cfg.bigCost) {
    tier = 'big';
    id = pick(pool.big);
    // Preserve any guarantees earned under the previous, higher threshold.
    next.spent = spent - cfg.bigCost;
    next.small = 0;
  } else if (next.small + 1 >= cfg.smallLimit || random() < cfg.coreChance) {
    tier = 'core';
    id = pick(pool.core);
    next.spent = spent;
    next.small = 0;
  } else {
    tier = 'material';
    id = pickMaterial(pool.material);
    next.spent = spent;
    next.small++;
  }
  return { id, tier, progress: next };
}

module.exports = { enabled, splitPool, readProgress, drawCosts, choose, config: cfg };
