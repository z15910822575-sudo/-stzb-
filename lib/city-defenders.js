'use strict';
const profiles=require('../data/city_defenders.json').params;
const maps=require('./season-map-rules');
function seasonal(city,serverId) {
 return city?.defenderSeason || maps.mapProfile(serverId);
}
function guard(level,city,serverId) {
 const native=maps.nativeProfile(seasonal(city,serverId));
 const source=native?native.guards:require('../data/city_defenders.json').guards;
 return source[String(level)];
}
// defender() 只依赖 (wid, param, name)，守军配置是静态的；每次调用都重建整套 lineups 很浪费
// （一次 tableIndex/build 里被 view/display 重复调到 99 次）。按 key 缓存结果；
// 调用方约定只读——需要改时由调用方自己 clone（见 npc-siege.js garrison/prepare）。
const defenderCache=new Map();
/** Official client param selects the NPC profile, independently of tile durability. */
function defender(city,serverId) {
 const season=seasonal(city,serverId), native=maps.nativeProfile(season);
 const param=Number(city&&city.param),profile=(native&&native.params[String(param)])||profiles[String(param)];
 if(!profile||!profile.count||!profile.lineups.length)throw new Error('Missing native NPC defender profile: '+param);
 const wid=Number(city.wid)||0,name=city.name||'',cacheKey=season+':'+wid+':'+param+':'+name;
 const cached=defenderCache.get(cacheKey);
 if(cached)return cached;
 const lineups=Array.from({length:profile.count},(_,wave)=>{
  const team=profile.lineups[(Math.abs(wid)+wave)%profile.lineups.length];
  return {armyId:team.armyId,heroes:team.heroes.map((h,i)=>({...h,id:-(wave*10+i+1),skills:h.skills.map(s=>({...s}))}))};
 });
 const waves=lineups.map(a=>a.heroes.reduce((n,h)=>n+h.hp,0));
 const result={level:param%100,landLevel:Math.min(9,param%100),waves,soldiers:waves.reduce((a,b)=>a+b,0),troops:waves.reduce((a,b)=>a+b,0),maxWave:Math.max(...waves),waveCount:waves.length,lineups,heroes:lineups.map(a=>a.heroes.map(h=>h.heroId)),armyIds:lineups.map(a=>a.armyId),recoverSeconds:profile.recoverSeconds,isCity:true,cityName:name,nativeParam:param};
 defenderCache.set(cacheKey,result);
 return result;
}
module.exports={defender,guard};