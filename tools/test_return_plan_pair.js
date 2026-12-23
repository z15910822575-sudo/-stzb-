'use strict';
// 使用独立临时存档验证回城与征兵计划。
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'return-plan-'));
let clock=1800000000;const realNow=Date.now;Date.now=()=>clock*1000;
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  if(fs.existsSync(root+'/config')) fs.symlinkSync(root+'/config',tmp+'/config','dir');
  fs.mkdirSync(tmp+'/data');
  for(const name of fs.readdirSync(root+'/data')){
    if(!/\.(json|txt)$/.test(name)||/^(characters|lands|battles|accounts|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url|unions|nations)(\.|$)/.test(name))continue;
    fs.copyFileSync(root+'/data/'+name,tmp+'/data/'+name);
  }
  fs.symlinkSync(root+'/data/map',tmp+'/data/map','dir');
  if(fs.existsSync(root+'/data/seasons')) fs.cpSync(root+'/data/seasons',tmp+'/data/seasons',{recursive:true});
  for(const name of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+name+'.json','{}');
  const battle=require(tmp+'/lib/battle');
  battle.simulate=(A,B)=>{
    const a=JSON.parse(JSON.stringify(A)),b=JSON.parse(JSON.stringify(B));
    for(const h of b.heroes)h.troops=0;b.troops=0;
    return {win:true,result:'win',startA:A.troops,startB:B.troops,hpA:a.troops,hpB:0,
      aLoss:0,bLoss:B.troops,deadA:0,aStats:a,bStats:b,rounds:1,roundsLog:[],preBattle:{a:[],b:[]}};
  };
  const w=require(tmp+'/lib/world'),plans=require(tmp+'/lib/army-return-plan');
  const city=5150816,uid=900005,aid=city*10+1;
  const army={armyId:aid,base:11,middle:0,front:0,state:0,resideWid:city,lastResideWid:city};
  const hero={id:11,heroId:100741,level:5,hp:300,armyId:aid,skills:[{id:200126,level:1}]};
  const c={userid:uid,serverId:1,cityWid:city,name:'测试',createTime:clock-10000,
    heroes:[hero],armies:[army],marches:[],
    builds:[{id:1,buildId:40,level:1,state:0,cityWid:city},{id:2,buildId:10,level:8,state:0,cityWid:city}],
    resTime:clock,res:{wood:100000,iron:100000,stone:100000,food:100000,money:100000,hufu:1000,
      woodMax:100000,ironMax:100000,stoneMax:100000,foodMax:100000}};
  w.upsertCharacter(c);
  assert(plans.set(army,3,1));assert(plans.set(army,4,1));
  assert.equal(plans.setting(army),'3,1;4,1;');
  assert(plans.set(army,4,0));assert.equal(army.backAfterBattle,true);
  assert(plans.set(army,4,1));assert(plans.set(army,2,1));
  assert.equal(army.backAfterBattle,false);assert.equal(army.recruitAfterReturn,true);
  assert(plans.set(army,3,1));assert.equal(army.stayAfterBattle,false);
  function arrive(){
    const m=c.marches[0];assert(m);clock=m.endTime;
    const r=w.dueMarches(clock).find(x=>x.char===c)?.result;assert(r&&r.ok,JSON.stringify(r));return r;
  }
  function sortie(){const t=w.startMarch(uid,1,aid,city+3);assert(t.ok,t.error);return arrive();}
  let hufu=c.res.hufu,r=sortie();
  assert(r.instantReturn);assert.equal(c.res.hufu,hufu-20);assert.equal(army.resideWid,city);
  assert(r.autoRecruit && r.autoRecruit.total>0,'秒回后应开始普通征兵');
  assert(hero.recruitment,'征兵应进入队列');assert.equal(c.marches.length,0);
  assert.equal(army.recruitAfterReturn,false);assert.equal(army.backAfterBattle,true);
  // 清理测试队列后，验证虎符不足时先正常返程，再征兵。
  delete hero.recruitment;hero.hp=300;c.res.hufu=0;
  plans.set(army,4,1);r=sortie();assert(!r.instantReturn);assert(r.returnMarch);
  r=arrive();assert(r.autoRecruit && r.autoRecruit.total>0);assert(hero.recruitment);
  delete hero.recruitment;hero.hp=300;c.res.hufu=100;
  plans.set(army,4,1);
  const out=w.startMarch(uid,1,aid,city+8);assert(out.ok,out.error);
  clock=out.march.beginTime+Math.max(1,Math.floor((out.march.endTime-out.march.beginTime)/2));
  const recalled=w.callBackArmy(uid,1,aid);assert(recalled.ok,recalled.error);
  assert(recalled.instantReturn);assert(recalled.instantReturn.autoRecruit?.total>0);
  assert.equal(c.res.hufu,80);assert(hero.recruitment);
  console.log('PASS 回征同时开启、虎符秒回后征兵、虎符不足普通返程、主动撤回征兵');
} finally {Date.now=realNow;fs.rmSync(tmp,{recursive:true,force:true});}
