'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-share-test-'));
const realNow=Date.now; let clock=1800000000; Date.now=()=>clock*1000;
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true}); fs.mkdirSync(tmp+'/data');
  for(const name of fs.readdirSync(root+'/data')) {
    if (/^(characters|lands|battles|accounts|unions|npc_sieges|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url)(\.|$)/.test(name)) continue;
    if (/\.(json|txt)$/.test(name) || ['map','seasons'].includes(name))
      fs.symlinkSync(root+'/data/'+name,tmp+'/data/'+name);
  }
  for(const name of ['characters','lands','battles','unions']) fs.writeFileSync(tmp+'/data/'+name+'.json','{}');
  const w=require(tmp+'/lib/world'),f=require(tmp+'/lib/fort'),s=require(tmp+'/lib/shared-fort'),
    p=require(tmp+'/lib/shared-fort-protocol'),u=require(tmp+'/lib/union'),db=require(tmp+'/lib/schema99991');
  function character(uid,sid=1) {
    const wid=5150800+uid%10*30, id=uid*10;
    const a={armyId:id+1,base:id,front:0,middle:0,state:0,resideWid:wid,lastResideWid:wid};
    const c={userid:uid,serverId:sid,cityWid:wid,name:'测试'+uid,createTime:clock-1000,renownCur:1200000,
      systemPolicies:{100218:clock},heroes:[{id,heroId:100013,level:30,armyId:id+1,hp:2500,hpMax:3000}],
      armies:[a],marches:[],builds:[],forts:[],res:{wood:1000000,stone:1000000,iron:1000000,food:1000000,money:1000000},resTime:clock};
    w.upsertCharacter(c);return c;
  }
  const owner=character(900101),guest=character(900102),outsider=character(900103),other=character(900104,2);
  const un=u.createUnion({leaderUid:owner.userid,serverId:1,name:'测试同盟'});assert(un.ok);
  assert(u.joinDirect(un.union.id,guest.userid).ok);
  let wid=5150899;
  const fort={wid,configId:1,name:'共享测试',endTime:0,beginTime:clock,buildPoint:15};
  owner.forts.push(fort);owner.builds.push({id:1,buildId:11,cityWid:wid,level:3,state:0});
  assert(!s.sharedFor(guest,wid));
  assert(!s.change(guest,wid,1).fort,'不能修改他人要塞');
  assert(s.change(owner,wid,1).fort);
  assert.equal(s.capacity(owner,fort).slots,1);
  assert(s.position(owner,wid,1,0,0).fort);
  assert.equal(s.capacity(owner,fort).slots,2);
  assert(s.sharedFor(guest,wid));assert(!s.sharedFor(outsider,wid));assert(!s.sharedFor(other,wid));
  assert.equal(w.transferArmy(outsider.userid,1,outsider.armies[0].armyId,wid).error,'fort_not_found');
  const tr=w.transferArmy(guest.userid,1,guest.armies[0].armyId,wid);assert(tr.ok&&tr.march);
  assert.equal(s.capacity(owner,fort).guests,1);
  assert.equal(s.capacity(owner,fort).shareRemaining,1);
  assert(p.handle(owner,987,'QUERY_SHARE_FORT_ARMY_INFO',[wid]).reply[1][8].length===1);
  w.dueMarches(tr.march.endTime);
  assert.equal(guest.armies[0].resideWid,wid);assert(w.armyAtFort(guest,guest.armies[0]));
  assert.deepEqual(s.related(guest)[4],[wid,'共享测试']);
  // 外出部队保留返程归属，实际离开后应释放位置。返程途中仍预占位置。
  const ga=guest.armies[0], original={...ga};
  Object.assign(ga,{state:5,resideWid:5150999});
  assert.equal(s.capacity(owner,fort).guests,0);
  assert.equal(w.wildFortRemaining(guest,{wid,capacity:1},-1),1);
  guest.marches.push({armyId:ga.armyId,autoReturn:true,targetWid:wid});
  assert.equal(s.capacity(owner,fort).guests,1);
  assert.equal(w.wildFortRemaining(guest,{wid,capacity:1},-1),0);
  guest.marches.pop();Object.assign(ga,original);
  const effect=db.fortEffectRow(owner,fort), col=k=>effect[db.tableColumns('Tb_build_effect_city').indexOf(k)];
  assert.equal(col('fort_share_count'),2);assert.equal(col('other_army_count'),1);assert.equal(col('remain_reside'),2);
  const detail=p.handle(owner,988,'QUERY_SHARE_FORT_ARMY_DETAIL',[guest.armies[0].armyId,wid]).reply[1];
  assert.equal(detail[2][0].heroid_u,guest.heroes[0].id);
  assert.equal(p.handle(outsider,988,'QUERY_SHARE_FORT_ARMY_DETAIL',[guest.armies[0].armyId,wid]).reply[1],null);
  assert(!s.removeGuest(guest,guest.armies[0].armyId,wid,0).fort);
  const removed=s.removeGuest(owner,guest.armies[0].armyId,wid,0);
  assert.equal(removed.changes.length,1);assert(removed.changes[0].march);
  w.dueMarches(removed.changes[0].march.endTime);
  assert.equal(guest.armies[0].resideWid,guest.cityWid);
  const again=w.transferArmy(guest.userid,1,guest.armies[0].armyId,wid);assert(again.ok);
  w.dueMarches(again.march.endTime);
  const pending=s.change(owner,wid,0);assert(pending.fort.shareCloseAt);
  assert(!s.canEnter(guest,owner,fort,guest.armies[0].armyId),'关闭期间禁止新调入');
  assert(s.cancel(owner,wid).fort);assert(!fort.shareCloseAt);
  s.change(owner,wid,0);
  const shut=s.settle(fort.shareCloseAt)[0];assert.equal(shut.changes.length,1);
  assert(!s.sharedFor(guest,wid));assert.equal(s.capacity(owner,fort).slots,0);
  w.dueMarches(shut.changes[0].march.endTime);
  assert.equal(guest.armies[0].resideWid,guest.cityWid);
  s.change(owner,wid,1);
  const inbound=w.transferArmy(guest.userid,1,guest.armies[0].armyId,wid);assert(inbound.ok);
  // 模拟离盟后撤销访问，包含尚未抵达的调动。
  guest.unionId=0;
  const revoked=s.revokeInvalid(1);assert.equal(revoked.changes.length,1);
  if (revoked.changes[0].march) w.dueMarches(revoked.changes[0].march.endTime);
  assert.equal(guest.armies[0].resideWid,guest.cityWid);
  owner.unionId=0;assert.equal(s.revokeInvalid(1).forts.length,1);
  assert.equal(fort.shareCount,0);
  // 归属要塞已经被其他队伍占满时，返程转回主城。
  const homeFort={wid:5150910,configId:1,name:'返程测试',endTime:0};
  owner.forts.push(homeFort);
  owner.builds.push({id:2,buildId:11,cityWid:homeFort.wid,level:1,state:0});
  Object.assign(owner.armies[0],{state:0,resideWid:homeFort.wid,lastResideWid:homeFort.wid});
  const returning={armyId:9001012,state:4,resideWid:5150909,lastResideWid:homeFort.wid};
  owner.armies.push(returning);
  const arrival=w.arriveMarch(owner,returning,{id:123,armyId:returning.armyId,marchType:2,
    autoReturn:true,targetWid:homeFort.wid,originWid:homeFort.wid,lastWid:5150909});
  assert.equal(arrival.reason,'fort_full');assert.equal(arrival.returnMarch.targetWid,owner.cityWid);
  console.log('PASS 共享权限、跨服隔离、容量、调入、详情、移除、关闭及退盟在途撤回');
} finally {Date.now=realNow;fs.rmSync(tmp,{recursive:true,force:true});}
