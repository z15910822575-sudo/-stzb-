'use strict';
// Native client groups 301x..320x correspond in order to the twenty AI types.
// The server chooses five distinct waves from each thematic group.
const native=require('../data/taishi_native_armies.json');
const ARMY_BASE=600000000,STRIDE=1000000,HERO_BASE=1000000000;
function ids(wid,ai,growth){
 const pool=native.pools[String(ai)];
 if(!pool)throw Error('缺少太师原生阵容 '+ai);
 const seed=(Math.imul(wid,2654435761)>>>0)%pool.length;
 return Array.from({length:5},(_,i)=>ARMY_BASE+growth.id*STRIDE+pool[(seed+i*7)%pool.length]);
}
function lineup(id,growth,wave){
 const source=(id-ARMY_BASE)%STRIDE,roster=native.armies[String(source)];
 if(!roster||Math.floor((id-ARMY_BASE)/STRIDE)!==growth.id)throw Error('无效太师阵容 '+id);
 return {armyId:id,heroes:roster.map((h,j)=>({...h,id:-(wave*10+j+1),
  level:growth.hero_level,hp:growth.hero_hp,heroType:Number(h.heroType)%10,
  skills:h.skills.slice(0,growth.hero_level>=20?3:growth.hero_level>=5?2:1).map(s=>({...s,level:growth.skill_level}))}))};
}
module.exports={ids,lineup,ARMY_BASE,STRIDE,HERO_BASE};
