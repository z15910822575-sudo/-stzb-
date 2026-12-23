'use strict';
const pools=require('../data/land_defenders.json');
const maps=require('./season-map-rules');
function lineup(wid,level,wave=0,soldiers,serverId){
 const native=maps.nativeProfile(maps.mapProfile(serverId));
 const pool=native?native.land[String(level)]?.lineups:pools[String(level)];if(!pool||!pool.length)throw new Error('缺失土地守军配置 '+level);
 const team=pool[(Math.abs(Number(wid))+wave*7)%pool.length];
 const sum=team.heroes.reduce((n,h)=>n+h.hp,0),total=Number(soldiers)||sum;
 let left=total;
 const heroes=team.heroes.map((h,i)=>{const hp=i===team.heroes.length-1?left:Math.floor(total*h.hp/sum);left-=hp;
 return {...h,id:-(wave*10+i+1),hp,skills:h.skills.map(x=>({...x}))};});
 return {armyId:team.armyId,heroes};
}
module.exports={lineup};
