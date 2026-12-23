'use strict';
const assert=require('node:assert/strict');
const {targetScope,inScope}=require('../lib/battle-targets');
const B=require('../lib/battle');
const {segments}=require('../lib/battle-report-events');
const self={side:0},ally={side:0},enemy={side:1};
for(const type of [11,13,1013]){
 const scope=targetScope(type);
 assert(!inScope(self,self,scope));assert(inScope(self,ally,scope));assert(!inScope(self,enemy,scope));
}
for(const type of [21,23,1023]){
 const scope=targetScope(type);
 assert(inScope(self,self,scope));assert(inScope(self,ally,scope));assert(!inScope(self,enemy,scope));
}
for(const type of [41,43,1043]){
 const scope=targetScope(type);
 assert(!inScope(self,self,scope));assert(!inScope(self,ally,scope));assert(inScope(self,enemy,scope));
}
assert(!inScope(self,self,targetScope(113,200273)));
assert(inScope(self,ally,targetScope(113,200273))&&inScope(self,enemy,targetScope(113,200273)));
const hero=(id,pos,skills=[])=>({id,heroId:100027,level:10,hp:5000,pos,skills});
const side=heroes=>B.sideStats(heroes,0,100);
const original=Math.random;Math.random=()=>0;
try {
 const run=(skill,reverse=false)=>{
  const a=side([hero(1,'base',[{id:skill,level:10}]),hero(2,'middle'),hero(3,'front')]);
  const b=side([hero(4,'base'),hero(5,'middle'),hero(6,'front')]);
  return B.simulate(reverse?b:a,reverse?a:b,{maxRounds:1});
 };
 for(const reverse of [false,true]){
  const r=run(200027,reverse),events=[...r.preBattle.a,...r.preBattle.b].filter(e=>e.skillId===200027&&e.kind==='attribute');
  assert.equal(events.length,3);assert(events.every(e=>[1,2,3].includes(e.target)));
  assert(events.some(e=>e.target===1));
  const f=run(200018,reverse),buffs=[...f.preBattle.a,...f.preBattle.b].filter(e=>e.skillId===200018&&e.kind==='buff');
  assert(buffs.length>0);assert(buffs.every(e=>[2,3].includes(e.target)));
 }
 const rows=segments({heroSnapshot:[{id:1,pos:'base',hp:100},{id:2,pos:'middle',hp:100}],
  defenderSnapshot:[],preBattle:{a:[{source:1,target:2,skillId:200027,kind:'attribute',eid:104,amount:47,value:181}],b:[]},rounds:[]});
 assert(rows.includes('0y1,200027,2,47,181'));assert(!rows.some(x=>x.startsWith('0v')));
 console.log('PASS 目标范围、张辽双向结算、友军排除自身、速度战报编码');
} finally {Math.random=original;}
