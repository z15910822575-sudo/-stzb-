'use strict';

const fs=require('fs');
const path=require('path');
const ROW_ID=2147000002;

function createService({directory=path.join(__dirname,'../data'),servers=require('./servers'),
  settlement=require('./season-settlement').createService({directory,servers}),
  preparation=require('./season-preparation').createService()}={}) {
  function mergePlan(sourceId) {
    try {
      const data=JSON.parse(fs.readFileSync(path.join(directory,'season_merge_plans.json'),'utf8'));
      return Object.values(data?.plans||{}).filter(plan=>plan.state!=='cancelled'&&
        Array.isArray(plan.sources)&&plan.sources.map(Number).includes(Number(sourceId)))
        .sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0))[0]||null;
    } catch(e) { if(e.code==='ENOENT')return null; throw e; }
  }
  function lookup(uid,serverId,char) {
    const accountId=Number(uid), sid=Number(serverId), server=servers.get(sid);
    if(!server||!Number.isSafeInteger(accountId)||accountId<=0)return null;
    const rows=settlement.playerResults(accountId);
    let result=rows.find(row=>row.sourceId===sid&&row.season===(server.season||'s1')&&
      row.openTime===Number(server.openTime));
    if(!result&&char?.warPrepTransferKey) {
      const m=/^war-prep:(\d+:s2:\d+):(\d+)$/.exec(String(char.warPrepTransferKey));
      if(m && Number(m[2])===accountId) result=rows.find(row=>row.key===m[1]);
    }
    if(!result&&char) {
      const m=/^prep:(\d+):([^:]+):(\d+):(\d+):/.exec(String(char.prepTransferKey||''));
      if(m&&Number(m[4])===accountId) {
        const key=`${Number(m[1])}:${m[2]}:${Number(m[3])}`;
        result=rows.find(row=>row.key===key);
      }
      if(!result) {
        try {
          const carried=require('./season-entitlements').store().find(char);
          if(carried)result=rows.find(row=>row.key===carried.key);
        } catch(_) {}
      }
    }
    if(!result)return null;

    const cycleKey=`${result.key}:${accountId}`;
    const prepData=preparation.list();
    const player=prepData.players.find(row=>row.key===cycleKey&&Number(row.uid)===accountId);
    const batches=new Map(prepData.batches.map(row=>[row.id,row]));
    const batch=player?.batchId?batches.get(player.batchId):null;
    const plan=mergePlan(result.sourceId);
    let targetStatus='pending', targets=[];
    const warTarget=result.season==='s2' ? require('./war-preparation').get().destination(result.key,accountId) : null;
    if(warTarget) {
      targets=[{id:warTarget.id,name:warTarget.name,status:warTarget.status||''}];targetStatus='assigned';
    } else if(Number(player?.targetId)>0) {
      const target=servers.get(Number(player.targetId));
      targets=[{id:Number(player.targetId),name:target?.name||`${player.targetId}服`,status:target?.status||''}];
      targetStatus='assigned';
    } else if(result.sourceId!==sid) {
      targets=[{id:sid,name:server.name,status:server.status||''}];
      targetStatus='assigned';
    } else {
      const plannedIds=batch?.targets||plan?.targets||[];
      targets=plannedIds.map(id=>{const target=servers.get(Number(id));return {id:Number(id),name:target?.name||`${id}服`,status:target?.status||''};});
      if(!targets.length&&plan?.targetName)targets=[{id:0,name:String(plan.targetName),status:'maintenance'}];
      if(targets.length)targetStatus='planned';
    }
    return {...result,target:{status:targetStatus,servers:targets}};
  }
  function rowFor(server,uid,char) {
    const view=lookup(uid,server?.id,char);
    return view?[ROW_ID,1,JSON.stringify(view)]:null;
  }
  return {lookup,rowFor};
}

let singleton;
module.exports={ROW_ID,createService,store:()=>singleton||(singleton=createService()),
  rowFor:(server,uid,char)=> (singleton||(singleton=createService())).rowFor(server,uid,char)};
