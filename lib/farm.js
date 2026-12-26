'use strict';
// 政令、家臣屯田、部队屯田和练兵。时间均为 Unix 秒。
const W = () => require('./world');
const nowSec = () => Math.floor(Date.now() / 1000);
const FARM_MAX = 30, FARM_INTERVAL = 3600, TRAIN_SECONDS = 1500;
const SERVANT_FARM_SECONDS = 600, TRAIN_ACCELERATE = 300, ARMY_FARM_ACCELERATE = 300;
const SERVANT_FARM_ACCELERATE = 75, BUY_DECREE_COST_HUFU = 60, BUY_DECREE_NUM = 3, BUY_DECREE_DAILY_MAX = 3;
const SERVANT_IDS = [49318, 49319, 49320, 49361, 51180, 57777, 63951, 69948];
const EXP = [20, 150, 1200, 5000, 15000, 40000, 60000, 80000, 90000];
const LEVEL_RATIO = [300, 270, 225, 180, 150, 220, 250, 300, 350];
const keys = ['wood', 'stone', 'iron', 'food'];
function nextMidnight(t) { return (Math.floor((t + 28800) / 86400) + 1) * 86400 - 28800; }
function ensureFarm(c, now = nowSec()) {
  if (!c.farm || typeof c.farm !== 'object') c.farm = { cur: 20, max: FARM_MAX, cityAdd: 0, time: now, last: 20, interval: FARM_INTERVAL };
  const f = c.farm;
  // 每座已建成的分城或戍城增加 5 点上限，升级期间保留已生效的容量。
  const seen = new Set();
  let add = 0;
  for (const city of c.subcities || []) {
    const wid = Number(city.wid);
    if (!wid || wid === Number(c.cityWid) || seen.has(wid)) continue;
    seen.add(wid);
    const hall = (c.builds || []).find(b => Number(b.cityWid) === wid &&
      Number(b.buildId) === (city.garrisonConfigId ? 100 : 12));
    if (!hall || Number(hall.state ? hall.previousLevel : hall.level) > 0) add += 5;
  }
  const max = FARM_MAX + add;
  const wasFull = Number(f.max) > 0 && Number(f.cur) >= Number(f.max);
  f.cur = Math.max(0, Math.min(max, Math.trunc(Number(f.cur) || 0)));
  f.time = wasFull && max > Number(f.max) ? now : (Number(f.time) > 0 ? Number(f.time) : now);
  const effects=require('./policy-effects'), current=effects.decreeRecovery(c,now);
  const interval=ratio=>Math.max(1,Math.round(FARM_INTERVAL/Math.max(.01,1+ratio)));
  const oldInterval=Math.max(1,Number(f.interval)||FARM_INTERVAL);
  const nextInterval=interval(current.ratio);
  f.cityAdd = add; f.max = max; f.userid = Number(c.userid);
  if (f.cur < max) {
    let progress=0, cursor=Math.min(now,f.time);
    // A timed policy may expire between the last settlement and this one.
    const end=current.expires || effects.decreeRecovery(c,cursor).expires;
    if (end && end>cursor && end<now && oldInterval!==nextInterval) {
      progress=(end-cursor)/oldInterval;
      progress+=(now-end)/nextInterval;
    } else progress=(now-cursor)/oldInterval;
    const gained=Math.floor(progress);
    f.cur=Math.min(max,f.cur+gained);
    f.time=f.cur===max ? now : now-(progress-gained)*nextInterval;
  } else f.time=now;
  f.interval=nextInterval;
  f.last = f.cur;
  return f;
}
function spendDecree(c, n, now = nowSec()) {
  const f = ensureFarm(c, now), cost = Math.max(0, Math.trunc(Number(n) || 0));
  if (f.cur < cost) return false;
  if (f.cur === f.max) f.time = now;
  f.cur -= cost; f.last = f.cur;
  if (cost > 0) {
    const bonus = require('./policy-effects').decreeCoinBonus(c);
    if (bonus > 0) {
      const res = W().ensureRes(c);
      res.coin = Math.min(Number(res.coinMax) || Number.MAX_SAFE_INTEGER, (Number(res.coin) || 0) + bonus);
    }
  }
  return true;
}
function grantDecree(c, n, now = nowSec()) {
  const f = ensureFarm(c, now); f.cur = Math.min(f.max, f.cur + Math.max(0, Math.trunc(Number(n) || 0))); f.last = f.cur; return f.cur;
}
function farmRow(c) {
  const f = ensureFarm(c); return [Number(c.userid), f.cur, f.cityAdd, f.max, f.time, f.last, f.interval];
}
function ensureConsume(c, now = nowSec()) {
  if (!c.consume || typeof c.consume !== 'object') c.consume = { used: 0, refreshTime: nextMidnight(now) };
  const x = c.consume;
  if (!Number(x.refreshTime) || Number(x.refreshTime) <= now) { x.used = 0; x.refreshTime = nextMidnight(now); }
  x.used = Math.max(0, Math.trunc(Number(x.used) || 0)); return x;
}
function consumeRow(c) { const x = ensureConsume(c); return [Number(c.userid), x.used, x.refreshTime]; }
function ensureServants(c) {
  if (!Array.isArray(c.servants) || !c.servants.length) c.servants = SERVANT_IDS.map(id => ({
    id, userid: Number(c.userid), wid: 0, state: 0, param: 0, source: 3, sourceWid: 0,
    beginTime: 0, endTime: 0, lastDuctFarmDecree: 0, lastDuctFarmDecreeTime: 0,
    farmingCompleted: 0, farmingCount: 0, firstFarmPerDay: 0, notAvailable: 0
  }));
  return c.servants;
}
function servantRow(s,c) {
  return [s.id, c.userid, s.wid, s.state, s.param, s.source || 3, s.sourceWid, s.beginTime, s.endTime,
    s.lastDuctFarmDecree, s.lastDuctFarmDecreeTime, s.farmingCompleted, s.farmingCount, s.firstFarmPerDay, s.notAvailable].map(x => Number(x) || 0);
}
function servantRows(c) { return ensureServants(c).map(s => servantRow(s,c)); }
function owned(c,wid) {
  const l = W().getLand(wid,c.serverId);
  return !!l && Number(l.owner) === Number(c.userid) && (!l.serverId || Number(l.serverId) === Number(c.serverId)) && !W().landInfo(wid).city;
}
// 原生公式以目标及周围八格的配置产量、地块等级系数和 12 小时计算。
// 仅计入本角色拥有的资源地，结算时再次检查归属。
function landReward(wid, level, c) {
  const w = W(), fs = require('fs'), path = require('path');
  if (!landReward.cfg) landReward.cfg = JSON.parse(fs.readFileSync(path.join(__dirname,'../data/land_production.json'),'utf8'));
  const xy = [Math.floor(wid / 10000), wid % 10000], delta = Object.fromEntries(keys.map(k => [k,0]));
  for (let dx=-1; dx<=1; dx++) for (let dy=-1; dy<=1; dy++) {
    const id=(xy[0]+dx)*10000+xy[1]+dy;
    if (c && !owned(c,id)) continue;
    const l=w.getLand(id,c?.serverId); if (!l) continue;
    const lv=Math.max(1, Math.min(9, Number(l.level) || Number(w.landLevel(id,c?.serverId)) || 1));
    const out=landReward.cfg.outputs[String(w.landConfigId(id,lv))] || {};
    const ratio=12 * (dx===0 && dy===0 ? 1 : 0.15) * (LEVEL_RATIO[lv-1] || 0) / 100;
    for (const k of keys) delta[k] += (Number(out[k]) || 0) * ratio;
  }
  for (const k of keys) delta[k]=Math.floor(delta[k]);
  const lv = Number(level) || Number(w.landLevel(wid, c?.serverId)) || 1;
  if (!c) return { delta, level: lv };
  const pe = require('./policy-effects');
  const boosted = pe.firstFarmResReward(c, wid, require('./qunxiong-zhulu').farmReward(c, pe.farmReward(c, wid, delta)), Math.floor(Date.now() / 1000));
  return { delta: boosted, level: lv };
}
function addReward(c, reward, time = nowSec()) {
  const w=W(); w.tickRes(c); const res=w.ensureRes(c);
  for (const k of keys) res[k]=Math.min(Number(res[k+'Max']) || Number.MAX_SAFE_INTEGER, (Number(res[k]) || 0) + (reward.delta[k] || 0));
  const coin=require('./policy-effects').firstFarmCoinBonus(c,time);
  if (coin>0) {
    res.coin=Math.min(Number(res.coinMax)||Number.MAX_SAFE_INTEGER,(Number(res.coin)||0)+coin);
    c.lastFarmCoinBonusDay=Math.floor((time+28800)/86400);
  }
}
function buyDecree(userid,serverId) {
  const w=W(), c=w.getCharacter(userid,serverId); if (!c) return {ok:false,error:'character_not_found'};
  const f=ensureFarm(c), x=ensureConsume(c), res=w.ensureRes(c);
  if (x.used>=BUY_DECREE_DAILY_MAX) return {ok:false,error:'daily_limit',char:c};
  if (f.max-f.cur<BUY_DECREE_NUM) return {ok:false,error:'decree_capacity',char:c};
  if (Number(res.hufu)<BUY_DECREE_COST_HUFU) return {ok:false,error:'hufu_not_enough',char:c};
  res.hufu-=BUY_DECREE_COST_HUFU; grantDecree(c,BUY_DECREE_NUM); x.used++; w.saveChars(c);
  return {ok:true,char:c,decree:f.cur,hufu:res.hufu};
}
function startServantFarm(userid,serverId,wid,times) {
  const w=W(), c=w.getCharacter(userid,serverId); if (!c) return {ok:false,error:'character_not_found'};
  wid=Number(wid)||0; const count=Math.trunc(Number(times)||1);
  if (count<1 || count>5) return {ok:false,error:'bad_count',char:c};
  if (!owned(c,wid)) return {ok:false,error:'land_not_owned',char:c};
  const ss=ensureServants(c);
  if (ss.some(s=>Number(s.state)===8 && Number(s.wid)===wid)) return {ok:false,error:'land_farming',char:c};
  const s=ss.find(x=>!Number(x.state) && !Number(x.notAvailable));
  if (!s) return {ok:false,error:'servant_busy',char:c};
  const now=nowSec(), cost=Math.max(0,decreeCost(wid,'farming')-require('./policy-effects').firstServantFarmDiscount(c,now));
  if (!spendDecree(c,cost,now)) return {ok:false,error:'decree_not_enough',char:c};
  Object.assign(s,{wid,state:8,param:0,source:3,sourceWid:0,beginTime:now,endTime:now+SERVANT_FARM_SECONDS,
    lastDuctFarmDecree:cost,lastDuctFarmDecreeTime:now,farmingCompleted:0,farmingCount:count,firstFarmPerDay:(!c.lastFarmDayTime || nextMidnight(Number(c.lastFarmDayTime))<=now)?1:0});
  c.lastFarmTime=now; c.lastServantFarmDispatchTime=now; w.saveChars(c); return {ok:true,char:c,servant:s};
}
function accelerateServantFarm(userid,serverId,id) {
  const w=W(),c=w.getCharacter(userid,serverId); if (!c) return {ok:false,error:'character_not_found'};
  const s=ensureServants(c).find(x=>Number(x.id)===Number(id));
  if (!s || Number(s.state)!==8) return {ok:false,error:'not_farming',char:c};
  s.endTime=Math.max(nowSec(),Number(s.endTime)-SERVANT_FARM_ACCELERATE); w.saveChars(c); return {ok:true,char:c,servant:s};
}
function decreeCost(wid,kind) { return W().landInfo(wid).terrain==='军屯营地' ? 4 : 3; }
function settleServantFarms() {
  const w=W(), now=nowSec(), out=[];
  for (const c of Object.values(w.allChars()||{})) for (const s of c.servants||[]) {
    if (Number(s.state)!==8 || Number(s.endTime)>now) continue;
    let reward=null;
    while (Number(s.state)===8 && Number(s.endTime)<=now) {
      const end=Number(s.endTime), wid=Number(s.wid);
      if (owned(c,wid)) { reward=landReward(wid,0,c); addReward(c,reward,end); c.farmCount=(Number(c.farmCount)||0)+1; c.lastFarmTime=end; c.lastFarmDayTime=end; }
      s.farmingCompleted=(Number(s.farmingCompleted)||0)+1;
      if (s.farmingCompleted>=s.farmingCount || !owned(c,wid) || !spendDecree(c,decreeCost(wid,'farming'),end)) {
        Object.assign(s,{wid:0,state:0,param:0,sourceWid:0,beginTime:0,endTime:0,farmingCompleted:0,farmingCount:0});
        break;
      }
      s.beginTime=end; s.endTime=end+SERVANT_FARM_SECONDS;
    }
    out.push({char:c,servant:s,reward});
  }
  if (out.length) w.saveCharsSoon(1000); return out;
}
function heroes(c,a) { return ['base','middle','front'].map(k=>(c.heroes||[]).find(h=>Number(h.id)===Number(a[k]) && Number(a[k])>0)).filter(Boolean); }
// Native request is [wid, armyId, count, 0, 0]; keep legacy [wid, armyId, portWid, count, speedUp] fallback.
function parseArmyActionArgs(c,p) {
  const a=Array.isArray(p)?p:[];
  const c2=Math.trunc(Number(a[2])||0), c3=Math.trunc(Number(a[3])||0);
  const count=c2>=1&&c2<=5?c2:(c3>=1&&c3<=5?c3:1);
  return {wid:Number(a[0])||0,armyId:Number(a[1])||0,count,speedUp:Number(a[4])||0};
}
function duration(kind,hs,c,army) {
  if (kind==='training') {
    const mod=c&&hs.length?require('./policy-effects').trainingEffect(c,army,hs[0]).time:0;
    return Math.max(1,Math.ceil(TRAIN_SECONDS+mod));
  }
  const hp=hs.reduce((n,h)=>n+(Number(h.hp)||0),0);
  return Math.max(60,Math.floor(600-Math.max(hp-300,0)/100*20));
}
function beginAction(c,a,act,now) {
  const w=W(), hs=heroes(c,a);
  if (!owned(c,act.wid)) return false;
  act.beginTime=now; act.endTime=now+duration(act.kind,hs,c,a);
  a.state=act.kind==='training'?9:8; a.resideWid=act.wid; a.targetWid=act.wid;
  a.lastResideWid=act.origin; a.beginTime=now; a.endTime=act.endTime;
  a.stayWid=0; a.isStay=0; a.resideWhenFinish=0; a.behavior=act.kind==='training'?4:2;
  a.trainingCount=act.count; a.trainingCompleted=act.completed;
  a.lastDuctTrainingDecree=act.firstCost; a.firstTrainingPerDay=act.first?1:0;
  a.armyEvent='['+act.wid+','+(act.kind==='training'?-831:-800)+',"1",0,0]';
  a.farmAction=act; return true;
}
function startArmyAction(userid,serverId,p,kind) {
  const w=W(), c=w.getCharacter(userid,serverId); if (!c) return {ok:false,error:'character_not_found'};
  const {wid,armyId,count}=parseArmyActionArgs(c,p), a=(c.armies||[]).find(x=>Number(x.armyId)===armyId);
  if (!a) return {ok:false,error:'army_not_found',char:c};
  if (count<1 || count>5) return {ok:false,error:'bad_count',char:c};
  if (![0,5].includes(Number(a.state)) || a.farmAction || (c.marches||[]).some(m=>Number(m.armyId)===armyId)) return {ok:false,error:'army_busy',char:c};
  if (!owned(c,wid)) return {ok:false,error:'land_not_owned',char:c};
  const unlock=w.armyUnlockError(c,armyId);
  if (unlock) return {ok:false,error:unlock,char:c};
  const hs=heroes(c,a);
  const commandError=w.armyCommandCheck(c,hs.map(h=>Number(h.id)));
  if (commandError) return {ok:false,error:commandError,char:c};
  if (!Number(a.base) || !hs.length || hs.some(h=>h.recruitment)) return {ok:false,error:'army_empty_or_recruiting',char:c};
  const regularCost=decreeCost(wid,kind), now=nowSec();
  const firstTraining=kind==='training' && require('./policy-effects').firstTrainingFree(c,now);
  // 王元姬 2100630：每日首次屯田（家臣/部队都算）政令-2，与家臣屯田共用同一份每日额度。
  const farmDiscount=kind==='farming'?require('./policy-effects').firstServantFarmDiscount(c,now):0;
  const firstCost=firstTraining?0:Math.max(0,regularCost-farmDiscount), f=ensureFarm(c,now);
  if (f.cur<firstCost) return {ok:false,error:'decree_not_enough',char:c};
  const origin=Number(a.resideWid)||Number(c.cityWid);
  const act={kind,wid,origin,originArmy:{state:Number(a.state),lastResideWid:a.lastResideWid},count,completed:0,cost:regularCost,firstCost,
    first:!c.lastTrainingDayTime || nextMidnight(Number(c.lastTrainingDayTime))<=now};
  let march=null;
  if (origin!==wid) {
    const r=w.startMarch(userid,serverId,armyId,wid,{policyAction:kind==='training'?'training':''}); if (!r.ok) return {...r,char:c};
    march=r.march; march.farmAction=act;
    a.behavior=kind==='training'?4:2;
    a.armyEvent='['+wid+','+(kind==='training'?-831:-800)+',"1",0,0]';
  } else {
    const e=require('./hero-energy').spend(hs,c,{army:a,action:kind==='training'?'training':''}); if (!e.ok) return {...e,char:c};
    beginAction(c,a,act,now);
  }
  spendDecree(c,firstCost,now);
  a.trainingCount=count; a.trainingCompleted=0; a.lastDuctTrainingDecree=firstCost;
  if (kind==='training') {
    c.trainingFormation=[Number(a.front)||0,Number(a.middle)||0,Number(a.base)||0];
    c.lastTrainingDayTime=now;
  } else if (farmDiscount>0) {
    c.lastServantFarmDispatchTime=now;
  }
  w.saveChars(c); return {ok:true,char:c,army:a,march,heroes:hs,kind,wid};
}
function startArmyTraining(u,s,p) { return startArmyAction(u,s,p,'training'); }
function startArmyFarm(u,s,p) { return startArmyAction(u,s,p,'farming'); }
function onArrival(c,a,m) {
  const w=W(), act=m.farmAction, wid=Number(m.targetWid);
  if (!a || !act) return {ok:false,error:'army_not_found'};
  if (!beginAction(c,a,act,nowSec())) {
    const back=a ? w.beginOriginReturn(c,a,m,wid) : null;
    return {ok:true,skipped:true,reason:'land_not_owned',level:w.landLevel(wid,c?.serverId),returnMarch:back};
  }
  return {ok:true,skipped:true,activity:true,outside:true,level:w.landLevel(wid,c?.serverId)};
}
function accelerateArmyAction(userid,serverId,id,kind) {
  const w=W(), c=w.getCharacter(userid,serverId); if (!c) return {ok:false,error:'character_not_found'};
  const a=(c.armies||[]).find(x=>Number(x.armyId)===Number(id));
  if (!a || !a.farmAction || a.farmAction.kind!==kind) return {ok:false,error:'no_action',char:c};
  a.farmAction.endTime=Math.max(nowSec(),Number(a.farmAction.endTime)-(kind==='training'?TRAIN_ACCELERATE:ARMY_FARM_ACCELERATE));
  a.endTime=a.farmAction.endTime; w.saveChars(c); return {ok:true,char:c,army:a};
}
function settleArmyActions() {
  const w=W(), now=nowSec(), out=[];
  for (const c of Object.values(w.allChars()||{})) for (const a of c.armies||[]) {
    const act=a.farmAction; if (!act || Number(act.endTime)>now) continue;
    const changedHeroes=[]; let reward=null, back=null, finished=false;
    while (Number(act.endTime)<=now) {
      const end=Number(act.endTime);
      if (!owned(c,act.wid)) { finished=true; break; }
      if (act.kind==='training') {
        const hs=heroes(c,a), lv=Math.max(1,Math.min(9,Number(w.landLevel(act.wid,c.serverId))||1));
        const each=Math.floor(EXP[lv-1]/Math.max(1,hs.length));
        for (const h of hs) { const mod=require('./policy-effects').trainingEffect(c,a,h); w.grantHeroExp(h,Math.max(0,Math.floor((each+mod.flat)*(1+mod.ratio+require('./qunxiong-zhulu').trainingRatio(c)))),c); if (!changedHeroes.includes(h)) changedHeroes.push(h); }
        c.lastTrainingDayTime=end;
        const chance=require('./policy-effects').trainingReserveChance(c);
        if (chance>0 && Math.random()<Math.min(1,chance)) {
          const stock=require('./recruitment').reserve(c);
          stock.count=Math.min(stock.max,stock.count+500);
        }
      } else {
        reward=landReward(act.wid,0,c); addReward(c,reward,end); c.farmCount=(Number(c.farmCount)||0)+1; c.lastFarmTime=end;
      }
      act.completed++;
      if (act.completed>=act.count || !spendDecree(c,act.cost,end)) { finished=true; break; }
      act.beginTime=end; act.endTime=end+duration(act.kind,heroes(c,a),c,a);
      a.beginTime=act.beginTime; a.endTime=act.endTime; a.trainingCompleted=act.completed;
    }
    if (finished) {
      delete a.farmAction; a.trainingCount=0; a.trainingCompleted=0; a.behavior=0; a.armyEvent='';
      const origin=Number(act.origin)||Number(c.cityWid);
      if (origin!==Number(act.wid)) back=w.beginOriginReturn(c,a,{id:0,originWid:origin,originArmy:act.originArmy},Number(act.wid));
      else { a.state=origin===Number(c.cityWid)?0:5; a.resideWid=origin; a.targetWid=a.state===5?origin:0;
        a.stayWid=a.state===5?origin:0; a.beginTime=0; a.endTime=0; }
    }
    out.push({char:c,army:a,kind:act.kind,finished,changedHeroes,reward,returnMarch:back});
  }
  if (out.length) w.saveCharsSoon(1000); return out;
}
module.exports={ensureFarm,spendDecree,grantDecree,farmRow,ensureConsume,consumeRow,ensureServants,servantRow,servantRows,
  landReward,buyDecree,startServantFarm,accelerateServantFarm,settleServantFarms,parseArmyActionArgs,
  startArmyTraining,startArmyFarm,accelerateArmyAction,settleArmyActions,onArrival};
