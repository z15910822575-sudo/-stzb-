'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'taishi-s1-servers-'));
try {
 for(const dir of ['lib','config'])fs.cpSync(path.join(root,dir),path.join(tmp,dir),{recursive:true});
 fs.mkdirSync(path.join(tmp,'data'));
 const skip=new Set(['servers.json','characters.json','lands.json','npc_sieges.json']);
 for(const f of fs.readdirSync(path.join(root,'data'))){
  if(skip.has(f)||/^taishi_(multi_)?runtime(?:_\d+)?\.json$/.test(f))continue;
  fs.symlinkSync(path.join(root,'data',f),path.join(tmp,'data',f));
 }
 for(const [f,v] of Object.entries({
  'servers.json':[{id:3,name:'功在当代',season:'s1'},{id:5,name:'测试一区',season:'s1'},
    {id:2,name:'测试二区',season:'s2'},{id:4,name:'备战区',season:'prep'}],
  'characters.json':{},'lands.json':{}
 }))fs.writeFileSync(path.join(tmp,'data',f),JSON.stringify(v));
 const world=require(path.join(tmp,'lib/world')),camp=require(path.join(tmp,'lib/taishi-camp'));
 const scope=require(path.join(tmp,'lib/land-scope')),runtime=require(path.join(tmp,'lib/taishi-runtime'));
 const multi=require(path.join(tmp,'lib/taishi-multi-runtime')),siege=require(path.join(tmp,'lib/npc-siege'));
 assert(camp.enabled(3));assert(camp.enabled(5));assert(!camp.enabled(2));assert(!camp.enabled(4));
 assert.equal(world.npcCityAt(camp.CAMP.wid,3).taishiCamp,true);
 assert.equal(world.npcCityAt(camp.CAMP.wid,2),null);
 assert.equal(camp.initialCities(3)[0].serverId,3);
 const now=Math.floor(Date.now()/1000);
 scope.run(3,()=>runtime.tick(world,3,now));
 assert(runtime.positions(now,3)[0].wid);
 assert.equal(runtime.positions(now,5).length,0);
 scope.run(5,()=>runtime.tick(world,5,now));
 assert(runtime.positions(now,5)[0].wid);
 scope.run(3,()=>multi.tick(world,3,now));
 assert(multi.visible(now,null,3).length>0);
 assert.equal(multi.visible(now,null,5).length,0);
 assert(fs.existsSync(path.join(tmp,'data/taishi_runtime_3.json')));
 assert(fs.existsSync(path.join(tmp,'data/taishi_runtime_5.json')));
 assert(fs.existsSync(path.join(tmp,'data/taishi_multi_runtime_3.json')));
 assert.equal(siege.ownerAt(camp.CAMP,3).ownerUid,0);
 const scene=scope.run(3,()=>world.scenePayload(498,498,498,498,3));
 assert(scene[14][camp.CAMP.wid]);
 assert(!world.scenePayload(498,498,498,498,2)[14][camp.CAMP.wid]);
 console.log('S1 多区太师营地与行军隔离测试通过');
}finally{fs.rmSync(tmp,{recursive:true,force:true});}
