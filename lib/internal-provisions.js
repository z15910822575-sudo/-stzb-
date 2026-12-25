'use strict';

const KEYS = ['wood', 'stone', 'iron', 'food'];
const DAY = 86400;
const HALF_DAY = 43200;
const nowSeconds = () => Math.floor(Date.now() / 1000);

function state(c) {
  return c.internalProvisions || (c.internalProvisions = {});
}

// Freeze amounts are hourly production values. Integrate only the part of
// the settlement interval that overlaps the freeze window.
function deduction(c, key, start, end, cap = Infinity) {
  const s = c.internalProvisions || {};
  if (!(Number(s.warehouseTime) > 0) || !s.freeze) return 0;
  const until = Number(s.warehouseTime) + DAY;
  const overlap = Math.max(0, Math.min(end, until) - Math.max(start, Number(s.warehouseTime) || 0));
  return Math.min(Math.max(0, cap), Math.max(0, Number(s.freeze?.[key]) || 0)) * overlap;
}
function effectiveRate(c, base, now = nowSeconds()) {
  return Object.fromEntries(KEYS.map(k => [k, Math.max(0, (Number(base[k]) || 0) -
    (deduction(c, k, now, now + 1) > 0 ? Number(c.internalProvisions.freeze[k]) || 0 : 0))]));
}
function maxLandRates(c, world) {
  const cfg = require('../data/land_production.json');
  const result = Object.fromEntries(KEYS.map(k => [k, 0]));
  const type = {木:'wood', 石:'stone', 铁:'iron', 粮:'food'};
  for (const [wid, land] of Object.entries(world.lands(c.serverId))) {
    if (Number(land.owner) !== Number(c.userid) ||
        (land.serverId && Number(land.serverId) !== Number(c.serverId))) continue;
    if ((c.forts || []).some(f => Number(f.wid) === Number(wid))) continue;
    const info = world.landInfo(Number(wid));
    const key = type[info.resType];
    if (!key) continue;
    const output = cfg.outputs[String(world.landConfigId(wid, land.level))] || {};
    result[key] = Math.max(result[key], (Number(output[key]) || 0));
  }
  return result;
}
function recruit(c, wid, world, now = nowSeconds()) {
  wid = Number(wid);
  const cities = require('./city-buildings').cityWids(c);
  if (!cities.includes(wid)) return {error:'请选择己方城池'};
  if (wid !== Number(c.cityWid)) {
    const sub = (c.subcities || []).find(x => Number(x.wid) === wid);
    const build = (c.builds || []).find(b => Number(b.cityWid) === wid &&
      Number(b.buildId) === (sub?.garrisonConfigId ? 100 : 12));
    if (build && Number(build.state) && !Number(build.previousLevel)) return {error:'城池尚未建成'};
  }
  const s = state(c);
  if (Number(s.recruitTime) > now - DAY) return {error:'募兵尚在冷却中'};
  const r = require('./recruitment').reserve(c, wid);
  const amount = Math.min(Math.max(0, r.max - r.count), Math.floor(r.rate * 12));
  if (amount <= 0) return {error:'预备兵已满'};
  r.count += amount;
  r.freezeUntil = now + HALF_DAY;
  r.time = now;
  r.remainder = 0;
  s.recruitTime = now;
  s.recruitNotified = false;
  s.recruitCity = wid;
  world.saveChars(c);
  return {amount, wid};
}
function warehouse(c, world, now = nowSeconds()) {
  const s = state(c);
  if (Number(s.warehouseTime) > now - DAY) return {error:'实仓尚在冷却中'};
  const rates = maxLandRates(c, world);
  const res = world.tickRes(c, {persist:false});
  const reward = {};
  for (const k of KEYS) {
    const room = Math.max(0, (Number(res[k + 'Max']) || 0) - (Number(res[k]) || 0));
    reward[k] = Math.min(room, Math.floor(rates[k] * 24));
  }
  if (!KEYS.some(k => reward[k] > 0)) return {error:'没有可领取的资源'};
  s.warehouseTime = now;
  s.warehouseNotified = false;
  s.freeze = {};
  for (const k of KEYS) {
    res[k] += reward[k];
    s.freeze[k] = reward[k] / 24;
  }
  const base = world.resRate(c);
  const effective = effectiveRate(c, base, now);
  for (const k of KEYS) res[k + 'Add'] = effective[k];
  world.saveChars(c);
  return {reward};
}
module.exports = {KEYS, DAY, HALF_DAY, deduction, effectiveRate, maxLandRates, recruit, warehouse};
