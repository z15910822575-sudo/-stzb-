'use strict';
const fs = require('fs');
const path = require('path');
const scope = require('./land-scope');
const dbState = require('./db-state');
const file = path.join(__dirname, '..', 'data', 'lands.json');
let buckets;
const dirtyFile = file + '.dirty';
let needFullResync = false;
let dirtyFromDisk = false;
let dirtyMarked = null;
let latestSentSeq = 0, confirmedSeq = 0;
function markDirty() {
  if (dirtyMarked === null) { try { dirtyMarked = fs.existsSync(dirtyFile); } catch (_) { dirtyMarked = false; } }
  if (dirtyMarked) return;
  try { fs.writeFileSync(dirtyFile, String(Date.now())); dirtyMarked = true; } catch (_) {}
}
function clearDirty() {
  try { fs.unlinkSync(dirtyFile); } catch (_) {}
  dirtyMarked = false;
}
// 32×32 区块索引：scenePayload 每次只取视野覆盖的少数区块，不再扫描全图 5000+ 地块。
const CELL = 32;
let indexEpoch = 0;
let rectIndex = new WeakMap();
function invalidateIndex() { indexEpoch++; rectIndex = new WeakMap(); }
function blockIndex(bucket) {
  let ent = rectIndex.get(bucket);
  if (ent && ent.epoch === indexEpoch) return ent.cells;
  const cells = new Map();
  for (const key of Object.keys(bucket)) {
    const w = Number(key);
    const x = Math.floor(w / 10000), y = w % 10000;
    const ck = (Math.floor(x / CELL) << 10) | Math.floor(y / CELL);
    let arr = cells.get(ck);
    if (!arr) { arr = []; cells.set(ck, arr); }
    arr.push(w);
  }
  rectIndex.set(bucket, { epoch: indexEpoch, cells });
  return cells;
}
/** 返回与视野矩形相交的区块内存量的土地 wid 列表（只读）。 */
function landsInRect(serverId, rect) {
  const sid = Number(serverId) || scope.current();
  const bucket = load()[sid];
  if (!bucket) return [];
  const [x1, x2, y1, y2] = rect || [0, 999, 0, 999];
  const xa = Math.min(x1, x2), xb = Math.max(x1, x2);
  const ya = Math.min(y1, y2), yb = Math.max(y1, y2);
  const cells = blockIndex(bucket), out = [];
  for (let cx = Math.floor(xa / CELL); cx <= Math.floor(xb / CELL); cx++)
    for (let cy = Math.floor(ya / CELL); cy <= Math.floor(yb / CELL); cy++) {
      const arr = cells.get((cx << 10) | cy);
      if (!arr) continue;
      for (const w of arr) {
        const x = Math.floor(w / 10000), y = w % 10000;
        if (x >= xa && x <= xb && y >= ya && y <= yb) out.push(w);
      }
    }
  return out;
}
function load() {
  if (buckets) return buckets;
  let raw;
  dirtyFromDisk = fs.existsSync(dirtyFile);
  dirtyMarked = dirtyFromDisk;
  if (dirtyFromDisk) {
    needFullResync = true;
    const t = setImmediate(() => { try { persistDb(); } catch (_) {} });
    if (t.unref) t.unref();
  }
  const cached = dirtyFromDisk ? undefined : dbState.get(file);
  if (cached !== undefined) raw = cached;
  else {
    try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); }
    catch (e) { if (e.code !== 'ENOENT') throw e; raw = {}; }
  }
  const result = Object.create(null);
  for (const [key, land] of Object.entries(raw)) {
    if (!land || typeof land !== 'object') throw new Error('Invalid land record: ' + key);
    const parts = key.split(':');
    const wid = Number(parts[parts.length - 1]);
    const sid = Number(parts.length === 2 ? parts[0] : land.serverId) || scope.primary();
    if (!Number.isSafeInteger(wid) || wid <= 0 || !Number.isSafeInteger(sid) || sid <= 0 ||
        (parts.length > 1 && land.serverId && Number(land.serverId) !== sid))
      throw new Error('Invalid land key: ' + key);
    const bucket = result[sid] || (result[sid] = Object.create(null));
    if (bucket[wid]) throw new Error('Duplicate land key: ' + key);
    bucket[wid] = { ...land, serverId: sid };
  }
  buckets = result;
  if (!baseline) baseline = snapshotMap(result);
  return buckets;
}
function lands(serverId) {
  const sid = Number(serverId) || scope.current();
  const all = load();
  return all[sid] || (all[sid] = Object.create(null));
}
function ids() { return Object.keys(load()).map(Number); }
function toFileObject(all) {
  const out = Object.create(null), primary = scope.primary();
  for (const [sid, bucket] of Object.entries(all)) {
    for (const [wid, land] of Object.entries(bucket)) {
      out[Number(sid) === primary ? wid : sid + ':' + wid] = { ...land, serverId: Number(sid) };
    }
  }
  return out;
}
const DURABILITY_FIELDS = new Set(['durability', 'durabilityTime', 'durabilityMax', 'policyDurabilityBonus']);
function snapshotMap(all) {
  const out = toFileObject(all), map = new Map();
  for (const k of Object.keys(out)) map.set(k, JSON.stringify(out[k]));
  return map;
}
// 上次已同步到 MySQL/文件镜像的地块快照：用于只写实际变化的土地。
let baseline = null;
function ensureBaseline() { if (!baseline) baseline = snapshotMap(load()); return baseline; }
function computeDiff(all = load()) {
  const out = toFileObject(all), base = ensureBaseline();
  const sets = {}, removes = [];
  for (const k of Object.keys(out)) {
    const s = JSON.stringify(out[k]);
    if (base.get(k) !== s) sets[k] = out[k];
  }
  for (const k of base.keys()) if (!Object.prototype.hasOwnProperty.call(out, k)) removes.push(k);
  return { out, sets, removes };
}
function diffOnlyDurability(diff) {
  if (diff.removes.length) return false;
  const base = ensureBaseline();
  for (const k of Object.keys(diff.sets)) {
    const old = base.get(k);
    if (old === undefined) return false;
    let prev;
    try { prev = JSON.parse(old); } catch (_) { return false; }
    const cur = diff.sets[k];
    const fields = new Set([...Object.keys(prev), ...Object.keys(cur)]);
    for (const f of fields) {
      if (DURABILITY_FIELDS.has(f)) continue;
      if (JSON.stringify(prev[f]) !== JSON.stringify(cur[f])) return false;
    }
  }
  return true;
}
const onResyncFail = () => { markDirty(); needFullResync = true; };
function persistDb(out) {
  if (!out) out = toFileObject(load());
  const diff = computeDiff();
  const changed = Object.keys(diff.sets).length > 0 || diff.removes.length > 0;
  if (!changed && !needFullResync) return;
  // DB 里没有该集合、或上次局部写与全量兜底均失败时，走全量快照覆盖写（入队自带合并，失败回调保留标志以便重试）。
  const seq = ++latestSentSeq;
  markDirty(); // 先落盘标记再提交数据库，只有最新快照确认成功后才清除
  const onSuccess = () => {
    confirmedSeq = Math.max(confirmedSeq, seq);
    if (confirmedSeq >= latestSentSeq && !needFullResync) { dirtyFromDisk = false; clearDirty(); }
  };
  if (needFullResync || dbState.get(file) === undefined) {
    needFullResync = false;
    dbState.set(file, out, { onFail: onResyncFail, onSuccess });
  } else {
    dbState.patch(file, diff.sets, diff.removes, {
      onFail: onResyncFail, onSuccess,
    });
  }
  baseline = new Map();
  for (const k of Object.keys(out)) baseline.set(k, JSON.stringify(out[k]));
}
// 低频兜底：若曾因 MySQL 异常留下待全量重同步标志，每 15s 尝试追平一次（unref 不阻止退出）。
const _resyncTimer = setInterval(() => { if (needFullResync) { try { persistDb(); } catch (_) {} } }, 15000);
if (_resyncTimer.unref) _resyncTimer.unref();
process.on('exit', () => {
  if (confirmedSeq < latestSentSeq || needFullResync || dirtyFromDisk) markDirty();
});
function writeNow() {
  const out = toFileObject(load());
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
  fs.renameSync(tmp, file);
  persistDb(out);
}
const store=require('./deferred-json-store').create(file,
  ()=>({buckets:load(),primary:scope.primary()}),writeNow,'lands',undefined,
  ()=>persistDb());
function massDropBlocked(outCount) {
  const base = baseline ? baseline.size : 0;
  if (base > 200 && outCount < base * 0.25) {
    console.error('[lands] 拒绝覆盖：土地数量异常骤减 ' + base + ' -> ' + outCount + '，疑似并发测试/错误清理，已保留原存档');
    return true;
  }
  return false;
}
function bucketCount() {
  let n = 0;
  for (const bucket of Object.values(load())) n += Object.keys(bucket).length;
  return n;
}
function save(){
  // 耐久变化不改变归属/索引：先比较实际变化，只有归属/增删/建筑等结构变化才失效区块索引。
  const diff = computeDiff();
  if (massDropBlocked(Object.keys(diff.out).length)) return;
  if (!diffOnlyDurability(diff)) invalidateIndex();
  store.sync();
}
function saveSoon(light){
  // light=true 仅耐久变化，没有新增/删除地块，保留区块索引与计数缓存。
  if(!light){
    if (massDropBlocked(bucketCount())) return;
    invalidateIndex();
  }
  store.soon();
}
module.exports = { lands, ids, save, saveSoon, landsInRect };
