'use strict';
const assert=require('assert/strict');
const battle=require('../lib/battle');
const hero=(id,type)=>({id,heroId:100741,level:30,hp:10000,pos:'base',heroType:type,skills:[]});
function run(feature,enemyType,context,attack='active'){
  const a=battle.sideStats([hero(1,1)],0,110);
  const b=battle.sideStats([hero(2,enemyType)],0,110);
  if(feature)a.heroes[0].skills.push({...battle.skillById(feature,1),id:feature,type:'passive',level:1,slot:3});
  if(attack==='active')a.heroes[0].skills.push({...battle.skillById(200126,10),type:'active',prob:1,prepare:0,level:10,slot:0});
  if(attack==='pursuit')a.heroes[0].skills.push({...battle.skillById(200026,10),type:'pursuit',prob:1,prepare:0,level:10,slot:0});
  const result=battle.simulate(a,b,{maxRounds:1,battleContext:context});
  const event=result.roundsLog[0].events.find(e=>e.source===1&&(attack==='pursuit'?e.skillId===200026&&e.kind==='physical':e.kind===(attack==='active'?'strategy':'physical')));
  assert(event&&event.calc);
  return {calc:event.calc,unsupported:result.unsupportedEffects};
}
const random=Math.random;Math.random=()=>0.01;
try{
  for(const attack of ['active','pursuit'])for(const type of [1,2,3]){
    const base=run(0,type,undefined,attack),withTrait=run(296304,type,undefined,attack);
    assert.deepEqual(withTrait.unsupported,[]);
    assert.equal(withTrait.calc.amp-base.calc.amp,type===2?15:0,'乱阵只对步兵的主动伤害生效');
  }
  for(const building of [true,false]){
    const base=run(0,2,{building,terrain:'平地'},'normal');
    const withTrait=run(296235,2,{building,terrain:'平地'},'normal');
    assert.deepEqual(withTrait.unsupported,[]);
    assert.equal(withTrait.calc.amp-base.calc.amp,building?-8:18,'野战仅在非建筑格增伤');
  }
  console.log('Troop target and terrain damage gates passed');
}finally{Math.random=random;}
