'use strict';
const assert=require('node:assert/strict');
const rules=require('../data/battle_skill_rules.json');
const B=require('../lib/battle');
const saved=Math.random; Math.random=()=>0;
const detail=(id,eid,attack,extra={})=>({detail_id:id,effect_id:eid,attack_type:attack,
  attack_max:1,select_type:0,prob_init_param:100,prob_max_param:100,
  init_effect_ratio:100,constant_param:100,available_round:2,...extra});
const add=(id,details)=>{rules[id]={type:'command',distance:5,prepare:0,details};};
const h=(id,pos='base')=>({id,heroId:100741,level:10,hp:20000,pos,skills:[]});
const side=(hs)=>B.sideStats(hs,0,100);
const give=(s,id)=>{s.heroes[0].skills=[{id,type:'command',level:10,slot:0,distance:5,prepare:0}];};
try{
 // 士气阈值按目标阵营判断，零士气也应保留。
 const conditions=require('../lib/battle-conditions');
 const threshold={condition:20160},target={side:1};
 for(const [morale,expected] of [[0,true],[100,true],[159,true],[160,false]]){
   assert.equal(conditions.allowsTarget({},target,{},threshold,[{}, {morale}]),expected);
 }
 // 缺少大营的阵容不得开战。
 let r=B.simulate(side([h(1,'front')]),side([h(2,'base')]),{maxRounds:1});
 assert.equal(r.result,'invalid');assert.equal(r.rounds,0);
 r=B.simulate(side([h(1,'base')]),side([h(2,'middle')]),{maxRounds:1});
 assert.equal(r.result,'invalid');assert.equal(r.rounds,0);
 // 大营无兵也不得开战。
 const empty=h(2,'base');empty.hp=0;
 r=B.simulate(side([h(1,'base')]),side([empty,h(3,'front')]),{maxRounds:1});
 assert.equal(r.result,'invalid');assert.equal(r.rounds,0);
 // 大营阵亡立即结束，后续战法段数及普攻不得继续。
 add(990004,[detail(99000401,301,43,{select_type:4,constant_param:10000}),
   detail(99000402,301,43,{select_type:6,constant_param:10000})]);
 let killer=side([h(1,'base')]),victim=side([h(2,'base'),h(3,'front')]);
 killer.heroes[0].spd=999;victim.heroes[0].troops=1;victim.heroes[1].spd=1;
 killer.heroes[0].skills=[{id:990004,type:'active',level:10,slot:0,distance:5,prob:1,prepare:0}];
 r=B.simulate(killer,victim,{maxRounds:8});
 assert.equal(r.result,'win');assert.equal(r.rounds,1);assert(r.hpB>0);
 const events=r.roundsLog[0].events;
 const lethal=events.findIndex(e=>e.skillId===990004&&e.kind==='physical'&&e.target===2);
 assert(lethal>=0);assert.equal(events.slice(lethal+1).filter(e=>e.damage>0).length,0);
 killer=side([h(1,'base')]);victim=side([h(2,'base'),h(3,'front')]);
 killer.heroes[0].troops=1;victim.heroes[0].spd=999;
 victim.heroes[0].skills=[{id:990004,type:'active',level:10,slot:0,distance:5,prob:1,prepare:0}];
 r=B.simulate(killer,victim,{maxRounds:8});
 assert.equal(r.result,'lose');assert.equal(r.rounds,1);
 // 洞察阻止控制，持续伤害仍应生效。
 add(990001,[detail(99000101,511,0,{constant_param:0})]);
 add(990002,[detail(99000201,304,43),detail(99000202,501,43)]);
 let a=side([h(1)]),b=side([h(2)]);a.heroes[0].spd=500;b.heroes[0].spd=1;give(a,990001);give(b,990002);
 r=B.simulate(a,b,{maxRounds:2});
 assert(r.roundsLog.some(x=>x.events.some(e=>e.skillId===990002&&e.kind==='strategy'&&e.damage>0)),'洞察不能阻止持续伤害');
 assert(![...r.preBattle.b,...r.roundsLog.flatMap(x=>x.events)].some(e=>e.skillId===990002&&e.kind==='control'),'免疫控制时不得报告控制成功');
 // 相同选择方式的不同属性筛选不能共用随机目标。
 a=side([h(1,'base')]); b=side([h(2,'front'),h(3,'middle'),h(4,'base')]);
 a.heroes[0].skills=[{id:200829,type:'active',level:10,slot:0,distance:5,prob:1,prepare:0}];
 a.heroes[0].spd=999; b.heroes[0].def=1;b.heroes[0].int=500;
 b.heroes[1].def=500;b.heroes[1].int=1;b.heroes[2].def=500;b.heroes[2].int=500;
 r=B.simulate(a,b,{maxRounds:1});
 const ev=r.roundsLog[0].events.filter(e=>e.skillId===200829);
 assert.equal(ev.find(e=>e.kind==='physical').target,2);
 assert.equal(ev.find(e=>e.kind==='strategy').target,3);
 // 过期的前置标记不能触发延迟伤害。
 add(990003,[detail(99000301,77,43,{available_round:1}),detail(99000302,301,43,{delay_round:1,lock_flag:99000301,available_round:0})]);
 a=side([h(1)]);b=side([h(2)]);give(a,990003);
 r=B.simulate(a,b,{maxRounds:2});
 assert(!r.roundsLog.flatMap(x=>x.events).some(e=>e.skillId===990003&&e.kind==='physical'),'过期标记不能触发');
 console.log('PASS 阵容、洞察与持续伤害、目标属性筛选、过期前置标记');
}finally{Math.random=saved;for(const id of [990001,990002,990003,990004])delete rules[id];}
