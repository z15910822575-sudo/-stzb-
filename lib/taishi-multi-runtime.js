'use strict';
// 每个营地五队，按时间错峰。单次只处理有限的出征与战斗。
const fs=require('fs'),path=require('path');
function createRuntime(serverId){
const FILE=path.join(__dirname,'../data/taishi_multi_runtime'+(serverId===1?'':'_'+serverId)+'.json');
const cfg=require('../data/taishi_s1.json'),camp=()=>require('./taishi-camp'),offense=require('./taishi-offense');
const now=()=>Math.floor(Date.now()/1000),xy=w=>[Math.floor(w/10000),w%10000];
const dist=(a,b)=>{const [x,y]=xy(a),[u,v]=xy(b);return Math.max(Math.abs(x-u),Math.abs(y-v));};
let state,homes,dirty=false,lastSave=0,frame=null,owned=null,activeSlots=null,homeIndex=null;
function load(){
 if(state)return state;
 try{state=JSON.parse(fs.readFileSync(FILE,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;state={version:1,started:0,cursor:0,teams:{}};}
 if(state.version!==1)throw Error('太师营地队列版本不匹配');
 homes=camp().all(serverId).filter(c=>c!==camp().CAMP);
 return state;
}
function writeNow(){fs.writeFileSync(FILE+'.tmp',JSON.stringify(state));fs.renameSync(FILE+'.tmp',FILE);}
const store=require('./deferred-json-store').create(FILE,()=>state,writeNow);
function save(time,force=false,defer=false){
 if(!dirty||(!force&&time-lastSave<15))return;
 if(defer&&!force)store.soon();else store.sync();
 dirty=false;lastSave=time;
}
function init(time){
 const s=load();if(s.started)return;
 s.started=time;s.tempoVersion=offense.cfg.version;
 homes.forEach((c,j)=>{s.teams[c.wid]=Array.from({length:5},(_,i)=>({
  next:time+offense.spread(j*5+i,offense.cfg.initialSpreadSeconds),m:null
 }));});
 dirty=true;save(time,true);
}
function phase(m,t){return !m?'home':t<m.arrive?'out':t<m.returnAt?'hold':t<m.home?'back':'home';}
function positionsFor(c,t=now()){
 const a=load().teams[c.wid]||[];
 return a.map((s,i)=>({i,phase:phase(s.m,t),...(s.m||{})}));
}
function visible(t=now(),rect=null){
 load();
 if(!frame||frame.t!==t){
  if(!activeSlots){
   activeSlots=new Map();homeIndex=new Map(homes.map(h=>[h.wid,h]));
   for(const h of homes)for(let i=0;i<(state.teams[h.wid]||[]).length;i++){
    const m=state.teams[h.wid][i].m;if(m)activeSlots.set(h.wid+':'+i,{wid:h.wid,i,m});
   }
  }
  const list=[];
  for(const {wid,i,m} of activeSlots.values()){
   const p=phase(m,t),c=homeIndex.get(wid);
   if(p!=='home'&&c)list.push({i,phase:p,...m,base:c});
  }
  frame={t,list};
 }
 if(!rect)return frame.list;
 const [x1,x2,y1,y2]=rect,loX=Math.min(x1,x2),hiX=Math.max(x1,x2),loY=Math.min(y1,y2),hiY=Math.max(y1,y2);
 return frame.list.filter(p=>{
  const [x,y]=xy(p.base.wid),[u,v]=xy(p.wid);
  return Math.max(x,u)>=loX&&Math.min(x,u)<=hiX&&Math.max(y,v)>=loY&&Math.min(y,v)<=hiY;
 });
}
function defenseAt(wid,sid,level,home){
 const t=now(),p=positionsFor(home,t).find(x=>x.wid===Number(wid)&&(x.kind==='land'||x.kind==='player_land')&&x.captured&&x.phase==='hold');
 const d=camp().defense(sid,home),team=p?JSON.parse(JSON.stringify(d.lineups[p.i])):null;
 if(team)team.heroes.forEach((h,i)=>{h.hp=Number(p.hp?.[i])||0;});
 const alive=team&&team.heroes.some(h=>h.pos==='base'&&h.hp>0);
 const waves=alive?[team.heroes.reduce((n,h)=>n+h.hp,0)]:[];
 return {...d,level:Number(level)||1,isCity:false,waves,soldiers:waves[0]||0,
  lineups:alive?[team]:[],armyIds:alive?[team.armyId]:[],heroes:alive?[team.heroes.map(h=>h.heroId)]:[]};
}
function recordDefense(wid,result,home){
 const t=now(),p=positionsFor(home,t).find(x=>x.wid===Number(wid)&&(x.kind==='land'||x.kind==='player_land')&&x.captured&&x.phase==='hold');
 if(!p)return;
 const team=(result.defenderStates||[]).find(x=>x?.heroes?.some(h=>Number(h.id)<0&&Number(h.id)>=-50));
 if(!result.win&&!team)return;
 const m=state.teams[home.wid][p.i].m;
 m.hp=result.win?(m.hp||[]).map(()=>0):(team.heroes||[]).map(h=>Number(h.troops)||0);
 if(result.win)m.captured=false;
 dirty=true;frame=null;save(t,true);
}
function ownedIndex(world,sid){
 if(owned)return owned;
 owned=new Map();
 for(const [w,l] of Object.entries(world.lands(sid))){
  const uid=Number(l.owner);if(!camp().byUid(uid,sid))continue;
  if(!owned.has(uid))owned.set(uid,new Set());owned.get(uid).add(Number(w));
 }
 return owned;
}
function choose(world,sid,c,reserved){
 const range=cfg.users.find(t=>t.id===c.aiId).range;
 const idx=ownedIndex(world,sid),tiles=idx.get(c.uid)||new Set();
 const sources=[c.wid];
 for(const w of tiles){if(Number(world.getLand(w,sid)?.owner)===c.uid)sources.push(w);else tiles.delete(w);}
 const goals=camp().targets(world,sid,c);
 if(!goals.length)return null;
 const target=goals[0],candidates=new Map(),l=world.mapLayers;
 for(const source of sources){
  const [x,y]=xy(source);
  for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
   if(!a&&!b)continue;
   const w=(x+a)*10000+y+b;
   if(candidates.has(w)||reserved.has(w)||dist(c.wid,w)>range||world.getLand(w,sid)?.owner)continue;
   const [tx,ty]=xy(w);
   if(l.isWater(tx,ty)||camp().at(w,sid))continue;
   candidates.set(w,dist(w,target)*100+dist(c.wid,w));
  }
 }
 for(const [w] of [...candidates].sort((a,b)=>a[1]-b[1]||a[0]-b[0])){
  const city=world.npcCityAt(w,sid);
  if(city){
   const dest=Number(city.belong_city)||Number(city.wid);
   if(city.taishiCamp||reserved.has(dest)||!goals.includes(dest))continue;
   const siege=require('./npc-siege'),st=siege.ownerAt({wid:dest},sid);
   if(st.taishiAiId||!siege.allowed(city,sid,c.uid,c.unionId).ok)continue;
   if(require('./taishi-runtime').occupiedByPlayer(dest,world,sid))continue;
   return {wid:dest,kind:'city'};
  }
  const [x,y]=xy(w);if(l.isCity(x,y)||require('./taishi-runtime').occupiedByPlayer(w,world,sid))continue;
  // 限制每营地的同时占地量，避免资源州迅速铺满。
  if(tiles.size>=offense.cfg.landLimit)continue;
  return {wid:w,kind:'land'};
 }
 return null;
}
function tick(world,sid=1,t=now()){
 activeSlots=null;homeIndex=null;init(t);const events=[],idx=ownedIndex(world,sid),reserved=new Set();
 for(const a of Object.values(state.teams))for(const s of a)if(s.m&&s.m.home>t)reserved.add(s.m.wid);
 if(state.tempoVersion!==offense.cfg.version){
  homes.forEach((c,j)=>(state.teams[c.wid]||[]).forEach((s,i)=>{
   const n=j*5+i,cap=s.m?Math.max(t,s.m.home)+offense.rest(n):t+offense.spread(n,offense.cfg.initialSpreadSeconds);
   s.next=Math.min(Number(s.next)||cap,cap);
  }));
  state.tempoVersion=offense.cfg.version;dirty=true;
 }
 let starts=0,settles=0,scanned=0,total=homes.length*5;
 while(scanned<total){
  const n=state.cursor%total,c=homes[Math.floor(n/5)],i=n%5,s=state.teams[c.wid][i],m=s.m;
  state.cursor=(n+1)%total;scanned++;
  if(m&&t>=m.home){s.m=null;dirty=true;continue;}
  // 大部分队伍正在等待，只有到点的队伍才查询营地归属。
  if(!(m&&!m.settled&&t>=m.arrive&&settles<offense.cfg.settlesPerSecond)&&!(!m&&s.next<=t&&starts<offense.cfg.startsPerSecond))continue;
  if(!camp().active(sid,c))continue;
  if(m&&!m.settled&&t>=m.arrive&&settles<offense.cfg.settlesPerSecond){
   const attackers=JSON.parse(JSON.stringify(camp().defense(sid,c).lineups[i].heroes));
   const engine=require('./taishi-runtime');
   const captured=m.kind==='city'?engine.fightCity(world,sid,m,attackers,c):engine.fightLand(world,sid,m,attackers,c);
   m.settled=true;m.captured=captured;m.hp=attackers.map(h=>h.hp);settles++;dirty=true;frame=null;
   if(captured){if(m.kind==='land'){if(!idx.has(c.uid))idx.set(c.uid,new Set());idx.get(c.uid).add(m.wid);}
    events.push({kind:m.kind,wid:m.wid,uid:c.uid});}
  }
  if(!s.m&&s.next<=t&&starts<offense.cfg.startsPerSecond){
   if(require('./npc-siege').view(c,sid).recoverAt>t){s.next=t+60;dirty=true;continue;}
   const target=choose(world,sid,c,reserved);
   if(!target){s.next=t+offense.cfg.noTargetSeconds+offense.spread(n,90);dirty=true;continue;}
   const travel=offense.travel(world.widDistance(c.wid,target.wid));
   const arrive=t+travel,returnAt=arrive+10,home=returnAt+travel;
   s.m={...target,depart:t,arrive,returnAt,home,settled:false};
   s.next=home+offense.rest(n);reserved.add(target.wid);starts++;dirty=true;frame=null;
  }
  if(starts>=offense.cfg.startsPerSecond&&settles>=offense.cfg.settlesPerSecond)break;
 }
 save(t);return events;
}
function reset(){state=undefined;homes=undefined;owned=null;frame=null;dirty=false;lastSave=0;activeSlots=null;homeIndex=null;}
process.on('exit',()=>{try{if(state)save(now(),true);}catch(_){}});
function workerState(time){init(time);return load();}
function workerSlot(wid,i){return load().teams[wid]?.[i];}
function workerApply(wid,i,slot,cursor,time){
 const s=load();if(!s.teams[wid]?.[i])return;
 s.teams[wid][i]=slot;s.cursor=cursor;
 dirty=true;frame=null;
 if(activeSlots){const k=wid+':'+i;if(slot.m)activeSlots.set(k,{wid:Number(wid),i,m:slot.m});else activeSlots.delete(k);}
 save(time,false,true);
}
function workerFlush(time){save(time,false,true);}
function workerFlushSync(){if(state){store.sync();dirty=false;}}
function workerVersion(v){const s=load();s.tempoVersion=v;dirty=true;save(now(),true);}

// 太师城区驻守：占领玩家城区后留在原地，被玩家反攻时作为守军参战并消耗兵力。
function siteGarrisons(wid,sid,time=now()){
 const t=Number(time)||now(),out=[],st=load(),hs=homes||camp().all(sid).filter(c=>c!==camp().CAMP);
 for(const [hw,slots] of Object.entries(st.teams||{}))for(let i=0;i<(slots||[]).length;i++){
  const m=slots[i]?.m;
  if(!m||m.kind!=='player_district'||Number(m.wid)!==Number(wid)||!m.captured||phase(m,t)!=='hold')continue;
  const home=hs.find(h=>String(h.wid)===String(hw));if(!home)continue;
  const team=JSON.parse(JSON.stringify(camp().defense(sid,home).lineups[i]));
  if(Array.isArray(m.hp))team.heroes.forEach((h,j)=>{h.hp=Number(m.hp[j])||0;});
  if(!team.heroes.some(h=>h.pos==='base'&&Number(h.hp)>0))continue;
  out.push({char:{userid:Number(home.uid),name:'董卓军',serverId:Number(sid)},army:{armyId:Number(home.wid)*10+i+1},
   heroes:team.heroes,npcGuard:true,taishi:{home:Number(home.wid),i,wid:Number(wid)}});
 }
 return out;
}
function settleGarrisonDefense(wid,guards,result,sid,time=now()){
 if(!Array.isArray(guards))return;
 const t=Number(time)||now();let changed=false;
 for(let i=0;i<guards.length;i++){
  const g=guards[i];if(!g?.taishi)continue;
  const m=state?.teams?.[g.taishi.home]?.[g.taishi.i]?.m;if(!m)continue;
  const snaps=result?.defenderSnapshot?.[i]||[];
  m.hp=(g.heroes||[]).map((h,j)=>Number(snaps[j]?.after)||0);
  if(!m.hp.some((v,j)=>g.heroes[j]?.pos==='base'&&v>0))m.captured=false;
  changed=true;
 }
 if(changed){dirty=true;frame=null;save(t,true,true);}
}
return {FILE,positionsFor,visible,defenseAt,recordDefense,siteGarrisons,settleGarrisonDefense,tick,reset,workerState,workerSlot,workerApply,workerFlush,workerFlushSync,workerVersion};
}
const instances=new Map();
function instance(sid=1){
 const id=Number(sid)||1;
 if(!instances.has(id))instances.set(id,createRuntime(id));
 return instances.get(id);
}
module.exports={
 FILE:instance(1).FILE,
 workerFlush:(sid,time)=>instance(sid).workerFlush(time),
 workerFlushSync:(sid)=>instance(sid).workerFlushSync(),
 workerVersion:(sid,v)=>instance(sid).workerVersion(v),
 workerState:(sid,time)=>instance(sid).workerState(time),
 workerSlot:(sid,wid,i)=>instance(sid).workerSlot(wid,i),
 workerApply:(sid,wid,i,slot,cursor,time)=>instance(sid).workerApply(wid,i,slot,cursor,time),
 positionsFor:(c,time,sid=1)=>instance(sid).positionsFor(c,time),
 visible:(time,rect,sid=1)=>instance(sid).visible(time,rect),
 defenseAt:(wid,sid,level,home)=>instance(sid).defenseAt(wid,sid,level,home),
 recordDefense:(wid,result,home,sid=1)=>instance(sid).recordDefense(wid,result,home,sid),
 siteGarrisons:(wid,sid,time)=>instance(sid).siteGarrisons(wid,sid,time),
 settleGarrisonDefense:(wid,guards,result,sid,time)=>instance(sid).settleGarrisonDefense(wid,guards,result,sid,time),
 tick:(world,sid=1,time)=>instance(sid).tick(world,sid,time),
 reset:()=>{for(const v of instances.values())v.reset();instances.clear();}
};
