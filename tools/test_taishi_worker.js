'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taishi-worker-test-'));
(async()=>{
 let worker;
 try{
  for(const d of ['lib','config'])fs.cpSync(path.join(root,d),path.join(tmp,d),{recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  const skip=new Set(['servers.json','characters.json','lands.json','npc_sieges.json']);
  for(const f of fs.readdirSync(path.join(root,'data'))){
   if(skip.has(f)||/^taishi_(multi_)?runtime(?:_\d+)?\.json$/.test(f))continue;
   fs.symlinkSync(path.join(root,'data',f),path.join(tmp,'data',f));
  }
  for(const [f,v] of Object.entries({
   'servers.json':[{id:3,name:'测试一',season:'s1'},{id:5,name:'测试二',season:'s1'},{id:2,name:'S2',season:'s2'}],
   'characters.json':{},'lands.json':{}
  }))fs.writeFileSync(path.join(tmp,'data',f),JSON.stringify(v));
  const world=require(path.join(tmp,'lib/world')),scope=require(path.join(tmp,'lib/land-scope'));
  const single=require(path.join(tmp,'lib/taishi-runtime')),multi=require(path.join(tmp,'lib/taishi-multi-runtime'));
  const battle=require(path.join(tmp,'lib/battle'));
  battle.simulate=()=>{throw Error('主线程不应模拟太师战斗');};
  worker=require(path.join(tmp,'lib/taishi-worker'));
  const errors=[],events=[];worker.setLogger((m,level)=>{if(level!=='info')errors.push(m);});
  const t=Math.floor(Date.now()/1000);
  assert(await worker.pulse(world,3,e=>events.push(e),t),errors.join('\n'));
  assert(single.workerSlot(3,0).mission);
  assert(await worker.pulse(world,5,e=>events.push(e),t),errors.join('\n'));
  assert(single.workerSlot(5,0).mission);
  assert(await worker.pulse(world,3,e=>events.push(e),t+200),errors.join('\n'));
  const s=single.workerState(3,t).squads;
  const ms=Object.values(multi.workerState(3,t).teams).flat();
  assert([...s.map(x=>x.mission),...ms.map(x=>x.m)].some(m=>m?.settled),'到点队伍应由 Worker 结算');
  assert.equal(single.workerSlot(5,0).mission.settled,false,'不同区服独立');
  assert(worker.stats().battles>0,'应在 Worker 执行真实战斗');
  assert(worker.stats().threadId>0);
  assert.equal(errors.length,0,errors.join('\n'));
  assert(fs.existsSync(path.join(tmp,'data/taishi_multi_runtime_3.json')));
  assert(fs.existsSync(path.join(tmp,'data/taishi_multi_runtime_5.json')));
  console.log('Worker 调度、战斗、跨区隔离和主线程保护测试通过');
 }finally{
  if(worker){
   worker.close();
   require(path.join(tmp,'lib/land-store')).save();
   require(path.join(tmp,'lib/npc-siege')).flush();
   const m=require(path.join(tmp,'lib/taishi-multi-runtime'));
   for(const sid of [3,5])m.workerFlushSync(sid);
  }
  fs.rmSync(tmp,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
