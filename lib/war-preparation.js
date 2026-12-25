'use strict';

// A permanent, separately scoped world. Transfers are journalled before any
// target writes; role and mail markers make a restart safe.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const clone = value => structuredClone(value);

function createService({directory=path.join(__dirname,'../data'),
  servers=require('./servers'), world=require('./world'), unions=require('./union'),
  mail=require('./mail'), batchSize=10}={}) {
  const ledgerFile=path.join(directory,'season_settlements.json');
  const file=path.join(directory,'war_preparation_transfers.json');
  let signature='', settlements={};
  function results() {
    let st;
    try { st=fs.statSync(ledgerFile); } catch(e) { if(e.code==='ENOENT') return {}; throw e; }
    const sig=st.mtimeMs+':'+st.size;
    if(sig!==signature) { settlements=JSON.parse(fs.readFileSync(ledgerFile,'utf8')); signature=sig; }
    return settlements;
  }
  function read() {
    try { return JSON.parse(fs.readFileSync(file,'utf8')); }
    catch(e) { if(e.code==='ENOENT') return {cycles:{}}; throw e; }
  }
  function save(data) {
    fs.mkdirSync(directory,{recursive:true});
    const fd=fs.openSync(file+'.tmp','w',0o600);
    try { fs.writeFileSync(fd,JSON.stringify(data));fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(file+'.tmp',file);
    const dir=fs.openSync(directory,'r');
    try { fs.fsyncSync(dir); } finally { fs.closeSync(dir); }
  }
  function completed(server) {
    if(!server || server.season!=='s2') return null;
    const key=server.id+':s2:'+server.openTime, entry=results()[key];
    return entry?.status==='completed'?{key,entry}:null;
  }
  function sourceLocked(sid) { return !!completed(servers.get(sid)); }
  function targetPending(sid,uid) {
    if(servers.get(sid)?.season!=='prep') return false;
    const c=world.allChars()[Number(uid)+':'+Number(sid)];
    return !!c?.warPrepTransferKey && c.warPrepTransferComplete!==c.warPrepTransferKey;
  }
  function ensureWorld() {
    const found=servers.list().filter(s=>s.season==='prep');
    if(found.length>1) throw Error('存在多个备战区，请先核对区服');
    if(found.length) return found[0];
    let name='备战区';
    if(servers.list().some(s=>s.name===name)) name='永久备战区';
    const made=servers.create({season:'prep',name,status:'smooth',note:'常驻备战区'});
    if(!made.ok) throw Error(made.error);
    return made.server;
  }
  function snapshot(server,result,target) {
    const players={}, teams={};
    const rewards=new Map((result.entry.snapshot.recipients||[]).map(p=>[Number(p.uid),p]));
    const sourceKey='season-settlement:'+result.key;
    for(const c of world.listCharacters(server.id).filter(c=>Number(c.createTime)>0)) {
      const uid=Number(c.userid), u=unions.unionOfChar(c);
      // Settle a copy so a failed calculation cannot alter the source role.
      const settled=clone(c), original=clone(world.ensureRes(c));
      world.tickRes(settled,{persist:false});
      for(const k of ['wood','stone','iron','food']) {
        if(!Number.isFinite(Number(settled.res[k]))) settled.res[k]=original[k];
      }
      const oldMail=mail.list(uid,server.id).find(m=>m.sourceKey===sourceKey);
      const team=u?String(u.id):'';
      if(u&&!teams[team]) teams[team]={name:u.name,leaderUid:Number(u.leaderUid),viceUid:Number(u.viceUid)||0,
        maxMember:Number(u.maxMember)||0,notice:String(u.notice||''),state:'pending'};
      const reward=rewards.get(uid);
      players[uid]={uid,team,state:'pending',name:c.name,cityWid:Number(c.cityWid),
        heroes:clone(c.heroes||[]),armies:clone(c.armies||[]),res:clone(settled.res),
        researchedSkills:clone(c.researchedSkills||{}),
        permanent:Object.fromEntries(['heroIdentities','heroExchanges','gears','gearMaterials',
          'gearCreateGroup','gearExchanges','nextGearId','items','reserve'].filter(k=>c[k]!==undefined)
          .map(k=>[k,clone(c[k])])),
        reward:reward?.eligible&&!oldMail?.claimed&&reward.reward?.length ? clone(reward.reward) : null,
        rewardText:reward?('S2 赛季结算完成。名望等级 '+reward.renownLevel+'，同盟结算 '+reward.rank+'。'):''};
    }
    return {sourceId:server.id,targetId:target.id,key:result.key,players,teams,state:'transferring'};
  }
  function copyRole(c,p,key) {
    const oldWid=p.cityWid, newWid=Number(c.cityWid);
    const ids=new Map();
    const armies=[];
    for(const a of p.armies) {
      const id=Number(a.armyId), suffix=id-oldWid*10;
      if(!Number.isInteger(suffix)||suffix<1||suffix>9) continue;
      const newId=newWid*10+suffix; ids.set(id,newId);
      armies.push({armyId:newId,resideWid:newWid,lastResideWid:newWid,state:0,
        front:Number(a.front)||0,middle:Number(a.middle)||0,base:Number(a.base)||0});
    }
    if(!armies.length) armies.push({armyId:newWid*10+1,resideWid:newWid,lastResideWid:newWid,state:0,front:0,middle:0,base:0});
    const heroes=clone(p.heroes);
    for(const h of heroes) {
      h.armyId=ids.get(Number(h.armyId))||0;
      delete h.recruitment;
    }
    c.heroes=heroes; c.armies=armies; c.researchedSkills=clone(p.researchedSkills);
    Object.assign(c,clone(p.permanent||{}));
    if(c.reserve) {c.reserve.time=Math.floor(Date.now()/1000);delete c.reserve.freezeUntil;}
    const res=world.ensureRes(c);
    for(const k of ['wood','stone','iron','food','money','wu_zhu','gong_xun','hufu','yufu','jiangling','skill'])
      res[k]=Math.max(0,Number(p.res[k])||0);
    c.resTime=Math.floor(Date.now()/1000); c.resRemainder={};
    if (results()[String(key).replace(/^war-prep:/,'').replace(/:\d+$/,'')]?.snapshot?.scenario==='qunxiong_zhulu')
      c.qunxiongRewardStart=c.resTime;
    c.warPrepTransferComplete=key;
    world.saveChars(c);
  }
  function transfer(cycle,p) {
    const marker='war-prep:'+cycle.key+':'+p.uid;
    let c=world.getCharacter(p.uid,cycle.targetId);
    if(c && Number(c.createTime)>0 && c.warPrepTransferKey!==marker) {
      p.state='conflict'; p.error='目标账号已有角色，未覆盖'; return;
    }
    if(!c) c=world.ensureCharacter(p.uid,cycle.targetId).char;
    c.warPrepTransferKey=marker; world.saveChars(c);
    if(!c.createTime) {
      const regions=world.birthRegions(cycle.targetId);
      if(!regions.length) throw Error('备战区没有可用出生州');
      c=world.createRole(p.uid,cycle.targetId,p.name,Number(regions[crypto.randomInt(regions.length)].region_id),{seasonTransfer:true});
    }
    if(c.warPrepTransferComplete!==marker) copyRole(c,p,marker);
    if(p.reward!==null) {
      mail.send(p.uid,cycle.targetId,{sourceKey:'season-settlement:'+cycle.key,
        title:'赛季结算奖励',from:'系统',body:p.rewardText,reward:p.reward,deferSave:true});
      mail.flush();
    }
    p.state='done'; delete p.error;
  }
  function restoreTeams(cycle,persist) {
    for(const [id,t] of Object.entries(cycle.teams)) {
      if(t.state==='done'||t.state==='conflict') continue;
      const members=Object.values(cycle.players).filter(p=>p.team===id);
      if(members.some(p=>p.state==='pending')) continue;
      const ready=members.filter(p=>p.state==='done');
      if(!ready.length) {t.state='conflict';t.error='没有可转入的成员';continue;}
      const leader=ready.find(p=>p.uid===t.leaderUid)||ready[0];
      let unionId=Number(t.unionId)||0;
      if(!unionId) {
        const leaderChar=world.getCharacter(leader.uid,cycle.targetId);
        const existing=unions.unionOfChar(leaderChar);
        if(existing) {
          // A crash after createUnion can precede the journal write.
          if(Number(existing.leaderUid)!==leader.uid || existing.name!==t.targetName) {
            t.state='conflict';t.error='目标盟主已有其他同盟';continue;
          }
          unionId=Number(existing.id);
        } else {
          if(!t.targetName) {
            const names=new Set(unions.listUnions(cycle.targetId).map(u=>u.name));
            let name=String(t.name||'同盟').slice(0,12), n=1;
            while(names.has(name)) {const suffix='·'+n++;name=String(t.name||'同盟').slice(0,12-suffix.length)+suffix;}
            t.targetName=name;
          }
          persist();
          const made=unions.createUnion({leaderUid:leader.uid,serverId:cycle.targetId,name:t.targetName,
            maxMember:t.maxMember,notice:t.notice,allowCrossServerName:true});
          if(!made.ok) throw Error('恢复同盟失败：'+made.error);
          unionId=Number(made.union.id);
        }
        t.unionId=unionId; persist();
      }
      for(const p of ready) {
        const c=world.getCharacter(p.uid,cycle.targetId);
        if(Number(c?.unionId) && Number(c.unionId)!==unionId) {
          t.state='conflict';t.error='目标成员已有其他同盟';break;
        }
        const joined=unions.joinDirect(unionId,p.uid);
        if(!joined.ok) throw Error('恢复同盟成员失败：'+joined.error);
      }
      if(t.state==='conflict') continue;
      const vice=ready.find(p=>p.uid===t.viceUid && p.uid!==leader.uid);
      if(vice) {
        const r=unions.appointVice(leader.uid,cycle.targetId,vice.uid);
        if(!r.ok) throw Error('恢复副盟主失败：'+r.error);
      }
      t.state='done';
    }
  }
  function tick() {
    const target=ensureWorld();
    // An optional operator-configured deadline closes S2 without a separate action.
    const now=Math.floor(Date.now()/1000);
    for(const server of servers.list()) {
      if(server.season!=='s2' ||
         !Number(server.seasonEndTime) || Number(server.seasonEndTime)>now || completed(server)) continue;
      const service=require('./season-settlement').createService({directory,servers,mail});
      const preview=service.preview(server);
      service.finalize(server,preview.token,server.id);
    }
    const data=read();
    for(const server of servers.list()) {
      const result=completed(server);
      if(!result || data.cycles[result.key]) continue;
      data.cycles[result.key]=snapshot(server,result,target);
      save(data);
    }
    let remaining=batchSize;
    for(const cycle of Object.values(data.cycles)) {
      if(cycle.state==='done') continue;
      const source=servers.get(cycle.sourceId);
      if(source && source.status!=='maintenance') servers.update(source.id,{status:'maintenance'});
      for(const p of Object.values(cycle.players)) {
        if(p.state!=='pending'||remaining<=0) continue;
        try { transfer(cycle,p); }
        catch(e) {
          if(e.code && /^E[A-Z]+$/.test(e.code)) throw e;
          p.state='conflict';p.error=String(e.message);
        }
        remaining--; save(data);
      }
      try { restoreTeams(cycle,()=>save(data)); }
      catch(e) {
        // Leave the journal retryable after a transient storage failure.
        throw e;
      }
      if(!Object.values(cycle.players).some(p=>p.state==='pending') &&
         !Object.values(cycle.teams).some(t=>t.state==='pending')) cycle.state='done';
      save(data);
    }
  }
  function destination(key,uid) {
    const cycle=read().cycles[key], p=cycle?.players?.[uid];
    return p?.state==='done' ? servers.get(cycle.targetId) : null;
  }
  function status() {
    return Object.values(read().cycles).map(c=>({key:c.key,sourceId:c.sourceId,targetId:c.targetId,state:c.state,
      players:Object.values(c.players).reduce((a,p)=>(a[p.state]=(a[p.state]||0)+1,a),{}),
      conflicts:Object.values(c.players).filter(p=>p.state==='conflict').map(p=>({uid:p.uid,error:p.error})),
      teams:Object.values(c.teams).reduce((a,t)=>(a[t.state]=(a[t.state]||0)+1,a),{}),
      teamConflicts:Object.values(c.teams).filter(t=>t.state==='conflict').map(t=>({name:t.name,error:t.error}))}));
  }
  function retry() {
    const d=read();
    for(const c of Object.values(d.cycles)) {
      for(const p of Object.values(c.players)) if(p.state==='conflict') {p.state='pending';delete p.error;c.state='transferring';}
      for(const t of Object.values(c.teams)) if(t.state==='conflict') {t.state='pending';delete t.error;c.state='transferring';}
    }
    save(d); tick(); return status();
  }
  return {tick,sourceLocked,targetPending,status,retry,ensureWorld,destination};
}
let singleton;
module.exports={createService,get:()=>singleton||(singleton=createService()),
  sourceLocked:sid=>(singleton||(singleton=createService())).sourceLocked(sid),
  targetPending:(sid,uid)=>(singleton||(singleton=createService())).targetPending(sid,uid)};
