'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taishi-destroy-test-'));
(async()=>{
 let worker,siege,land,multi;
 try{
  for(const d of ['lib','config'])fs.cpSync(path.join(root,d),path.join(tmp,d),{recursive:true});
  fs.mkdirSync(path.join(tmp,'data'));
  for(const f of fs.readdirSync(path.join(root,'data'))){
   if(['servers.json','characters.json','lands.json','npc_sieges.json'].includes(f)||/^taishi_(multi_)?runtime(?:_\d+)?\.json/.test(f))continue;
   fs.symlinkSync(path.join(root,'data',f),path.join(tmp,'data',f));
  }
  for(const [f,v] of Object.entries({'servers.json':[{id:3,name:'测试三区',season:'s1'},{id:5,name:'测试五区',season:'s1'}],'characters.json':{},'lands.json':{}}))
   fs.writeFileSync(path.join(tmp,'data',f),JSON.stringify(v));
  const lib=n=>require(path.join(tmp,'lib',n));
  const world=lib('world'),camp=lib('taishi-camp'),runtime=lib('taishi-runtime');
  siege=lib('npc-siege');land=lib('land-store');multi=lib('taishi-multi-runtime');worker=lib('taishi-worker');
  const t=Math.floor(Date.now()/1000),w=camp.CAMP.wid,errors=[];
  worker.setLogger((m,l)=>{if(l!=='info')errors.push(m);});
  assert.equal(camp.destroyedCorps(3),0);
  assert(await worker.pulse(world,3,()=>{},t));
  assert(await worker.pulse(world,5,()=>{},t));
  const p=siege.prepare(camp.CAMP,3),empty={...p.enemy,waves:[],lineups:[],armyIds:[],heroes:[],soldiers:0};
  const result={win:true,enemyLoss:0,waves:[{win:true}],remainingEnemy:empty,defenderStates:[]};
  const hit=siege.apply(camp.CAMP,3,123,0,p,result,1e9);
  assert(hit.destroyed&&hit.captured);assert.equal(hit.ownerUid,0);assert.equal(hit.durability,0);
  assert.equal(world.npcCityAt(w,3),null);assert.equal(camp.active(3),false);
  assert(world.npcCityAt(w,5));assert(camp.active(5));
  assert.equal(world.sceneChange(w,0,1,{serverId:3})[14][w][0][0],2);
  assert.throws(()=>siege.apply(camp.CAMP,3,123,0,p,result,1e9));
  assert(await worker.pulse(world,3,()=>{},t+16));
  assert(runtime.workerState(3,t).squads.every(s=>!s.mission));
  assert(camp.active(5));assert.equal(camp.destroyedCorps(3),0);assert.deepEqual(errors,[]);
  // 同一军团最后一个营地消失后才增加进度。
  siege.flush();
  const raw=JSON.parse(fs.readFileSync(siege.FILE,'utf8'));
  for(const c of camp.all(3).filter(c=>c.unionId===camp.CAMP.unionId))
   raw.states['3:'+c.wid]={wid:c.wid,serverId:3,destroyedAt:t,ownerUid:0,unionId:0,revision:1};
  fs.writeFileSync(siege.FILE,JSON.stringify(raw));siege.reset();
  assert.equal(camp.destroyedCorps(3),1);assert.equal(camp.destroyedCorps(5),0);
  siege.flush();siege.reset();
  assert.equal(world.npcCityAt(w,3),null,'重载后仍然消失');
  assert.equal(siege.view(camp.CAMP,3).durability,0);
  console.log('太师营地耐久归零、地图移除、持久化及区服隔离测试通过');
 }finally{
  if(worker)worker.close();
  if(siege)siege.flush();
  if(land)land.save();
  if(multi)for(const sid of [3,5])multi.workerFlushSync(sid);
  fs.rmSync(tmp,{recursive:true,force:true});
 }
})().catch(e=>{console.error(e);process.exitCode=1;});
