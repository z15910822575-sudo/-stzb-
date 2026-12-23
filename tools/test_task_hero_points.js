'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),a=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'task-hero-points-'));
try {
  fs.cpSync(root+'/lib',tmp+'/lib',{recursive:true});
  fs.cpSync(root+'/data',tmp+'/data',{recursive:true});
  for(const n of ['characters','lands','battles'])fs.writeFileSync(tmp+'/data/'+n+'.json','{}');
  const w=require(tmp+'/lib/world'),t=require(tmp+'/lib/task-progress'),cfg=t.config(require(tmp+'/data/tasks_native.json'));
  const id=230010415, c={userid:909011,serverId:1,cityWid:5150816,heroes:[{id:11,heroId:100013,level:10,advanceNum:1,attrs:[0,0,0,0]}],armies:[],builds:[],tasks:{[id]:{state:1}}};
  w.upsertCharacter(c);
  const row=()=>w.taskRows(c).rows.find(r=>r[2]===id);
  a.equal(row()[5],0);
  a.equal(w.configHeroPoints(c.userid,1,11,[0,0,0,0]).ok,false);
  a.equal(w.configHeroPoints(c.userid,1,11,[1000,0,0,0]).ok,false);
  a.equal(c.taskCounters?.heroPointAllocations,undefined);
  a(w.configHeroPoints(c.userid,1,11,[1,0,0,0]).ok);
  a.equal(c.taskCounters.heroPointAllocations,1);
  a.equal(row()[5],1);a.equal(Number(c.tasks[id].gotAward)||0,0);
  a(w.resetHeroPoints(c.userid,1,11).ok);a.equal(row()[5],1);
  delete c.taskCounters;c.heroes[0].attrs=[0,1,0,0];c.tasks[id]={state:1};
  a.equal(row()[5],1,'旧存档已加点补算');
  console.log('PASS 属性点分配任务、失败不计数、洗点保留进度、旧存档补算');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
