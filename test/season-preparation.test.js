'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),os=require('node:os'),path=require('node:path');
const {allocate,inheritance,createService}=require('../lib/season-preparation');
test('allocation keeps teams together and balances units',()=>{
 const a=allocate([{id:'team',keys:['a','b']},{id:'c',keys:['c']},{id:'d',keys:['d']}],[2,3]);
 assert.equal(a.a,a.b);assert.notEqual(a.c,a.a);assert.equal(a.c,a.d);
});
test('inheritance omits temporary heroes and resets map and hero levels',()=>{
 const s=inheritance({name:'甲',res:{hufu:20,yufu:3,wood:99},heroes:[
  {heroId:1,level:50,advanceNum:2,awakeState:1},{heroId:2,seasonOnly:1}],researchedSkills:{123:{num:1,progress:100}}},()=>true);
 assert.equal(s.heroes.length,1);assert.equal(s.heroes[0].level,undefined);
 assert.equal(s.currency.wood,undefined);assert.equal(s.heroes[0].advanceNum,2);
});
test('stage, team enrollment, lock and idempotent transfer',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'prep-test-'));
 try {
 const chars=new Map([['1:10',{userid:10,serverId:1,createTime:1,name:'甲',unionId:7,res:{hufu:20},heroes:[{heroId:123,advanceNum:2}]}],
 ['1:11',{userid:11,serverId:1,createTime:1,name:'乙',unionId:7,res:{},heroes:[]}]]);
 const u={id:7,name:'测试盟',leaderUid:10,viceUid:11,serverId:1};
 const us=new Map([[7,u]]);
 const servers={get:id=>({1:{id:1,season:'s3',openTime:1,status:'maintenance'},
  2:{id:2,season:'conquest',status:'maintenance'},3:{id:3,season:'conquest',status:'maintenance'}})[id]};
 const world={isRealHero:()=>true,listCharacters:id=>[...chars.values()].filter(c=>c.serverId===id),
 getCharacter:(uid,sid)=>chars.get(sid+':'+uid),
 ensureCharacter(uid,sid){const c={userid:uid,serverId:sid,heroes:[],res:{}};chars.set(sid+':'+uid,c);return {char:c};},
 createRole(uid,sid,name){const c=this.getCharacter(uid,sid);Object.assign(c,{createTime:2,name});return c;},
 birthRegions:()=>[{region_id:1}],saveChars(){},ensureRes:c=>c.res,
 addHero(uid,sid,heroId){const hero={heroId,level:1};this.getCharacter(uid,sid).heroes.push(hero);return {hero};}};
 const unions={unionOfChar:c=>us.get(c?.unionId),createUnion(o){const u={id:8,name:o.name,serverId:o.serverId};
 us.set(8,u);world.getCharacter(o.leaderUid,o.serverId).unionId=8;return {ok:true,union:u};},
 joinDirect(id,uid){world.getCharacter(uid,2).unionId=id;return {ok:true};},appointVice(){return {ok:true};}};
 const svc=createService({file:path.join(dir,'state.json'),world,servers,unions});
 assert.equal(svc.stage(1).added,2);assert.equal(svc.stage(1).added,0);
 const {id}=svc.createBatch({season:'conquest',targets:[2,3],deadline:Math.floor(Date.now()/1000)+500});
 const p=svc.list().players[0];
 assert.throws(()=>svc.enroll({batchId:id,key:p.key,mode:'team',actorUid:99}));
 assert.equal(svc.enroll({batchId:id,key:p.key,mode:'team',actorUid:10}).count,2);
 assert.equal(svc.lock(id).count,2);
 assert.equal(svc.release(id).count,2);assert.equal(svc.release(id).count,2);
 assert.equal(world.getCharacter(10,2).heroes[0].advanceNum,2);
 assert.equal(world.getCharacter(10,2).res.hufu,20);
 assert.equal(world.getCharacter(11,2).unionId,8);
 assert.equal(world.getCharacter(10,1).unionId,7);
 } finally {fs.rmSync(dir,{recursive:true,force:true});}
});
