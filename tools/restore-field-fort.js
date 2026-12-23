'use strict';
// Restore a specifically verified owned field fort. Run with the service stopped.
// Usage: node tools/restore-field-fort.js <uid> <serverId> <wid> [--apply]
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..');
const [uid, sid, wid] = process.argv.slice(2, 5).map(Number);
if (![uid, sid, wid].every(n => Number.isSafeInteger(n) && n > 0)) throw Error('Invalid identifiers');
const charsFile = path.join(root, 'data/characters.json');
const landsFile = path.join(root, 'data/lands.json');
const chars = JSON.parse(fs.readFileSync(charsFile, 'utf8'));
const lands = JSON.parse(fs.readFileSync(landsFile, 'utf8'));
const c = chars[`${uid}:${sid}`];
const land = lands[String(wid)];
if (!c || !land || Number(land.owner) !== uid || Number(land.serverId || sid) !== sid || land.abandonEndTime)
  throw Error('Owned land not found or abandoning');
if ((c.forts || []).some(f => Number(f.wid) === wid)) throw Error('Fort already exists');
for (const other of Object.values(chars)) {
  if (Number(other.serverId) !== sid) continue;
  if (Number(other.cityWid) === wid || (other.forts || []).some(f => Number(f.wid) === wid))
    throw Error('Conflicting city or fort');
}
const fort = require('../lib/fort');
if (require('../lib/world').npcCityAt(wid)) throw Error('Native city conflict');
const cfg = require('../data/fort_native.json').fort;
const time = Math.floor(Date.now() / 1000);
const record = {wid, type: '要塞', configId: cfg.id, name: '要塞',
  buildPoint: cfg.buildPoint, beginTime: time, endTime: 0};
const build = {id: Math.max(0, ...(c.builds || []).map(b => Number(b.id) || 0)) + 1,
  buildId: 11, cityWid: wid, cityType: cfg.cityType, level: 1, state: 0};
console.log(JSON.stringify({uid, sid, record, build, apply: process.argv.includes('--apply')}));
if (process.argv.includes('--apply')) {
  const backup = charsFile + '.before-field-fort-' + time;
  fs.copyFileSync(charsFile, backup, fs.constants.COPYFILE_EXCL);
  (c.forts ||= []).push(record);
  (c.builds ||= []).push(build);
  const stat = fs.statSync(charsFile);
  fs.writeFileSync(charsFile + '.restore.tmp', JSON.stringify(chars, null, 2));
  fs.chmodSync(charsFile + '.restore.tmp', stat.mode);
  if (process.getuid && process.getuid() === 0) fs.chownSync(charsFile + '.restore.tmp', stat.uid, stat.gid);
  fs.renameSync(charsFile + '.restore.tmp', charsFile);
  console.log('Backup: ' + backup);
}
