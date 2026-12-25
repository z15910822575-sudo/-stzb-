'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const clone = x => JSON.parse(JSON.stringify(x));
const validId = n => Number.isSafeInteger(Number(n)) && Number(n) > 0;
const fail = message => { throw new Error(message); };

// Each unit is either one player or an entire registered team.
function allocate(units, targets) {
  if (!targets.length) fail('缺少目标区服');
  const counts = new Map(targets.map(id => [Number(id), 0]));
  const result = {};
  for (const unit of units.slice().sort((a,b) => b.keys.length-a.keys.length || a.id.localeCompare(b.id))) {
    const target = [...counts].sort((a,b) => a[1]-b[1] || a[0]-b[0])[0][0];
    counts.set(target, counts.get(target)+unit.keys.length);
    for (const key of unit.keys) result[key] = target;
  }
  return result;
}

// Only permanent fields are carried. Level, troops, skills on heroes,
// buildings, resources and map ownership are recreated on the target.
function inheritance(c, isRealHero) {
  return {
    name: String(c.name || ''),
    currency: {hufu: Math.max(0, Math.floor(Number(c.res?.hufu) || 0)),
      yufu: Math.max(0, Math.floor(Number(c.res?.yufu) || 0))},
    heroes: (c.heroes || []).filter(h => isRealHero(Number(h.heroId)) &&
      !Number(h.seasonItem || h.seasonOnly || h.seasonHero))
      .map(require('./season-hero-carryover').snapshot),
    heroIdentities: require('./season-hero-carryover').identities(c),
    researchedSkills: clone(c.researchedSkills || {})
  };
}

function createService({file = path.join(__dirname,'../data/season_preparation.json'),
  world = require('./world'), servers = require('./servers'), unions = require('./union')} = {}) {
  function read() {
    try {
      const cached = require('./db-state').get(file);
      if (cached !== undefined) return JSON.parse(JSON.stringify(cached)); // 调用方可能原地改，克隆避免污染缓存
      return JSON.parse(fs.readFileSync(file,'utf8'));
    }
    catch(e) { if(e.code==='ENOENT') return {players:{}, batches:{}}; throw e; }
  }
  function save(data) {
    fs.writeFileSync(file+'.tmp',JSON.stringify(data,null,2),{mode:0o600});
    fs.renameSync(file+'.tmp',file);
    require('./db-state').set(file, data);
  }
  function server(id) { return validId(id) && servers.get(Number(id)) || fail('区服不存在'); }
  function maintenance(s) { if(s.status !== 'maintenance') fail('请先将区服设为维护状态'); }
  function stage(sid, {refreshReady=false} = {}) {
    const s=server(sid); maintenance(s);
    if((s.season||'s1')!=='s1') fail('仅支持 S1 转 S2 报名，S2 自动进入备战区');
    const data=read(), added=[];
    const chars=world.listCharacters(s.id).filter(c=>Number(c.createTime)>0);
    for(const c of chars) {
      const key=[s.id,s.season||'s1',s.openTime,c.userid].join(':');
      if(data.players[key]) {
        if(!refreshReady) continue;
        if(data.players[key].state!=='ready') fail('来源角色已有报名或转入操作');
      }
      const u=unions.unionOfChar(c);
      data.players[key]={key,uid:Number(c.userid),sourceId:s.id,season:s.season||'s1',
        team:u ? s.id+':'+u.id+':'+s.openTime : '', teamName:u?.name||'',
        leaderUid:Number(u?.leaderUid)||0, viceUid:Number(u?.viceUid)||0,
        snapshot:inheritance(c,world.isRealHero),state:'ready',batchId:'',targetId:0};
      added.push(key);
    }
    save(data); return {added:added.length};
  }
  function list() {
    const d=read();
    return {players:Object.values(d.players).map(({snapshot,...p})=>({...p,name:snapshot.name,
      heroes:snapshot.heroes.length})), batches:Object.values(d.batches)};
  }
  function createBatch(input) {
    const season=String(input.season||''), targets=[...new Set((input.targets||[]).map(Number))];
    if(season!=='s2') fail('仅支持 S1 转 S2 报名');
    if(!require('./season-rules').SEASONS.some(s=>require('./season-rules').nextSeason(s)===season) || !targets.length) fail('请选择目标赛季和区服');
    for(const id of targets) {const s=server(id);maintenance(s);if(s.season!==season) fail('目标区服赛季不匹配');}
    const deadline=Number(input.deadline);
    if(!Number.isSafeInteger(deadline)||deadline<=Date.now()/1000) fail('报名截止时间必须在未来');
    const d=read(), id=crypto.randomUUID();
    d.batches[id]={id,name:String(input.name||'赛季批次').slice(0,40),season,targets,deadline,state:'open',assignments:{}};
    save(d); return {id};
  }
  function enroll({batchId,key,mode,actorUid}) {
    const d=read(), b=d.batches[batchId], p=d.players[key];
    if(!b || b.state!=='open' || Date.now()/1000>=b.deadline) fail('批次已停止报名');
    if(!p || !['ready','enrolled'].includes(p.state)) fail('备战角色不可报名');
    if(b.targets.includes(p.sourceId)) fail('来源区服不能作为目标');
    const next=require('./season-rules').nextSeason(p.season);
    if(next!==b.season) fail('目标赛季与来源赛季不匹配');
    const group=mode==='team' ? p.team : '';
    if(mode==='team' && (!group || ![p.leaderUid,p.viceUid].includes(Number(actorUid)))) fail('仅盟主或副盟主可为同盟报名');
    if(!['team','solo'].includes(mode)) fail('报名方式无效');
    const members=group ? Object.values(d.players).filter(x=>x.team===group) : [p];
    if(members.some(x=>!['ready','enrolled'].includes(x.state) || (x.batchId && (x.batchId!==batchId || (x.registrationGroup||'')!==group))))
      fail('成员已报名其他批次或已锁定');
    if(members.some(x=>require('./season-rollover').store().locked(x.sourceId,x.uid)))
      fail('来源角色已暂存转季，不能重复报名');
    for(const x of members) {x.state='enrolled';x.batchId=batchId;x.registrationGroup=group;}
    save(d);return {count:members.length};
  }
  function cancel({batchId,key,actorUid,mode}) {
    const d=read(),b=d.batches[batchId],p=d.players[key];
    if(!b||b.state!=='open'||Date.now()/1000>=b.deadline||!p||p.batchId!==batchId) fail('无法取消报名');
    const group=p.registrationGroup||'';
    if(group && ![p.leaderUid,p.viceUid].includes(Number(actorUid))) fail('仅盟主或副盟主可取消同盟报名');
    const members=group?Object.values(d.players).filter(x=>x.batchId===batchId&&x.registrationGroup===group):[p];
    for(const x of members){x.state='ready';x.batchId='';x.registrationGroup='';}
    save(d);return {count:members.length};
  }
  // Admin scheduling enrolls a whole source set in one write.
  function enrollAll(batchId, keys) {
    const d=read(),b=d.batches[batchId],selected=new Set(keys);
    if(!b||b.state!=='open'||Date.now()/1000>=b.deadline||!selected.size) fail('批次已停止报名或没有来源角色');
    const players=[...selected].map(k=>d.players[k]);
    for(const p of players){
      if(!p||!['ready','enrolled'].includes(p.state)||b.targets.includes(p.sourceId)||
        (p.state==='enrolled'&&p.batchId!==batchId)||
        (require('./season-rules').nextSeason(p.season)!==b.season))
        fail('来源角色已有其他备战操作');
      if(require('./season-rollover').store().locked(p.sourceId,p.uid)) fail('来源角色已暂存转季');
    }
    const teams=new Set(players.map(p=>p.team).filter(Boolean));
    if(Object.values(d.players).some(p=>teams.has(p.team)&&!selected.has(p.key))) fail('同盟成员档案不完整');
    for(const p of players){p.state='enrolled';p.batchId=batchId;p.registrationGroup=p.team||'';}
    save(d);return {count:players.length};
  }
  function lock(batchId) {
    const d=read(),b=d.batches[batchId];
    if(!b||b.state!=='open') fail('批次不可锁定');
    for(const id of b.targets) maintenance(server(id));
    const groups=new Map();
    for(const p of Object.values(d.players).filter(p=>p.batchId===batchId&&p.state==='enrolled')){
      const id=p.registrationGroup||p.key;
      if(!groups.has(id)) groups.set(id,{id,keys:[]});
      groups.get(id).keys.push(p.key);
    }
    if(!groups.size) fail('没有报名角色');
    b.assignments=allocate([...groups.values()],b.targets);b.state='locked';
    for(const [key,id] of Object.entries(b.assignments)){d.players[key].state='locked';d.players[key].targetId=id;}
    save(d);return {count:Object.keys(b.assignments).length};
  }
  function release(batchId) {
    const d=read(),b=d.batches[batchId];
    if(!b||b.season!=='s2'||!['locked','released'].includes(b.state)) fail('请先锁定 S2 分服');
    for(const id of b.targets) maintenance(server(id));
    const keys=Object.keys(b.assignments), seen=new Set();
    // Check every destination before creating any additional roles.
    for(const key of keys) {
      const p=d.players[key], slot=p.targetId+':'+p.uid;
      const rollover=require('./season-rollover').store();
      if(rollover.locked(p.sourceId,p.uid) || rollover.findTarget(p.targetId,p.uid))
        fail('来源或目标角色已暂存转季，停止重复转入');
      if(seen.has(slot)) fail('同一账号重复分配至目标区服');
      seen.add(slot);
      const existing=world.getCharacter(p.uid,p.targetId), marker='prep:'+key+':'+batchId;
      if(existing && Number(existing.createTime)>0 && existing.prepTransferKey!==marker)
        fail('目标已有角色，停止转入');
    }
    for(const key of keys){
      const p=d.players[key]; if(p.state==='transferred') continue;
      const target=server(p.targetId);
      if(target.season!==b.season) fail('目标赛季已变更');
      let c=world.getCharacter(p.uid,target.id);
      const transferKey='prep:'+key+':'+batchId;
      if(c && c.prepTransferKey!==transferKey && Number(c.createTime)>0) fail('目标已有角色，停止转入');
      if(!c) c=world.ensureCharacter(p.uid,target.id).char;
      if(c.prepTransferKey!==transferKey && Number(c.createTime)>0) fail('目标角色冲突');
      c.prepTransferKey=transferKey;world.saveChars(c);
      if(!c.createTime) {
        const regions=world.birthRegions(target.id);
        if(!regions.length) fail('目标区服没有出生州');
        c=world.createRole(p.uid,target.id,p.snapshot.name,Number(regions[crypto.randomInt(regions.length)].region_id),{seasonTransfer:true});
      }
      if(c.prepTransferComplete!==transferKey) {
        // A crash before this save leaves the created role marked for safe retry.
        c.heroes=[];
        for(const h of p.snapshot.heroes) {
          const out=world.addHero(p.uid,target.id,h.heroId,{level:1,deferSave:true});
          if(!out) fail('武将继承失败');
          require('./season-hero-carryover').restore(out.hero,h);
        }
        c.heroIdentities=clone(p.snapshot.heroIdentities||{});
        c.researchedSkills=clone(p.snapshot.researchedSkills);
        const res=world.ensureRes(c);res.hufu=p.snapshot.currency.hufu;res.yufu=p.snapshot.currency.yufu;
        c.prepTransferComplete=transferKey;world.saveChars(c);
      }
      p.state='transferred';save(d);
    }
    // Restore registered alliances after all member roles exist. Solo signups
    // deliberately remain independent.
    const groups=new Map();
    for(const key of keys) {
      const p=d.players[key]; if(!p.registrationGroup) continue;
      if(!groups.has(p.registrationGroup)) groups.set(p.registrationGroup,[]);
      groups.get(p.registrationGroup).push(p);
    }
    b.teams ||= {};
    for(const [group,members] of groups) {
      const first=members[0], leader=members.find(p=>p.uid===first.leaderUid)||first;
      let unionId=Number(b.teams[group])||0;
      if(!unionId) {
        const existing=unions.unionOfChar(world.getCharacter(leader.uid,leader.targetId));
        if(existing) {
          if(existing.name!==first.teamName || Number(existing.serverId)!==leader.targetId)
            fail('目标盟主已有其他同盟');
          unionId=Number(existing.id);
        } else {
          const made=unions.createUnion({leaderUid:leader.uid,serverId:leader.targetId,
            name:first.teamName,allowCrossServerName:true});
          if(!made.ok) fail('继承同盟失败：'+made.error);
          unionId=Number(made.union.id);
        }
        b.teams[group]=unionId;save(d);
      }
      for(const p of members) {
        const c=world.getCharacter(p.uid,p.targetId);
        if(Number(c.unionId) && Number(c.unionId)!==unionId) fail('目标角色已有其他同盟');
        const joined=unions.joinDirect(unionId,p.uid);
        if(!joined.ok) fail('继承同盟成员失败：'+joined.error);
      }
      const vice=members.find(p=>p.uid===first.viceUid && p.uid!==leader.uid);
      if(vice) {
        const res=unions.appointVice(leader.uid,leader.targetId,vice.uid);
        if(!res.ok) fail('继承副盟主失败：'+res.error);
      }
    }
    b.state='released';save(d);return {count:keys.length};
  }
  return {stage,list,createBatch,enroll,enrollAll,cancel,lock,release};
}

function addRoutes(r,cfg,authorized) {
  const service=createService();
  const page=path.join(__dirname,'../public/season-preparation.html');
  r.get('/season-preparation',ctx=>{if(!authorized(ctx)) return;
    ctx.res.setHeader('Cache-Control','no-store');ctx.html(fs.readFileSync(page,'utf8'));});
  r.get('/api/season-preparation',ctx=>{if(!authorized(ctx)) return;
    try {ctx.json({ok:true,...service.list()});} catch(e){ctx.json({ok:false,error:e.message},400);}});
  for(const action of ['stage','createBatch','enroll','cancel','lock','release'])
    r.post('/api/season-preparation/'+action,ctx=>{if(!authorized(ctx,true)) return;
      try {const b=ctx.body||{}; const result=action==='stage'?service.stage(b.sid):
        ['lock','release'].includes(action)?service[action](b.batchId):service[action](b);
        ctx.json({ok:true,...result});}
      catch(e){ctx.json({ok:false,error:e.message},400);}});
}
module.exports={allocate,inheritance,createService,addRoutes};

// Player endpoints use the existing game login session. The account ID always
// comes from the server-side session.
function addPlayerRoutes(r) {
  const store=require('./store');
  const service=createService();
  const settlements=require('./season-settlement').createService();
  function identity(ctx, mutation=false) {
    ctx.res.setHeader('Cache-Control','no-store');
    if(mutation) {
      let same=false;
      try {same=new URL(ctx.req.headers.origin).host===ctx.req.headers.host;} catch(_) {}
      if(!same || ctx.req.headers['x-agent-request']!=='1' ||
        !/^application\/json\b/i.test(ctx.req.headers['content-type']||'') ||
        ctx.req.headers['sec-fetch-site']==='cross-site') {
        ctx.json({ok:false,error:'请求来源无效'},403);return null;
      }
    }
    const token=/^Bearer (.+)$/i.exec(ctx.req.headers.authorization||'')?.[1];
    const session=token && store.getSession(token);
    if(!session || Date.now()-Number(session.createdAt)>7*86400000 ||
      !store.findBySdkUid(session.sdkuid)) {
      ctx.json({ok:false,error:'请重新登录'},401);return null;
    }
    return Number(session.sdkuid);
  }
  r.get('/season-preparation',ctx=>{
    ctx.res.setHeader('Cache-Control','no-store');
    ctx.html(fs.readFileSync(path.join(__dirname,'../public/season-preparation-player.html'),'utf8'));
  });
  r.get('/season-settlement',ctx=>{
    ctx.res.setHeader('Cache-Control','no-store');
    ctx.html(fs.readFileSync(path.join(__dirname,'../public/season-settlement-player.html'),'utf8'));
  });
  r.get('/api/season-preparation/me',ctx=>{
    const uid=identity(ctx);if(!uid)return;
    try {
      const d=service.list();
      const players=d.players.filter(p=>p.uid===uid);
      const batches=d.batches.filter(b=>b.state==='open' && b.deadline>Date.now()/1000)
        .map(({id,name,season,deadline})=>({id,name,season,deadline}));
      ctx.json({ok:true,players,batches});
    } catch(e){ctx.json({ok:false,error:e.message},400);}
  });
  r.get('/api/season-settlement/me',ctx=>{
    const uid=identity(ctx);if(!uid)return;
    try {
      const data=service.list(), ownPlayers=data.players.filter(p=>p.uid===uid);
      const results=settlements.playerResults(uid), byCycle=new Map(results.map(row=>[row.key,row]));
      const servers=require('./servers'), batches=new Map(data.batches.map(row=>[row.id,row]));
      let mergePlans=[];
      try { mergePlans=Object.values(JSON.parse(fs.readFileSync(path.join(__dirname,'../data/season_merge_plans.json'),'utf8')).plans||{}); }
      catch(e) { if(e.code!=='ENOENT') throw e; }
      const mergePlanFor=sourceId=>mergePlans.filter(plan=>plan.state!=='cancelled'&&
        Array.isArray(plan.sources)&&plan.sources.map(Number).includes(Number(sourceId)))
        .sort((a,b)=>(Number(b.createdAt)||0)-(Number(a.createdAt)||0))[0];
      const allocation=(p,result)=>{
        const batch=p?.batchId&&batches.get(p.batchId), plan=mergePlanFor(p?.sourceId||result?.sourceId);
        const ids=p?.targetId?[Number(p.targetId)]:batch?.targets?.map(Number)||plan?.targets?.map(Number)||[];
        const targets=ids.map(id=>({id,name:servers.get(id)?.name||`${id}服`}));
        if(!ids.length&&plan?.targetName)targets.push({id:0,name:String(plan.targetName)});
        return {ids,targets,status:p?.targetId?'assigned':(targets.length?'planned':'pending')};
      };
      const records=ownPlayers.map(p=>{
        const cycle=p.key.split(':').slice(0,3).join(':'), result=byCycle.get(cycle), target=servers.get(p.targetId), planned=allocation(p,result);
        return {key:p.key,name:p.name,sourceId:p.sourceId,sourceName:servers.get(p.sourceId)?.name||`${p.sourceId}服`,
          season:p.season,state:p.state,targetId:Number(p.targetId)||0,targetName:target?.name||'',
          targetStatus:target?.status||'',plannedTargets:planned.targets,allocationStatus:planned.status,
          batchName:batches.get(p.batchId)?.name||'',result:result||null};
      });
      const seen=new Set(records.map(row=>row.result?.key).filter(Boolean));
      for(const result of results)if(!seen.has(result.key)){
        const planned=allocation(null,result);
        records.push({key:result.key,name:result.name,sourceId:result.sourceId,sourceName:result.sourceName,
          season:result.season,state:'ready',targetId:0,targetName:'',targetStatus:'',
          plannedTargets:planned.targets,allocationStatus:planned.status,batchName:'',result});
      }
      records.sort((a,b)=>(b.result?.openTime||0)-(a.result?.openTime||0)||a.sourceId-b.sourceId);
      ctx.json({ok:true,records});
    } catch(e){ctx.json({ok:false,error:e.message},400);}
  });
  r.post('/api/season-preparation/me/:action',ctx=>{
    const uid=identity(ctx,true);if(!uid)return;
    const b=ctx.body||{}, action=ctx.params.action;
    try {
      const p=service.list().players.find(p=>p.key===b.key && p.uid===uid);
      if(!p) fail('角色不存在');
      if(!['enroll','cancel'].includes(action)) fail('未知操作');
      const result=service[action]({key:p.key,batchId:b.batchId,mode:b.mode,actorUid:uid});
      ctx.json({ok:true,...result});
    } catch(e){ctx.json({ok:false,error:e.message},400);}
  });
}
module.exports.addPlayerRoutes=addPlayerRoutes;
