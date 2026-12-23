'use strict';
// S1 太师营地的持久化出征队列。
const fs=require('fs'),path=require('path');
function createRuntime(serverId){
const FILE=path.join(__dirname,'../data/taishi_runtime'+(serverId===1?'':'_'+serverId)+'.json');
const CONFIG=require('../data/taishi_s1.json');
const camp=()=>require('./taishi-camp');
const now=()=>Math.floor(Date.now()/1000);
let cache;
function load(){
  if(cache)return cache;
  try{cache=JSON.parse(fs.readFileSync(FILE,'utf8'));}
  catch(e){if(e.code!=='ENOENT')throw e;cache={version:1,squads:[]};}
  return cache;
}
function save(){fs.writeFileSync(FILE+'.tmp',JSON.stringify(load()));fs.renameSync(FILE+'.tmp',FILE);}
function xy(w){return [Math.floor(w/10000),w%10000];}
function distance(a,b){const [x,y]=xy(a),[u,v]=xy(b);return Math.max(Math.abs(x-u),Math.abs(y-v));}
function positions(time=now()){
  return load().squads.map((s,i)=>{
    const m=s.mission;
    if(!m)return {i,phase:'home'};
    const phase=time<m.arrive?'out':time<m.returnAt?'hold':time<m.home?'back':'home';
    return {i,phase,...m};
  });
}
function defenseAt(wid,sid,level){
  const c=camp(),base=c.defense(sid),time=now();
  const i=load().squads.findIndex(s=>s.mission&&s.mission.wid===Number(wid)&&
    s.mission.kind==='land'&&s.mission.captured&&time>=s.mission.arrive&&time<s.mission.returnAt);
  const m=i<0?null:load().squads[i].mission;
  const team=m?JSON.parse(JSON.stringify(base.lineups[i])):null;
  if(team)team.heroes.forEach((h,j)=>{h.hp=Number(m.hp?.[j])||0;});
  const alive=team&&team.heroes.some(h=>h.pos==='base'&&h.hp>0);
  const waves=alive?[team.heroes.reduce((n,h)=>n+h.hp,0)]:[];
  return {...base,level:Number(level)||1,isCity:false,waves,soldiers:waves[0]||0,
    lineups:alive?[team]:[],armyIds:alive?[team.armyId]:[],heroes:alive?[team.heroes.map(h=>h.heroId)]:[]};
}
function recordDefense(wid,result){
  const time=now(),state=load();
  const s=state.squads.find(s=>s.mission?.wid===Number(wid)&&s.mission.kind==='land'&&
    s.mission.captured&&time>=s.mission.arrive&&time<s.mission.returnAt);
  if(!s)return;
  const m=s.mission;
  const team=(result.defenderStates||[]).find(x=>x?.heroes?.some(h=>Number(h.id)<0&&Number(h.id)>=-50));
  if(!result.win&&!team)return;
  m.hp=result.win?(m.hp||[]).map(()=>0):(team.heroes||[]).map(h=>Number(h.troops)||0);
  if(result.win)m.captured=false;
  save();
}
function occupiedByPlayer(w,world,sid,players=world.listCharacters(sid)){
  if(require('./city-siege').at(w,sid)||require('./fort').at(w,sid))return true;
  for(const c of players)for(const a of c.armies||[]){
    if(Number(a.resideWid)===w&&Number(a.state)!==0)return true;
    if(Number(a.state)===6&&distance(Number(a.resideWid)||0,w)<=1)return true;
  }
  return false;
}
function choose(world,sid,reserved){
  const c=camp(),origin=c.CAMP.wid, range=CONFIG.users.find(u=>u.id===c.AI_ID).range;
  const goals=c.targets(world,sid,c.CAMP);
  if(!goals.length)return null;
  const owned=[origin,...Object.entries(world.lands(sid)).filter(([,l])=>Number(l.owner)===c.CAMP.uid).map(([w])=>Number(w))];
  const candidates=new Map(),seen=new Set(),players=world.listCharacters(sid);
  for(const source of owned){
    const [x,y]=xy(source);
    for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++){
      if(!dx&&!dy)continue;
      const w=(x+dx)*10000+y+dy;
      if(seen.has(w))continue;
      seen.add(w);
      if(distance(origin,w)>range||world.getLand(w,sid)?.owner||occupiedByPlayer(w,world,sid,players))continue;
      const [tx,ty]=xy(w),l=world.mapLayers;
      if(l.isWater(tx,ty))continue;
      const city=world.npcCityAt(w,sid);
      let target=w,kind='land';
      if(city){
        target=Number(city.belong_city)||Number(city.wid);
        if(!goals.includes(target))continue;
        kind='city';
      }else if(l.isCity(tx,ty))continue;
      if(reserved.has(target))continue;
      const score=distance(w,goals[0])*100+distance(origin,w)+(kind==='city'?-100000:0);
      if(!candidates.has(target)||candidates.get(target).score>score)
        candidates.set(target,{wid:target,kind,score});
    }
  }
  return [...candidates.values()].sort((a,b)=>a.score-b.score||a.wid-b.wid)[0]||null;
}
function sideAfter(base,stats){
  const b=JSON.parse(JSON.stringify(base)); b.troops=stats.troops;
  for(const h of b.heroes){const n=stats.heroes.find(x=>Number(x.id)===Number(h.id));
    if(n){h.troops=n.troops;h.wounded=n.wounded||0;}}
  return b;
}
function fightCity(world,sid,mission,attackers,home=camp().CAMP){
  const siege=require('./npc-siege'),battle=require('./battle'),city=world.npcCityAt(mission.wid,sid);
  if(!city||city.taishiCamp||occupiedByPlayer(mission.wid,world,sid))return false;
  const st=siege.view(city,sid);
  if(st.taishiAiId||!siege.allowed(city,sid,home.uid,home.unionId).ok)return false;
  const p=siege.prepare(city,sid),e=p.enemy;
  let win=true,remaining=JSON.parse(JSON.stringify(e)),states=JSON.parse(JSON.stringify(p.defenderStates||[])),loss=0;
  if(e.waves.length){
    const b=states[0]||world.defenderSide(e.waves[0],e.level,mission.wid,0,e.lineups[0]);
    const r=battle.simulate(battle.sideStats(attackers,0,100),b,{maxRounds:8});
    win=r.win;loss=r.bLoss;
    for(const h of attackers){const n=r.aStats.heroes.find(x=>x.id===h.id);h.hp=Number(n?.troops)||0;}
    if(win){for(const k of ['waves','lineups','armyIds','heroes'])remaining[k]=remaining[k].slice(1);states=states.slice(1);}
    else{
      const after=sideAfter(b,r.bStats); states[0]=after;remaining.waves[0]=after.troops;
    }
  }
  remaining.soldiers=remaining.waves.reduce((a,b)=>a+b,0);
  const cleared=win&&remaining.waves.length===0;
  const siegeValue=attackers.filter(h=>h.hp>0).reduce((n,h)=>n+require('./hero-attributes').stats(h).siege,0);
  const result={win:cleared,enemyLoss:loss,waves:[{win}],remainingEnemy:remaining,defenderStates:states};
  // 转移同盟城池前后结算原同盟成员的资源，避免追溯使用新产量。
  const union=require('./union'),oldUnion=Number(st.unionId)||0;
  const old=oldUnion&&union.getUnion(oldUnion);
  const members=cleared&&old&&Number(old.serverId)===Number(sid)?union.membersOf(oldUnion):[];
  for(const c of members)world.tickRes(c,{persist:false});
  const hit=siege.apply(city,sid,home.uid,home.unionId,p,result,siegeValue,{taishiAiId:home.aiId});
  if(hit.captured&&members.length){
    for(const c of members)world.tickRes(c,{persist:false});
    world.saveCharsSoon(1000);
  }
  return hit.captured;
}
function fightLand(world,sid,m,attackers,home=camp().CAMP){
  const w=m.wid,land=world.getLand(w,sid);
  if((land&&Number(land.owner))||world.npcCityAt(w,sid)||occupiedByPlayer(w,world,sid))return false;
  const info=world.landInfo(w),lv=Number(info.level)||1;
  if(info.city||info.terrain==='水域')return false;
  const enemy=world.defenderOf(w,lv,sid),battle=require('./battle');
  for(let i=0;i<enemy.waves.length;i++){
    const b=enemy.defenderStates?.[i]||world.defenderSide(enemy.waves[i],lv,w,i,enemy.lineups[i]);
    const r=battle.simulate(battle.sideStats(attackers,0,100),b,{maxRounds:8});
    for(const h of attackers){const n=r.aStats.heroes.find(x=>x.id===h.id);h.hp=Number(n?.troops)||0;}
    if(!r.win)return false;
  }
  return !world.conquerLand(w,home.uid,lv,sid)?.refused;
}
function tick(world,sid=1,time=now()){
  const c=camp();if(!c.active(sid))return [];
  const state=load(),events=[],offense=require('./taishi-offense');let dirty=false;
  if(state.tempoVersion!==offense.cfg.version){
    state.squads.forEach((s,i)=>{
      const cap=s.mission?Math.max(time,s.mission.home)+offense.rest(i):time+offense.spread(i,offense.cfg.initialSpreadSeconds);
      s.nextAt=Math.min(Number(s.nextAt)||cap,cap);
    });
    state.tempoVersion=offense.cfg.version;dirty=true;
  }
  if(!state.squads.length){
    state.squads=Array.from({length:5},(_,i)=>({nextAt:time+i*10,mission:null}));
    dirty=true;
  }
  const reserved=new Set(state.squads.filter(s=>s.mission&&s.mission.home>time).map(s=>s.mission.wid));
  for(let i=0;i<state.squads.length;i++){
    const s=state.squads[i],m=s.mission;
    if(m&&!m.settled&&time>=m.arrive){
      const attackers=JSON.parse(JSON.stringify(c.defense(sid).lineups[i].heroes));
      const captured=m.kind==='city'?fightCity(world,sid,m,attackers):fightLand(world,sid,m,attackers);
      m.settled=true;m.captured=captured;m.hp=attackers.map(h=>h.hp);dirty=true;
      if(captured)events.push({kind:m.kind,wid:m.wid,serverId:sid});
    }
    if(m&&time>=m.home){s.mission=null;dirty=true;}
    if(!s.mission&&time>=s.nextAt){
      const siege=require('./npc-siege').view(c.CAMP,sid);
      if(siege.recoverAt>time){s.nextAt=time+30;dirty=true;continue;}
      const target=choose(world,sid,reserved);
      if(!target){s.nextAt=time+offense.cfg.noTargetSeconds;dirty=true;continue;}
      const travel=offense.travel(world.widDistance(c.CAMP.wid,target.wid));
      const arrive=time+travel,returnAt=arrive+10,home=returnAt+travel;
      s.mission={wid:target.wid,kind:target.kind,depart:time,arrive,returnAt,home,settled:false};
      s.nextAt=home+offense.rest(i);reserved.add(target.wid);dirty=true;
    }
  }
  if(dirty)save();
  return events;
}
function reset(){cache=undefined;}
function workerState(time){
 const s=load();
 if(!s.squads.length){s.squads=Array.from({length:5},(_,i)=>({nextAt:time+i*10,mission:null}));s.tempoVersion=require('./taishi-offense').cfg.version;save();}
 return s;
}
function workerSlot(i){return load().squads[i];}
function workerApply(i,slot){load().squads[i]=slot;save();}
function workerVersion(v){load().tempoVersion=v;save();}
return {FILE,positions,tick,reset,defenseAt,recordDefense,fightCity,fightLand,occupiedByPlayer,workerState,workerSlot,workerApply,workerVersion};
}
const instances=new Map();
function instance(sid=1){
 const id=Number(sid)||1;
 if(!instances.has(id))instances.set(id,createRuntime(id));
 return instances.get(id);
}
module.exports={
 FILE:instance(1).FILE,
 workerVersion:(sid,v)=>instance(sid).workerVersion(v),
 workerState:(sid,time)=>instance(sid).workerState(time),
 workerSlot:(sid,i)=>instance(sid).workerSlot(i),
 workerApply:(sid,i,slot)=>instance(sid).workerApply(i,slot),
 positions:(time,sid=1)=>instance(sid).positions(time),
 tick:(world,sid=1,time)=>instance(sid).tick(world,sid,time),
 defenseAt:(wid,sid,level)=>instance(sid).defenseAt(wid,sid,level),
 recordDefense:(wid,result,sid=1)=>instance(sid).recordDefense(wid,result),
 fightCity:(world,sid,...args)=>instance(sid).fightCity(world,sid,...args),
 fightLand:(world,sid,...args)=>instance(sid).fightLand(world,sid,...args),
 occupiedByPlayer:(wid,world,sid,...args)=>instance(sid).occupiedByPlayer(wid,world,sid,...args),
 reset:()=>{for(const v of instances.values())v.reset();instances.clear();}
};
