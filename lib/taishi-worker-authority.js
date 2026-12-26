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
 const blocked=new Set(),cs=require('./city-siege'),forts=[],pcities=[],districts=[],protect=[];
 for(const c of world.listCharacters(sid)){
  for(const site of cs.sites(c)){
   for(const w of [site.wid,...cs.siteTiles(site)])blocked.add(w);
   if(site.main&&!c.fallen)for(const dw of cs.siteTiles(site)){
    const dv=cs.view(site,dw);
    districts.push(Number(dw),Number(site.wid),dv.released?0:Number(dv.ownerUid)||0);
   }
  }
  for(const f of c.forts||[]){blocked.add(Number(f.wid));if(!(Number(f.endTime)>0))forts.push(Number(f.wid),Number(c.userid)||0);}
  const cw=Number(c.cityWid)||0;if(cw&&!c.fallen){
   pcities.push(cw,Number(c.userid)||0);
   let pu=Math.max(0,Number(c.taishiProtectEnd)||0);const ct=Number(c.createTime)||0;if(ct>0)pu=Math.max(pu,ct+48*3600);
   try{const pv=cs.view({wid:cw,site:c,char:c,main:true},cw);pu=Math.max(pu,Number(pv.protectEnd)||0);}catch(_){}
   if(pu>Math.floor(Date.now()/1000))protect.push(cw,pu);
  }
  for(const a of c.armies||[]){
   const w=Number(a.resideWid)||0,st=Number(a.state);
   if(!w||!st)continue;
   blocked.add(w);
   if(st===6){const [x,y]=xy(w);for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)blocked.add((x+dx)*10000+y+dy);}
  }
 }
 return {lands:Float64Array.from(lands),cities,blocked:[...blocked],forts:Float64Array.from(forts),playerCities:Float64Array.from(pcities),playerProtect:Float64Array.from(protect),districts:Float64Array.from(districts)};
}
function fortOwned(world,sid,wid){
 for(const c of world.listCharacters(sid))for(const f of c.forts||[]){
  if(Number(f.wid)===Number(wid)&&!(Number(f.endTime)>0))return {char:c,fort:f};
 }
 return null;
}
// 目标地块上的驻守/停留部队：同格的停留/驻守，以及九宫格内驻守的部队都会参战（与玩家守军口径一致）。
function tileGuards(world,sid,wid){
 const battle=require('./battle'),morale=require('./morale').RULES.initial,AS=world.ARMY_STATE||{IDLE:0,STAY:5,GARRISON:6},out=[];
 const tx=Math.floor(Number(wid)/10000),ty=Number(wid)%10000;
 for(const c of world.listCharacters(sid))for(const army of c.armies||[]){
  const st=Number(army.state),at=Number(army.resideWid)||0;
  const sameTile=at===Number(wid)&&(st===AS.GARRISON||st===AS.STAY||(st===AS.IDLE&&Number(c.cityWid)===Number(wid)));
  let nearGuard=false;
  if(st===AS.GARRISON&&at>0){
   const ax=Math.floor(at/10000),ay=at%10000;
   nearGuard=Math.max(Math.abs(ax-tx),Math.abs(ay-ty))<=1;
  }
  if(!sameTile&&!nearGuard)continue;
  const heroes=['front','middle','base'].map(pos=>{const h=(c.heroes||[]).find(x=>Number(x.id)===Number(army[pos]));return h&&Number(h.hp)>0?{...h,pos}:null;}).filter(Boolean);
  if(!heroes.some(h=>h.pos==='base'))continue;
  out.push({char:c,army,heroes,side:battle.sideStats(heroes,Number(army.formation)||0,morale)});
 }
 return out;
}
// 太师领地锚点：自己营地/自己土地=1，其他太师营地/土地=2（借地），无连接=0。
function taishiAnchor(world,sid,v,h){
 if(camp().at(v,sid))return 1;
 const o=Number((world.getLand(v,sid)||{}).owner)||0;
 if(o&&camp().byUid(o,sid))return Number(o)===Number(h.uid)?1:2;
 const site=require('./city-siege').at(v,sid);
 if(site&&site.district){
  const ov=Number(require('./city-siege').view(site,v).ownerUid)||0;
  if(ov&&camp().byUid(ov,sid))return Number(ov)===Number(h.uid)?1:2;
 }
 return 0;
}
function linkInfo(world,sid,h,w,rings=1){
 const [x,y]=xy(w);let best=0;
 for(let a=-rings;a<=rings;a++)for(let b=-rings;b<=rings;b++){
  if(!a&&!b)continue;
  const k=taishiAnchor(world,sid,(x+a)*10000+y+b,h);
  if(k===1)return 1;if(k)best=best||2;
 }
 return best;
}
function cityLink(world,sid,h,site){
 const cs=require('./city-siege');let best=0;
 for(const v of cs.siteTiles(site)){const k=linkInfo(world,sid,h,v,1);if(k===1)return 1;if(k)best=2;}
 return best;
}
function landDurStamp(l){return JSON.stringify([Number(l?.owner)||0,Number(l?.durabilityMax)||0,l?.durability==null?'x':Number(l.durability)]);}
const rangeOf=h=>Number((require('../data/taishi_s1.json').users.find(u=>u.id===h.aiId)||{}).range)||0;
const aggr=()=>require('./taishi-offense').cfg.aggression||{};
const landRangeOf=h=>Math.max(rangeOf(h),Number(aggr().expandRange)||0);
const inAggrRegion=wid=>{const a=aggr();if(!a.enabled)return false;const ids=a.regions;if(!Array.isArray(ids)||!ids.length)return true;
 try{const r=require('./world').regionAt(Math.floor(Number(wid)/10000),Number(wid)%10000);return !!r&&ids.includes(Number(r.id));}catch(e){return false;}};
// 官方口径：进攻主城中心前需成功占领主城周围至少一块城区；太师阵营任意营地占领即可。
function districtsHeld(site,sid){
 const cs=require('./city-siege');
 for(const dw of cs.siteTiles(site)){
  const dv=cs.view(site,dw);
  if(dv.released)continue;
  const owner=Number(dv.ownerUid)||0;
  if(owner&&camp().byUid(owner,sid))return true;
 }
 return false;
}
// 太师已占城区作为主城链接：自己的城区=1，其他太师营地的城区=2（借地），无=0。
function districtLink(site,sid,h){
 const cs=require('./city-siege');let best=0;
 for(const dw of cs.siteTiles(site)){
  const dv=cs.view(site,dw);
  if(dv.released)continue;
  const owner=Number(dv.ownerUid)||0;
  if(!owner||!camp().byUid(owner,sid))continue;
  if(Number(owner)===Number(h.uid))return 1;
  best=2;
 }
 return best;
}
// 太师进攻玩家主城（仅主城中心）：官方需先占领至少一块城区（48h新手保护只保护主城中心，城区可先占领），目标未沦陷、保护期外、非坚守且行军中。
function playerCity(world,sid,h,w,time){
 const cs=require('./city-siege'),site=cs.at(w,sid);
 if(!site||!site.main||site.district||Number(site.wid)!==Number(w))return null;
 const owner=site.char;
 if(!owner||Number(owner.cityWid)!==Number(w)||owner.fallen)return null;
 // 官方口径：占领任意一块城区后即可集结进攻主城中心；借地链接(link===2)不受本营地行军范围限制，范围判定统一放在 valid()。
 if(!districtsHeld(site,sid))return null;
 const ct=Number(owner.createTime)||0;if(ct>0&&Math.floor(Date.now()/1000)<ct+48*3600)return null;
 const nowSec=Number(time||Math.floor(Date.now()/1000));
 const v=cs.view(site,w);
 if(Number(v.protectEnd)>nowSec||Number(owner.taishiProtectEnd)>nowSec)return null;
 if(Number(v.durability)<=0)return null;
 const hold=cs.holdoutStatus(owner);
 if(hold&&hold.state==='holding')return null;
 return {site,owner};
}
// 太师打玩家主城时的守方：主人在城里的待命/停留部队 + 主城九宫格内的任何驻守部队。
function cityGuards(world,sid,wid){
 const cs=require('./city-siege'),site=cs.at(wid,sid);
 if(!site)return [];
 const owner=site.char,battle=require('./battle'),morale=require('./morale').RULES.initial;
 const AS=world.ARMY_STATE||{IDLE:0,STAY:5,GARRISON:6},out=[];
 const near=(a,b)=>{const [x,y]=xy(a),[u,v]=xy(b);return Math.max(Math.abs(x-u),Math.abs(y-v))<=1;};
 for(const c of world.listCharacters(sid)){
  const sameOwner=Number(c.userid)===Number(owner.userid);
  for(const army of c.armies||[]){
   const st=Number(army.state),at=Number(army.resideWid)||0;
   const homeGuard=sameOwner&&(st===AS.IDLE||st===AS.STAY)&&at===Number(wid);
   const fieldGuard=st===AS.GARRISON&&at>0&&near(at,wid);
   if(!homeGuard&&!fieldGuard)continue;
   const heroes=['front','middle','base'].map(pos=>{
    const h=(c.heroes||[]).find(x=>Number(x.id)===Number(army[pos]));
    return h&&Number(h.hp)>0?{...h,pos}:null;
   }).filter(Boolean);
   if(!heroes.some(h=>h.pos==='base'))continue;
   out.push({char:c,army,heroes,side:battle.sideStats(heroes,Number(army.formation)||0,morale)});
  }
 }
 return out;
}
function valid(world,sid,h,m){
 if(!m||!camp().active(sid,h))return false;
 const w=Number(m.wid);
 if(m.kind==='player_city'){
  if(!aggr().enabled||aggr().attackPlayerCity===false)return false;
  const pc=playerCity(world,sid,h,w);if(!pc)return false;
  const link=districtLink(pc.site,sid,h)||cityLink(world,sid,h,pc.site);if(!link)return false;
  return link===2||dist(h.wid,w)<=rangeOf(h);
 }
 if(m.kind==='player_district'){
  if(!aggr().enabled||aggr().attackPlayerCity===false)return false;
  const cs=require('./city-siege'),site=cs.at(w,sid);
  if(!site||!site.main||!site.district)return false;
  const dv=cs.view(site,w),owner=Number(dv.ownerUid)||0;
  if(dv.released||!owner||camp().byUid(owner,sid))return false;
  if(Number(dv.protectEnd)>Math.floor(Date.now()/1000))return false;
  const hold=cs.holdoutStatus(site.char);if(hold&&hold.state==='holding')return false;
  const link=linkInfo(world,sid,h,w,1);if(!link)return false;
  return link===2||dist(h.wid,w)<=rangeOf(h);
 }
 if(m.kind==='player_fort'){
  if(!aggr().enabled||aggr().attackPlayerFort===false)return false;
  const f=fortOwned(world,sid,w);if(!f||Number(f.char.userid)===Number(h.uid))return false;
  const link=linkInfo(world,sid,h,w,1);if(!link)return false;
  return inAggrRegion(w)&&(link===2||dist(h.wid,w)<=rangeOf(h));
 }
 if(m.kind==='player_land'){
  if(!aggr().enabled||aggr().attackPlayerLand===false)return false;
  const l=world.getLand(w,sid),owner=Number(l&&l.owner)||0;
  if(!owner||owner===Number(h.uid)||camp().byUid(owner,sid))return false;
  if(Number(l.protectEndTime)>Number(Date.now()/1000))return false;
  const info=world.landInfo(w);if(info.city||info.terrain==='水域'||Number(info.rawRes)>=100)return false;
  if(world.npcCityAt(w,sid)||!inAggrRegion(w))return false;
  const link=linkInfo(world,sid,h,w,1);if(!link)return false;
  return link===2||dist(h.wid,w)<=rangeOf(h);
 }
 if(!w||engine().occupiedByPlayer(w,world,sid))return false;
 if(m.kind==='city'){
  const c=world.npcCityAt(w,sid);
  return !!c&&!c.taishiCamp&&Number(c.city_type)===8&&dist(h.wid,w)<=require('../data/taishi_s1.json').users.find(u=>u.id===h.aiId).range+2&&
   !siege().ownerAt(c,sid).taishiAiId&&siege().allowed(c,sid,h.uid,h.unionId).ok;
 }
 if(m.kind!=='land'||world.getLand(w,sid)?.owner||world.npcCityAt(w,sid))return false;
 const info=world.landInfo(w);if(info.city||info.terrain==='水域'||Number(info.rawRes)>=100)return false;
 const link=linkInfo(world,sid,h,w,1);
 if(!link)return false;
 return link===2||dist(h.wid,w)<=landRangeOf(h);
}
function landStamp(l){
 return JSON.stringify([Number(l?.owner)||0,Number(l?.npcDefenderRecoverAt)||0,Number(l?.npcDefenderRecoveryDone)||0,l?.npcDefenderStates||null]);
}
function prepare(world,sid,h,m,i){
 if(!valid(world,sid,h,m))return null;
 const attackers=camp().defense(sid,h).lineups[i].heroes.map(x=>({...x}));
 if(m.kind==='player_city'){
  const guards=cityGuards(world,sid,Number(m.wid));
  const sides=guards.map(g=>({stats:g.side,uid:Number(g.char.userid),serverId:Number(g.char.serverId)||sid,armyId:Number(g.army.armyId)||0}));
  return {kind:'player_city',attackers,sides,level:1};
 }
 if(m.kind==='player_district'){
  const guards=tileGuards(world,sid,Number(m.wid));
  const sides=guards.map(g=>({stats:g.side,uid:Number(g.char.userid),serverId:Number(g.char.serverId)||sid,armyId:Number(g.army.armyId)||0}));
  return {kind:'player_district',attackers,sides,level:1};
 }
 if(m.kind==='player_land'||m.kind==='player_fort'){
  const guards=tileGuards(world,sid,Number(m.wid));
  const sides=guards.map(g=>({stats:g.side,uid:Number(g.char.userid),serverId:Number(g.char.serverId)||sid,armyId:Number(g.army.armyId)||0}));
  const base={kind:m.kind,attackers,sides};
  if(m.kind==='player_land'){
   const l=world.getLand(m.wid,sid);
   return {...base,level:Number(l&&l.level)||1,stamp:landDurStamp(l)};
  }
  return {...base,level:Number(world.landInfo(m.wid).level)||1};
 }
 if(m.kind==='city'){
  const city=world.npcCityAt(Number(m.wid),sid);
  if(!city)return null;
  const p=siege().prepare(city,sid);
  if(!p||!p.enemy||!p.enemy.waves||!p.enemy.waves.length)return null;
  const sides=p.enemy.waves.map((v,j)=>p.defenderStates&&p.defenderStates[j]?{stats:p.defenderStates[j]}:{heroes:p.enemy.lineups[j].heroes});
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
// 把与太师交手的守军战损写回角色存档；守军被击败（太师赢下该队或守军兵力清零）按原归属撤退。
function applyGuardLosses(world,sid,job,r){
 const touchedHeroes=new Map(), retreats=[], touched=new Set();
 if(!Array.isArray(r.defenders)||!r.defenders.length)return {touchedHeroes,retreats};
 const nowSec=Math.floor(Date.now()/1000),wavesWon=Math.max(0,Number(r.wavesWon)||0);
 for(let i=0;i<r.defenders.length&&i<job.sides.length;i++){
  const side=job.sides[i],c=world.getCharacter(side.uid,sid);
  if(!c)continue;
  let entry=touchedHeroes.get(Number(c.userid));
  if(!entry){entry={char:c,heroes:new Map(),armyIds:new Set()};touchedHeroes.set(Number(c.userid),entry);}
  for(const snap of r.defenders[i]){
   const hero=(c.heroes||[]).find(x=>Number(x.id)===Number(snap.id));
   if(!hero)continue;
   hero.hp=Number(snap.troops)||0;
   hero.wounded=Number(snap.wounded)||0;
   hero.dead=(Number(hero.dead)||0)+(Number(snap.dead)||0);
   if(!hero.hp)hero.hurtEndTime=nowSec+10;
   entry.heroes.set(Number(hero.id),hero);
   touched.add(c);
  }
  if(side.armyId)entry.armyIds.add(Number(side.armyId));
  const troopsLeft=(r.defenders[i]||[]).reduce((n,s)=>n+(Number(s.troops)||0),0);
  if(side.armyId&&(i<wavesWon||troopsLeft<=0)){
   const before=(c.armies||[]).find(a=>Number(a.armyId)===Number(side.armyId));
   const fromWid=Number(before&&before.resideWid)||0;
   try{
    const retreat=world.callBackArmy(Number(side.uid),Number(sid),Number(side.armyId),{defeat:true});
    if(retreat&&retreat.ok)retreats.push({char:c,army:retreat.army,retreat,fromWid:fromWid||(retreat.army&&Number(retreat.army.resideWid))||0});
   }catch(e){console.error('[太师] 守军战败撤退失败：'+(e&&e.message||e));}
  }
 }
 if(touched.size)world.saveCharsSoon(1000);
 return {touchedHeroes,retreats};
}
// 向守方在线客户端推送 Tb_army / Tb_hero / Tb_real_march 和 5028 清模型+返程模型（对齐 PvP 防守结算推送口径）。
function publishGuardDefenseSync(world,sid,touchedHeroes,retreats,extraRetreats=[]){
 const schema=require('./schema99991'),tcp=require('./tcp'),byUid=new Map();
 const merge=(uid,item)=>{if(!byUid.has(uid))byUid.set(uid,{heroList:new Map(),armyIds:new Set(),retreats:[]});const b=byUid.get(uid);item.heroes.forEach(h=>b.heroList.set(Number(h.id),h));item.armyIds.forEach(id=>b.armyIds.add(Number(id)));(item.retreats||[]).forEach(r=>b.retreats.push(r));};
 for(const [uid,e] of touchedHeroes)merge(uid,{heroes:[...e.heroes.values()],armyIds:[...e.armyIds],retreats:retreats.filter(r=>Number(r.char.userid)===uid)});
 for(const ev of extraRetreats){
  if(!ev||!ev.char)continue;
  merge(Number(ev.char.userid),{heroes:[],armyIds:ev.army?[Number(ev.army.armyId)]:[],retreats:ev.retreat&&ev.retreat.ok?[{char:ev.char,army:ev.retreat.army||ev.army,retreat:ev.retreat,fromWid:ev.retreat.march?Number(ev.retreat.march.lastWid)||0:Number(ev.army&&ev.army.resideWid)||0}]:[]});
 }
 for(const [uid,b] of byUid){
  try{
   const char=world.getCharacter(uid,Number(sid));if(!char)continue;
   const updates=[];
   for(const aid of b.armyIds){const a=(char.armies||[]).find(x=>Number(x.armyId)===aid);const row=a?schema.armyRow(char,a):null;if(row)updates.push(schema.updateRow('Tb_army',row));}
   for(const row of schema.heroRows(char,[...b.heroList.values()]))updates.push(schema.updateRow('Tb_hero',row));
   for(const item of b.retreats){
    if(item.retreat.march){updates.push([1,'Tb_real_march',world.marchRowOf(item.retreat.march)]);updates.push([1,'Tb_real_march_path',world.marchPathRowOf(item.retreat.march)]);}
   }
   if(updates.length)tcp.pushFramesTo(Number(uid),Number(sid),[[90005,updates,'太师守军战损与撤退']]);
  }catch(e){console.error('[太师] 守军撤退属性推送失败：'+(e&&e.message||e));}
  for(const item of b.retreats){
   if(!item.fromWid)continue;
   try{
    const frames=[],aid=Number(item.army&&item.army.armyId)||0,level=Number(world.landInfo(item.fromWid)&&world.landInfo(item.fromWid).level)||1;
    const army=item.retreat.army||item.army||{armyId:aid};
    if(item.retreat.march){
     frames.push([5028,world.sceneChange(item.fromWid,0,level,{noLand:true,marchCleared:[aid],serverId:sid}),'太师守军撤离']);
     frames.push([5028,world.sceneChange(item.fromWid,0,level,{noLand:true,char:item.char||world.getCharacter(uid,Number(sid)),marches:[{march:item.retreat.march,army}],serverId:sid}),'太师守军返程']);
    }else if(item.retreat.home){
     frames.push([5028,world.sceneChange(item.fromWid,0,level,{noLand:true,marchCleared:[aid],serverId:sid}),'太师守军撤离']);
    }
    if(frames.length)tcp.pushFramesTo(Number(uid),Number(sid),frames);
   }catch(e){console.error('[太师] 守军撤退地图帧推送失败：'+(e&&e.message||e));}
  }
 }
}
// 太师打玩家土地/要塞/主城时，为每一支实际交手的守军生成防守战报。
function saveGuardReports(world,sid,h,m,job,r){
 if(!Array.isArray(r.reports)||!r.reports.length)return;
 const taishi=camp().byUid(h.uid,sid)||{};
 let joinId=0;const saved=new Map();
 for(const rep of r.reports){
  const side=job.sides[rep.sideIndex];
  if(!side||!side.uid||!rep.wave)continue;
  const c=world.getCharacter(side.uid,sid);
  if(!c)continue;
  const extra={serverId:sid,armyId:Number(side.armyId)||0,
   pvpAttacker:{uid:Number(h.uid),name:taishi.name||'太师军',serverId:sid},
   pvpDefender:c,pvpGuards:[{char:c}],defenderView:true,
   ...(m.kind==='player_city'?{pvpCity:true}:{}),
   ...(m.kind==='player_fort'?{pvpFort:true}:{}),
   ...(joinId?{joinId}:{})};
  const id=world.saveBattle(Number(side.uid),Number(m.wid),rep.wave,extra);
  if(!joinId)joinId=id;
  if(id){const uid=Number(side.uid);if(!saved.has(uid))saved.set(uid,[]);saved.get(uid).push(id);}
 }
 // 在线守方需要 Tb_battle_report_defend 索引行才能立即收到战报；仅写 battles 存档要等重登才可见。
 if(saved.size){
  try{
   const schema=require('./schema99991'),tcp=require('./tcp');
   for(const [uid,ids] of saved){
    const rows=ids.map(id=>schema.battleIndexRow(world.getBattle(id))).filter(Boolean);
    for(let i=0;i<rows.length;i+=10){
     tcp.pushFramesTo(uid,Number(sid),[[90005,rows.slice(i,i+10).map(row=>[1,'Tb_battle_report_defend',row]),'太师守军战报']]);
    }
   }
  }catch(_){}
 }
}
function commit(world,sid,h,m,job,r){
 if(!valid(world,sid,h,m))return {failed:true};
 if(job.kind==='player_city'){
  const gs=applyGuardLosses(world,sid,job,r);
  publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);
  saveGuardReports(world,sid,h,m,job,r);
  const attackers=job.attackers.map((x,i)=>({...x,hp:r.hp[i]||0}));
  const value=attackers.filter(x=>x.hp>0).reduce((n,x)=>n+require('./hero-attributes').stats(x).siege,0);
  // 守军全部清空才拆迁主城耐久；耐久归零按太师攻破主城（沦陷）结算。
  const hit=r.win?require('./city-siege').taishiHit(m.wid,sid,{uid:h.uid,unionId:h.unionId,aiId:h.aiId},value):null;
  const site=hit?require('./city-siege').at(m.wid,sid):null;
  const event=hit?{kind:'player_city',wid:Number(m.wid),uid:Number(site?.char?.userid)||0,
   fallen:!!hit.fallen,collapsed:hit.fallen?hit.collapsed:undefined}:null;
  return {captured:!!hit?.captured,change:null,event,
   ...(hit?{detail:{wid:Number(m.wid),damage:hit.damage,durability:Math.round(hit.durability),max:hit.max,fallen:!!hit.fallen}}:{})};
 }
 if(job.kind==='player_district'){
  const gs=applyGuardLosses(world,sid,job,r);
  publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);saveGuardReports(world,sid,h,m,job,r);
  if(!r.win)return {};
  const cs=require('./city-siege'),site=cs.at(m.wid,sid);
  if(!site||!site.main||!site.district)return {};
  const v=cs.view(site,m.wid),owner=Number(v.ownerUid)||0;
  if(v.released||camp().byUid(owner,sid))return {};
  if(Number(v.protectEnd)>Math.floor(Date.now()/1000))return {};
  const hold=cs.holdoutStatus(site.char);if(hold&&hold.state==='holding')return {};
  const attackers=job.attackers.map((x,i)=>({...x,hp:r.hp[i]||0}));
  const value=attackers.filter(x=>x.hp>0).reduce((n,x)=>n+require('./hero-attributes').stats(x).siege,0);
  const hit=cs.apply(site,Number(m.wid),{userid:Number(h.uid),serverId:Number(sid),name:'董卓军',unionId:Number(h.unionId)||0},value,m.depart||Math.floor(Date.now()/1000));
  if(!hit.ok)return {};
  return {captured:!!hit.captured,
   change:{kind:'district',wid:Number(m.wid),uid:hit.captured?Number(h.uid):owner,prevUid:owner},
   event:{kind:'district',wid:Number(m.wid),uid:hit.captured?Number(h.uid):owner,prevUid:owner}};
 }
 if(job.kind==='player_land'){
  if(!r.win){const gs=applyGuardLosses(world,sid,job,r);publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);saveGuardReports(world,sid,h,m,job,r);return {};}
  const l=world.getLand(m.wid,sid);
  if(landDurStamp(l)!==job.stamp)return {retry:true};
  const gs=applyGuardLosses(world,sid,job,r);saveGuardReports(world,sid,h,m,job,r);
  const max=Math.max(1,Number(l&&l.durabilityMax)||100),cur=l&&l.durability!=null?Number(l.durability):max;
  const value=job.attackers.map((x,i)=>({...x,hp:r.hp[i]||0})).filter(x=>x.hp>0)
   .reduce((n,x)=>n+require('./hero-attributes').stats(x).siege,0);
  const next=Math.max(0,cur-value),now=Math.floor(Date.now()/1000);
  if(next>0){l.durability=next;l.durabilityMax=max;l.durabilityTime=now;
   // 仅耐久变化：走延迟异步快照，不在 worker 结算主循环里同步写全量土地/清扫描缓存。
   world.saveLandsSoon({light:true});
   publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);
   return {captured:false,change:{kind:'land',wid:Number(m.wid),uid:Number(l.owner)||0},
    event:{kind:'land',wid:Number(m.wid),uid:Number(l.owner)||0}};}
  const hit=world.conquerLand(Number(m.wid),h.uid,job.level,sid,{deferSave:true});
  if(hit&&!hit.refused){
   let evicted=[];try{evicted=world.evictArmiesFromLand(Number(m.wid),Number(h.uid),sid)||[];}catch(_){}
   publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats,evicted);
   return {captured:true,change:{kind:'land',wid:Number(m.wid),uid:Number(h.uid)},
    event:{kind:'land',wid:Number(m.wid),uid:Number(h.uid)}};
  }
  publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);
  return {};
 }
 if(job.kind==='player_fort'){
  const f=fortOwned(world,sid,Number(m.wid));
  if(!f)return {};
  if(!r.win){const gs=applyGuardLosses(world,sid,job,r);publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);saveGuardReports(world,sid,h,m,job,r);return {};}
  const gs=applyGuardLosses(world,sid,job,r);publishGuardDefenseSync(world,sid,gs.touchedHeroes,gs.retreats);saveGuardReports(world,sid,h,m,job,r);
  const value=job.attackers.map((x,i)=>({...x,hp:r.hp[i]||0})).filter(x=>x.hp>0)
   .reduce((n,x)=>n+require('./hero-attributes').stats(x).siege,0);
  const fortMod=require('./fort'),d=fortMod.damage(f.char,f.fort,value);
  if(d.destroyed){fortMod.destroy(f.char,f.fort);}
  return {captured:!!d.destroyed,change:null,event:{kind:'land',wid:Number(m.wid),uid:d.destroyed?0:Number(f.char.userid)}};
 }
 if(job.kind==='land'){
  if(landStamp(world.getLand(m.wid,sid))!==job.stamp)return {retry:true};
  if(!r.win)return {};
  const hit=world.conquerLand(m.wid,h.uid,job.level,sid,{deferSave:true});
  return hit?.refused?{}:{captured:true,change:{kind:'land',wid:m.wid,uid:h.uid},event:{kind:'land',wid:m.wid,uid:h.uid}};
 }
 const p=job.p,cur=siege().view(job.city,sid);
 if(cur.revision!==p.state.revision||cur.recoverAt!==p.state.recoverAt)return {retry:true};
 const remaining=JSON.parse(JSON.stringify(p.enemy)),states=JSON.parse(JSON.stringify(p.defenderStates||[]));
 const won=Math.max(0,Math.min(Number.isFinite(Number(r.wavesWon))?Number(r.wavesWon):(r.win?remaining.waves.length:1),remaining.waves.length));
 if(won>0){for(const k of ['waves','lineups','armyIds','heroes'])remaining[k]=remaining[k].slice(won);states.splice(0,won);}
 if(remaining.waves.length&&!r.win){states[0]=r.defender;remaining.waves[0]=Number(r.defender?.troops)||0;}
 remaining.soldiers=remaining.waves.reduce((a,b)=>a+b,0);
 const cleared=r.win&&remaining.waves.length===0;
 const attackers=job.attackers.map((x,i)=>({...x,hp:r.hp[i]||0}));
 const value=attackers.filter(x=>x.hp>0).reduce((n,x)=>n+require('./hero-attributes').stats(x).siege,0);
 const union=require('./union'),old=cur.unionId&&union.getUnion(cur.unionId);
 const members=cleared&&old&&Number(old.serverId)===sid?union.membersOf(cur.unionId):[];
 for(const c of members)world.tickRes(c,{persist:false});
 const hit=siege().apply(job.city,sid,h.uid,h.unionId,p,{win:cleared,enemyLoss:r.loss,waves:[{win:won>0}],
   remainingEnemy:remaining,defenderStates:states},value,{taishiAiId:h.aiId});
 if(hit.captured&&members.length){for(const c of members)world.tickRes(c,{persist:false});world.saveCharsSoon(1000);}
 return {captured:hit.captured,change:cityChange(job.city,sid),
   event:{kind:'city',wid:m.wid,captured:hit.captured}};
}
module.exports={snapshot,valid,prepare,commit};
