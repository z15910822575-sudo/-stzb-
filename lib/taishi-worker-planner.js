'use strict';
// 只读地图快照上的太师调度。所有选路与队列扫描均在 Worker 内执行。
const fs=require('fs'),path=require('path');
const layers=require('./map-layers'),npcMap=require('./npc-map'),offense=require('./taishi-offense');
const raw=JSON.parse(fs.readFileSync(path.join(__dirname,'../data/map/template/city.json'),'utf8'));
const cities=Object.values(raw);
const centers=cities.filter(c=>Number(c.city_type)===8&&Number(c.param)<70000).map(c=>Number(c.wid));
const xy=w=>[Math.floor(w/10000),w%10000];
const dist=(a,b)=>{const [x,y]=xy(a),[u,v]=xy(b);return Math.max(Math.abs(x-u),Math.abs(y-v));};
const distance=(a,b)=>{const [x,y]=xy(a),[u,v]=xy(b);return Math.hypot(x-u,y-v);};
const key=(w,i)=>w+':'+i;
const stamp=s=>({next:s.next,depart:s.m?.depart||0});
class Planner{
 constructor(data){
  this.homes=data.homes;this.homeSet=new Set(this.homes.map(h=>h.wid));
  this.slots=[];this.byKey=new Map();this.goals=new Map();this.cursor=0;
  this.migrate=[];this.versions={single:data.single.tempoVersion,multi:data.multi.tempoVersion};
  for(const h of this.homes){
   const a=h.special?data.single.squads:data.multi.teams[h.wid]||[];
   for(let i=0;i<a.length;i++){
    const slot={home:h,i,next:Number(h.special?a[i].nextAt:a[i].next)||0,
      m:h.special?a[i].mission:a[i].m};
    this.slots.push(slot);this.byKey.set(key(h.wid,i),slot);
    if(this.versions[h.special?'single':'multi']!==offense.cfg.version)this.migrate.push(slot);
   }
  }
  this.cursor=Number(data.multi.cursor)||0;this.migrationCursor=0;
  this.snapshot(data.snapshot);
 }
 snapshot(s){
  this.lands=new Map();this.owned=new Map();
  const a=s.lands;
  for(let i=0;i<a.length;i+=2)this.land(a[i],a[i+1]);
  this.city=new Map(s.cities.map(c=>[c[0],c]));
  this.forts=new Map();const fa=s.forts||[];for(let i=0;i<fa.length;i+=2)this.forts.set(Number(fa[i]),Number(fa[i+1]));
  this.playerCities=new Map();const pa=s.playerCities||[];for(let i=0;i<pa.length;i+=2)this.playerCities.set(Number(pa[i]),Number(pa[i+1]));
  this.playerProtect=new Map();const ppa=s.playerProtect||[];for(let i=0;i<ppa.length;i+=2)this.playerProtect.set(Number(ppa[i]),Number(ppa[i+1]));
  this.districts=new Map();this.districtByCity=new Map();const da=s.districts||[];for(let i=0;i<da.length;i+=3){const d={wid:Number(da[i]),city:Number(da[i+1]),owner:Number(da[i+2])};this.districts.set(d.wid,d);let a=this.districtByCity.get(d.city);if(!a)this.districtByCity.set(d.city,a=[]);a.push(d);}
  this.blocked=new Set(s.blocked);this.indexHomes();
  this.taishiCols=new Map();
  for(const [w,uid] of this.lands)if(this.homeUidSet.has(Number(uid))){
   const col=Math.floor(w/10000);let a=this.taishiCols.get(col);if(!a)this.taishiCols.set(col,a=[]);a.push(w);
  }
  // 优先清理已消失营地的在途队列。
  this.retire=this.slots.filter(slot=>{
   const home=this.city.get(slot.home.wid);
   return slot.m&&(home?.[1]||home?.[6]);
  });
 }
 land(w,uid){
  const old=this.lands.get(w);
  if(old&&this.owned.has(old))this.owned.get(old).delete(w);
  if(!uid){this.lands.delete(w);return;}
  this.lands.set(w,uid);
  if(this.homeSet&&this.homeSet.size&&this.homeUidSet?.has(uid)){
   if(!this.owned.has(uid))this.owned.set(uid,new Set());
   this.owned.get(uid).add(w);
  }
 }
 // 建立营地归属索引后重建一次快照中的土地索引。
 indexHomes(){
  this.homeUidSet=new Set(this.homes.map(h=>h.uid));
  this.owned=new Map();
  for(const [w,uid] of this.lands)if(this.homeUidSet.has(uid)){
   if(!this.owned.has(uid))this.owned.set(uid,new Set());this.owned.get(uid).add(w);
  }
 }
 changes(list){
  for(const e of list||[]){
   if(e.kind==='land')this.land(e.wid,e.uid);
   else if(e.kind==='city')this.city.set(e.wid,[e.wid,e.ownerUid||0,e.unionId||0,e.aiId||0,e.protectEnd||0]);
   else if(e.kind==='district'){const d=this.districts.get(Number(e.wid));if(d)d.owner=Number(e.uid)||0;}
  }
 }
 goalsFor(h,t){
  let list=this.goals.get(h.wid);
  if(!list){list=centers.slice().sort((a,b)=>dist(a,h.wid)-dist(b,h.wid)||a-b);this.goals.set(h.wid,list);}
  const enemy=[],neutral=[];
  for(const w of list){
   if(dist(w,h.wid)>h.range&&neutral.length>=12)break;
   const st=this.city.get(w);
   if(this.lands.has(w)||st?.[3])continue;
   if(st&&(st[1]||st[2])){
    if(dist(w,h.wid)<=h.range&&st[2]!==h.unionId&&st[1]!==h.uid&&st[4]<=t&&enemy.length<12)enemy.push(w);
   }else if(neutral.length<12)neutral.push(w);
   if(enemy.length>=12)break;
  }
  return [...enemy,...neutral].slice(0,12);
 }
 // 太师领地锚点：自己营地/自己土地=1，其他太师营地/土地=2（借地），无连接=0。
 linkKind(h,w,rings){
  const [x,y]=xy(w);let best=0;
  for(let a=-rings;a<=rings;a++)for(let b=-rings;b<=rings;b++){
   if(!a&&!b)continue;
   const v=(x+a)*10000+y+b;
   if(this.homeSet.has(v))return 1;
   const o=this.lands.get(v);
   if(o&&this.homeUidSet.has(Number(o))){if(Number(o)===Number(h.uid))return 1;best=2;}
   const dd=this.districts.get(v);
   if(dd&&dd.owner>0&&this.homeUidSet.has(dd.owner)){if(dd.owner===Number(h.uid))return 1;best=2;}
  }
  return best;
 }
 // 借地：把营地行军范围内其他太师的领地当作出征起点。
 borrowSources(h){
  const ag=offense.cfg.aggression||{};
  if(!ag.enabled||ag.borrowAcrossCamps===false)return [];
  const range=Math.max(Number(h.range)||0,Number(ag.expandRange)||0),out=[],own=Number(h.uid);
  const [hx,hy]=xy(h.wid);
  for(let x=hx-range;x<=hx+range;x++){
   const arr=this.taishiCols.get(x);if(!arr)continue;
   for(const w of arr){const y=w%10000;if(y<hy-range||y>hy+range)continue;
    if(Number(this.lands.get(w))===own)continue;out.push(w);}
  }
  return out.slice(0,400);
 }
 choose(h,reserved,t,activeCounts){
  const pt=this.playerTarget(h,reserved,activeCounts,t);if(pt)return pt;
  const goals=this.goalsFor(h,t);if(!goals.length)return null;
  const sources=[...new Set([h.wid,...(this.owned.get(h.uid)||[]),...this.borrowSources(h)])],candidates=new Map();
  for(const src of sources){
   const side=Number(this.lands.get(src)),borrowed=!!side&&side!==Number(h.uid);
   const [x,y]=xy(src);
   for(let a=-1;a<=1;a++)for(let b=-1;b<=1;b++){
    if(!a&&!b)continue;
    const w=(x+a)*10000+y+b,[u,v]=xy(w);
    if(candidates.has(w)||reserved.has(w)||(!borrowed&&dist(w,h.wid)>Math.max(h.range,Number((offense.cfg.aggression||{}).expandRange)||0))||this.lands.has(w)||
       this.blocked.has(w)||this.homeSet.has(w)||layers.isWater(u,v)||Number((layers.resourceAt(u,v)||{}).raw||0)>=100)continue;
    candidates.set(w,dist(w,goals[0])*100+dist(h.wid,w));
   }
  }
  let firstLand=null;
  for(const [w] of [...candidates].sort((a,b)=>a[1]-b[1]||a[0]-b[0])){
   const city=npcMap.resolve(w,cities);
   if(city){
    const dest=Number(city.belong_city)||Number(city.wid),st=this.city.get(dest);
    if(reserved.has(dest)||!goals.includes(dest)||this.blocked.has(dest)||st?.[3]||st?.[4]>t)continue;
    return {wid:dest,kind:'city'};
   }
   const [x,y]=xy(w);
   if(layers.isCity(x,y)||(!h.special&&(this.owned.get(h.uid)?.size||0)>=offense.cfg.landLimit))continue;
   if(!h.special)return {wid:w,kind:'land'};
   if(!firstLand)firstLand={wid:w,kind:'land'};
  }
  return firstLand;
 }
 // 太师主动进攻资源州内的玩家目标：先占任意城区，随后集中主城中心 > 其他城区 > 要塞 > 土地；同一目标最多 groupSize 队抱团。
 playerTarget(h,reserved,activeCounts,t){
  const ag=offense.cfg.aggression||{};if(!ag.enabled)return null;
  const groupLimit=Math.max(1,Number(ag.groupSize)||5);
  const range=Number(h.range)||0,cand=[];
  const ids=Array.isArray(ag.regions)&&ag.regions.length?ag.regions:null;
  const inRegion=w=>{if(!ids)return true;const r=layers.regionId(Math.floor(w/10000),w%10000);return ids.includes(Number(r));};
  const full=w=>(Number(activeCounts&&activeCounts.get(Number(w)))||0)>=groupLimit;
  const protect=cw=>(Number(this.playerProtect.get(Number(cw)))||0)>Number(t||0);
  // 连地：打玩家目标必须接在太师领地上；接的是其他太师的领地时不受营地行军范围限制。
  const push=(w,kind,rings)=>{w=Number(w);if(!w||this.homeSet.has(w)||full(w))return; // 玩家城池/城区/要塞/驻守地在 blocked 里，但正是本轮要打的目标，不能跳过
   if(!inRegion(w))return;
   const link=this.linkKind(h,w,rings);if(!link)return;
   if(link===1&&dist(w,h.wid)>range)return;
   cand.push({wid:w,kind,d:dist(w,h.wid),link});};
  if(ag.attackPlayerCity!==false){
   // 官方口径：主城48小时新手保护只保护主城中心，城区（土地）可先占领；占领至少一块城区后即可进攻主城中心。
   for(const [w,d] of this.districts){
    if(d.owner<=0||this.homeUidSet.has(d.owner))continue;
    if(!this.playerCities.has(d.city))continue;
    push(w,'player_district',1);
   }
   for(const w of this.playerCities.keys()){
    if(protect(w))continue;
    const ds=this.districtByCity.get(w)||[];
    if(!ds.some(d=>d.owner>0&&this.homeUidSet.has(d.owner)))continue;
    push(w,'player_city',1);
   }
  }
  if(ag.attackPlayerFort!==false)for(const w of this.forts.keys())push(w,'player_fort',1);
  if(ag.attackPlayerLand!==false)for(const [w,uid] of this.lands)if(!this.homeUidSet.has(uid))push(w,'player_land',1);
  if(!cand.length)return null;
  const order={player_city:0,player_district:1,player_fort:2,player_land:3};
  cand.sort((a,b)=>order[a.kind]-order[b.kind]||a.d-b.d||a.wid-b.wid);
  return {wid:cand[0].wid,kind:cand[0].kind};
 }
 step(t){
  const actions=[],versions=[];
  const emit=(s,type,m,next)=>{
   const before=stamp(s);
   s.m=m;s.next=next;
   actions.push({home:s.home.wid,i:s.i,type,before,after:{next,m}});
  };
  while(this.retire.length&&actions.length<64){
   const s=this.retire.shift();
   if(s.m)emit(s,'finish',null,t+offense.rest(s.i));
  }
  if(this.retire.length)return {actions,versions,cursor:this.cursor};
  while(this.migrationCursor<this.migrate.length&&actions.length<64){
   const s=this.migrate[this.migrationCursor++],n=this.slots.indexOf(s);
   const cap=s.m?Math.max(t,s.m.home)+offense.rest(n):t+offense.spread(n,offense.cfg.initialSpreadSeconds);
   emit(s,'wait',s.m,Math.min(s.next||cap,cap));
  }
  if(this.migrate.length){
   if(this.migrationCursor===this.migrate.length){
    for(const k of ['single','multi'])if(this.versions[k]!==offense.cfg.version)versions.push(k);
    this.migrate=[];this.migrationCursor=0;
   }
   return {actions,versions,cursor:this.cursor};
  }
  const reserved=new Set(),activeCounts=new Map();
  for(const s of this.slots)if(s.m&&s.m.home>t){reserved.add(s.m.wid);if(String(s.m.kind||'').startsWith('player_'))activeCounts.set(s.m.wid,(activeCounts.get(s.m.wid)||0)+1);}
  let starts=0,arrivals=0;
  for(let n=0;n<this.slots.length&&actions.length<64;n++){
   const s=this.slots[this.cursor%this.slots.length],h=s.home;
   this.cursor=(this.cursor+1)%this.slots.length;
   const homeState=this.city.get(h.wid);
   if(homeState?.[1]||homeState?.[6]){
    if(s.m)emit('finish',null,t+offense.rest(this.cursor));
    continue; // 营地已被摧毁或已被玩家占领
   }
   const m=s.m;
   if(m&&!m.settled&&t>=m.arrive&&arrivals<offense.cfg.settlesPerSecond){
    emit(s,'arrive',{...m,settled:true},s.next);arrivals++;continue;
   }
   if(m&&t>=m.home){emit(s,'finish',null,s.next);continue;}
   if(m||s.next>t||starts>=offense.cfg.startsPerSecond)continue;
   if(homeState?.[5]>t){emit(s,'wait',null,t+60);continue;}
   const target=this.choose(h,reserved,t,activeCounts);
   if(!target){emit(s,'wait',null,t+offense.cfg.noTargetSeconds+offense.spread(this.cursor,90));continue;}
   const travel=offense.travel(distance(h.wid,target.wid)),arrive=t+travel,returnAt=arrive+10,home=returnAt+travel;
   emit(s,'start',{...target,depart:t,arrive,returnAt,home,settled:false},home+offense.rest(this.cursor));
   reserved.add(target.wid);if(String(target.kind||'').startsWith('player_'))activeCounts.set(target.wid,(activeCounts.get(target.wid)||0)+1);starts++;
   if(starts>=offense.cfg.startsPerSecond&&arrivals>=offense.cfg.settlesPerSecond)break;
  }
  return {actions,versions,cursor:this.cursor};
 }
 ack(list){
  for(const a of list){
   const s=this.byKey.get(key(a.home,a.i));if(s){s.next=a.next;s.m=a.m;}
   if(a.change)this.changes([a.change]);
  }
 }
}
module.exports={Planner};
