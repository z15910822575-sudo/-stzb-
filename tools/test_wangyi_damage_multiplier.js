'use strict';
const assert=require('node:assert/strict');
const B=require('../lib/battle');

const savedRandom=Math.random;
Math.random=()=>0;
function hero(id,heroId,pos='base'){
 return {id,heroId,level:30,hp:100000,troops:10000,pos,skills:[]};
}
function setCombatStats(side){
 for(const h of side.heroes)Object.assign(h,{
  atk:9000,def:5300,int:5000,spd:h.id===11?999:1,range:5,type:'步',
  troops:10000,wounded:0
 });
}
function firstOutgoing(heroId){
 const a=B.sideStats([hero(11,heroId)],0,100);
 const b=B.sideStats([hero(22,100741)],0,100);
 setCombatStats(a);setCombatStats(b);
 const result=B.simulate(a,b,{maxRounds:1});
 const hit=result.roundsLog.flatMap(x=>x.events).find(e=>e.source===11&&e.calc);
 assert(hit,'应产生来源于测试武将的伤害事件');
 return hit.calc;
}
try{
 const ordinary=firstOutgoing(100741);
 const wangyi=firstOutgoing(100028);
 const collectorWangyi=firstOutgoing(130028);
 const achievementCard=firstOutgoing(101500);
 assert.equal(ordinary.specialDamageMultiplier,1);
 assert.equal(wangyi.specialDamageMultiplier,1.5);
 assert.equal(collectorWangyi.specialDamageMultiplier,1.5);
 assert.equal(achievementCard.specialDamageMultiplier,1);
 assert(Math.abs(wangyi.raw/ordinary.raw-1.5)<1e-9,
  `王异伤害倍率 ${wangyi.raw/ordinary.raw}`);
 assert(Math.abs(collectorWangyi.raw/ordinary.raw-1.5)<1e-9,
  `典藏王异伤害倍率 ${collectorWangyi.raw/ordinary.raw}`);
 console.log('PASS 王异两个战斗卡牌 ID 造成的最终伤害为 150%，其他武将不变');
}finally{Math.random=savedRandom;}
