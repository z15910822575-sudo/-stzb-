'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const {create}=require('../lib/deferred-json-store');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'deferred-json-test-')),file=path.join(dir,'lands.json');
 let value={primary:1,buckets:{1:{100:{owner:9}},2:{100:{owner:7}}}};
 const write=()=>fs.writeFileSync(file,JSON.stringify({'100':{owner:value.buckets[1][100].owner,serverId:1},
  '2:100':{owner:value.buckets[2][100].owner,serverId:2}}));
 const store=create(file,()=>value,write,'lands',5);
 try{
  store.soon();
  for(let i=0;i<100&&!fs.existsSync(file);i++)await sleep(20);
  assert.deepEqual(JSON.parse(fs.readFileSync(file)),{'100':{owner:9,serverId:1},'2:100':{owner:7,serverId:2}});
  value.buckets[1][100].owner=10;store.soon();
  await sleep(8);
  value.buckets[1][100].owner=11;store.sync();
  await sleep(400);
  assert.equal(JSON.parse(fs.readFileSync(file))['100'].owner,11,'旧快照不得覆盖同步存档');
  console.log('后台存档格式及同步覆盖保护测试通过');
 }finally{store.sync();await sleep(100);fs.rmSync(dir,{recursive:true,force:true});}
})().catch(e=>{console.error(e);process.exitCode=1;});
