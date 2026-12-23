'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'tianxia-daily-'));
const realNow=Date.now;
try {
  for(const d of ['lib','config'])fs.cpSync(path.join(root,d),path.join(tmp,d),{recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  for(const f of ['tianxia_cfg.json','b_class.json'])
    fs.copyFileSync(path.join(root,'data',f),path.join(tmp,'data',f));
  const open=1797985839;
  fs.writeFileSync(path.join(tmp,'data/tianxia_test_defaults.json'),JSON.stringify([{serverId:3,openTime:open,seconds:86400}]));
  fs.writeFileSync(path.join(tmp,'data/servers.json'),JSON.stringify([
    {id:3,name:'测试',season:'s1',openTime:open},{id:9,name:'其他',season:'s1',openTime:open+1}]));
  let time=open+100; Date.now=()=>time*1000;
  const load=n=>require(path.join(tmp,'lib',n));
  const p=load('tianxia-progress'),b=load('b-class');
  const empty={landLevels:Array(10).fill(0),memberCounts:[],cities:[],fertile:0,rankedUnions:0,destroyedCorps:0,nations:0};
  const run=(sid=3,s=empty)=>p.rows(b.cfg().season.progress,sid===3?open:open+1,sid,{snapshot:s,now:time});
  assert.equal(p.testSettings(3).seconds,86400);assert.equal(p.testSettings(3).startedAt,time);
  assert.equal(p.testSettings(9).enabled,false);
  const full={...empty,landLevels:[0,999999,0,0,999999]};
  let initial=run(3,full);
  assert.equal(initial.filter(r=>r.state===1).length,0,'提前满足也等待');
  assert.equal(initial[0].begin_time,time);assert.equal(initial[0].end_time,time+86400);
  assert.equal(initial[0].finish_time,0);assert.equal(initial[1].end_time,0);
  time+=86399;assert.equal(run().filter(r=>r.state===1).length,0);
  time++;let rows=run();assert.equal(rows.filter(r=>r.state===1).length,1);assert.equal(rows[1].state,0);
  assert.equal(rows[0].finish_time,rows[0].end_time);assert.equal(rows[1].end_time,time+86400);
  time+=86400;rows=run();assert.equal(rows.filter(r=>r.state===1).length,2);
  assert.equal(run(9).filter(r=>r.state===1).length,0,'区服隔离');
  p.setTestSettings(3,false,86400);time+=86400*20;
  assert.equal(run().filter(r=>r.state===1).length,2,'停用不再自动推进');
  p.setTestSettings(3,true,86400);time+=86400*20;
  assert.equal(run().filter(r=>r.state===1).length,14,'离线补齐已到期阶段');
  assert.throws(()=>p.setTestSettings(3,true,0));
  p.setTestSettings(3,true,600);
  assert.equal(p.testSettings(3).seconds,600);
  p.setTestSettings(9,true,600);
  const short=run(9);assert.equal(short[0].end_time,time+600);assert.equal(short[0].finish_time,0);
  const state=JSON.parse(fs.readFileSync(path.join(tmp,'data/tianxia_progress.json')));
  assert.equal(Object.keys(state['3:'+open].counters).length,0,'不伪造剿匪等事件计数');
  console.log('天下每日推进、停用恢复、离线补进度和区服隔离测试通过');
} finally {Date.now=realNow;fs.rmSync(tmp,{recursive:true,force:true});}
