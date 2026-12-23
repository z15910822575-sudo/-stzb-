'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process'),assert=require('assert');
if(!process.env.HOLDOUT_TEST_CHILD){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-holdout-test-'));
  try{
    for(const name of ['lib','data','tools'])fs.cpSync(path.join(__dirname,'..',name),path.join(dir,name),{recursive:true});
    const r=cp.spawnSync(process.execPath,[path.join(dir,'tools','test_holdout.js')],{stdio:'inherit',env:{...process.env,HOLDOUT_TEST_CHILD:'1'}});
    process.exitCode=r.status??1;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}else{
  const w=require('../lib/world'), cs=require('../lib/city-siege');
  const chars=w.allChars(); for(const k of Object.keys(chars))delete chars[k];
  const lands=w.lands(); for(const k of Object.keys(lands))delete lands[k];
  const make=(uid,wid)=>({userid:uid,serverId:1,cityWid:wid,name:'角色'+uid,
    createTime:Math.floor(Date.now()/1000),resTime:Math.floor(Date.now()/1000),
    res:{wood:1e6,stone:1e6,iron:1e6,food:1e6,woodMax:2e6,stoneMax:2e6,ironMax:2e6,foodMax:2e6,yufu:1000},
    builds:[{id:1,buildId:10,cityWid:wid,level:6,state:0}],
    armies:[],heroes:[],marches:[]});
  const a=make(101,3000400), e=make(103,3200400);
  chars['101:1']=a; chars['103:1']=e;
  const site=cs.at(a.cityWid,1);
  assert(site,'site 应存在');
  assert.equal(cs.holdoutStatus(a).state,'none');
  const r1=cs.startHoldout(a);
  assert(r1.ok); assert.equal(r1.status.state,'preparing'); assert.equal(r1.prepareSecs,10800);
  assert.equal(cs.startHoldout(a).error,'holdout_busy');
  assert(cs.cancelHoldout(a).ok); assert.equal(cs.holdoutStatus(a).state,'none');
  cs.startHoldout(a); a.holdout.prepareEnd=0;
  assert.equal(cs.holdoutStatus(a).state,'holding');
  assert(cs.holdoutBlocksArmyAction(a));
  assert.equal(cs.allowed(site,a.cityWid,e).error,'land_protected');
  a.holdout.holdEnd=0;
  assert.equal(cs.holdoutStatus(a).state,'cooldown');
  assert.equal(cs.startHoldout(a).error,'holdout_busy');
  a.holdout.cooldownEnd=0;
  assert.equal(cs.holdoutStatus(a).state,'none');
  assert(cs.startHoldout(a).ok);
  cs.cancelHoldout(a);
  a.heroes=[{id:1,heroId:1,policyState:2,policyFeature:110005,policyLevel:1,policyWid:0}];
  const pe=require('../lib/policy-effects');
  assert(pe.holdoutDurationDelta(a)>0,'1011 加成应为正');
  const r2=cs.startHoldout(a);
  assert(r2.durationSecs>18000,'1011 应延长坚守时长');
  console.log('PASS: holdout 状态机 + 免战 + 1011 政策加成');
}
