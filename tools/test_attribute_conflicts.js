'use strict';
const assert=require('node:assert/strict');
const B=require('../lib/battle'),rules=require('../data/battle_skill_rules.json');
const ids=[990011,990012,990013,990014,990015,990016,990017];
const detail=(id,eid,amount)=>({detail_id:id*100+1,effect_id:eid,attack_type:0,
 attack_max:1,available_round:8,constant_param:amount,init_effect_ratio:100,
 prob_init_param:100,prob_max_param:100});
const add=(id,type,eid,amount)=>{rules[id]={type,distance:5,prepare:0,details:[detail(id,eid,amount)]};};
const hero=(id,skills=[])=>({id,heroId:100741,level:10,hp:20000,pos:'base',skills});
try{
 add(ids[0],'command',101,1000); // +10
 add(ids[1],'command',101,2000); // +20，替换同类 +10
 add(ids[2],'passive',101,3000); // +30，与指挥共存
 add(ids[3],'command',201,1000); // -10，与正向效果共存
 for(const order of [ids.slice(0,4),ids.slice(0,4).reverse()]){
  const a=B.sideStats([hero(1,order.map(id=>({id,level:10})))],0,100);
  const b=B.sideStats([hero(2)],0,100);
  a.heroes[0].skills=order.map((id,slot)=>({id,slot,level:10,type:rules[id].type}));
  a.heroes[0].atk=100;
  const r=B.simulate(a,b,{maxRounds:1});
  const attrs=r.preBattle.a.filter(e=>e.kind==='attribute'&&e.attr==='atk');
  assert(attrs.length>=3);
  assert.equal(attrs.at(-1).after,140,'同类取较强，跨类相加，正负分别结算');
 }
 add(ids[4],'command',531,10);
 add(ids[5],'command',531,20);
 add(ids[6],'passive',531,30);
 const a=B.sideStats([hero(1)],0,100),b=B.sideStats([hero(2)],0,100);
 a.heroes[0].skills=ids.slice(4).map((id,slot)=>({id,slot,level:10,type:rules[id].type}));
 const r=B.simulate(a,b,{maxRounds:1});
 const hit=r.roundsLog[0].events.find(e=>e.source===1&&e.kind==='physical');
 assert.equal(hit.calc.amp,50,'同类伤害增益取强，跨类型相加');
 const dotIds=[990018,990019,990020];
 for(const [i,id] of dotIds.entries()){
  add(id,i===2?'passive':'command',304,(i+1)*10);
  rules[id].details[0].attack_type=43;
 }
 try{
  const x=B.sideStats([hero(1)],0,100),y=B.sideStats([hero(2)],0,100);
  x.heroes[0].skills=dotIds.map((id,slot)=>({id,slot,level:10,type:rules[id].type}));
  const dot=B.simulate(x,y,{maxRounds:1}).roundsLog[0].events.filter(e=>e.kind==='strategy'&&dotIds.includes(e.skillId));
  assert.deepEqual(dot.map(e=>e.skillId).sort(),[990019,990020],'同类持续伤害取强，跨类型共存');
 }finally{for(const id of dotIds)delete rules[id];}
 console.log('PASS 同类属性、伤害增益和持续伤害替换，跨类型叠加');
}finally{for(const id of ids)delete rules[id];}
