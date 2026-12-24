'use strict';
// 体力以万分之一点存储，每 60 秒恢复 20 点。
const MAX=1000000, DRILL_MAX=1500000, RECOVERY_AMOUNT=200000, RECOVERY_SECONDS=60,
  RATE=Math.floor(RECOVERY_AMOUNT/RECOVERY_SECONDS), MOVE_COST=200000, NEWBIE_SECONDS=172800;
const now=()=>Math.floor(Date.now()/1000);
function ensure(h){if(!Number.isFinite(h.energy)){h.energy=MAX;h.energyTime=now();return true;}return false;}
// 城池校场加成同时供服务端上限和客户端建筑效果行使用。
function cityMaxAdd(c,cityWid){
  if(!c||!Number(cityWid))return 0;
  const main=Number(c.cityWid)||0,city=Number(cityWid);
  const b=(c.builds||[]).find(x=>Number(x.buildId)===40&&(Number(x.cityWid)===city||(!Number(x.cityWid)&&city===main)));
  const level=b?Number(Number(b.state)?b.previousLevel:b.level)||0:0;
  return level>=2?DRILL_MAX-MAX:0;
}
function maxFor(h,c,policyContext){
  if(!c)return MAX;
  const aid=Number(h?.armyId)||0;
  const army=aid && (c.armies||[]).find(a=>Number(a.armyId)===aid&&['base','middle','front'].some(k=>Number(a[k])===Number(h.id)));
  const building=army?cityMaxAdd(c,Math.floor(aid/10)):0;
  const effect=require('./policy-effects').heroEffect(c,2003,h,army||null,policyContext);
  return Math.max(1,Math.round(MAX+building+effect.flat*10000+require('./qunxiong-zhulu').energy(c)));
}
// 酒馆与政策恢复速度叠加。
function cityRateMul(h,c,policyContext){
  if(!c)return 1;
  const gb=require('./city-buildings');
  const wid=gb.armyCityWid(c,{armyId:h&&h.armyId});
  const effect=require('./policy-effects').heroEffect(c,2005,h,null,policyContext);
  return Math.max(0,gb.tavernRateMul(c,wid)+effect.ratio);
}
function valueAt(h,cap,time,mul){
  const elapsed=Math.max(0,time-(Number(h.energyTime)||time));
  const rate=Number.isFinite(mul)?Math.max(0,Number(mul)):1;
  return Math.max(0,Math.min(cap,Math.trunc(h.energy)+Math.floor(elapsed*rate*RECOVERY_AMOUNT/RECOVERY_SECONDS)));
}
// 上下阵或校场完工时先按旧上限结算，再切换上限，避免补发过去的体力。
function sync(h,c,at=now(),policyContext){
  const initialized=ensure(h), cap=maxFor(h,c,policyContext), old=Number(h.energyCap)||MAX;
  if(cap===old)return initialized;
  // 到期扫描可能晚于完工时间，按实际完工时刻切换上限。
  const time=Math.max(Number(h.energyTime)||0,Math.min(now(),at));
  // 兼容没有 energyCap 的旧存档，保留已恢复到新上限以内的体力。
  const stored=valueAt(h,!Number.isFinite(h.energyCap)&&h.energy>MAX?cap:old,time,cityRateMul(h,c,policyContext));
  h.energy=Math.min(cap,stored);h.energyTime=time;h.energyCap=cap;
  return true;
}
function snapshot(h,c){
  if(c)sync(h,c);else ensure(h);
  const cap=c?maxFor(h,c):(Number(h.energyCap)||MAX),time=now();
  return {value:valueAt(h,cap,time,cityRateMul(h,c)),time,rate:Math.round(RATE*cityRateMul(h,c)),cap};
}
function cost(c){return Number(c.createTime)>0&&now()<Number(c.createTime)+NEWBIE_SECONDS?MOVE_COST/2:MOVE_COST;}
function spend(heroes,c,context={}){const amount=require('./policy-effects').actionEnergyCost(c,context.army,context.action,cost(c)),states=heroes.map(h=>({h,...snapshot(h,c)}));
 if(states.some(x=>x.value<amount))return {ok:false,error:'energy_not_enough',energyCost:amount};
 for(const x of states){x.h.energy=x.value-amount;x.h.energyTime=x.time;}
 return {ok:true,energyCost:amount};}
// Settle existing recovery before a policy changes its rate or cap.
function settlePolicyChange(c) {
  for (const h of c.heroes || []) {
    if (!Number.isFinite(h.energy)) continue;
    const state = snapshot(h,c);
    h.energy = state.value; h.energyTime = state.time; h.energyCap = state.cap;
  }
}
module.exports={settlePolicyChange,MAX,DRILL_MAX,RATE,ensure,cityMaxAdd,maxFor,sync,snapshot,cost,spend};
