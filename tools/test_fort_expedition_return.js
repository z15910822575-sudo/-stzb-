'use strict';
// 使用临时数据目录，避免修改玩家存档。
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'fort-expedition-'));
let clock=1800000000;const originalNow=Date.now;Date.now=()=>clock*1000;
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  fs.mkdirSync(tmp+'/data');
  for(const name of fs.readdirSync(root+'/data')){
    if(!/\.(json|txt)$/.test(name)||/^(characters|lands|battles|accounts|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url|unions|nations)(\.|$)/.test(name))continue;
    fs.copyFileSync(root+'/data/'+name,tmp+'/data/'+name);
  }
  fs.symlinkSync(root+'/data/map',tmp+'/data/map','dir');
  for(const name of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+name+'.json','{}');
  const battle=require(tmp+'/lib/battle');
  battle.simulate=(A,B)=>{
    const a=JSON.parse(JSON.stringify(A)),b=JSON.parse(JSON.stringify(B));
    for(const h of b.heroes)h.troops=0;b.troops=0;
    return {win:true,result:'win',startA:A.troops,startB:B.troops,hpA:a.troops,hpB:0,
      aLoss:0,bLoss:B.troops,deadA:0,aStats:a,bStats:b,rounds:1,roundsLog:[],preBattle:{a:[],b:[]}};
  };
  const w=require(tmp+'/lib/world'),schema=require(tmp+'/lib/schema99991');
  const city=5150816,fort=city+20,uid=900005,aid=city*10+1;
  const army={armyId:aid,base:11,middle:0,front:0,state:0,resideWid:city,lastResideWid:city};
  const c={userid:uid,serverId:1,cityWid:city,name:'要塞返程测试',createTime:clock-10000,
    heroes:[{id:11,heroId:100741,level:5,hp:300,armyId:aid,skills:[{id:200126,level:1}]}],
    armies:[army],marches:[],forts:[{wid:fort,configId:1,endTime:0,name:'前线'}],
    builds:[{id:1,buildId:40,level:1,state:0,cityWid:city},{id:2,buildId:10,level:8,state:0,cityWid:city}],
    resTime:clock,res:{wood:100000,iron:100000,stone:100000,food:100000,hufu:1000,
      woodMax:100000,ironMax:100000,stoneMax:100000,foodMax:100000}};
  w.upsertCharacter(c);
  function arrive(){const m=c.marches[0];assert(m,'缺少行军');clock=m.endTime;const r=w.dueMarches(clock)[0].result;assert(r.ok,r.error);return r;}
  const transfer=w.transferArmy(uid,1,aid,fort);assert(transfer.ok,transfer.error);arrive();
  assert.equal(army.resideWid,fort);assert.equal(army.lastResideWid,fort);
  // 在要塞待命时主动撤退应返回主城，并产生返程行军。
  let recall=w.callBackArmy(uid,1,aid);
  assert(recall.ok,recall.error);assert.equal(recall.march.targetWid,city);
  arrive();assert.equal(army.resideWid,city);assert.equal(army.lastResideWid,city);
  const backToFort=w.transferArmy(uid,1,aid,fort);
  assert(backToFort.ok,backToFort.error);arrive();
  // 在途撤退应返回要塞，即使旧归属字段错误地指向主城。
  let outbound=w.startMarch(uid,1,aid,city+3,{stayAfterBattle:false});
  assert(outbound.ok,outbound.error);
  outbound.march.originArmy.lastResideWid=city;army.lastResideWid=city;
  clock=Math.floor((outbound.march.beginTime+outbound.march.endTime)/2);recall=w.callBackArmy(uid,1,aid);
  assert(recall.ok,recall.error);assert.equal(recall.march.targetWid,fort);
  arrive();assert.equal(army.resideWid,fort);
  const target=city+3;
  function sortie(options={}){const r=w.startMarch(uid,1,aid,target,options);assert(r.ok,r.error);return arrive();}
  let r=sortie({stayAfterBattle:false});
  assert(r.returnMarch);assert.equal(r.returnMarch.targetWid,fort);
  arrive();assert.equal(army.resideWid,fort);assert.equal(army.lastResideWid,fort);
  const col=(key)=>schema.armyRow(c,army)[schema.tableColumns('Tb_army').indexOf(key)];
  assert.equal(col('state'),5);assert.equal(col('reside_wid'),fort);
  // 持续满编和返回后征兵不能把归属要塞改成主城。
  army.autoRecruitFull=true;r=sortie({stayAfterBattle:false});
  assert.equal(r.returnMarch.targetWid,fort);arrive();assert.equal(army.resideWid,fort);
  army.autoRecruitFull=false;army.recruitAfterReturn=true;
  r=sortie({stayAfterBattle:false});assert.equal(r.returnMarch.targetWid,fort);arrive();
  army.recruitAfterReturn=false;army.backAfterBattle=true;
  const hufu=c.res.hufu;r=sortie();assert(r.instantReturn);assert.equal(army.resideWid,fort);assert.equal(c.res.hufu,hufu-20);
  army.backAfterBattle=false;
  // 旧记录只有所在地更新时，出征前修复归属。
  army.lastResideWid=city;w.getCharacter(uid,1);assert.equal(army.lastResideWid,fort);
  require(tmp+'/lib/policy').systemPolicies(c)[100388]=clock;
  const multi=w.startMarch(uid,1,aid,city+4,{continuousWids:[city+4,city+5],stayAfterBattle:false});
  assert(multi.ok,multi.error);r=arrive();assert(r.nextMarch);r=arrive();
  assert(r.returnMarch);assert.equal(r.returnMarch.targetWid,fort);arrive();assert.equal(army.resideWid,fort);
  r=sortie({stayAfterBattle:false});assert.equal(r.returnMarch.targetWid,fort);
  c.forts=[];r=arrive();assert.equal(r.reason,'home_lost');assert.equal(r.returnMarch.targetWid,city);
  arrive();assert.equal(army.resideWid,city);
  // 使用真实 NPC 城池坐标验证城皮战斗后撤退。
  const city2=6860070,fort2=6860050,target2=6860049,uid2=900006,aid2=city2*10+1;
  assert.equal(w.npcCityAt(target2).city_type,7);
  const a2={armyId:aid2,base:21,middle:0,front:0,state:0,resideWid:city2,lastResideWid:city2};
  const c2={userid:uid2,serverId:1,cityWid:city2,name:'城皮测试',createTime:clock-10000,
    heroes:[{id:21,heroId:100741,level:5,hp:300,armyId:aid2,skills:[{id:200126,level:1}]}],
    armies:[a2],marches:[],forts:[{wid:fort2,configId:1,endTime:0,name:'前线'}],
    builds:[{id:1,buildId:40,level:1,state:0,cityWid:city2},{id:2,buildId:10,level:8,state:0,cityWid:city2}],
    resTime:clock,res:{wood:100000,iron:100000,stone:100000,food:100000,hufu:1000,
      woodMax:100000,ironMax:100000,stoneMax:100000,foodMax:100000}};
  w.upsertCharacter(c2);
  function arrive2(){const m=c2.marches[0];assert(m,'缺少行军');clock=m.endTime;
    const result=w.dueMarches(clock).find(x=>x.char===c2)?.result;
    assert(result && result.ok,JSON.stringify(result));return result;}
  let t=w.transferArmy(uid2,1,aid2,fort2);assert(t.ok,t.error);arrive2();
  t=w.startMarch(uid2,1,aid2,target2);assert(t.ok,t.error);
  const hit=arrive2();assert(hit.npcSiege && !hit.npcSiege.captured);
  assert.equal(hit.returnMarch.targetWid,fort2);
  recall=w.callBackArmy(uid2,1,aid2);assert(recall.ok,recall.error);
  assert.equal(recall.march?.targetWid || a2.resideWid,fort2);
  if(c2.marches.length)arrive2();
  assert.equal(a2.resideWid,fort2);assert.equal(a2.lastResideWid,fort2);
  recall=w.callBackArmy(uid2,1,aid2);assert(recall.ok,recall.error);
  assert.equal(recall.march.targetWid,city2);arrive2();
  assert.equal(a2.resideWid,city2);assert.equal(a2.lastResideWid,city2);
  console.log('PASS 要塞调动、城皮撤退、普通返程、征兵计划、秒回、连续出征及要塞失效回退');
} finally {Date.now=originalNow;fs.rmSync(tmp,{recursive:true,force:true});}
