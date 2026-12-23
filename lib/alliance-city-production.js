'use strict';
// 仅城池中心提供同盟资源产量，城区和个人占领地不重复计算。
const config=require('../data/alliance-city-production.json');
const keys=['wood','stone','iron','food'];
function empty(){return {wood:0,stone:0,iron:0,food:0};}
function forUnion(world,serverId,unionId){
 const out=empty();
 if(!Number(unionId))return out;
 const siege=require('./npc-siege');
 for(const s of siege.touched(Number(serverId)||1,{capturedUnionOnly:true})){
  if(Number(s.unionId)!==Number(unionId)||!s.capturedAt)continue;
  const city=world.npcCityAt(s.wid);
  if(!city||!siege.allianceOwned(city)||Number(city.wid)!==Number(s.wid)||Number(city.param)>=70000)continue;
  const values=config.cities[String(s.wid)]||config.params[String(city.param)]||{};
  for(const k of keys)out[k]+=Math.max(0,Number(values[k])||0);
 }
 return out;
}
module.exports={forUnion};
