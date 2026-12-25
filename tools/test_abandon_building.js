'use strict';
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert/strict');
const root=path.resolve(__dirname,'..'), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-abandon-'));
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  fs.mkdirSync(tmp+'/data');
  for(const name of fs.readdirSync(root+'/data')) {
    if(!/\.(json|txt)$/.test(name) || /^(characters|lands|battles|accounts|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url)(\.|$)/.test(name)) continue;
    fs.copyFileSync(root+'/data/'+name,tmp+'/data/'+name);
  }
  fs.cpSync(root+'/data/map',tmp+'/data/map',{recursive:true});
  for(const name of ['characters','lands','battles']) fs.writeFileSync(tmp+'/data/'+name+'.json','{}');
  const w=require(tmp+'/lib/world'), fort=require(tmp+'/lib/fort');
  const wid=5150836, now=Math.floor(Date.now()/1000);
  const c={userid:900555,serverId:1,cityWid:5150816,name:'测试',createTime:now-200000,
    heroes:[],armies:[],builds:[{id:1,cityWid:wid,buildId:11,level:1,state:0}],
    forts:[{wid,type:'要塞',configId:1,endTime:0}],res:{...w.RES_DEFAULT},resTime:now};
  w.upsertCharacter(c);
  w.lands()[wid]={owner:c.userid,serverId:1,level:3,time:now-7200};
  assert(fort.remove(c.userid,1,wid,false).ok);
  assert(w.getLand(wid),'仅拆除保留土地');
  assert(!w.getLand(wid).abandonEndTime,'仅拆除不启动放弃');
  assert.equal(c.builds.length,0);
  c.forts.push({wid,type:'要塞',configId:1,endTime:0});
  c.builds.push({id:2,cityWid:wid,buildId:11,level:1,state:0});
  c.armies.push({armyId:1,targetWid:wid,resideWid:c.cityWid});
  assert.equal(w.abandonLand(c.userid,1,wid).error,'army_present');
  assert(fort.get(c,wid),'有部队时不拆除');
  c.armies=[];
  assert.equal(w.abandonLand(c.userid,2,wid).error,'not_owner','跨服不能放弃');
  const r=w.abandonLand(c.userid,1,wid);
  assert(r.ok && r.removedFort,'同时拆除并放弃');
  assert(r.endTime>now,'进入放弃倒计时');
  assert.equal(c.builds.length,0,'拆除时清理建筑');
  assert(!fort.get(c,wid));
  assert(w.abandonLand(c.userid,1,wid).ok,'重复请求可幂等处理');
  assert(w.cancelAbandonLand(c.userid,1,wid).ok);
  assert(w.getLand(wid) && !w.getLand(wid).abandonEndTime,'取消放弃保留土地');
  c.forts.push({wid,type:'采垦场',configId:1,endTime:now+100,paidCost:{wood:20}});
  const before=c.res.wood;
  assert(w.abandonLand(c.userid,1,wid).ok,'施工中取消并放弃');
  assert.equal(c.res.wood,before+20,'取消施工退还已付资源');
  console.log('PASS 仅拆建筑、拆建筑及土地、占用保护、取消与施工退款');
} finally {
  fs.rmSync(tmp,{recursive:true,force:true});
}
