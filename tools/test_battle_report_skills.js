'use strict';
const assert = require('assert/strict');
const world = require('../lib/world');
const make = (id, heroId, pos, skills) => ({id,heroId,pos,level:20,hp:1000,after:800,skills});
const a = [
  make(1,100013,'base',[{id:200013,level:10},{id:200233,level:5}]),
  make(2,100672,'middle',[{id:200950,level:3}]),
  make(3,100037,'front',[{id:200037,level:1}])
];
const d = [
  make(-10000000,100754,'base',[{id:200108,level:7},{id:200013,level:4}]),
  make(-10000001,100119,'middle',[{id:200110,level:2}]),
  make(-10000002,100723,'front',[{id:200108,level:9}])
];
const battle = {id:1,userid:1,time:1,wid:5150816,level:1,win:true,
  heroSnapshot:a,defenderSnapshot:[d],enemy:{lineups:[{heroes:d}]}};
const skillRows = r => r.all_skill_info.split(';').filter(Boolean).map(x=>x.split(',').map(Number));
assert.deepEqual(skillRows(world.battleReportOf(battle,null)),[
 [1,200013,10,200233,5,0,0],[2,200950,3,0,0,0,0],[3,200037,1,0,0,0,0],
 [4,200108,9,0,0,0,0],[5,200110,2,0,0,0,0],[6,200108,7,200013,4,0,0]
]);
const segment = (s, slot) => s.split('#').find(x=>x.startsWith('5p'+slot+',')).split(',').map(Number);
assert.deepEqual(segment(world.battleReportString(battle),6).slice(3,9),[200108,7,200013,4,0,0]);
// Older reports can retain skills in the stored lineup even if the defender snapshot omits them.
const old = {...battle,defenderSnapshot:[d.map(({skills,...h})=>h)]};
assert.deepEqual(skillRows(world.battleReportOf(old,null)),skillRows(world.battleReportOf(battle,null)));
assert.deepEqual(segment(world.battleReportString(old),4).slice(3,5),[200108,9]);
const defense = {...old,defenderView:true,attackerSnapshot:a};
assert.deepEqual(skillRows(world.battleReportOf(defense,null))[0].slice(1,5),[200108,7,200013,4]);
assert.deepEqual(segment(world.battleReportString(defense),6).slice(3,5),[200013,10]);
const empty = world.battleReportOf({...battle,defenderSnapshot:[],enemy:{heroes:[],lineups:[]},pvp:{},pvpCombat:true},null);
assert.equal(skillRows(empty).length,6);
assert(skillRows(empty).slice(3).every(r=>r.slice(1).every(n=>n===0)));
console.log('PASS 战报双方战法、位置、历史快照及防守视角');
