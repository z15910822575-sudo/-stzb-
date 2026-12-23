'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {createEntitlements}=require('../lib/season-entitlements');
function fixture(dir,delivery='s2'){
 const target={id:2,season:'s2',openTime:1000},source={id:1,season:'s1',openTime:100};
 const servers={get:id=>({1:source,2:target})[id]};
 const players=[{uid:7,eligible:true,rank:'征服',renownLevel:4,reward:[[98,200]]},
  {uid:8,eligible:true,rank:'割据',reward:[[98,100]]},{uid:9,eligible:true,rank:'乱世',reward:[]},{uid:10,eligible:false,rank:'征服'}];
 const entry={status:'completed',delivery,snapshot:{recipients:players}};
 fs.writeFileSync(path.join(dir,'season_settlements.json'),JSON.stringify({'1:s1:100':entry}));
 const boxes=new Map();const box=(u,s)=>{const k=u+':'+s;if(!boxes.has(k))boxes.set(k,[]);return boxes.get(k);};
 let flushes=0,fail=false,clock=1000;
 const mail={list:(u,s)=>box(u,s).map(m=>({...m})),send(u,s,m){box(u,s).push({...m,id:123});},flush(){flushes++;if(fail)throw Error('disk');}};
 const svc=createEntitlements({directory:dir,servers,mail,now:()=>clock,rollover:()=>({findTarget:()=>null})});
 const char=u=>({userid:u,serverId:2,createTime:1000,prepTransferKey:'prep:1:s1:100:'+u+':batch'});
 return {svc,char,box,servers,setTime:t=>clock=t,setFail:f=>fail=f,flushes:()=>flushes};
}
test('S2 delivery and rank-specific pack windows',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entitlements-'));
 try{
  const f=fixture(dir);
  assert.deepEqual(Object.keys(f.svc.windows(f.char(7))).map(Number).sort((a,b)=>a-b),[704,791]);
  assert.deepEqual(Object.keys(f.svc.windows(f.char(8))).map(Number).sort((a,b)=>a-b),[704,792]);
  assert.deepEqual(Object.keys(f.svc.windows(f.char(9))).map(Number),[704]);
  assert.deepEqual(f.svc.windows(f.char(10)),{});
  assert.equal(f.svc.deliver({...f.char(7),serverId:1}),false);
  assert.equal(f.svc.deliver({...f.char(7),prepTransferKey:'prep:1:s1:100:8:batch'}),false);
  assert.equal(f.svc.deliver(f.char(7)),true);assert.equal(f.svc.deliver(f.char(7)),false);
  assert.equal(f.box(7,1).length,0);assert.deepEqual(f.box(7,2)[0].reward,[[98,200]]);
  f.setTime(87400);assert.deepEqual(Object.keys(f.svc.windows(f.char(7))).map(Number),[704]);
  f.setTime(173800);assert.deepEqual(f.svc.windows(f.char(7)),{});
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('legacy claimed or already copied rewards are not duplicated',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entitlements-'));
 try{
  const f=fixture(dir,'legacy');
  f.box(7,1).push({id:1,sourceKey:'season-settlement:1:s1:100',claimed:1});
  f.box(8,1).push({id:2,sourceKey:'season-settlement:1:s1:100',claimed:0});
  f.box(8,2).push({id:3,sourceKey:'merge:old:1:2'});
  assert.equal(f.svc.deliver(f.char(7)),false);
  assert.equal(f.svc.deliver(f.char(8)),false);
  assert.equal(f.svc.deliver(f.char(9)),true);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
test('failed mail flush is retried without duplicate delivery',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'entitlements-'));
 try{
  const f=fixture(dir);f.setFail(true);
  assert.throws(()=>f.svc.deliver(f.char(7)),/disk/);
  f.setFail(false);assert.equal(f.svc.deliver(f.char(7)),false);
  assert.equal(f.box(7,2).length,1);assert.equal(f.flushes(),2);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
