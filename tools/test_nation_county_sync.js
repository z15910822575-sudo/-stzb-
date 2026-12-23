'use strict';
const assert=require('assert/strict');
const world=require('../lib/world'), siege=require('../lib/npc-siege');
const protection=require('../lib/nation-protection'), nation=require('../lib/nation');
const {countyRow}=require('../lib/nation-county-sync');
const schema=require('../lib/schema99991');
const counties=world.mapJunxian(), groups=protection.countyGroups();
for(const j of counties) assert.equal(world.junxianAt(...j.center)?.junxian_id,j.junxian_id);
assert.equal(groups.size,counties.length);
const cities=[...groups.values()].flat();
const originalOwned=siege.owned, originalActive=nation.activeNations;
try {
  nation.activeNations=()=>[];
  let states=cities.map(c=>({wid:c.wid,unionId:123}));
  siege.owned=()=>states;
  const parse=()=>new Map(countyRow(1)[1].split(';').filter(Boolean).map(s=>{const a=s.split(',').map(Number);return [a[0],a]}));
  let rows=parse();
  assert.equal(rows.size,counties.length);
  for(const j of counties){assert.equal(rows.get(j.junxian_id)[1],123);assert.equal(rows.get(j.junxian_id)[2],1);}
  const [id,group]=[...groups].find(([,g])=>g.length>1);
  const center=counties.find(j=>j.junxian_id===id).center;
  const centerWid=center[0]*10000+center[1];
  states=states.filter(s=>s.wid!==group.find(c=>c.wid!==centerWid).wid);
  rows=parse();assert.equal(rows.get(id)[1],123);assert.equal(rows.get(id)[2],0);
  states=states.map(s=>s.wid===centerWid?{...s,unionId:456}:s);
  rows=parse();assert.equal(rows.get(id)[1],456);assert.equal(rows.get(id)[2],0);
  const op=schema.updateRow('Tb_sys_junxian',countyRow(1));
  assert.equal(op[1],'Tb_sys_junxian');assert.equal(op[2][1],1);
  console.log('PASS county layer and client table: '+counties.length+' counties, '+cities.length+' cities');
} finally {siege.owned=originalOwned;nation.activeNations=originalActive;}
