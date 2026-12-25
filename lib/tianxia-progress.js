'use strict';
const fs = require('fs');
const path = require('path');
const FILE = path.join(__dirname, '..', 'data', 'tianxia_progress.json');
const now = () => Math.floor(Date.now() / 1000);
let data;
const snapshots = new Map();
const testDefaults = require('../data/tianxia_test_defaults.json');

function load() {
  if (!data) {
    const cached = require('./db-state').get(FILE);
    if (cached !== undefined) data = cached;
    else try { data = JSON.parse(fs.readFileSync(FILE, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; data = {}; }
  }
  return data;
}
function save() {
  const d = load();
  fs.writeFileSync(FILE + '.tmp', JSON.stringify(d));
  fs.renameSync(FILE + '.tmp', FILE);
  require('./db-state').set(FILE, d);
}
function serverInfo(openTime, serverId) {
  const servers = require('./servers').list();
  const server = serverId ? servers.find(s => Number(s.id) === Number(serverId))
    : servers.find(s => Number(s.openTime) === Number(openTime)) || servers[0];
  return { sid: Number(serverId) || Number(server?.id) || 1,
    open: Number(openTime) || Number(server?.openTime) || now() };
}
function bucket(openTime, serverId) {
  const {sid, open} = serverInfo(openTime, serverId);
  const key = sid + ':' + open;
  return load()[key] ||= { finished: {}, counters: {}, first: {} };
}

// 测试模式按区服及开服批次保存，避免新赛季继承旧服的设置。
function testProfile(b, sid, open, time) {
  if (b.testMode) return { mode: b.testMode, changed: false };
  const initial = testDefaults.find(x => Number(x.serverId) === sid && Number(x.openTime) === open);
  if (!initial) return { mode: { enabled: false, seconds: 86400, startedAt: 0 }, changed: false };
  b.testMode = { enabled: true, seconds: Number(initial.seconds), startedAt: Number(initial.startedAt) || time };
  return { mode: b.testMode, changed: true };
}
function testSettings(serverId) {
  const { sid, open } = serverInfo(undefined, serverId), b = bucket(open, sid);
  const { mode, changed } = testProfile(b, sid, open, now());
  if (changed) save();
  return { ...mode };
}
function setTestSettings(serverId, enabled, seconds) {
  if (typeof enabled !== 'boolean' || !Number.isInteger(seconds) || seconds < 5 || seconds > 604800)
    throw new Error('阶段间隔须为 5 秒至 7 天');
  const { sid, open } = serverInfo(undefined, serverId), b = bucket(open, sid);
  const old = testProfile(b, sid, open, now()).mode;
  // 调整间隔或重新启用时从当前时间开始计时。
  b.testMode = { enabled, seconds, startedAt: enabled && (!old.enabled || old.seconds !== seconds)
    ? now() : old.startedAt || 0 };
  save();
  return { ...b.testMode };
}

// 只接收实际发生的事件。计数按区服和开服批次隔离。
function record(serverId, kind, amount) {
  const n = Math.floor(Number(amount) || 0);
  if (n <= 0 || !['thief', 'villageThief', 'donation'].includes(kind)) return;
  const b = bucket(undefined, serverId);
  b.counters[kind] = (Number(b.counters[kind]) || 0) + n;
  snapshots.delete(Number(serverId));
  save();
}

function snapshot(sid) {
  const cached = snapshots.get(sid);
  if (cached && Date.now() - cached.at < 2000) return cached.value;
  const world = require('./world'), siege = require('./npc-siege');
  const chars = world.listCharacters(sid);
  const members = new Map();
  for (const c of chars) if (Number(c.unionId) > 0)
    members.set(Number(c.unionId), (members.get(Number(c.unionId)) || 0) + 1);
  const landLevels = Array(10).fill(0);
  for (const l of Object.values(world.lands(sid))) {
    if (!Number(l.owner) || require('./taishi-camp').byUid(l.owner, sid)) continue;
    const level = Math.max(1, Math.min(9, Number(l.level) || 1));
    landLevels[level]++;
  }
  const cities = [];
  const cityMap = new Map(world.mapCities().map(c => [Number(c.wid), c]));
  for (const s of siege.touched(sid)) {
    if (!s.unionId || s.taishiAiId || !s.capturedAt) continue;
    const base = cityMap.get(Number(s.wid));
    if (!base || Number(base.city_type) !== 8 || Number(base.param) >= 70000) continue;
    const city = require('./season-map-rules').cityFor(base, sid);
    const region = world.regionAt(Math.floor(s.wid / 10000), s.wid % 10000);
    const county = world.junxianAt(Math.floor(s.wid / 10000), s.wid % 10000);
    const capital = String(city.description || '').includes('州州府') || String(city.description || '').includes('国都');
    cities.push({wid:s.wid, union:Number(s.unionId), level:Number(city.param) % 100,
      region:Number(region?.id) || 0, county:Number(county?.junxian_id) || 0,
      capital, countyCity:!capital && String(city.description || '').includes('郡城'),
      national:String(city.description || '').includes('国都'), at:Number(s.capturedAt)});
  }
  const fertile = siege.touched(sid).filter(s => (s.unionId || s.ownerUid) && !s.taishiAiId &&
    cityMap.get(Number(s.wid))?.name === '沃土').length;
  const unions = require('./union').listUnions(sid);
  const powers = world.powerValues(sid);
  const rankedUnions = new Set();
  for (const c of chars) if (Number(c.unionId) && Number(powers.get(Number(c.userid))) > 0)
    rankedUnions.add(Number(c.unionId));
  // 整支军团的营地全部消失后才计入进度。
  const destroyedCorps = require('./taishi-camp').destroyedCorps(sid);
  const value = { landLevels, memberCounts:[...members.values()], cities, fertile,
    unionCount:unions.length, rankedUnions:rankedUnions.size,
    destroyedCorps,
    nations:require('./nation').activeNations(sid).length };
  snapshots.set(sid, {at:Date.now(), value});
  return value;
}
function maxByUnion(cities, field, predicate) {
  const groups = new Map();
  for (const c of cities.filter(predicate)) {
    if (!groups.has(c.union)) groups.set(c.union, new Set());
    groups.get(c.union).add(c[field]);
  }
  return Math.max(0, ...[...groups.values()].map(s => s.size));
}
function measure(condition, s, b) {
  const [type, param, target] = condition || [];
  const cities = s.cities || [];
  switch (Number(type)) {
    case 1: return (s.landLevels || []).reduce((n, v, i) => n + (i >= Math.max(1, Number(param)) ? v : 0), 0);
    case 4: return new Set(cities.filter(c => c.capital).map(c => c.region)).size;
    case 5: return cities.filter(c => c.level >= 3).length;
    case 6: return Number(b.counters.thief) || 0;
    case 7: return (s.memberCounts || []).filter(n => n > 45).length;
    case 12: return b.first.national ? 1 : 0;
    case 13: return b.first.central ? 1 : 0;
    case 15: return maxByUnion(cities, 'region', c => c.capital) >= 13 ? 1 : 0;
    case 16: return s.rankedUnions || 0;
    case 17: return maxByUnion(cities, 'wid', c => c.level === Number(param));
    case 18: return Number(b.counters.villageThief) || 0;
    case 19: return maxByUnion(cities, 'wid', c => c.countyCity && c.county > 0);
    case 20: return s.nations > 0 ? 1 : 0;
    case 55: return s.fertile || 0;
    case 60: return s.destroyedCorps || 0;
    case 81: return Number(b.counters.donation) || 0;
    default: return 0;
  }
}

function rows(list, openTime, serverId, options = {}) {
  const {sid, open} = serverInfo(openTime, serverId);
  const b = bucket(open, sid);
  const config = require('./tianxia-config');
  const entries = list.map(p => ({p, entry:config.byProgressId(p.progress_id, open)})).filter(x => x.entry);
  if (!entries.length) return [];
  // 同一轮刷新共用一次世界快照，避免为每个进度重复遍历地图。
  const s = options.snapshot || snapshot(sid);
  let dirty = false;
  for (const c of s.cities || []) {
    if (c.national && !b.first.national) { b.first.national = c.at || now(); dirty = true; }
    if (c.capital && [2,3,4].includes(c.region) && !b.first.central) {
      b.first.central = c.at || now(); dirty = true;
    }
  }
  const byId = new Map(entries.map(x => [x.entry.cfgId, x]));
  const referenced = new Set(entries.map(x => x.entry.next).filter(Boolean));
  const first = entries.find(x => !referenced.has(x.entry.cfgId));
  // 客户端按 next 链展示，分支节点的基础编号并非连续递增。
  const ordered = [], orderedIds = new Set();
  for (let item = first; item && !orderedIds.has(item.entry.cfgId); item = byId.get(item.entry.next)) {
    ordered.push(item); orderedIds.add(item.entry.cfgId);
  }
  for (const item of entries) if (!orderedIds.has(item.entry.cfgId)) ordered.push(item);
  let current = first;
  const states = new Map(), visited = new Set(), time = options.now || now();
  const profile = testProfile(b, sid, open, time);
  if (profile.changed) dirty = true;
  const testMode = profile.mode;
  let begin = open;
  while (current && !visited.has(current.entry.cfgId)) {
    const {p, entry} = current, key = String(entry.cfgId);
    visited.add(entry.cfgId);
    const previous = b.finished[key];
    const cond = entry.conditions[0] || [];
    const target = Number(cond[2]) || 0;
    const value = Math.max(0, measure(cond, s, b));
    const natural = target > 0 ? value >= target : value > 0;
    const stageBegin = testMode.enabled ? Math.max(begin, testMode.startedAt) : begin;
    const deadline = testMode.enabled ? stageBegin + testMode.seconds : Infinity;
    const accelerated = testMode.enabled && time >= deadline && !natural;
    const reached = testMode.enabled ? time >= deadline : natural;
    if (reached && !previous) {
      b.finished[key] = {begin:stageBegin, finish:testMode.enabled ? deadline : time, value:target || value || 1,
        ...(accelerated ? {test: true} : {})};
      dirty = true;
    }
    const finish = b.finished[key];
    states.set(entry.cfgId, {state:finish ? 1 : 0, value:finish ? finish.value : Math.min(value, target || value),
      begin:finish?.begin || stageBegin, finish:finish?.finish || 0,
      end:!finish && testMode.enabled ? deadline : 0});
    if (!finish) break;
    begin = finish.finish;
    current = byId.get(entry.next);
  }
  if (dirty) save();
  return ordered.map(({p, entry}) => {
    const st = states.get(entry.cfgId) || {state:10, value:0, begin:0, finish:0};
    // 871 的 progress_id 使用原始基础编号。配置表的版本前缀仅用于服务端查表。
    const base = Number(p.progress_id) || 0;
    return {begin_time:st.begin, complete_record:String(p.complete_record || ''),
      end_time:st.end || st.finish, finish_time:st.finish, force_progress_record:String(p.force_progress_record || ''),
      id:Number(p.id) || 0, progress_id:base,
      record:String(p.record || ''), region:Number(p.region) || 0, reward:String(p.reward || ''),
      state:st.state, value:st.value};
  });
}
module.exports = { rows, record, measure, serverInfo, testSettings, setTestSettings };
