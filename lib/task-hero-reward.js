'use strict';
/**
 * 主线任务直接赠送武将卡的奖励 ID 白名单映射。
 * 仅收录已在官方原生任务表（data/tasks_native.json）核实、且在 hero_cfg/hero_star 中存在的赠送武将奖励编码。
 * 严格白名单，不用简单除法猜测，避免把未知编码误当武将卡发放。
 */
const fs = require('fs');
const path = require('path');

const HERO_REWARD_MAP = {
  1000430308: 100043, // 孙坚（主线任务 230010301）
  1000420308: 100042, // 曹操（主线任务 230010501）
  1000440508: 100044, // 刘备（主线任务 230010705）
};

let cache = null;
function validHero(heroId, dataDir) {
  if (!cache || cache.dataDir !== dataDir) {
    const load = (n) => {
      try { return JSON.parse(fs.readFileSync(path.join(dataDir, n), 'utf8')); } catch (_) { return {}; }
    };
    cache = { dataDir, cfg: load('hero_cfg.json'), stars: load('hero_star.json') };
  }
  return Boolean(cache.cfg[String(heroId)]) && Number(cache.stars[String(heroId)]) >= 3;
}

/** 是已核实的赠送武将奖励 ID 则返回 heroId，否则返回 0（继续走原有待补账本，不误吞）。 */
function parseHeroRewardId(itemId, dataDir = path.join(__dirname, '..', 'data')) {
  const n = Number(itemId);
  if (!Number.isSafeInteger(n) || !Object.prototype.hasOwnProperty.call(HERO_REWARD_MAP, String(n))) return 0;
  const heroId = HERO_REWARD_MAP[String(n)];
  return validHero(heroId, dataDir) ? heroId : 0;
}

module.exports = { parseHeroRewardId, HERO_REWARD_MAP };
