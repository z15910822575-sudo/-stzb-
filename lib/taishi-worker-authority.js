'use strict';
// 主线程只读取实时状态、校验 Worker 的建议并提交权威变更。
const camp=()=>require('./taishi-camp'),siege=()=>require('./npc-siege'),engine=()=>require('./taishi-runtime');
const xy=w=>[Math.floor(w/10000),w%10000];
const dist=(a,b)=>{const [x,y]=xy(a),[u,v]=xy(b);return Math.max(Math.abs(x-u),Math.abs(y-v));};
function snapshot(world,sid){
 const lands=[];
 for(const [w,l] of Object.entries(world.lands(sid)))if(Number(l.owner)>0)lands.push(Number(w),Number(l.owner));
 const cities=siege().touched(sid).map(s=>[Number(s.wid),Number(s.ownerUid)||0,Number(s.unionId)||0,
  Number(s.taishiAiId)||0,Number(s.protectEnd)||0,Number(s.recoverAt)||0,!!s.destroyedAt||camp().destroyed(s.wid,sid)]);
 const blocked=new Set(),cs=require('./city-siege');
 for(const c of world.listCharacters(sid)){
  for(const site of cs.sites(c))for(const w of [site.wid,...cs.siteTiles(site)])blocked.add(w);
  for(const f of c.forts||[])blocked.add(Number(f.wid));
  for(const a of c.armies||[]){
   const w=Number(a.resideWid)||0,st=Number(a.state);
   if(!w||!st)continue;
   blocked.add(w);
   if(st===6){const [x,y]=xy(w);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)blocked.add((x+dx)*10000+y+dy);}
  }
 }
 return {lands:Float64Array.from(lands),cities,blocked:[...blocked]};
}
function valid(world,sid,h,m){
 if(!m||!camp().active(sid,h))return false;
 const w=Number(m.wid);
 if(!w||engine().occupiedByPlayer(w,world,sid))return false;
 if(m.kind==='city'){
  const c=world.npcCityAt(w,sid);
  return !!c&&!c.taishiCamp&&Number(c.city_type)===8&&dist(h.wid,w)<=require('../data/taishi_s1.json').users.find(u=>u.id===h.aiId).range+2&&
   !siege().ownerAt(c,sid).taishiAiId&&siege().allowed(c,sid,h.uid,h.unionId).ok;
 }
 if(m.kind!=='land'||world.getLand(w,sid)?.owner||world.npcCityAt(w,sid)||dist(h.wid,w)>require('../data/taishi_s1.json').users.find(u=>u.id===h.aiId).range)return false;
 const info=world.landInfo(w);if(info.city||info.terrain==='水域')return false;
 const [x,y]=xy(w);
 for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
  const v=(x+dx)*10000+y+dy;
  if(v===h.wid||Number(world.getLand(v,sid)?.owner)===h.uid)return true;
 }
 return false;
}
function landStamp(l){
 return JSON.stringify([Number(l?.owner)||0,Number(l?.npcDefenderRecoverAt)||0,Number(l?.npcDefenderRecoveryDone)||0,l?.npcDefenderStates||null]);
}
function prepare(world,sid,h,m,i){
 if(!valid(world,sid,h,m))return null;
 const attackers=camp().defense(sid,h).lineups[i].heroes.map(x=>({...x}));
 if(m.kind==='city'){
  const city=world.npcCityAt(m.wid,sid),p=siege().prepare(city,sid),e=p.enemy;
  const sides=e.waves.length?[p.defenderStates?.[0]?{stats:p.defenderStates[0]}:{heroes:e.lineups[0].heroes}]:[];
  return {kind:'city',city,p,attackers,sides};
 }
 const l=world.getLand(m.wid,sid),lv=Number(world.landInfo(m.wid).level)||1,e=world.defenderOf(m.wid,lv,sid);
 const sides=e.waves.map((v,j)=>e.defenderStates?.[j]?{stats:e.defenderStates[j]}:{heroes:e.lineups[j].heroes});
 return {kind:'land',attackers,sides,level:lv,stamp:landStamp(l)};
}
function cityChange(city,sid){
 const s=siege().view(city,sid);
 return {kind:'city',wid:city.wid,ownerUid:s.ownerUid,unionId:s.unionId,aiId:s.taishiAiId,
   protectEnd:s.protectEnd,recoverAt:s.recoverAt};
}
function commit(world,sid,h,m,job,r){
 if(!valid(world,sid,h,m))return {failed:true};
 if(job.kind==='land'){
  if(landStamp(world.getLand(m.wid,sid))!==job.stamp)return {retry:true};
  if(!r.win)return {};
  const hit=world.conquerLand(m.wid,h.uid,job.level,sid,{deferSave:true});
  return hit?.refused?{}:{captured:true,change:{kind:'land',wid:m.wid,uid:h.uid},event:{kind:'land',wid:m.wid,uid:h.uid}};
 }
 const p=job.p,cur=siege().view(job.city,sid);
 if(cur.revision!==p.state.revision||cur.recoverAt!==p.state.recoverAt)return {retry:true};
 const remaining=JSON.parse(JSON.stringify(p.enemy)),states=JSON.parse(JSON.stringify(p.defenderStates||[]));
 if(remaining.waves.length){
  if(r.win){for(const k of ['waves','lineups','armyIds','heroes'])remaining[k]=remaining[k].slice(1);states.shift();}
  else{
   states[0]=r.defender;remaining.waves[0]=Number(r.defender?.troops)||0;
  }
 }
 remaining.soldiers=remaining.waves.reduce((a,b)=>a+b,0);
 const cleared=r.win&&remaining.waves.length===0;
 const attackers=job.attackers.map((x,i)=>({...x,hp:r.hp[i]||0}));
 const value=attackers.filter(x=>x.hp>0).reduce((n,x)=>n+require('./hero-attributes').stats(x).siege,0);
 const union=require('./union'),old=cur.unionId&&union.getUnion(cur.unionId);
 const members=cleared&&old&&Number(old.serverId)===sid?union.membersOf(cur.unionId):[];
 for(const c of members)world.tickRes(c,{persist:false});
 const hit=siege().apply(job.city,sid,h.uid,h.unionId,p,{win:cleared,enemyLoss:r.loss,waves:[{win:r.win}],
   remainingEnemy:remaining,defenderStates:states},value,{taishiAiId:h.aiId});
 if(hit.captured&&members.length){for(const c of members)world.tickRes(c,{persist:false});world.saveCharsSoon(1000);}
 return {captured:hit.captured,change:cityChange(job.city,sid),
   event:{kind:'city',wid:m.wid,captured:hit.captured}};
}
module.exports={snapshot,valid,prepare,commit};
