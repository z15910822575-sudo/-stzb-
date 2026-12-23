'use strict';
const assert=require('assert/strict'),offense=require('../lib/taishi-offense');
const camp=require('../lib/taishi-camp'),siege=require('../lib/npc-siege');
const engine=require('../lib/taishi-runtime'),union=require('../lib/union');
assert.equal(offense.travel(1),12);
assert.equal(offense.travel(100),90);
assert(offense.rest(42)>=300&&offense.rest(42)<900);
assert.equal(offense.cfg.startsPerSecond,4);
assert.equal(offense.cfg.settlesPerSecond,2);
const fake={
 mapCities:()=>[1000101,1000102,1000103,1000104].map(w=>({wid:w,city_type:8,param:1})),
 getLand:()=>null,npcCityAt:w=>({wid:w,city_type:8}),listCharacters:()=>[],
 tickRes:()=>{ticks++},saveCharsSoon:()=>{saves++}
};
const changes=[
 [siege,'ownerAt',c=>({ownerUid:0,unionId:c.wid===1000101?0:777,taishiAiId:c.wid===1000104?1:0})],
 [siege,'allowed',c=>({ok:c.wid!==1000102})]
];
const original=changes.map(([o,k])=>o[k]);
let ticks=0,saves=0;
try{
 changes.forEach(([o,k,v])=>o[k]=v);
 assert.deepEqual(camp.targets(fake,3,{wid:1000100,aiId:1,uid:999,unionId:999}),[1000103,1000101]);
 const extra=[
  [siege,'view',()=>({unionId:777})],
  [siege,'prepare',()=>({enemy:{waves:[],lineups:[],armyIds:[],heroes:[]},defenderStates:[]})],
  [siege,'apply',()=>({captured:true})],
  [union,'getUnion',()=>({serverId:3})],[union,'membersOf',()=>[{}]],
  [require('../lib/city-siege'),'at',()=>null],[require('../lib/fort'),'at',()=>null]
 ];
 const old=extra.map(([o,k])=>o[k]);
 try{
  extra.forEach(([o,k,v])=>o[k]=v);
  assert(engine.fightCity(fake,3,{wid:1000103},[],{uid:999,unionId:999,aiId:1}));
  assert.equal(ticks,2);assert.equal(saves,1);
 }finally{extra.forEach(([o,k],i)=>o[k]=old[i]);}
}finally{changes.forEach(([o,k],i)=>o[k]=original[i]);}
console.log('太师进攻节奏、目标保护及资源结算测试通过');
