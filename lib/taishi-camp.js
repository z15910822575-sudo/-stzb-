'use strict';
const config=require('../data/taishi_s1.json');
const layout=require('../data/taishi_camps_s1.json');
const armies=require('./taishi-armies');
const CAMP=Object.freeze({wid:4980498,uid:1900000001,name:'董·飞熊军',city_type:19,param:1,
  facade:'ė',facade3d:'',durability_max:1000,belong_city:0,taishiCamp:true,aiId:1,unionId:1900000101});
const FORCE=48,AI_ID=1,UNION_ID=1900000101;
const users=new Map(config.users.map(x=>[x.id,x])),unions=new Map(config.unions.map(x=>[x.union_id,x]));
const byWid=new Map([[CAMP.wid,CAMP]]),byId=new Map([[CAMP.uid,CAMP]]);
for(const g of layout.groups)g.camps.forEach((v,i)=>{
 if(v.wid===CAMP.wid)return;
 const u=users.get(v.ai),uid=1901000000+(g.union-101)*200+i;
 const c=Object.freeze({wid:v.wid,uid,name:u.name.replace('%s','')+'·'+String(i+1).padStart(3,'0'),
   city_type:19,param:1,facade:u.facade,facade3d:'',belong_city:0,taishiCamp:true,aiId:u.id,unionId:1900000101+g.union-101});
 if(byWid.has(c.wid)||byId.has(uid))throw Error('太师营地坐标或编号重复');
 byWid.set(c.wid,c);byId.set(uid,c);
});
function enabled(sid){
 const id=Number(sid)||require('./land-scope').current(),s=require('./servers').get(id);
 if(!s||s.season!=='s1')return false;
 const rules=require('./season-rules').rulesFor(s);
 return !!rules.taishiCampAllS1||rules.taishiCampServerIds.includes(id);
}
function destroyed(w,sid){return byWid.has(Number(w))&&require('./npc-siege').campDestroyed(w,sid);}
function destroyedCorps(sid){
 if(!enabled(sid))return 0;
 const all=new Set(),alive=new Set();
 for(const c of byWid.values()){
  all.add(c.unionId);if(!destroyed(c.wid,sid))alive.add(c.unionId);
 }
 return all.size-alive.size;
}
function at(w,sid){const c=byWid.get(Number(w));return c&&enabled(sid)&&!destroyed(w,sid)?c:null;}
function byUid(uid,sid){const c=byId.get(Number(uid));return c&&enabled(sid)?c:null;}
function all(sid){return enabled(sid)?[...byWid.values()]:[];}
function near(rect,sid,pad=0){
 if(!enabled(sid))return [];
 const [x1,x2,y1,y2]=rect;
 return [...byWid.values()].filter(c=>{const x=Math.floor(c.wid/10000),y=c.wid%10000;return x>=Math.min(x1,x2)-pad&&x<=Math.max(x1,x2)+pad&&y>=Math.min(y1,y2)-pad&&y<=Math.max(y1,y2)+pad&&!destroyed(c.wid,sid);});
}
function nativeUnion(c){return 101+c.unionId-1900000101;}
function identity(c=CAMP){return [c.name,c.wid,c.unionId,0,0,FORCE,0,0,0,0,0,0,null,null,null,0,0,0,0,0,c.aiId,'','',0];}
function unionName(id=101){return unions.get(id)?.union_name||'';}
const initial=new Map();
for(const u of config.unions){
 const ai=config.users.find(x=>x.union_id===u.union_id);
 for(const w of u.init_city.split(',').map(Number)){
  if(initial.has(w))throw Error('太师初始城池重复');
  initial.set(w,{wid:w,serverId:1,ownerUid:0,unionId:1900000000+u.union_id,
    taishiAiId:ai.id,initialTaishi:true});
 }
}
function initialCity(w,sid){
 const a=initial.get(Number(w));if(!a||!enabled(sid))return null;
 const land=require('./world').getLand(Number(w),sid);
 return Number(land?.owner)?null:{...a,serverId:Number(sid)||require('./land-scope').current()};
}
function initialCities(sid){return enabled(sid)?[...initial.keys()].map(w=>initialCity(w,sid)).filter(Boolean):[];}
const targetCache=new Map();
function targets(world,sid,home){
 const xy=w=>[Math.floor(w/10000),w%10000],[x,y]=xy(home.wid);
 const dist=w=>{const [a,b]=xy(w);return Math.max(Math.abs(a-x),Math.abs(b-y));};
 let list=targetCache.get(home.wid);
 if(!list){
  list=world.mapCities().filter(c=>Number(c.city_type)===8&&Number(c.param)<70000)
   .map(c=>Number(c.wid)).sort((a,b)=>dist(a)-dist(b)||a-b);
  targetCache.set(home.wid,list);
 }
 const siege=require('./npc-siege'),offense=require('./taishi-offense'),enemy=[],neutral=[];
 const range=users.get(home.aiId)?.range||5;
 for(const w of list){
  const st=siege.ownerAt({wid:w},sid);
  if(st.taishiAiId||world.getLand(w,sid)?.owner)continue;
  if(st.ownerUid||st.unionId){
   // 优先争夺行军范围内玩家占领的城池，并遵守保护期。
   if(dist(w)>range||enemy.length>=12)continue;
   const city=world.npcCityAt(w,sid);
   if(city&&siege.allowed(city,sid,home.uid,home.unionId).ok)enemy.push(w);
  }else if(neutral.length<12)neutral.push(w);
  if(enemy.length>=12)break;
  // 超出范围后不会再出现可争夺的近处城池。
  if(dist(w)>range&&neutral.length>=12)break;
 }
 return [...enemy,...neutral].slice(0,12);
}

function addIdentity(ids,c){if(!c)return;ids.players[c.uid]=identity(c);ids.unions[c.unionId]=[c.unionId,0,unionName(nativeUnion(c))];}
let growthCache=new Map(), defenseCache=new Map();
function invalidate(){growthCache.clear();defenseCache.clear();}
function growthLevel(sid=1,time=Math.floor(Date.now()/1000)){
 const d=require('./taishi-offense').cfg.difficulty||{};
 const initial=Number(d.initialLevel)||5,days=Math.max(1,Number(d.levelUpDays)||2),max=Math.max(1,Number(d.maxLevel)||13);
 const s=require('./servers').get(Number(sid)||1);
 const open=Number(s&&s.openTime)||Number(time);
 const elapsed=Math.max(0,Number(time)-open);
 return Math.min(max,initial+Math.floor(elapsed/(days*86400)));
}
function advance(sid=1,c=CAMP,time){
 const level=growthLevel(sid,time),key=sid+':'+c.aiId+':'+level;
 if(growthCache.has(key))return growthCache.get(key);
 const row=config.advance.find(r=>r.ai_id===c.aiId&&r.level===level);
 if(!row)throw Error('缺少太师成长配置');
 // 同一军团不同营地类型各自使用对应的成长表；等级按开服时间推进：初始 5 级地难度，每两天 +1 级。
 growthCache.set(key,row);
 return row;
}
function active(sid,c=CAMP){return enabled(sid)&&!destroyed(c.wid,sid)&&!require('./npc-siege').ownerAt(c,sid).ownerUid;}
function defense(sid=1,c=CAMP){
 const g=advance(sid,c),key=(Number(sid)||1)+':'+c.wid+':'+g.level;
 if(defenseCache.has(key))return defenseCache.get(key);
 const lineups=armies.ids(c.wid,c.aiId,g).map((id,i)=>armies.lineup(id,g,i));
 const waves=lineups.map(a=>a.heroes.reduce((n,h)=>n+h.hp,0));
 const d={level:g.level,landLevel:g.level,lineups,waves,soldiers:waves.reduce((a,b)=>a+b,0),
  heroes:lineups.map(a=>a.heroes.map(h=>h.heroId)),armyIds:lineups.map(a=>a.armyId),waveCount:5,isCity:true,cityName:c.name};
 defenseCache.set(key,d);
 return d;
}
function garrison(sid=1,c=CAMP){
 const base=defense(sid,c);
 // 浅复制数组，避免下方按在外队伍裁剪时改写 defenseCache 里的基础守军。
 const d={...base,waves:base.waves.slice(),lineups:base.lineups.slice(),heroes:base.heroes.slice(),armyIds:base.armyIds.slice()};
 const away=c===CAMP?require('./taishi-runtime').positions(undefined,sid):require('./taishi-multi-runtime').positionsFor(c,undefined,sid);
 const skip=new Set(away.filter(p=>p.phase!=='home').map(p=>p.i));
 const keep=d.lineups.map((_,i)=>i).filter(i=>!skip.has(i));
 for(const k of ['waves','lineups','heroes','armyIds'])d[k]=keep.map(i=>d[k][i]);
 d.soldiers=d.waves.reduce((a,b)=>a+b,0);d.waveCount=d.waves.length;return d;
}
function squad(c,p,sid,rect,now){
 const {i,phase}=p,target=p.wid||c.wid,armyId=c.wid*10+i+1;
 const lineup=defense(sid,c).lineups[i].heroes;
 const heroes=lineup.map((h,j)=>({id:armyId*10+j+1,heroId:h.heroId,heroType:h.heroType}));
 const char={userid:c.uid,heroes},army={armyId,base:heroes[0].id,middle:heroes[1]?.id,front:heroes[2]?.id};
 const from=phase==='back'?target:c.wid,to=phase==='back'?c.wid:target;
 const beginTime=phase==='back'?p.returnAt:phase==='hold'?p.arrive:p.depart||0;
 const endTime=phase==='back'?p.home:phase==='hold'?p.returnAt:p.arrive||0;
 let march={id:armyId,armyId,userid:c.uid,lastWid:from,targetWid:to,beginTime,endTime,marchType:phase==='back'?2:1,shiqi:100};
 // 视野裁剪：行军只下发可见那一段，看不到视野外的出发地和目的地。
 if(rect&&phase!=='home'){
  const clip=require('./vision').clipMarch(march,rect,now);
  if(!clip)return null;
  march=clip;
 }
 return {armyId,char,army,march,phase,
  sig:phase+':'+(p.depart||0)+':'+march.lastWid+'>'+march.targetWid+':'+march.beginTime+'-'+march.endTime,
  target,home:c};
}
function squads(sid,time,world,rect){
 if(!enabled(sid))return [];
 const now=Number(time)||Math.floor(Date.now()/1000),out=[];
 if(active(sid))for(const p of require('./taishi-runtime').positions(now,sid)){
  const s=squad(CAMP,p,sid,rect,now);if(s)out.push(s);
 }
 for(const p of require('./taishi-multi-runtime').visible(now,rect,sid))
  if(active(sid,p.base)){const s=squad(p.base,p,sid,rect,now);if(s)out.push(s);}
 return out;
}
function sceneRow(s,world){if(s.phase==='home')return world.marchClearRow();
 if(s.phase==='hold')return world.marchSceneRow({...s.march,lastWid:s.target,targetWid:s.target},s.char,s.army,5);
 return world.marchSceneRow(s.march,s.char,s.army);
}
module.exports={destroyed,destroyedCorps,CAMP,FORCE,AI_ID,UNION_ID,enabled,at,byUid,all,near,identity,unionName,nativeUnion,addIdentity,
 advance,growthLevel,invalidate,active,defense,garrison,squads,sceneRow,initialCity,initialCities,targets};
