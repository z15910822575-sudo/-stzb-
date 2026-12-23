'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const {createService,ROW_ID}=require('../lib/season-player-settlement');

test('login settlement row resolves assigned target and transferred S1 result',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'season-player-row-'));
 try{
  const servers={get:id=>({1:{id:1,name:'S1 黄天',season:'s1',openTime:100,status:'maintenance'},
    2:{id:2,name:'S2 黄天',season:'s2',openTime:300,status:'smooth'}})[id]||null};
  const result={key:'1:s1:100',sourceId:1,sourceName:'S1 黄天',season:'s1',openTime:100,
    status:'completed',eligible:true,name:'甲',rank:'征服',unionName:'测试盟',renownLevel:4,
    reward:[[98,200]],delivery:'s2',packs:[{id:704,name:'赛季名将卡包',duration:172800}]};
  const settlement={playerResults:uid=>Number(uid)===7?[result]:[]};
  const preparation={list:()=>({players:[{key:'1:s1:100:7',uid:7,sourceId:1,season:'s1',state:'transferred',targetId:2,batchId:'batch'}],
    batches:[{id:'batch',targets:[2]}]})};
  const svc=createService({directory,servers,settlement,preparation});
  const source=svc.rowFor(servers.get(1),7,{userid:7,serverId:1});
  assert.equal(source[0],ROW_ID);
  const sourceData=JSON.parse(source[2]);
  assert.equal(sourceData.target.status,'assigned');
  assert.equal(sourceData.target.servers[0].name,'S2 黄天');
  const target=svc.rowFor(servers.get(2),7,{userid:7,serverId:2,
    prepTransferKey:'prep:1:s1:100:7:batch'});
  assert.equal(JSON.parse(target[2]).key,'1:s1:100');
  assert.equal(svc.rowFor(servers.get(2),99,{userid:99,serverId:2}),null);
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});

test('scheduled merge target is shown before a role is assigned',()=>{
 const directory=fs.mkdtempSync(path.join(os.tmpdir(),'season-player-plan-'));
 try{
  fs.writeFileSync(path.join(directory,'season_merge_plans.json'),JSON.stringify({plans:{p:{
    id:'p',sources:[1],targets:[2],state:'waitingMerge',createdAt:10}}}));
  const servers={get:id=>({1:{id:1,name:'S1 黄天',season:'s1',openTime:100},
    2:{id:2,name:'S2 征途',season:'s2',openTime:300,status:'maintenance'}})[id]||null};
  const result={key:'1:s1:100',sourceId:1,sourceName:'S1 黄天',season:'s1',openTime:100,
    status:'completed',eligible:false,name:'乙',rank:'乱世',reward:[],delivery:'s2',packs:[]};
  const svc=createService({directory,servers,settlement:{playerResults:()=>[result]},preparation:{list:()=>({players:[],batches:[]})}});
  const row=svc.rowFor(servers.get(1),8,{userid:8,serverId:1});
  const data=JSON.parse(row[2]);
  assert.equal(data.target.status,'planned');
  assert.equal(data.target.servers[0].name,'S2 征途');
 }finally{fs.rmSync(directory,{recursive:true,force:true});}
});
