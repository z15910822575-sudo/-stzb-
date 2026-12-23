'use strict';
const fs=require('fs'),path=require('path');
// Native pack IDs and their configured display windows in seconds.
const PACKS={704:172800,791:86400,792:86400};
function createEntitlements({directory=path.join(__dirname,'..','data'),
  servers=require('./servers'),rollover=()=>require('./season-rollover').store(),
  mail=require('./mail'),now=()=>Math.floor(Date.now()/1000)}={}) {
  const file=path.join(directory,'season_settlements.json');
  let signature='',ledger={},indexes=new Map(),pendingFlush=false;
  function load(){
    let st;
    try{st=fs.statSync(file);}catch(e){if(e.code==='ENOENT')return {};throw e;}
    const sig=st.mtimeMs+':'+st.size;
    if(sig!==signature){ledger=JSON.parse(fs.readFileSync(file,'utf8'));signature=sig;indexes=new Map();}
    return ledger;
  }
  function find(char){
    const target=servers.get(Number(char?.serverId));
    if(!target||!Number(char?.createTime))return null;
    const uid=Number(char.userid);
    const qm=/^war-prep:(\d+:s2:\d+):(\d+)$/.exec(String(char.warPrepTransferKey||''));
    if(target.season==='prep' && qm && Number(qm[2])===uid &&
        char.warPrepTransferComplete===char.warPrepTransferKey) {
      const entry=load()[qm[1]], player=entry?.snapshot?.recipients?.find(p=>Number(p.uid)===uid);
      if(entry?.status==='completed' && entry.snapshot.scenario==='qunxiong_zhulu' && player?.eligible)
        return {key:qm[1],sourceId:Number(qm[1].split(':')[0]),uid,entry,player,target,scenario:true};
    }
    if(!require('./season-rules').rulesFor(target).carryoverTarget)return null;
    const m=/^prep:(\d+):s1:(\d+):(\d+):/.exec(String(char.prepTransferKey||''));
    let sourceId,openTime;
    if(m&&Number(m[3])===uid){sourceId=Number(m[1]);openTime=Number(m[2]);}
    else if(char.seasonCarryoverId){
      const r=rollover().findTarget(target.id,uid),s=r&&servers.get(r.sourceId);
      if(!r||r.status!=='claimed'||r.id!==char.seasonCarryoverId||!s)return null;
      sourceId=s.id;openTime=s.openTime;
    }else return null;
    const key=sourceId+':s1:'+openTime,entry=load()[key];
    if(!entry||entry.status!=='completed')return null;
    let index=indexes.get(key);
    if(!index){index=new Map(entry.snapshot.recipients.map(p=>[Number(p.uid),p]));indexes.set(key,index);}
    const player=index.get(uid);
    return player?.eligible?{key,sourceId,uid,entry,player,target}:null;
  }
  function windows(char){
    const e=find(char);
    if(!e)return {};
    if(e.scenario) {
      const start=Number(char.qunxiongRewardStart)||0;
      if(!start || now() < start)return {};
      return Object.fromEntries((e.player.packs||[]).filter(p=>PACKS[p.id] && now()<start+PACKS[p.id])
        .map(p=>[p.id,{start,end:start+PACKS[p.id],quota:p}]));
    }
    const start=Number(e.target.openTime),ids=[704];
    if(e.player.rank==='征服')ids.push(791);
    else if(e.player.rank==='割据')ids.push(792);
    if(!start||now()<start)return {};
    return Object.fromEntries(ids.filter(id=>now()<start+PACKS[id]).map(id=>[id,{start,end:start+PACKS[id]}]));
  }
  function deliver(char){
    const e=find(char);if(!e)return false;
    if(e.scenario)return false;
    if(pendingFlush){mail.flush();pendingFlush=false;}
    const sourceKey='season-settlement:'+e.key;
    const existing=mail.list(e.uid,e.target.id);
    if(existing.some(m=>m.sourceKey===sourceKey))return false;
    // Older versions may already have sent or copied this reward.
    if(e.entry.delivery!=='s2'){
      const old=mail.list(e.uid,e.sourceId).find(m=>m.sourceKey===sourceKey);
      if(old?.claimed)return false;
      if(old&&existing.some(m=>String(m.sourceKey||'').startsWith('merge:')&&
        String(m.sourceKey).endsWith(':'+e.sourceId+':'+old.id)))return false;
    }
    pendingFlush=true;
    mail.send(e.uid,e.target.id,{sourceKey,title:'赛季结算奖励',from:'系统',
      body:'S1 赛季结算完成。名望等级 '+e.player.renownLevel+'，同盟结算 '+e.player.rank+'。',
      reward:e.player.reward,deferSave:true});
    mail.flush();pendingFlush=false;return true;
  }
  return {find,windows,deliver};
}
let singleton;
module.exports={PACKS,createEntitlements,store:()=>singleton||(singleton=createEntitlements())};
