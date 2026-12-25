'use strict';
const fs=require('fs'),path=require('path');
const FILE=path.join(__dirname,'../data/npc_sieges.json');
const native=require('./city-defenders');
const clone=x=>JSON.parse(JSON.stringify(x));const now=()=>Math.floor(Date.now()/1000);
let cache=null;
const _prepCache=new Map();
function load(){if(cache)return cache;let data;const cached=require('./db-state').get(FILE);if(cached!==undefined)data=cached;else try{data=JSON.parse(fs.readFileSync(FILE));}catch(e){if(e.code!=='ENOENT')throw e;data={version:1,states:{}};}journal.replay(data.states);cache=data;return cache;}
function writeNow(){const d=load();fs.writeFileSync(FILE+'.tmp',JSON.stringify(d));fs.renameSync(FILE+'.tmp',FILE);require('./db-state').set(FILE,d);}
const journal=require('./record-journal').create(FILE,()=>load(),writeNow,undefined,(data)=>require('./db-state').set(FILE,data));
function save(){journal.flush();}
// 旧存档中已被玩家占领的太师营地也视为已摧毁。
function campDestroyed(wid,sid){
 const s=load().states[key({wid},Number(sid)||require('./land-scope').current())];
 return !!(s&&(s.destroyedAt||(Number(s.ownerUid)>0&&!s.taishiAiId)));
}
const key=(city,sid)=>`${Number(sid)||1}:${Number(city.wid)}`;
const baseOf=(city,sid)=>city?.taishiCamp?require('./taishi-camp').garrison(sid,city):native.defender(city,sid);
const maxOf=(city,sid)=>city?.taishiCamp?require('./taishi-camp').advance(sid,city).durability_max:Number(city.durability_max)||100;
function allianceOwned(city){return Number(city.city_type)===8;}
function permanentGuard(city){return Number(city.city_type)===7||(Number(city.city_type)===8&&Number(city.param)<70000);}
function fresh(city,sid){return {wid:Number(city.wid),serverId:Number(sid)||1,ownerUid:0,unionId:0,durability:maxOf(city,sid),durabilityTime:now(),recoverAt:0,enemy:null,defenderStates:[],guard:null,guardExpires:0,protectEnd:0,contributions:{},revision:0};}
// 旧版本可能曾让 NPC 误攻自己的初始城。仅校正纯 NPC 的未占领战斗，保留玩家参与的记录。
function effective(stored,city,sid){
 if(!stored)return null;
 if(stored.destroyedAt||stored.ownerUid||stored.unionId||stored.initialTaishi)return stored;
 const camp=require('./taishi-camp'),seed=camp.initialCity(city.wid,sid);
 if(!seed)return stored;
 const contributors=Object.keys(stored.contributions||{});
 if(!contributors.length||!contributors.every(uid=>camp.byUid(uid,sid)))return stored;
 const native=require('./world').npcCityAt(city.wid,sid);
 return {...stored,...seed,enemy:null,defenderStates:[],guard:null,guardExpires:0,recoverAt:0,
   contributions:{},durability:Number(native?.durability_max)||stored.durability,durabilityTime:now()};
}
function view(city,sid){return viewInternal(city,sid,false);}
function viewInternal(city,sid,skipHeavy){
 city=require('./season-map-rules').cityFor(city,sid);
 const stored=effective(load().states[key(city,sid)],city,sid);
 const seed=!stored&&require('./taishi-camp').initialCity(city.wid,sid);
 // skipHeavy 时仅浅拷贝顶层外壳并独立贡献榜容器；enemy/defenderStates/guard 作为只读共享引用，
 // 下方派生分支对 s 顶层字段的重新赋值不会修改 stored 原对象。
 const s=skipHeavy?{...(stored||{...fresh(city,sid),...(seed||{})}),contributions:{...((stored||{}).contributions||{})}}:clone(stored||{...fresh(city,sid),...(seed||{})});
 // 旧存档将占领记录保存在 lands；野外要塞沿用该归属。
 if(!stored&&city.wildFort){
  const land=require('./world').getLand(city.wid,sid);
  if(land&&(!land.serverId||Number(land.serverId)===Number(sid))&&Number(land.owner)){
   s.ownerUid=Number(land.owner);s.capturedBy=s.ownerUid;s.capturedAt=Number(land.time)||now();
   const owner=require('./world').listCharacters(sid).find(c=>Number(c.userid)===s.ownerUid);
   s.unionId=Number(require('./union').unionOfChar(owner)?.id)||0;
   s.protectEnd=Number(land.protectEndTime)||0;
  }
 }
 const max=maxOf(city,sid);
 if(s.destroyedAt)s.durability=0;
 else s.durability=Math.min(max,s.durability+Math.max(0,now()-s.durabilityTime)*max*0.02/3600);
 if(s.recoverAt&&s.recoverAt<=now()){s.enemy=null;s.defenderStates=[];s.recoverAt=0;s.contributions={};}
 if(s.guardExpires<=now()){s.guard=null;s.guardExpires=0;}
 if(city.taishiCamp&&s.ownerUid&&!s.taishiAiId)
  s.enemy={...baseOf(city,sid),waves:[],lineups:[],armyIds:[],heroes:[],soldiers:0};
 const e=s.enemy||baseOf(city,sid);s.guardsRemaining=e.waves.length;s.soldiersRemaining=e.soldiers;
 return s;
}
function allowed(city,sid,uid,unionId){
 city=require('./season-map-rules').cityFor(city,sid);const s=view(city,sid);
 if(Number(city.city_type)===10)return {ok:false,error:'npc_not_attackable'};
 if(allianceOwned(city)&&!unionId)return {ok:false,error:'city_union_required'};
 if((s.unionId&&s.unionId===unionId)||(s.ownerUid&&s.ownerUid===uid))return {ok:false,error:'city_friendly'};
 if(s.protectEnd>now())return {ok:false,error:'city_protected'};
 return {ok:true};
}
function garrison(city,sid){
 city=require('./season-map-rules').cityFor(city,sid);const s=view(city,sid);return clone(s.enemy||baseOf(city,sid));}
// 城池详情显示剩余守军队数及其恢复到满的时间。
function display(city,sid){
 city=require('./season-map-rules').cityFor(city,sid);
 const s=view(city,sid),base=city?.taishiCamp?require('./taishi-camp').defense(sid,city):baseOf(city,sid),captured=!!s.capturedAt;
 const e=s.enemy||base;
 return {state:s,enemy:e,total:base.waves.length,left:captured?0:e.waves.length,
  recoverAt:captured?0:Number(s.recoverAt)||0,
  armyNumRecoverAt:!captured&&e.waves.length<base.waves.length?(Number(s.recoverAt)||0):0};
}
// 守军快照缓存：贡献榜/外壳与静态阵容分离；同 revision（含 recoverAt/guardExpires 到期标记）共享只读 enemy/states 模板。
// 返回的外层对象与 state 壳每次新建（调用方会给 battleOptions 挂 pvpWaves/computedWaves 等字段），绝不污染缓存。
function prepare(city,sid){
 city=require('./season-map-rules').cityFor(city,sid);
 const stateKey=key(city,sid);
 const s=viewInternal(city,sid,true),base=baseOf(city,sid),hasGuard=!city.taishiCamp&&permanentGuard(city);
 const srcEnemyRef=s.enemy||'__BASE__';
 const guardLineupRef=hasGuard?(s.guard?.lineup||null):null;
 const guardStateRef=hasGuard?(s.guard?.state||null):null;
 const rev=Number(s.revision)||0;
 let entry=_prepCache.get(stateKey);
 if(!entry||entry.rev!==rev||entry.srcEnemyRef!==srcEnemyRef||entry.guardLineupRef!==guardLineupRef||entry.guardStateRef!==guardStateRef){
  const src=s.enemy||base;
  const e={...src,
   lineups:(src.lineups||[]).slice(),
   waves:(src.waves||[]).slice(),
   armyIds:(src.armyIds||[]).slice(),
   heroes:(src.heroes||[]).slice()};
  const states=(s.defenderStates||[]).slice();
  if(hasGuard){
   const template=native.guard(base.level,city,sid);
   const rawTeam=s.guard?.lineup||template;
   const team={...rawTeam,heroes:rawTeam.heroes.map((h,i)=>({...h,id:-(900000+i)}))};
   e.lineups.unshift(team);e.waves.unshift(s.guard?.state?.troops||team.heroes.reduce((n,h)=>n+h.hp,0));
   e.armyIds.unshift(team.armyId);e.heroes.unshift(team.heroes.map(h=>h.heroId));
   states.unshift(s.guard?.state||null);
  }
  e.soldiers=e.waves.reduce((a,b)=>a+b,0);e.maxWave=Math.max(0,...e.waves);e.waveCount=e.waves.length;
  entry={rev,srcEnemyRef,guardLineupRef,guardStateRef,enemy:e,states,hasGuard};
  _prepCache.set(stateKey,entry);
 }
 return {enemy:entry.enemy,defenderStates:entry.states,hasGuard:entry.hasGuard,revision:rev,state:s};
}
function revisionOf(city,sid){const k=typeof city==='object'?key(city,sid):`${Number(sid)||1}:${Number(city)}`;return Number(load().states[k]?.revision)||0;}
/** No await in prepare/resolve/apply: arrivals on the same tick serialize against this shared state. */
function apply(city,sid,uid,unionId,prepared,result,siegeValue,actor=null){
 city=require('./season-map-rules').cityFor(city,sid);
 const current=load().states[key(city,sid)];
 if((current?.revision||0)!==prepared.state.revision)throw new Error('Stale NPC siege revision');
 if(city.taishiCamp&&campDestroyed(city.wid,sid))throw new Error('Taishi camp already destroyed');
 const stateKey=key(city,sid);
 // 新造状态壳并独立拷贝贡献榜（贡献榜与守军静态模板分离；绝不原地改缓存或共享对象）。
 const prevCont=prepared.state.contributions||{},contCopy={};
 for(const k of Object.keys(prevCont))contCopy[k]={...prevCont[k]};
 const s={...prepared.state,contributions:contCopy};
 const previousUnion=Number(s.unionId)||0,remaining=clone(result.remainingEnemy),states=clone(result.defenderStates||[]);
 const wasCaptured=!!s.capturedAt;
 let enemyKills=Number(result.enemyLoss)||0;
 const guardSurvives=prepared.hasGuard&&!result.waves[0]?.win;
 if(guardSurvives){s.guard={lineup:remaining.lineups[0],state:states[0]};s.guardExpires=s.guardExpires||now()+300;}
 else{s.guard=null;s.guardExpires=0;s.enemy=remaining;s.defenderStates=states;}
 if(prepared.hasGuard&&!guardSurvives){/* remaining already excludes defeated guard */}
 if(!prepared.hasGuard){s.enemy=remaining;s.defenderStates=states;}
 // 首次接触守军后按赛季配置恢复，后续战斗保留原截止时间。
 if(!s.recoverAt)s.recoverAt=now()+(require('./season-rules').rulesForId(sid).cityRecovery==='native'?(baseOf(city,sid).recoverSeconds||3600):3600);
 let damage=0,captured=false,destroyed=false;
 if(result.win&&s.enemy&&s.enemy.waves.length===0){damage=Math.min(s.durability,Math.max(0,Math.floor(siegeValue)));s.durability-=damage;}
 s.durabilityTime=now();
 const contribution=s.contributions[String(uid)]||(s.contributions[String(uid)]={uid,unionId,kills:0,siege:0});contribution.kills+=enemyKills;contribution.siege+=damage;
 if(s.durability<=0&&city.taishiCamp){
  // 营地耐久耗尽后从地图移除，保留摧毁记录用于赛季进度。
  captured=true;destroyed=true;s.destroyedAt=now();s.destroyedBy=uid;s.destroyedUnionId=unionId||0;
  s.ownerUid=0;s.unionId=0;s.protectEnd=0;s.durability=0;
  delete s.taishiAiId;delete s.initialTaishi;
  s.enemy=null;s.defenderStates=[];s.guard=null;s.guardExpires=0;s.recoverAt=0;
 }else if(s.durability<=0&&(!allianceOwned(city)||unionId)){
  if(allianceOwned(city)&&!s.firstOccupy&&s.capturedAt)
   s.firstOccupy=require('./siege-presentation').firstOccupation(s,sid);
  captured=true;delete s.initialTaishi;s.ownerUid=allianceOwned(city)?0:uid;s.unionId=unionId||0;s.capturedBy=uid;s.capturedAt=now();s.protectEnd=now()+3600;s.durability=maxOf(city,sid);
  if(require('./qunxiong-zhulu').enabled(sid)) {
   const c=require('./world').getCharacter(uid,sid);
   s.qunxiongFaction=require('./qunxiong-zhulu').faction(c)?.id || '';
   if(Number(city.wid)===5010501 && !wasCaptured) {
    s.qunxiongRebuildAt=now()+3600;
    s.qunxiongRebuildUnion=Number(unionId)||0;
   }
  }
  if(actor?.taishiAiId)s.taishiAiId=Number(actor.taishiAiId);else delete s.taishiAiId;
  if(allianceOwned(city)&&!s.firstOccupy)
   s.firstOccupy=require('./siege-presentation').firstOccupation(s,sid);
  s.enemy=null;s.defenderStates=[];s.guard=null;s.guardExpires=0;s.recoverAt=0;
 }
 s.revision++;load().states[stateKey]=s;journal.append(stateKey,s);
 _prepCache.delete(stateKey);
 if(captured)require('./taishi-camp').invalidate();
 if(captured&&!s.taishiAiId&&previousUnion&&previousUnion!==Number(s.unionId))
  require('./union').releaseCityChief(s.wid,sid,previousUnion);
 let nationDissolved=null;
 if(captured&&!destroyed){try{nationDissolved=require('./nation').onCapitalCaptured(s.wid,s.serverId,s.unionId);}catch(_){}}
 return {wid:s.wid,serverId:s.serverId,captured,destroyed,firstCapture:!!(captured&&allianceOwned(city)&&!wasCaptured),damage,ownerUid:s.ownerUid,unionId:s.unionId,durability:s.durability,guardsRemaining:destroyed?0:(s.enemy||baseOf(city,sid)).waves.length,revision:s.revision,nationDissolved};
}
function tick(){const changed=[],rebuilt=new Set();let dirty=false;
 for(const [key,s] of Object.entries(load().states)){
  if(s.qunxiongRebuildAt && !s.qunxiongRebuiltAt && s.qunxiongRebuildAt<=now()) {
   s.qunxiongRebuiltAt=now();s.revision++;dirty=true;changed.push(s);rebuilt.add(s);
  }
  if(s.recoverAt&&s.recoverAt<=now()){s.enemy=null;s.defenderStates=[];s.recoverAt=0;s.contributions={};s.revision++;dirty=true;changed.push(s);}
  if(s.guardExpires&&s.guardExpires<=now()){s.guard=null;s.guardExpires=0;s.revision++;dirty=true;if(!changed.includes(s))changed.push(s);}
 }
 if(dirty)for(const s of new Set(changed)){journal.append(key(s,s.serverId),s);_prepCache.delete(key(s,s.serverId));}return changed.map(s=>({wid:s.wid,serverId:s.serverId,rebuildComplete:rebuilt.has(s)}));
}
function touched(sid, options={}){
 const stored=load().states;
 // Initial NPC cities have no capturedAt. A captured union always has a stored
 // state, and effective() returns that state unchanged when unionId is set.
 if(options.capturedUnionOnly) return Object.values(stored).filter(s=>
   s.serverId===Number(sid)&&s.capturedAt&&Number(s.unionId));
 const rows=Object.values(stored).filter(s=>s.serverId===Number(sid)).map(s=>effective(s,s,sid));
 for(const s of require('./taishi-camp').initialCities(sid))if(!stored[key(s,sid)])rows.push(s);
 return rows;
}
function owned(sid){return touched(sid).filter(s=>s.ownerUid||s.unionId);}
function ownerAt(city,sid){
 const s=effective(load().states[key(city,sid)],city,sid)||require('./taishi-camp').initialCity(city.wid,sid);
 return {ownerUid:Number(s?.ownerUid)||0,unionId:Number(s?.unionId)||0,taishiAiId:Number(s?.taishiAiId)||0};
}
// 码头由个人占领，放弃后恢复为中立码头。
function abandonPort(uid,sid,wid){
 const city=require('./world').npcCityAt(wid), server=Number(sid)||1;
 if(!city||Number(city.city_type)!==6||!Number(uid))return {ok:false,error:'not_owner'};
 const k=key(city,server), current=load().states[k];
 if(!current||Number(current.ownerUid)!==Number(uid))return {ok:false,error:'not_owner'};
 const occupied=Object.values(require('./world').allChars()).some(c=>
  Number(c.serverId)===server&&(c.armies||[]).some(a=>
   [0,5,6].includes(Number(a.state))&&Number(a.resideWid)===Number(wid)));
 if(occupied)return {ok:false,error:'army_present'};
 const cleared=fresh(city,server);
 cleared.revision=(Number(current.revision)||0)+1;
 load().states[k]=cleared;
 journal.append(k,cleared);
 return {ok:true,wid:Number(wid),serverId:server};
}
function reset(){_prepCache.clear();cache=null;require('./taishi-camp').invalidate();}
module.exports={campDestroyed,flush:save,view,allowed,garrison,display,prepare,revisionOf,apply,owned,touched,ownerAt,allianceOwned,permanentGuard,tick,reset,FILE,abandonPort};
