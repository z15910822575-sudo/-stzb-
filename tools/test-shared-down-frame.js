'use strict';
const assert=require('assert/strict');
const shared=require('../lib/shared-down-frame');
const {encodeDown,hexDump}=require('../lib/protocol');
for(const cmd of [90005,5028])for(const payload of [[],[[2,'Tb_world_city',[0,123,4,'汉']]],{text:'长'.repeat(5000)}]){
 const result=shared.prepare(cmd,payload);
 const expected=encodeDown(cmd,0,Buffer.from(JSON.stringify(payload),'utf8'));
 assert.deepEqual(result.frame,expected);assert.equal(result.hex,hexDump(expected));
 assert(shared.matches(result,cmd,payload));assert(!shared.matches(result,cmd,structuredClone(payload)));
 assert(!shared.matches(result,cmd===90005?5028:90005,payload));
}
assert.throws(()=>shared.prepare(1,[]));
const vision=require('../lib/vision');
const scene=[];scene[6]={};scene[14]={123:{0:[2,1,42]}};
assert(shared.canShareScene(scene));
assert.deepEqual(vision.filterChange(scene,{userid:7,serverId:1},{}),scene);
const marching=structuredClone(scene);marching[6]={9:[1,42]};
assert(!shared.canShareScene(marching));
for(const row of [{0:[3]},{0:[5]},{0:[2],1:[1]}]){
 const privateScene=structuredClone(scene);privateScene[14][123]=row;
 assert(!shared.canShareScene(privateScene));
}
console.log('PASS shared frame bytes, logs and identity checks');
