'use strict';

// Alliance military strategies from the client's tb_cfg_military_strategy.
const fs = require('node:fs');
const path = require('node:path');
const file = process.env.STZB_MILITARY_STATE_FILE ||
  path.join(__dirname, '..', 'data', 'union-military-strategies.json');
const rules = Object.freeze({
  10: { name: '集中进攻', duration: 1800, cooldown: 86400, radius: 2, effect: 'attackSpeed' },
  11: { name: '集中防守', duration: 1800, cooldown: 86400, radius: 2, effect: 'garrisonSpeed' },
  12: { name: '攻坚', duration: 3600, cooldown: 172800, radius: 2, effect: 'siege' },
  13: { name: '集中调动', duration: 10800, cooldown: 172800, radius: 5, effect: 'transferSpeed' },
  14: { name: '督造', duration: 21600, cooldown: 259200, radius: 5, effect: 'fortBuild' },
});
const union = () => require('./union');
const world = () => require('./world');
const now = () => Math.floor(Date.now() / 1000);
let state;
function load() {
  if (state) return state;
  try { state = JSON.parse(fs.readFileSync(file, 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; state = {}; }
  return state;
}
function save() {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file + '.tmp', JSON.stringify(load(), null, 2));
  fs.renameSync(file + '.tmp', file);
}
function key(u) { return Number(u.serverId) + ':' + Number(u.id); }
function records(u) { return u ? (load()[key(u)]?.records || []) : []; }
function active(u, t = now()) { return records(u).filter(r => r.begin_time <= t && r.end_time > t); }
function launchTimes(u) {
  return records(u).map(r => r.strategy_id + ',' + r.begin_time + ';').join('');
}
function endTimes(u) {
  return active(u).map(r => r.strategy_id + ',' + r.end_time + ';').join('');
}
function payload(u, t = now(), record = null) {
  if (record) return [0, Number(record.id) || 0, [record]];
  const list = records(u).slice().sort((a, b) =>
    (Number(a.begin_time) || 0) - (Number(b.begin_time) || 0) ||
    (Number(a.id) || 0) - (Number(b.id) || 0)).slice(-3);
  return [0, list.length ? (Number(list[0].id) || 0) : 0, list];
}
// 官服 5026/5028 顶层索引 4：{军略记录id: [wid, union_id, strategy_id, begin_time, end_time, union_name, force]}
function mapData(serverId, t = now()) {
  const out = {}, prefix = Number(serverId) + ':';
  for (const [k, v] of Object.entries(load())) {
    if (!k.startsWith(prefix)) continue;
    for (const r of (v?.records || [])) {
      if (!(Number(r.begin_time) <= t && Number(r.end_time) > t)) continue;
      out[Number(r.id)] = [Number(r.wid) || 0, Number(r.union_id) || 0, Number(r.strategy_id) || 0,
        Number(r.begin_time) || 0, Number(r.end_time) || 0, r.union_name || '', Number(r.force) || 0];
    }
  }
  return out;
}
function start(c, input, t = now()) {
  const u = union().unionOfChar(c);
  if (!u || c.fallen) return { error: '请先加入同盟' };
  const [idRaw, widRaw, nameRaw, subUnion] = input || [];
  const id = Number(idRaw), wid = Number(widRaw), rule = rules[id];
  if (!rule || subUnion) return { error: '军略无效' };
  if (Number(u.level) < 20) return { error: '同盟等级不足' };
  if (![1, 2, 5, 11, 12, 13, 20].includes(union().officialId(c))) return { error: '当前官职无权发动军略' };
  const pos = world().widXY(wid);
  if (!Number.isSafeInteger(wid) || pos.x < 1 || pos.y < 1 || pos.x > 1000 || pos.y > 1000)
    return { error: '请选择有效土地' };
  const existing = records(u).find(r => r.strategy_id === id);
  if (existing && t < existing.begin_time + rule.duration + rule.cooldown)
    return { error: '该军略尚未冷却' };
  const name = String(nameRaw || '').trim().slice(0, 20);
  const r = { id: t * 10 + id, strategy_id: id, begin_time: t, end_time: t + rule.duration,
    wid, world_city_name: '', user_id: Number(c.userid), user_name: c.name || '',
    mark: name, union_id: Number(u.id), union_name: u.name || '', official: union().officialId(c), force: 0,
    participants: '' };
  const all = load(), k = key(u);
  const previous = all[k];
  all[k] = { records: records(u).filter(x => x.strategy_id !== id).concat(r) };
  try { save(); } catch (e) { if (previous) all[k] = previous; else delete all[k]; throw e; }
  return { ok: true, union: u, record: r };
}
function effect(c, wid, kind, t = now()) {
  const u = union().unionOfChar(c);
  if (!u || c.fallen || !wid) return 0;
  const p = world().widXY(wid);
  for (const r of active(u, t)) {
    const rule = rules[r.strategy_id];
    if (!rule || rule.effect !== kind) continue;
    const q = world().widXY(r.wid);
    if (Math.abs(p.x - q.x) <= rule.radius && Math.abs(p.y - q.y) <= rule.radius)
      return kind === 'siege' ? 20 : kind === 'fortBuild' ? 1800 : 0.2;
  }
  return 0;
}
module.exports = { rules, start, active, payload, mapData, launchTimes, endTimes, effect };
