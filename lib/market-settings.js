'use strict';

// Only IDs with a supported server-side purchase handler and native client entries.
const goods = require('../data/economy_market.json');
const initial = [1000001, 1000022, 1000003, 1000024, 1000002, 1000021];
const catalog = Object.entries(goods).filter(([, g]) =>
  [5, 18].includes(g.type) && [1, 2, 3, 4].includes(g.costType));
const ids = new Set(catalog.map(([id]) => Number(id)));
const defaultPool = catalog.filter(([, g]) => g.condition === '0,100000;').map(([id]) => Number(id));

function settings() {
  const s = require('./config-center').read('market_settings') ||
    { poolIds: null, initialIds: null, coinSlots: 3, skillSlots: 3, refreshCost: 50, overrides: {} };
  const poolIds = s.poolIds === null ? defaultPool.slice() : s.poolIds;
  const initialIds = s.initialIds === null ? initial.filter(id => poolIds.includes(id)) : s.initialIds;
  return { ...s, poolIds, initialIds };
}

function product(id, s = settings()) {
  const g = goods[String(id)];
  return g && ids.has(Number(id)) ? { ...g, ...(s.overrides[String(id)] || {}) } : null;
}

function validate(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return ['配置格式无效'];
  const errors = [];
  const validIds = a => Array.isArray(a) && a.every(id => Number.isSafeInteger(id) && ids.has(id)) && new Set(a).size === a.length;
  if (s.poolIds !== null && (!validIds(s.poolIds) || !s.poolIds.length)) errors.push('商品池需包含有效且不重复的商品');
  if (s.initialIds !== null && (!validIds(s.initialIds) || !s.initialIds.length || s.initialIds.length > 20)) errors.push('初始商品需为 1 至 20 个有效商品');
  const pool = s.poolIds === null ? defaultPool : (Array.isArray(s.poolIds) ? s.poolIds : []);
  const first = s.initialIds === null ? initial.filter(id => pool.includes(id)) : s.initialIds;
  if (Array.isArray(pool) && Array.isArray(first) && (!first.length || first.some(id => !pool.includes(id)))) errors.push('初始商品必须属于商品池');
  const integer = (n, min, max) => Number.isSafeInteger(n) && n >= min && n <= max;
  if (!integer(s.coinSlots, 0, 20) || !integer(s.skillSlots, 0, 20) || s.coinSlots + s.skillSlots < 1 || s.coinSlots + s.skillSlots > 20)
    errors.push('刷新铜钱和战法经验格数合计需为 1 至 20');
  if (Array.isArray(pool) && (pool.filter(id => goods[id]?.type === 5).length < s.coinSlots ||
      pool.filter(id => goods[id]?.type === 18).length < s.skillSlots)) errors.push('商品池数量不足以满足刷新格数');
  if (!integer(s.refreshCost, 0, 1000000)) errors.push('刷新虎符消耗需为 0 至 1000000 的整数');
  if (!s.overrides || typeof s.overrides !== 'object' || Array.isArray(s.overrides)) errors.push('商品数值格式无效');
  else for (const [id, v] of Object.entries(s.overrides)) {
    if (!ids.has(Number(id)) || String(Number(id)) !== id || !v || ![1,2,3,4].includes(v.costType) ||
        !integer(v.cost, 1, 1000000000) || !integer(v.amount, 1, 1000000000) ||
        Object.keys(v).some(k => !['costType','cost','amount'].includes(k))) errors.push('商品 ' + id + ' 数值无效');
  }
  return errors;
}

function list() {
  const s = settings();
  return { settings: s, defaultPool: defaultPool.slice(), defaultInitial: initial.slice(),
    catalog: catalog.map(([id, g]) => ({ id: Number(id), ...g })) };
}

module.exports = { settings, product, validate, list };
