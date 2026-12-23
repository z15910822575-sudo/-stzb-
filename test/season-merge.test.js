'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createScheduler}=require('../lib/season-merge');
const {createService}=require('../lib/season-preparation');
function fixture(dir){
 const base=Math.floor(Date.now()/1000);let clock=base;
 const map={1:{id:1,season:'s1',openTime:1,status:'smooth'},2:{id:2,season:'s2',openTime:2,status:'maintenance'}};
 const chars=new Map([['1:7',{userid:7,serverId:1,createTime:1,name:'甲',res:{hufu:123,yufu:0},heroes:[]}]]);
 const world={isRealHero:()=>true,listCharacters:id=>[...chars.values()].filter(c=>c.serverId===id),
 getCharacter:(u,s)=>chars.get(s+':'+u),ensureCharacter(u,s){const c={userid:u,serverId:s,heroes:[],res:{}};chars.set(s+':'+u,c);return {char:c};},
 createRole(u,s,name){const c=this.getCharacter(u,s);Object.assign(c,{name,createTime:2});return c;},
 birthRegions:()=>[{region_id:1}],saveChars(){},ensureRes:c=>c.res};
 const servers={get:id=>map[id],list:()=>Object.values(map),update(id,p){Object.assign(map[id],p);return {ok:true};},
  create(input){const id=Math.max(...Object.keys(map).map(Number))+1;return {ok:true,server:map[id]={...input,id}};}};
 const unions={unionOfChar:()=>null};
 const prep=createService({file:path.join(dir,'prep.json'),world,servers,unions});
 let settled=false, mailed=new Map();
 const settlement={preview:()=>({status:settled?'completed':'preview',token:'t'}),finalize(){settled=true;}};
 const mail={list:()=>[{id:10,sourceKey:'season-settlement:1:s1:1',reward:[[98,10]],title:'奖励'}],
 send(u,s,m){mailed.set(s+':'+u+':'+m.sourceKey,m);},flush(){}};
 const options={file:path.join(dir,'plans.json'),servers,world,prep,settlement,mail,now:()=>clock};
 return {map,chars,world,prep,mailed,options,at:n=>base+n-100,setTime:n=>clock=base+n-100};
}
test('scheduled settlement, merge, launch and restart',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merge-test-'));
 try{
  const f=fixture(dir),s=createScheduler(f.options);
  s.create({sources:[1],targets:[2],settleAt:f.at(110),mergeAt:f.at(120),launchAt:f.at(130)});
  s.tick();assert.equal(s.sourceLocked(1),false);
  f.setTime(110);s.tick();assert.equal(f.map[1].status,'smooth');assert.equal(s.sourceLocked(1),false);
  assert.equal(s.list()[0].state,'waitingMerge');
  f.setTime(120);s.tick();assert.equal(s.list()[0].state,'waitingLaunch',s.list()[0].error);
  assert.equal(f.map[1].status,'maintenance');assert.equal(s.sourceLocked(1),true);
  assert.equal(f.world.getCharacter(7,2).res.hufu,123);assert.equal(f.mailed.size,0);
  f.setTime(130);const restarted=createScheduler(f.options);restarted.tick();restarted.tick();
  assert.equal(restarted.list()[0].state,'completed');assert.equal(f.map[2].status,'smooth');
  assert.equal(f.map[2].openTime,f.at(130));assert.equal(restarted.sourceLocked(1),true);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('auto-create S2 at merge time and open at launch',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merge-test-'));
 try{
  const f=fixture(dir),s=createScheduler(f.options);
  const {id}=s.create({sources:[1],targetName:'S2 新服',settleAt:f.at(110),mergeAt:f.at(120),launchAt:f.at(130)});
  f.setTime(110);s.tick();assert.equal(f.map[1].status,'smooth');assert.deepEqual(s.list()[0].targets,[]);
  f.chars.get('1:7').res.hufu=456;
  f.setTime(120);s.tick();const p=s.list()[0];assert.equal(p.state,'waitingLaunch',p.error);
  assert.equal(f.map[1].status,'maintenance');assert.equal(f.map[3].name,'S2 新服');
  assert.equal(f.map[3].status,'maintenance');assert.equal(f.world.getCharacter(7,3).res.hufu,456);
  f.setTime(130);createScheduler(f.options).tick();assert.equal(f.map[3].status,'smooth');
  assert.equal(f.map[3].openTime,f.at(130));
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('settlement failure leaves source open',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merge-test-'));
 try{
  const f=fixture(dir);f.options.settlement.finalize=()=>{throw Error('settlement failure');};
  const s=createScheduler(f.options);s.create({sources:[1],settleAt:f.at(110),mergeAt:f.at(120),launchAt:f.at(130)});
  f.setTime(110);s.tick();assert.equal(s.list()[0].state,'blocked');
  assert.equal(f.map[1].status,'smooth');assert.equal(s.sourceLocked(1),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('conflicting accounts prevent plan creation and do not change servers',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merge-test-'));
 try{
  const f=fixture(dir);f.chars.set('2:7',{userid:7,serverId:2,createTime:1});
  const s=createScheduler(f.options);
  assert.throws(()=>s.create({sources:[1],targets:[2],settleAt:f.at(110),mergeAt:f.at(120),launchAt:f.at(130)}),/冲突/);
  assert.equal(f.map[1].status,'smooth');assert.equal(s.list().length,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('retry after transfer preserves destination and does not duplicate mail',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'merge-test-'));
 try{
  const f=fixture(dir),s=createScheduler(f.options);
  let first=true;const release=f.prep.release;
  f.prep.release=id=>{const result=release(id);if(first){first=false;throw Error('temporary transfer failure');}return result;};
  const {id}=s.create({sources:[1],targets:[2],settleAt:f.at(110),mergeAt:f.at(120),launchAt:f.at(130)});
  f.setTime(120);s.tick();assert.equal(s.list()[0].state,'blocked');
  const target=f.world.getCharacter(7,2);assert.ok(target.prepTransferKey);
  s.manage(id,'retry');s.tick();assert.equal(s.list()[0].state,'waitingLaunch',s.list()[0].error);
  assert.equal(f.world.getCharacter(7,2),target);assert.equal(f.mailed.size,0);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
