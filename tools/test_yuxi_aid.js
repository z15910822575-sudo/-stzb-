'use strict';
const assert=require('node:assert/strict');
const B=require('../lib/battle'),{statistics}=require('../lib/battle-report-statistics');
const h=(id,pos,skills=[])=>({id,heroId:100790,level:40,hp:12000,pos,range:5,skills:skills.map(id=>({id,level:10}))});
const side=(offset,aid=0,yx=true)=>B.sideStats([
 h(offset,'base',yx?[200262]:[]),h(offset+1,'middle',aid?[aid]:[]),h(offset+2,'front')
],0,100);
const snapshot=s=>s.heroes.map(h=>({id:h.id,pos:h.pos,hp:h.troops,skills:h.skills}));
function run(aid,random,both=false){
 const a=side(1,aid),b=side(4,both?aid:0,both),heroSnapshot=snapshot(a),defenderSnapshot=[snapshot(b)];
 const old=Math.random;Math.random=()=>random;
 try{
  const r=B.simulate(a,b,{maxRounds:3});
  const events=r.roundsLog.flatMap(x=>x.events);
  const returns=events.filter(e=>e.yuxi);
  const healAfter=events.filter((e,i)=>e.yuxi&&events[i+1]?.kind==='heal'&&events[i+1].target===e.target);
  const rows=statistics({heroSnapshot,defenderSnapshot,rounds:r.roundsLog,preBattle:r.preBattle});
  const selfDamage=returns.reduce((n,e)=>n+e.damage,0);
  for(const row of rows){
   const expected=events.filter(e=>e.source===row.id&&e.kind==='strategy'&&!e.yuxi).reduce((n,e)=>n+e.damage,0);
   assert.equal(row.skillDamage,expected);
  }
  return {returns,healAfter,events,selfDamage};
 }finally{Math.random=old;}
}
for(const aid of [200016,200773]){
 const yes=run(aid,.25,true);
 assert(yes.returns.some(e=>e.source===1)&&yes.returns.some(e=>e.source===4),'双方玉玺独立');
 assert(yes.healAfter.some(e=>e.source===1)&&yes.healAfter.some(e=>e.source===4),'返伤触发急救');
 const no=run(aid,.99);
 assert(no.returns.length>0);assert.equal(no.healAfter.length,0,'未通过概率判定时不恢复');
}
{
 const a=B.sideStats([{...h(1,'base',[200262]),hp:100}],0,100);
 const b=B.sideStats([{...h(2,'base'),hp:50000}],0,100);
 const old=Math.random;Math.random=()=>0;
 try{
  const r=B.simulate(a,b,{maxRounds:1});
  assert.equal(r.aStats.heroes[0].troops,0,'分摊后应正确结算致命伤害');
  assert(r.roundsLog[0].events.some(e=>e.kind==='absorb'&&e.raw>100),'分摊应使用限制兵力前的伤害');
 }finally{Math.random=old;}
}
console.log('PASS 刘备/张机返伤急救、逐次概率、双边玉玺、输出统计和溢出伤害');
