'use strict';
const assert=require('node:assert/strict'),B=require('../lib/battle');
const rules=require('../data/battle_skill_rules.json');
const id=990101,original=Math.random;
const detail=(eid,c,atk=43)=>({detail_id:99010101,effect_id:eid,attack_type:atk,attack_max:1,
 constant_param:c,init_effect_ratio:100,prob_init_param:100,prob_max_param:100,available_round:1});
const hero=(n)=>({id:n,heroId:100741,level:50,hp:1000000,pos:'base',skills:[]});
function side(n,skills){const s=B.sideStats([hero(n)],0,100);s.heroes[0].skills=skills;return s;}
const skill=(id,type,slot,prob=1)=>({id,type,slot,prob,level:10,distance:5,prepare:0});
try{
 Math.random=()=>0.9;
 rules[id]={type:'active',distance:5,prepare:0,details:[detail(301,1)]};
 let a=side(1,[skill(id,'active',0),skill(200259,'command',1)]),b=side(2,[]);
 let r=B.simulate(a,b,{maxRounds:3});
 let ev=r.roundsLog.flatMap(x=>x.events);
 assert.deepEqual(ev.filter(x=>x.skillId===200259&&x.kind==='stack').map(x=>x.value),[1,2,3]);
 assert.equal(ev.filter(x=>x.skillId===200259&&x.kind==='physical').length,1);
 assert.equal(ev.filter(x=>x.skillId===200259&&x.kind==='consume').length,1);
 const normal=r.roundsLog.map(x=>x.events.find(e=>e.source===1&&e.kind==='physical'&&e.skillId===0)?.calc.amp);
 assert.deepEqual(normal,[15,30,0]);
 a=side(1,[skill(id,'active',0,0),skill(id,'active',1,1),skill(200280,'passive',2)]);
 b=side(2,[]);r=B.simulate(a,b,{maxRounds:2});
 ev=r.roundsLog.flatMap(x=>x.events);
 assert.deepEqual(ev.filter(x=>x.skillId===200280&&x.kind==='stack').map(x=>x.value),[1,2,1,2]);
 const hits=ev.filter(x=>x.skillId===id&&x.kind==='physical');
 assert.equal(hits.length,2);assert(hits.every(x=>Math.abs(x.calc.amp-60)<0.001));
 assert.equal(ev.filter(x=>x.skillId===200280&&x.kind==='consume').length,2);
 const support=990102;
 rules[support]={type:'active',distance:5,prepare:0,details:[detail(101,1000,0)]};
 Math.random=()=>0.95;
 try{
  a=side(1,[skill(id,'active',0,0.9),skill(support,'active',1,0.9),skill(200280,'passive',2)]);
  r=B.simulate(a,side(2,[]),{maxRounds:3});
  assert.deepEqual(r.roundsLog.map(x=>x.events.filter(e=>e.skillId===id&&e.kind==='cast').length),[1,0,1]);
  assert.equal(r.roundsLog.flatMap(x=>x.events).filter(e=>e.skillId===support&&e.kind==='cast').length,0);
 }finally{delete rules[support];}
 const prepared=990103;
 rules[prepared]={type:'active',distance:5,prepare:1,details:[detail(301,1)]};
 try{
  Math.random=()=>0.1;
  a=B.sideStats([hero(1),{...hero(3),pos:'front'}],0,100);
  a.heroes.find(h=>h.id===1).skills=[skill(prepared,'active',0),skill(prepared,'active',1),skill(200754,'command',2)];
  a.heroes.find(h=>h.id===1).spd=1;
  a.heroes.find(h=>h.id===3).skills=[skill(id,'active',0)];a.heroes.find(h=>h.id===3).spd=999;
  r=B.simulate(a,side(2,[]),{maxRounds:1});ev=r.roundsLog[0].events;
  assert(ev.some(e=>e.skillId===200754&&e.kind==='stack'));
  assert(ev.some(e=>e.skillId===200754&&e.kind==='consume'&&e.eid===581));
  assert(ev.some(e=>e.skillId===prepared&&e.kind==='prepare'),'学习战法仍需准备');
  assert(ev.some(e=>e.skillId===prepared&&e.kind==='physical'&&e.source===1&&Math.abs(e.calc.amp-15)<0.001));
 }finally{delete rules[prepared];}
 console.log('PASS 乘间击隙三次主战法触发清层、令无空悬尝试叠层与伤害消耗');
}finally{Math.random=original;delete rules[id];}
