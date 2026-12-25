'use strict';
const fs = require('fs');
const path = require('path');
const scope = require('./land-scope');
const dbState = require('./db-state');
const file = path.join(__dirname, '..', 'data', 'lands.json');
let buckets;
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
function save(){store.sync();}
function saveSoon(){store.soon();}
module.exports = { lands, ids, save, saveSoon };
