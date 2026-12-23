'use strict';
const assert=require('node:assert/strict');
const {segments}=require('../lib/battle-report-events');
const B=require('../lib/battle');
const hero=(id,skills=[])=>({id,heroId:100741,level:30,hp:100000,pos:'base',skills});
const sk={id:200684,level:10};
const makeReport=events=>segments({heroSnapshot:[hero(1,[{...sk,type:'active'}])],
 defenderSnapshot:[hero(2)],rounds:[{r:1,events}]});
const attr=(eid,amount,unit='flat')=>({source:1,target:2,skillId:200684,kind:'attribute',eid,amount,unit,before:200,after:200-Math.abs(amount),value:200-Math.abs(amount)});
const rows=makeReport([{source:1,skillId:200684,kind:'cast',rate:40},attr(202,-75.7),attr(203,-89.6),attr(202,-0.1,'percent')]);
assert(rows.includes('gf1,200684,40'));
assert(rows.includes('0m1,200684'));
assert(!rows.includes('gh1,200684'));
const code=(n,...p)=>n.toString(36).padStart(2,'0')+p.join(',');
assert(rows.includes(code(39,1,200684,6,75.7,124.3)));
assert(rows.includes(code(40,1,200684,6,89.6,110.4)));
assert(rows.includes(code(53,1,200684,6,0.1,0.1,199.9)));
assert(!rows.some(x=>x.startsWith('0w')||x.startsWith('0x')));
const failed=makeReport([{source:1,skillId:200684,kind:'fail',rate:40}]);
assert(failed.includes('gf1,200684,40')&&failed.includes('gh1,200684'));
assert(!failed.includes('0m1,200684'));
const original=Math.random;
try{
 const run=r=>{Math.random=()=>r;return B.simulate(B.sideStats([hero(1,[sk])],0,100),B.sideStats([hero(2)],0,100),{maxRounds:1}).roundsLog[0].events.filter(e=>e.skillId===200684);};
 const success=run(0.01),failure=run(0.99);
 assert(success.some(e=>e.kind==='cast')&&success.some(e=>e.kind==='attribute'));
 assert(failure.some(e=>e.kind==='fail')&&!failure.some(e=>e.kind==='attribute'));
}finally{Math.random=original;}
console.log('PASS 战法成功失败文案、固定及百分比属性降低');
