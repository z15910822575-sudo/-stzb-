'use strict';
// 免战规则回归：初出茅庐 30 分钟、官道同样有免战、免战期不可放弃、初出茅庐 48 小时主城保护。
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert/strict');
const root=path.resolve(__dirname,'..'), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-protect-'));
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  if(fs.existsSync(root+'/config')) fs.cpSync(root+'/config',tmp+'/config',{recursive:true});
  fs.mkdirSync(tmp+'/data');
  for(const name of fs.readdirSync(root+'/data')) {
    const p=root+'/data/'+name;
    if(fs.statSync(p).isDirectory()){ fs.cpSync(p,tmp+'/data/'+name,{recursive:true}); continue; }
    if(!/\.(json|txt)$/.test(name) || /^(characters|lands|battles|accounts|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url|unions|nations)(\.|$)/.test(name)) continue;
    fs.copyFileSync(p,tmp+'/data/'+name);
  }
  for(const name of ['characters','lands','battles','unions','nations']) fs.writeFileSync(tmp+'/data/'+name+'.json','{}');
  fs.writeFileSync(tmp+'/data/servers.json',JSON.stringify([{id:1,name:'test',status:'smooth'}]));
  const w=require(tmp+'/lib/world'), cs=require(tmp+'/lib/city-siege');
  const now=Math.floor(Date.now()/1000);
  const mk=(uid,wid,createTime,unionId)=>({userid:uid,serverId:1,cityWid:wid,unionId,name:'测试'+uid,createTime,
    resTime:now,res:{...w.RES_DEFAULT},builds:[{id:1,buildId:10,cityWid:wid,level:6,state:0}],armies:[],heroes:[],marches:[]});
  const oldUser=mk(900601,3000400,now-3*86400,1001);
  const newUser=mk(900602,3100400,now,1002);
  const attacker=mk(900603,3200400,now-3*86400,1003);
  for(const c of [oldUser,newUser,attacker]) w.upsertCharacter(c);
  // 1) 初出茅庐（创角 48h 内）土地免战 30 分钟
  const normalWid=5150816;
  w.conquerLand(normalWid,newUser.userid,5,1);
  let l=w.getLand(normalWid);
  assert.equal(l.protectEndTime-l.time,1800,'初出茅庐土地免战应为 30 分钟');
  assert.equal(w.landProtectionEnd({...l,protectEndTime:undefined}),l.time+1800,'旧数据兜底也按 30 分钟');
  // 2) 免战期间不可放弃
  assert.equal(w.abandonLand(newUser.userid,1,normalWid).error,'land_protected','免战期间不可放弃');
  l.protectEndTime=now-1;
  assert(w.abandonLand(newUser.userid,1,normalWid).ok,'过免后可放弃');
  // 3) 官道同样有 1 小时免战（普通角色）
  const roadWid=5150501;
  assert.equal(w.landInfo(roadWid).road,true);
  w.conquerLand(roadWid,oldUser.userid,1,1);
  l=w.getLand(roadWid);
  assert.equal(l.protectEndTime-l.time,3600,'官道与其他土地一样 1 小时免战');
  // 3b) 战乱之地（战场地形，资源层 132~147）：没有免战，放弃冷却 10 分钟
  const specialWid=5000020;
  assert.equal(w.landInfo(specialWid).rawRes,135);
  assert.equal(w.isWarLand(specialWid),true);
  w.conquerLand(specialWid,oldUser.userid,1,1);
  l=w.getLand(specialWid);
  assert.equal(l.protectEndTime,0,'战乱之地没有免战');
  const wab=w.abandonLand(oldUser.userid,1,specialWid);
  assert(wab.ok,'战乱之地无免战可直接放弃');
  assert.equal(wab.endTime-l.time,600,'战乱之地放弃冷却应为 10 分钟');
  // 4) 初出茅庐主城（含城区）48 小时免战保护，过期恢复
  const site=cs.at(newUser.cityWid,1);
  const r=cs.allowed(site,newUser.cityWid,attacker);
  assert.equal(r.error,'land_protected');
  assert.equal(r.endTime,newUser.createTime+48*3600);
  newUser.createTime=now-3*86400;
  assert.equal(cs.allowed(site,newUser.cityWid,attacker).error,'district_required','过新手期后走正常城区流程');
  console.log('PASS 初出茅庐30分钟免战/官道1小时免战/免战期不可放弃/48小时主城保护');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}