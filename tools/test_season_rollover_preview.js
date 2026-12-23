'use strict';
const assert = require('assert/strict');
const {calculate,preview} = require('../lib/season-rollover-preview');
const s={id:1,season:'s1'}, t={id:2,season:'s2'};
const chars=[{userid:42,name:'测试',createTime:1,res:{hufu:123,yufu:45,wood:900},
  heroes:[{advanceNum:2,awakeState:1,heroTypeExt:'1,2'},{advanceNum:0,heroTypeExt:''}],
  researchedSkills:{200001:{num:1,progress:100}}},{userid:43,createTime:0}];
const before=JSON.stringify(chars);
const r=calculate(s,t,chars,[{userid:42}]);
assert.equal(JSON.stringify(chars),before);
assert.equal(r.players.length,1); assert.equal(r.conflicts,1);
assert.deepEqual(r.players[0],{uid:42,name:'测试',targetExists:true,heroes:2,advanced:1,awakened:1,
  troopUnlocked:1,researched:1,currency:{hufu:123,yufu:45}});
assert.throws(()=>calculate(t,s,[],[]));
assert.throws(()=>preview(s,null,{}));
const calls=[];
assert.equal(preview(s,t,{listCharacters:id=>(calls.push(id),[])}).players.length,0);
assert.deepEqual(calls,[1,2]);
console.log('PASS S1 to S2 read-only rollover preview');
