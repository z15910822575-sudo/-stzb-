'use strict';
/** 临时排查：看 99991 下发的 Tb_army 关键字段 vs 存档 */
const w = require('../lib/world');
const s = require('../lib/schema99991');
const uid = Number(process.env.ROLE_UID || 571286);
const sid = Number(process.env.ROLE_SID || 1);
const c = w.getCharacter(uid, sid);
if (!c) { console.log('无角色'); process.exit(0); }

console.log('存档:');
for (const a of c.armies || []) {
  console.log(`  ${a.armyId} state=${a.state} reside=${a.resideWid} last=${a.lastResideWid} target=${a.targetWid} begin=${a.beginTime} end=${a.endTime}`);
}

const base = JSON.parse(s.build({ char: c, serverId: sid }));
const grp = base[4][0];
const headerBlob = grp[0];
let armyHeader = null;
for (const seg of String(headerBlob).split(';')) {
  if (seg.startsWith('Tb_army,')) armyHeader = seg;
}
let rows = null;
for (const e of grp) {
  if (Array.isArray(e) && e[0] === 'Tb_army') rows = e[1];
}
if (!armyHeader || !rows) { console.log(`99991 无 Tb_army (hdr=${!!armyHeader} rows=${!!rows})`); process.exit(0); }
const cols = armyHeader.split(',').slice(1);
const ix = (k) => cols.indexOf(k);
console.log('99991 下发:');
for (const r of rows) {
  const g = (k) => r[ix(k)];
  console.log(`  ${g('armyid')} state=${g('state')} reside=${g('reside_wid')} last=${g('last_reside_wid')} target=${g('target_wid')} stay=${g('stay_wid')} is_stay=${g('is_stay')} begin=${g('begin_time')} end=${g('end_time')} realEnd=${g('is_real_march_end')}`);
}
