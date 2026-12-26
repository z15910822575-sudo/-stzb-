'use strict';
// 攻城营垒驻留、集结及委托。部队和战斗仍由 world 的常规行军结算。
const fs=require('fs'), path=require('path');
const FILE=path.join(__dirname,'../data/siege_camp_orders.json');
const LAST_FILE=path.join(__dirname,'../data/siege_camp_lastop.json');
const W=()=>require('./world'), U=()=>require('./union'), S=()=>require('./npc-siege');
const now=()=>Math.floor(Date.now()/1000), RETRY=60, LIMIT=30;
let orders=null, lastOps=null, links=null, index=null;
function cities(){if(!index)index=new Map(W().mapCities().map(c=>[Number(c.wid),c]));return index;}
function load(){
 if(!orders){try{orders=JSON.parse(fs.readFileSync(FILE,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;orders={};}}
 return orders;
}
function save(){fs.writeFileSync(FILE+'.tmp',JSON.stringify(load()));fs.renameSync(FILE+'.tmp',FILE);}
function loadLastOps(){
 if(!lastOps){try{lastOps=JSON.parse(fs.readFileSync(LAST_FILE,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;lastOps={};}}
 return lastOps;
}
function saveLastOps(){fs.writeFileSync(LAST_FILE+'.tmp',JSON.stringify(loadLastOps()));fs.renameSync(LAST_FILE+'.tmp',LAST_FILE);}
function markOperated(sid,targetWid){loadLastOps()[key(sid,targetWid)]=now();saveLastOps();}
function lastOperatedAt(sid,targetWid){return Number(loadLastOps()[key(sid,targetWid)])||0;}
function isCamp(c){return !!c&&Number(c.city_type)===8&&Number(c.param)===250003;}
function at(w){const c=cities().get(Number(w));return isCamp(c)?c:null;}
/* 营垒 -> 集结目标城：按距离排序的候选表（静态），每次调用再按「当前归属」挑第一个可攻打的。
   原来只按距离取最近一座，营垒旁边那座城一旦被己方同盟打下来，集结目标就变成了自家城，
   setOrder 里 allowed() 直接回 city_friendly，界面上就是「集结失败」，且再也集不了。 */
function nearestTargets(camp){
 if(!links)links=new Map();
 const cw=Number(camp&&camp.wid)||0;
 if(links.has(cw))return links.get(cw);
 const p=(camp&&camp.pos)||[0,0];
 const targets=W().mapCities().filter(c=>Number(c.city_type)===8&&!isCamp(c)&&Number(c.param)<70000);
 targets.sort((a,b)=>((p[0]-a.pos[0])**2+(p[1]-a.pos[1])**2)-((p[0]-b.pos[0])**2+(p[1]-b.pos[1])**2));
 links.set(cw,targets);return targets;
}
function cityFor(camp,unionId,serverId=1){
 if(!camp)return null;
 const u=Number(unionId)||0, sid=Number(serverId)||1, t=now();
 for(const target of nearestTargets(camp)){
  const v=S().view(target,sid);
  if(u&&Number(v.unionId)===u)continue;          // 自家同盟的城不能当集结目标
  if(Number(v.unionId)===0&&Number(v.ownerUid)===0&&Number(v.protectEnd)>t)continue; // 中立城免战期也跳过
  if(Number(v.unionId)&&Number(v.protectEnd)>t)continue;
  return target;
 }
 return null;
}
function uid(c){return Number(U().unionOfChar(c)?.id)||0;}
function ownedFor(c,w){const camp=at(w), id=uid(c);return !!(camp&&id&&Number(S().view(camp,c.serverId).unionId)===id);}
function residents(camp,sid){
 const result=[];
 for(const c of W().listCharacters(sid)) for(const a of c.armies||[]){
  const inbound=(c.marches||[]).some(m=>Number(m.armyId)===Number(a.armyId)&&m.siegeCampTransfer&&Number(m.targetWid)===Number(camp.wid));
  const resident=Number(a.lastResideWid)===Number(camp.wid)&&Number(a.state)===0&&!(c.marches||[]).some(m=>Number(m.armyId)===Number(a.armyId));
  const away=Number(a.siegeCamp?.wid)===Number(camp.wid)&&Number(a.lastResideWid)===Number(camp.wid)&&Number(a.state)!==0;
  if(inbound||resident||away)result.push({char:c,army:a,inbound:inbound||away});
 }
 return result;
}
function enterCheck(c,a,camp){
 if(!ownedFor(c,camp.wid))return 'camp_not_owned';
 if(Number(a.armyGroupId)||Number(a.legionId))return 'camp_legion_forbidden';
 const rows=residents(camp,c.serverId);
 if(rows.filter(r=>Number(r.army.armyId)!==Number(a.armyId)).length>=LIMIT)return 'camp_full';
 if((c.heroes||[]).some(h=>Number(h.armyId)===Number(a.armyId)&&h.recruitment))return 'army_recruiting';
 return null;
}
function settle(c,a,w){
 Object.assign(a,{state:0,resideWid:w,lastResideWid:w,targetWid:0,stayWid:0,isStay:0,resideWhenFinish:0,beginTime:0,endTime:0});
 if(!a.siegeCamp||Number(a.siegeCamp.wid)!==Number(w))a.siegeCamp={wid:w,attackGuard:true,attackCity:true};
 a.siegeCamp.nextAttackTime=now();
}
function key(sid,w){return (Number(sid)||1)+':'+Number(w);}
function setOrder(c,w,on){
 const id=uid(c);
 if(!id||![1,2,3,5].includes(U().officialId(c)))return 'permission_denied';
 // 客户端地块面板的「开始/停止攻城」发的是营垒 wid；热更按钮发的是目标城 wid。
 // 两种都接受：营垒 wid 时自动找该营垒当前集结目标，旧的目标城 wid 参数继续兼容。
 const input=Number(w), camp=at(input);
 let target=null, camps=[];
 if(camp){
  if(!ownedFor(c,camp.wid))return 'camp_not_owned';
  target=cityFor(camp,id,c.serverId);
  if(!target)return 'bad_target';
  camps=[camp];
 }else{
  const candidate=cities().get(input);
  target=candidate&&Number(candidate.city_type)===8&&!isCamp(candidate)&&Number(candidate.param)<70000?candidate:null;
  if(!target)return 'bad_target';
  camps=S().owned(c.serverId).filter(s=>Number(s.unionId)===id).map(s=>at(s.wid)).filter(x=>x&&Number(cityFor(x,id,c.serverId)?.wid)===Number(target.wid));
  if(!camps.length)return 'camp_not_owned';
 }
 const k=key(c.serverId,target.wid), existing=load()[k];
 if(!on){
  if(existing&&Number(existing.unionId)!==id)return 'permission_denied';
  delete load()[k];save();markOperated(c.serverId,target.wid);return null;
 }
 const check=S().allowed(target,c.serverId,c.userid,id);if(!check.ok)return check.error;
 load()[k]={serverId:Number(c.serverId),unionId:id,targetWid:Number(target.wid),startedAt:now(),lastOperateAt:now()};save();
 markOperated(c.serverId,target.wid);
 for(const cmp of camps)for(const r of residents(cmp,c.serverId))if(!r.inbound&&uid(r.char)===id&&r.army.siegeCamp)r.army.siegeCamp.nextAttackTime=now();
 W().saveCharsSoon();return null;
}
function settings(c,w,armyId,guard,city){
 if(!ownedFor(c,w))return 'camp_not_owned';
 const row=residents(at(w),c.serverId).find(r=>Number(r.char.userid)===Number(c.userid)&&Number(r.army.armyId)===Number(armyId)&&!r.inbound);
 if(!row)return 'army_not_found';
 row.army.siegeCamp={wid:Number(w),attackGuard:!!guard,attackCity:!!city,nextAttackTime:now()};
 W().saveCharsSoon();return null;
}
function tick(){
 const out=[];let dirty=false;
 // 营垒易主后，驻留队伍返回主城。出征中的队伍在返程到达时处理。
 for(const c of W().listCharacters())for(const a of c.armies||[]){
  if(Number(a.state)!==0||!a.siegeCamp||!at(a.resideWid)||ownedFor(c,a.resideWid))continue;
  const r=W().callBackArmy(c.userid,c.serverId,a.armyId,{forced:true});
  if(r.ok&&r.march)out.push({char:c,army:a,march:r.march,from:Number(r.march.lastWid),to:Number(r.march.targetWid)});
 }

 for(const [k,o] of Object.entries(load())){
  const target=cities().get(Number(o.targetWid));
  const camps=S().owned(o.serverId).filter(s=>Number(s.unionId)===Number(o.unionId)).map(s=>at(s.wid)).filter(x=>x&&Number(cityFor(x,o.unionId,o.serverId)?.wid)===Number(o.targetWid));
  if(!target||!camps.length||!S().allowed(target,o.serverId,0,o.unionId).ok){delete load()[k];dirty=true;continue;}
  const defended=S().view(target,o.serverId).soldiersRemaining>0;
  for(const camp of camps)for(const r of residents(camp,o.serverId)){
   const c=r.char,a=r.army, opt=a.siegeCamp;
   if(r.inbound||uid(c)!==Number(o.unionId)||!opt||Number(opt.wid)!==Number(camp.wid)||
      !(defended?opt.attackGuard:opt.attackCity)||Number(opt.nextAttackTime)>now())continue;
   opt.nextAttackTime=now()+RETRY;
   const result=W().startMarch(c.userid,c.serverId,a.armyId,o.targetWid,{stayAfterBattle:false,backAfterBattle:false,marchAccel:false,siegeDelegated:true});
   if(result.ok){opt.nextAttackTime=now();out.push({char:c,army:a,march:result.march,from:camp.wid,to:o.targetWid});}
   W().saveCharsSoon();
  }
 }
 if(dirty)save();return out;
}
/* 地块详情 21 第 56 列 siege_camp_data：[集结队伍数, 状态(0普通/1攻城中), 上次操作时间]。
   客户端 LandOperationPanel 用它判断能否点「开始攻城」；缺失时默认为 [0,0,0]，
   即使营垒里已有驻军也会误报「没有队伍集结」。 */
function landInfo(w,serverId=1){
 const sid=Number(serverId)||1;
 const camp=at(w);if(!camp)return null;
 const s=S().view(camp,sid), unionId=Number(s.unionId)||0;
 const target=cityFor(camp,unionId,sid);
 const order=target&&load()[key(sid,target.wid)];
 const active=!!(order&&Number(order.unionId)===unionId&&Number(order.targetWid)===Number(target.wid));
 const count=residents(camp,sid).filter(r=>Number(r.army.lastResideWid)===Number(camp.wid)).length;
 const opAt=active?Number(order.lastOperateAt||order.startedAt)||0:0;
 const lastOp=Math.max(opAt,target?lastOperatedAt(sid,target.wid):0);
 return [count,active?1:0,lastOp];
}
function list(c,w){
 const camp=at(w);if(!camp||!ownedFor(c,w))return null;
 const s=S().view(camp,c.serverId);
 const rows=residents(camp,c.serverId).map(({char:d,army:a,inbound})=>{
  const h=(d.heroes||[]).find(x=>Number(x.id)===Number(a.base))||{};
  const hp=(d.heroes||[]).filter(x=>[a.front,a.middle,a.base].some(id=>Number(id)&&Number(id)===Number(x.id))).reduce((n,x)=>n+(Number(x.hp)||0),0);
  const opt=a.siegeCamp||{};
  const row=Array(46).fill(0);
  Object.assign(row,{0:Number(a.armyId),1:Number(a.armyGroupId)||0,2:Number(d.userid),3:String(d.name||d.userName||''),
   4:Number(h.heroId)||0,5:Number(h.level)||1,6:Number(h.hp)||0,7:hp,8:1,11:false,12:Number(a.endTime)||0,
   13:Number(h.advanceNum)||0,14:Number(h.awakeState)||0,15:W().heroSkillString(h),16:Number(h.heroType)||0,
   // 8.3.8 营垒列表使用扩展格式；29/30 是兵力恢复时间，35/38 是数组。
   26:1,27:0,28:0,29:0,30:0,31:0,32:null,33:0,34:0,35:[],
   36:Number(a.speed)||30000,37:0,38:[0,0,0,0],39:Number(opt.nextAttackTime)||0,
   40:0,41:[[0,0],[0,0],[0,0]],42:0,
   43:!!opt.attackGuard,44:!!opt.attackCity,45:Number(d.userid)===Number(c.userid)});
  return row;
 });
 const target=cityFor(camp,uid(c),c.serverId), order=target&&load()[key(c.serverId,target.wid)];
 return [Number(w),rows,Math.floor(s.durability),Number(camp.durability_max)||200,
  Number(target?.wid)||0,Number(order?.unionId)===uid(c),[1,2,3,5].includes(U().officialId(c))];
}
/* 离开营垒：立即回主城，不再生成返程行军让客户端在途中看不到队伍。 */
function leave(c,armyId){
 if(!c)return {ok:false,error:'character_not_found'};
 const army=(c.armies||[]).find(a=>Number(a.armyId)===Number(armyId));
 const w=Number(army?.resideWid)||0;
 if(!army||!ownedFor(c,w)||Number(army.state)!==0)return {ok:false,error:'not_in_camp'};
 delete army.siegeCamp;
 const changed=W().settleHome(c,army,c.cityWid);
 W().saveChars(c);
 return {ok:true,char:c,army,from:w,to:Number(c.cityWid),changed};
}
module.exports={FILE,isCamp,at,cityFor,ownedFor,residents,enterCheck,settle,setOrder,settings,tick,list,landInfo,leave};
