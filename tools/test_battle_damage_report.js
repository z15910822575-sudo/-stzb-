'use strict';
const assert=require('node:assert/strict');
const {damageReport}=require('../lib/battle-damage-report');
const {segments}=require('../lib/battle-report-events');
const B=require('../lib/battle');
const unpack=s=>{
 const out=[];
 for(let i=0;i<s.length;i+=7){
  const p=parseInt(s.slice(i,i+1),36);
  out.push({slot:p>=10?p-10:p,skillId:parseInt(s.slice(i+1,i+5),36),
   value:(p>=10?-1:1)*parseInt(s.slice(i+5,i+7),36)});
 }
 return out;
};
const slots=new Map([[11,1],[22,6]]);
const sample=damageReport({mult:.33,parts:[
 {source:22,skillId:200220,value:-.45},
 {source:null,side:1,skillId:290001,value:-.30},
 {source:11,skillId:296232,value:.08}
]},slots);
assert.equal(sample.net,-67);
assert.deepEqual(unpack(sample.packed),[
 {slot:6,skillId:200220,value:-45},{slot:7,skillId:290001,value:-30},
 {slot:1,skillId:296232,value:8}
]);
const view={heroSnapshot:[{id:11,pos:'base',hp:5000}],
 defenderSnapshot:[[{id:22,pos:'base',hp:5000}]],rounds:[{r:1,events:[
  {source:11,target:22,kind:'physical',damage:100,calc:{mult:.33,parts:[
   {source:22,skillId:200220,value:-.45},{source:null,side:1,skillId:290001,value:-.30},
   {source:11,skillId:296232,value:.08}]}},
 ]}]};
const rows=segments(view);
assert(rows.includes('hi'+sample.packed));
assert(rows.includes('hd1,67'));
assert(!rows.includes('hc1,8'));
const clipped=damageReport({mult:.1,parts:[
 {source:11,skillId:200198,value:.2},{source:22,skillId:200220,value:-1.5}
]},slots);
assert.equal(unpack(clipped.packed).reduce((n,p)=>n+p.value,0),clipped.net);
assert.equal(damageReport({amp:8,red:30},slots).net,-22);

const random=Math.random;Math.random=()=>.01;
try{
 const hero=(id,skills=[],pos='base')=>({id,heroId:100741,level:10,hp:10000,pos,skills});
 for(const [aSkill,bSkill] of [[200198,200220],[200204,200201],[200985,200014],[0,0]]){
  const a=B.sideStats([hero(11,aSkill?[{id:aSkill,level:1}]:[])],0,100);
  const b=B.sideStats([hero(22,bSkill?[{id:bSkill,level:1}]:[])],0,100);
  a.heroes[0].type='弓';b.heroes[0].type='骑';
  const r=B.simulate(a,b,{maxRounds:3});
  const hits=r.roundsLog.flatMap(x=>x.events).filter(e=>e.calc);
  assert(hits.length);
  for(const {calc} of hits){
   const rep=damageReport(calc,slots);
   assert(rep.packed,'缺少可编码的来源');
   assert.equal(unpack(rep.packed).reduce((n,p)=>n+p.value,0),rep.net);
   assert(Math.abs(calc.raw-(calc.baseTroop+(calc.main+calc.attrBase)*calc.mult))<1e-7);
  }
 }
}finally{Math.random=random;}
console.log('PASS 伤害增减来源、净值、客户端编码、上限和实际结算');
