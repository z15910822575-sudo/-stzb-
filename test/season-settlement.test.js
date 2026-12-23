'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {calculate, createService, validateConfig} = require('../lib/season-settlement');
const config = {minHallLevel:8, conquestCapitals:5,
  alliance:[{min:0,reward:[]},{min:1,reward:[[98,200]]},{min:5,reward:[[98,600]]}],
  personal:[{min:0,reward:[]},{min:1,reward:[[98,100]]}]};
function fixture() {
  return {server:{id:1,season:'s1',openTime:100}, config,
    unions:[{id:10,name:'甲盟'},{id:20,name:'乙盟'}],
    capitals:[{unionId:10,national:true}, ...Array.from({length:4},()=>({unionId:10,national:false})),
      ...Array.from({length:5},()=>({unionId:20,national:false}))],
    characters:[{userid:1,name:'甲',unionId:10,hall:8,level:2},
      {userid:2,name:'乙',unionId:10,hall:7,level:2},
      {userid:3,name:'丙',unionId:20,hall:8,level:1},
      {userid:4,name:'丁',unionId:0,hall:8,level:1}],
    hallLevel:c=>c.hall,renownLevel:c=>c.level};
}
test('capitals, Luoyang, eligibility and personal rewards',()=>{
  const s=calculate(fixture());
  assert.equal(s.standings[0].rank,'征服');
  assert.equal(s.standings[1].rank,'割据');
  assert.equal(s.standings[1].effective,3);
  assert.deepEqual(s.recipients[0].reward,[[98,700]]);
  assert.deepEqual(s.recipients[1].reward,[]);
  assert.deepEqual(s.recipients[3].reward,[[98,100]]);
});
test('invalid configuration rejected',()=>{
  assert.deepEqual(validateConfig(config),[]);
  assert.ok(validateConfig({...config,personal:[{min:0,reward:[[12345,1]]}]}).length);
});
test('stale preview rejected, failed delivery resumes without duplicate mail',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'settlement-test-'));
  try {
    const input=fixture(), sent=new Map(); input.server.season='s2'; let fail=true;
    const mail={send(uid,sid,o){const k=[uid,sid,o.sourceKey].join(':');if(!sent.has(k))sent.set(k,o);},
      flush(){if(fail)throw Error('disk failure');}};
    const svc=createService({directory:dir,mail,inputs:()=>input});
    const p=svc.preview(input.server);
    input.characters[0].hall=7;
    assert.throws(()=>svc.finalize(input.server,p.token,1),/预览已变化/);
    input.characters[0].hall=8;
    assert.throws(()=>svc.finalize(input.server,p.token,2),/确认区服/);
    assert.throws(()=>svc.finalize(input.server,p.token,1),/disk failure/);
    assert.equal(svc.preview(input.server).status,'delivering');
    assert.equal(sent.size,3);
    input.characters[0].hall=1; fail=false;
    assert.equal(svc.finalize(input.server,p.token,1).status,'completed');
    assert.equal(sent.size,3);
    assert.equal(svc.finalize(input.server,p.token,1).alreadyCompleted,true);
    assert.equal(svc.preview(input.server).snapshot.recipients[0].hall,8);
    assert.equal(svc.preview({...input.server,openTime:101}).status,'preview');
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});

test('settlement notifies only after durable delivery and never on completed retry',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'settlement-notify-'));
  try {
    const input=fixture(), notices=[]; input.server.season='s2'; let flushed=false,fail=true;
    const mail={send(uid,sid,o){return {id:uid,from:o.from,title:o.title,time:100};},
      flush(){if(fail)throw Error('disk failure');flushed=true;}};
    const svc=createService({directory:dir,mail,inputs:()=>input,notify(uid,sid,m,row){
      assert(flushed);assert.equal(row[0],2147000001);notices.push([uid,sid,m.id,row]);}});
    const p=svc.preview(input.server);
    assert.throws(()=>svc.finalize(input.server,p.token,1),/disk failure/);
    assert.equal(notices.length,0);fail=false;
    svc.finalize(input.server,p.token,1);
    assert.deepEqual(notices.map(x=>x[0]),[1,3,4]);
    svc.finalize(input.server,p.token,1);assert.equal(notices.length,3);
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
test('S1 settlement freezes rewards without sending mail in S1',()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'settlement-s2-'));
  try{
    const input=fixture(),mail={send(){throw Error('S1 must not receive mail');},flush(){throw Error('unexpected flush');}};
    const svc=createService({directory:dir,mail,inputs:()=>input});
    const p=svc.preview(input.server);
    assert.equal(svc.finalize(input.server,p.token,1).status,'completed');
    const entry=JSON.parse(fs.readFileSync(path.join(dir,'season_settlements.json')))[p.key];
    assert.equal(entry.delivery,'s2');
    assert.deepEqual(entry.snapshot.recipients[0].reward,[[98,700]]);
  }finally{fs.rmSync(dir,{recursive:true,force:true});}
});

test('player result lookup returns only the account result and S1 pack windows',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'settlement-player-view-'));
 try{
  const input=fixture(),servers={get:id=>({id,name:id===1?'S1 测试服':`${id}服`})};
  const mail={send(){throw Error('S1 must not receive mail');},flush(){throw Error('unexpected flush');}};
  const svc=createService({directory:dir,mail,inputs:()=>input,servers});
  const preview=svc.preview(input.server);
  svc.finalize(input.server,preview.token,1);
  const first=svc.playerResults(1);
  assert.equal(first.length,1);
  assert.equal(first[0].sourceName,'S1 测试服');
  assert.equal(first[0].rank,'征服');
  assert.deepEqual(first[0].packs.map(p=>p.id),[704,791]);
  assert.deepEqual(first[0].reward,[[98,700]]);
  assert.deepEqual(svc.playerResults(3)[0].packs.map(p=>p.id),[704,792]);
  assert.deepEqual(svc.playerResults(2)[0].packs,[]);
  assert.deepEqual(svc.playerResults(999),[]);
  assert.equal(Object.hasOwn(first[0],'snapshot'),false);
  assert.equal(Object.hasOwn(first[0],'token'),false);
 }finally{fs.rmSync(dir,{recursive:true,force:true});}
});
