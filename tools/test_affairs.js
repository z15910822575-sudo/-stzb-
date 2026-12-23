'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process'),assert=require('assert');
if(!process.env.AFFAIR_TEST_CHILD){
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-affair-test-'));
  try{
    for(const name of ['lib','data','tools'])fs.cpSync(path.join(__dirname,'..',name),path.join(dir,name),{recursive:true});
    const r=cp.spawnSync(process.execPath,[path.join(dir,'tools','test_affairs.js')],{stdio:'inherit',env:{...process.env,AFFAIR_TEST_CHILD:'1'}});
    process.exitCode=r.status??1;
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
}else{
  const w=require('../lib/world'), af=require('../lib/affairs');
  const chars=w.allChars(); for(const k of Object.keys(chars))delete chars[k];
  const lands=w.lands(); for(const k of Object.keys(lands))delete lands[k];
  const make=(uid,wid)=>({userid:uid,serverId:1,cityWid:wid,name:'角色'+uid,
    createTime:Math.floor(Date.now()/1000),resTime:Math.floor(Date.now()/1000),
    res:{wood:100000,stone:100000,iron:100000,food:100000,woodMax:1000000,stoneMax:1000000,ironMax:1000000,foodMax:1000000,yufu:1000,coin:0},
    builds:[{id:1,buildId:10,cityWid:wid,level:6,state:0}],
    reserve:{count:1000,time:Math.floor(Date.now()/1000),rate:100,max:5000},
    armies:[],heroes:[],marches:[]});
  const c=make(101,3000400); chars['101:1']=c;
  // 武将 1：hp 900 / hpMax 5000；武将 2：满血用于征兵上限校验
  c.heroes=[{id:1,heroId:20000,level:20,exp:0,hp:900,hpMax:5000,policyState:0},
             {id:2,heroId:20001,level:20,exp:0,hp:5000,hpMax:5000,policyState:0}];
  const D=20000, day0=D*86400-28800;
  const t10=day0+36000, t1230=day0+45000, t1830=day0+66600;
  // 刷新批次
  assert.equal(af.list(c,t10).length,0,'12点前应无政务');
  assert.equal(af.list(c,t1230).length,3,'12点后 3 种政务');
  assert.equal(af.list(c,t1830).length,6,'18点后 6 条(2批)');
  // 政令扣除 + 士兵征召（指定武将补兵）
  const beforeDecree=require('../lib/farm').ensureFarm(c,t1230).cur;
  const sr=af.list(c,t1230).find(x=>x.type==='soldier_recruit');
  const r1=af.execute(c,sr.id,{heroId:1},t1230);
  assert(r1.ok,'士兵征召应成功');
  assert.equal(require('../lib/farm').ensureFarm(c,t1230).cur,beforeDecree-1,'应扣 1 政令');
  assert(c.heroes[0].hp>900,'武将1应补兵');
  assert.equal(af.execute(c,sr.id,{heroId:1},t1230).error,'affair_done','重复执行应拒绝');
  // 部队操演（经验）
  const ex=af.list(c,t1230).find(x=>x.type==='army_exercise');
  const e0=c.heroes[0].exp;
  const r2=af.execute(c,ex.id,{heroId:1},t1230);
  assert(r2.ok); assert(c.heroes[0].exp>e0,'操演应加经验');
  // 武将寻访（资源）
  const hv=af.list(c,t1230).find(x=>x.type==='hero_visit');
  const wood0=c.res.wood;
  const r3=af.execute(c,hv.id,{},t1230);
  assert(r3.ok); assert(c.res.wood>wood0,'寻访应加资源');
  // 政策加成：5034 操演经验 +20%（calc=2 比例）
  c.affairs=null; // 重置，重新在 t1830 刷新，取新批次操演
  c.heroes[0].policyState=2; c.heroes[0].policyFeature=9110252; c.heroes[0].policyLevel=1; c.heroes[0].policyWid=0;
  const pe=require('../lib/policy-effects');
  const eb=pe.affairExerciseExpBonus(c);
  assert(eb.ratio>0,'5034 应产生正比例加成');
  const ex2=af.list(c,t1830).find(x=>x.type==='army_exercise');
  const gain2=af.settle(c,'army_exercise',{heroId:1}).exp;
  assert(gain2>10000,'操演经验应受 5034 比例加成');
  console.log('PASS: 政务刷新 + 三种执行结算 + 政令扣除 + 5034 加成');
}
