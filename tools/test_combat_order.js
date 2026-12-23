'use strict';
const assert=require('node:assert/strict');
const B=require('../lib/battle');
const runtime=require('../lib/combat-runtime');
const hero=(id,pos,spd,skills=[])=>({id,heroId:100741,level:10,hp:10000,pos,skills:skills.map(id=>({id,level:10})),testSpeed:spd});
const side=heroes=>{
 const s=B.sideStats(heroes,0,100);
 for(const h of s.heroes)h.spd=heroes.find(x=>x.id===h.id).testSpeed;
 return s;
};
const old=Math.random;Math.random=()=>0;
try{
 const calls=[];
 const a=side([hero(1,'base',100,[200034]),hero(2,'front',500,[200228])]);
 const b=side([hero(3,'base',300)]);
 runtime.simulate(a,b,{maxRounds:1},{...B,skillById:(id,...args)=>{calls.push(id);return B.skillById(id,...args);}});
 assert(calls.indexOf(200228)>=0&&calls.indexOf(200228)<calls.indexOf(200034),'准备回合高速指挥先于低速被动');

 const r=B.simulate(side([hero(1,'base',100,[200034,200093]),hero(2,'front',300,[200034])]),
  side([hero(3,'base',500),hero(4,'front',200,[200034])]),{maxRounds:1});
 const actors=[...new Set(r.roundsLog[0].events.filter(e=>e.actionActor!=null).map(e=>e.actionActor))];
 assert.deepEqual(actors,[2,4,1,3],'正式回合先手优先，同为先手按速度，多份先手不叠加优先级');
 console.log('PASS 准备回合纯速度、正式回合先手优先及同优先级速度排序');
}finally{Math.random=old;}
