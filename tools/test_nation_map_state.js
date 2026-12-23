'use strict';
const assert=require('assert/strict'),fs=require('fs'),vm=require('vm'),path=require('path');
const data={v:1,seq:0,nations:[{unionId:1,sid:7,state:1,title:3,color:2,capitalWid:10001,
 memberUnionIds:[1,2],unionName:'测试'}],invites:[{invite_id:5,user_id:10,target_union_id:3,union_id:1}],marks:[]};
const cities={10001:{wid:10001,city_type:8,param:10110,name:'州城',description:'幽州州府'},
 20002:{wid:20002,city_type:8,param:30001,name:'郡城',description:'郡城'}};
const states=[{wid:10001,unionId:1},{wid:20002,unionId:2}];
const world={npcCityAt:w=>cities[w],powerValue:()=>0,getCharacter:()=>null};
const unions={unionOfChar:c=>c.unionId?{id:c.unionId}:null,getUnion:id=>({name:'盟'+id}),membersOf:()=>[]};
const siege={owned:()=>states,view:()=>({unionId:1})};
const fakeFs={readFileSync:()=>JSON.stringify(data),writeFileSync:()=>{},renameSync:()=>{}};
const m={exports:{}};
vm.runInNewContext(fs.readFileSync(path.join(__dirname,'../lib/nation.js'),'utf8'),{
 module:m,exports:m.exports,__dirname:path.join(__dirname,'../lib'),
 require:n=>n==='fs'?fakeFs:n==='path'?path:n==='./world'?world:n==='./union'?unions:n==='./npc-siege'?siege:require(n.startsWith('./') ? path.resolve(__dirname,'../lib',n) : n),
 console,Date,process
});
const n=m.exports,row=n.row(data.nations[0]);
assert.equal(row[17],1);assert.equal(row[18],2);
assert.equal(n.mapState(7).cityWids.length,2);
const outsider=n.tables({serverId:7,unionId:0});
assert.equal(outsider[0][1].length,1);assert.equal(outsider[1][1].length,0);
const before=n.mapState(7).signature;states.pop();
assert.notEqual(n.mapState(7).signature,before);
console.log('PASS national map: member unions, state capitals, public rows and private invites');
