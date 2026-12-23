'use strict';
// 使用隔离的内存阵容检查战法规则。两回合未触发不等于战法失效。
const battle=require('../lib/battle');
const rules=require('../data/battle_skill_rules.json');
const originalRandom=Math.random;
const hero=(id,pos,skill)=>({id,heroId:100741,level:30,hp:10000,pos,
  skills:skill?[{id:skill,level:10}]:[]});
const details=process.argv.includes('--details');
let total=0;
const errors=[],unsupported={},affected=[];
try {
  Math.random=()=>0.01;
  for(const [key,rule] of Object.entries(rules)){
    const id=Number(key);
    if(id<200000||id>=210000||!['active','pursuit','passive','command','formation','troop'].includes(rule.type))continue;
    try {
      const a=battle.sideStats([hero(1,'front'),hero(2,'middle',id),hero(3,'base')],0,110);
      const b=battle.sideStats([hero(4,'front'),hero(5,'middle'),hero(6,'base')],0,110);
      const r=battle.simulate(a,b,{maxRounds:2});total++;
      if(r.unsupportedEffects.length){
        affected.push({id,reasons:r.unsupportedEffects});
        for(const reason of r.unsupportedEffects){
          const type=reason.split(':')[1]||'unknown';
          unsupported[type]=(unsupported[type]||0)+1;
        }
      }
    } catch(e){errors.push({id,error:e.message});}
  }
} finally {Math.random=originalRandom;}
console.log(JSON.stringify({total,errors,unsupported,affectedSkills:affected.length,
  ...(details?{affected}: {})},null,2));
if(errors.length)process.exitCode=1;
