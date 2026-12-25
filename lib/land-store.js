'use strict';
const fs = require('fs');
const path = require('path');
const scope = require('./land-scope');
const dbState = require('./db-state');
const file = path.join(__dirname, '..', 'data', 'lands.json');
let buckets;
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
  const cached = dbState.get(file);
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
function writeNow() {
  const out = toFileObject(load());
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(out, null, 2));
  fs.renameSync(tmp, file);
  dbState.set(file, out);
}
const store=require('./deferred-json-store').create(file,
  ()=>({buckets:load(),primary:scope.primary()}),writeNow,'lands',undefined,
  ()=>dbState.set(file, toFileObject(load())));
function save(){invalidateIndex();store.sync();}
function saveSoon(light){
  // light=true 仅耐久变化，没有新增/删除地块，保留区块索引与计数缓存。
  if(!light)invalidateIndex();
  store.soon();
}
module.exports = { lands, ids, save, saveSoon, landsInRect };
