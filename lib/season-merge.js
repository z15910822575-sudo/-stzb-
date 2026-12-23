'use strict';
const fs=require('fs'),path=require('path'),crypto=require('crypto');
const fail=m=>{throw new Error(m);};
const ids=a=>Array.isArray(a)?[...new Set(a.map(Number))].filter(n=>Number.isSafeInteger(n)&&n>0):[];
const fileDefault=path.join(__dirname,'../data/season_merge_plans.json');

function createScheduler({file=fileDefault, servers=require('./servers'), world=require('./world'),
  prep=require('./season-preparation').createService(),
  settlement=require('./season-settlement').createService(),
  now=()=>Math.floor(Date.now()/1000), log=()=>{}}={}) {
  let cache;
  function read(){
    if(cache)return cache;
    try{cache=JSON.parse(fs.readFileSync(file,'utf8'));}catch(e){if(e.code!=='ENOENT')throw e;cache={plans:{}};}
    if(!cache || !cache.plans)fail('合服计划文件格式错误');
    return cache;
  }
  function save(){
    fs.mkdirSync(path.dirname(file),{recursive:true});
    const tmp=file+'.tmp',fd=fs.openSync(tmp,'w',0o600);
    try{fs.writeFileSync(fd,JSON.stringify(read(),null,2));fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
    fs.renameSync(tmp,file);
  }
  function getServer(id){return servers.get(id)||fail('区服不存在：'+id);}
  function status(id,value){const r=servers.update(id,{status:value});if(!r.ok)fail(r.error);}
  function checkConflicts(sources,targets){
    const seen=new Set(),dest=new Set();
    for(const id of targets)for(const c of world.listCharacters(id))
      if(Number(c.createTime)>0)dest.add(Number(c.userid));
    let count=0;
    for(const id of sources)for(const c of world.listCharacters(id))if(Number(c.createTime)>0){
      const uid=Number(c.userid);
      if(seen.has(uid)||dest.has(uid))count++;
      seen.add(uid);
    }
    if(count)fail('发现 '+count+' 个来源或目标同账号冲突，请选择空目标服或先处理冲突');
  }
  function validate(input){
    const sources=ids(input.sources),targets=ids(input.targets);
    const settleAt=Number(input.settleAt),mergeAt=Number(input.mergeAt),launchAt=Number(input.launchAt);
    const targetName=String(input.targetName||'').trim();
    if(!sources.length||sources.some(id=>targets.includes(id)))fail('请选择不同的来源和目标区服');
    if(!targets.length && targetName && (targetName.length<2||targetName.length>24))fail('S2 区服名称须为 2 至 24 个字');
    if(!targets.length && targetName && servers.list().some(s=>s.name===targetName))fail('S2 区服名称已存在');
    if(![settleAt,mergeAt,launchAt].every(Number.isSafeInteger)||!(settleAt<mergeAt&&mergeAt<launchAt))
      fail('时间须按结算、合服、开服依次递增');
    if(mergeAt<=now())fail('合服时间必须在未来');
    for(const id of sources)if((getServer(id).season||'s1')!=='s1')fail('目前仅支持 S1 来源');
    for(const id of targets){const s=getServer(id);if(s.season!=='s2'||s.status!=='maintenance')fail('S2 目标服须处于维护状态');}
    checkConflicts(sources,targets);
    const prepPlayers=prep.list().players;
    if(prepPlayers.some(p=>sources.includes(p.sourceId)))fail('来源服已有备战档案，请先处理已有备战操作');
    const rollover=require('./season-rollover').store();
    for(const id of sources)for(const c of world.listCharacters(id))
      if(Number(c.createTime)>0 && rollover.locked(id,c.userid))fail('来源服已有转季记录');
    return {sources,targets,...(!targets.length?{autoTarget:true,targetName}:{}),settleAt,mergeAt,launchAt};
  }
  function create(input){
    const v=validate(input),d=read();
    for(const p of Object.values(d.plans))if(!['cancelled','completed'].includes(p.state) &&
      [...p.sources,...p.targets].some(id=>[...v.sources,...v.targets].includes(id)))fail('区服已被其他合服计划使用');
    const id=crypto.randomUUID();
    d.plans[id]={id,name:String(input.name||'S1 合服进入 S2').slice(0,60),...v,
      state:'scheduled',createdAt:now(),progress:{},error:''};
    save();return {id};
  }
  function sourceLocked(sid){
    const closing=new Set(['merging','waitingLaunch','launching','completed']);
    return Object.values(read().plans).some(p=>p.sources.includes(Number(sid)) &&
      closing.has(p.state==='blocked'?p.resumeState:p.state));
  }
  function targetLocked(sid){
    return Object.values(read().plans).some(p=>p.targets.includes(Number(sid)) &&
      !['cancelled','completed'].includes(p.state));
  }
  function settle(p){
    // Settlement freezes results while the source remains playable.
    for(const id of p.sources)if((getServer(id).season||'s1')!=='s1')fail('来源区服赛季已改变');
    for(const id of p.targets){const s=getServer(id);if(s.season!=='s2'||s.status!=='maintenance')fail('目标 S2 区服须保持维护状态');}
    for(const id of p.sources){
      const s=getServer(id),preview=settlement.preview(s);
      if(preview.status!=='completed')settlement.finalize(s,preview.token,id);
      p.progress['settled:'+id]=true;save();
    }
  }
  function provision(p){
    if(!p.autoTarget || p.targets.length)return;
    const marker='合服计划 '+p.id;
    let target=servers.list().find(s=>s.note===marker);
    if(!target){
      let name=p.targetName;
      if(!name){
        const base=('S2 '+getServer(p.sources[0]).name.replace(/^\d+服\s*/, '')).slice(0,24);
        name=base;
        for(let n=2;servers.list().some(s=>s.name===name);n++){
          const suffix=' '+n;name=base.slice(0,24-suffix.length)+suffix;
        }
      }
      const r=servers.create({name,season:'s2',status:'maintenance',openTime:p.launchAt,note:marker});
      if(!r.ok)fail(r.error);
      target=r.server;
    }
    p.targets=[target.id];p.targetName=target.name;save();
  }
  function merge(p){
    // Lock existing sessions at merge time, then capture the latest role data.
    for(const id of p.sources){
      if((getServer(id).season||'s1')!=='s1')fail('来源区服赛季已改变');
      status(id,'maintenance');
    }
    provision(p);
    checkConflictsForMerge(p);
    for(const id of p.targets){
      const target=getServer(id);
      if(target.season!=='s2'||target.status!=='maintenance')fail('目标 S2 区服须保持维护状态');
    }
    for(const id of p.sources)if(!p.progress['staged:'+id]){
      prep.stage(id,{refreshReady:true});
      p.progress['staged:'+id]=true;save();
    }
    let batch=prep.list().batches.find(b=>b.name==='合服'+p.id);
    if(!batch){
      const created=prep.createBatch({name:'合服'+p.id,season:'s2',targets:p.targets,deadline:Math.max(now()+86400,p.launchAt+86400)});
      batch={id:created.id,state:'open'};
    }
    p.batchId=batch.id;save();
    if(batch.state==='open'){
      const players=prep.list().players.filter(x=>p.sources.includes(x.sourceId) && x.season==='s1');
      const leaders=new Set(players.map(x=>x.team+':'+x.uid));
      for(const x of players)if(x.team&&!leaders.has(x.team+':'+x.leaderUid))
        fail('同盟盟主档案缺失');
      prep.enrollAll(batch.id,players.map(x=>x.key));
      prep.lock(batch.id);
    }
    prep.release(batch.id);
    // S1 settlement rewards are delivered when the transferred S2 role logs in.
  }
  function checkConflictsForMerge(p){
    // Resuming after a partial transfer may find our own destination roles.
    const own=new Map(prep.list().players.filter(x=>p.batchId&&x.batchId===p.batchId&&x.targetId)
      .map(x=>[x.targetId+':'+x.uid,'prep:'+x.key+':'+p.batchId]));
    const seen=new Set();
    for(const id of p.sources)for(const c of world.listCharacters(id))if(Number(c.createTime)>0){
      if(seen.has(Number(c.userid)))fail('多个来源服存在同账号');seen.add(Number(c.userid));
      for(const tid of p.targets){
        const target=world.getCharacter(c.userid,tid);
        if(target && Number(target.createTime)>0 && own.get(tid+':'+c.userid)!==target.prepTransferKey)
          fail('目标已有同账号角色，请处理冲突');
      }
    }
  }
  function tick(){
    for(const p of Object.values(read().plans)){
      if(['cancelled','completed','blocked'].includes(p.state))continue;
      try{
        if(p.state==='scheduled'&&now()>=p.settleAt){p.state='settling';save();}
        if(p.state==='settling'){settle(p);p.state='waitingMerge';save();log('结算完成 '+p.name);}
        if(p.state==='waitingMerge'&&now()>=p.mergeAt){p.state='merging';save();}
        if(p.state==='merging'){merge(p);p.state='waitingLaunch';save();log('合服完成 '+p.name);}
        if(p.state==='waitingLaunch'&&now()>=p.launchAt){
          p.state='launching';save();
        }
        if(p.state==='launching'){
          for(const id of p.targets){
            const target=getServer(id);
            if(target.season!=='s2'||(target.status!=='maintenance' && !(target.status==='smooth' && Number(target.openTime)===p.launchAt)))fail('目标 S2 区服状态已改变');
          }
          for(const id of p.targets){
            const r=servers.update(id,{status:'smooth',openTime:p.launchAt});if(!r.ok)fail(r.error);
          }
          p.state='completed';p.completedAt=now();save();log('S2 已开放 '+p.name);
        }
      }catch(e){
        p.resumeState=p.state;p.state='blocked';p.error=e.message;save();log('合服计划暂停 '+p.name+' '+e.message);
      }
    }
  }
  function manage(id,action){
    const p=read().plans[id];if(!p)fail('计划不存在');
    if(action==='cancel'&&p.state==='scheduled'){p.state='cancelled';}
    else if(action==='retry'&&p.state==='blocked'){p.state=p.resumeState;p.error='';}
    else fail('当前状态不可执行此操作');
    save();return {state:p.state};
  }
  return {create,validate,tick,manage,sourceLocked,targetLocked,list:()=>Object.values(read().plans)};
}
let singleton;
const get=()=>singleton||(singleton=createScheduler({log:m=>require('./logger').system(m,{level:'info'})}));
module.exports={createScheduler,get,sourceLocked:sid=>get().sourceLocked(sid),targetLocked:sid=>get().targetLocked(sid)};

function addRoutes(r,authorized){
  const svc=get(),page=path.join(__dirname,'../public/season-merge.html');
  r.get('/season-merge',ctx=>{if(!authorized(ctx))return;
    ctx.res.setHeader('Cache-Control','no-store');ctx.html(fs.readFileSync(page,'utf8'));});
  r.get('/api/season-merge',ctx=>{if(!authorized(ctx))return;
    try{ctx.json({ok:true,plans:svc.list()});}catch(e){ctx.json({ok:false,error:e.message},400);}});
  for(const action of ['validate','create','cancel','retry'])r.post('/api/season-merge/'+action,ctx=>{
    if(!authorized(ctx,true))return;
    try{const b=ctx.body||{};const result=['cancel','retry'].includes(action)?svc.manage(b.id,action):svc[action](b);
      ctx.json({ok:true,...result});}catch(e){ctx.json({ok:false,error:e.message},400);}
  });
}
module.exports.addRoutes=addRoutes;
