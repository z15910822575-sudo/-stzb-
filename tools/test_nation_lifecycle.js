'use strict';
const assert = require('assert/strict');
const fs = require('fs'), path = require('path'), vm = require('vm'), os = require('os');
const root = path.resolve(__dirname, '..');

function fixture() {
  const data = { v: 1, seq: 0, nations: [], invites: [], marks: [] };
  const cities = [10001,20002,30003].map((wid,i)=>({wid,city_type:8,param:100+i,name:'城'+i}));
  const states = cities.map((c,i)=>({wid:c.wid,unionId:i+1}));
  const unions = Object.fromEntries([1,2,3].map(id=>[id,{id,serverId:1,level:25,leaderUid:id*11,name:'盟'+id}]));
  const chars = Object.fromEntries([1,2,3].map(id=>[id*11,{userid:id*11,serverId:1,unionId:id}]));
  const world = {getCharacter:id=>chars[id],npcCityAt:id=>cities.find(c=>c.wid===Number(id)),
    mapCities:()=>cities,junxianAt:x=>({junxian_id:x}),regionAt:()=>({name:'幽州'})};
  const union = {unionOfChar:c=>unions[c?.unionId],getUnion:id=>unions[id]};
  const siege = {owned:()=>states,view:c=>states.find(s=>s.wid===c.wid)||{}};
  const m={exports:{}};
  vm.runInNewContext(fs.readFileSync(path.join(root,'lib/nation.js'),'utf8'),{
    module:m,exports:m.exports,__dirname:path.join(root,'lib'),Date,process,
    require:n=>n==='fs'?{readFileSync:()=>JSON.stringify(data),writeFileSync:()=>{},renameSync:()=>{}}
      :n==='path'?path:n==='./world'?world:n==='./union'?union:n==='./npc-siege'?siege
      :n==='./nation-strategies'?{advance:()=>false}:require(n)
  });
  return {n:m.exports,data,states,unions,chars};
}

{
  const {n,data,states,unions,chars}=fixture();
  assert.equal(n.establish(11,1,['燕',2,99999]).error,'capital_required');
  const a=n.establish(11,1,['燕',2,10001]); assert.equal(a.ok,true);
  assert.equal(a.wait,n.ESTABLISH_WAIT_SECONDS);
  assert.equal(n.mapState(1).pending.length,1);
  assert.equal(n.pendingEvents().filter(e=>e.kind==='start').length,1);
  a.nation.readyAt=1; n.tick(); assert.equal(a.nation.state,1);
  assert.equal(n.pendingEvents().filter(e=>e.kind==='success').length,1);
  n.tick(); assert.equal(n.pendingEvents().filter(e=>e.kind==='success').length,1);
  const b=n.establish(33,1,['晋',3,30003]); assert.equal(b.ok,true);
  b.nation.readyAt=1; n.tick();
  const first=n.invite(11,1,[2]); assert.equal(first.ok,true);
  const second=n.invite(33,1,[2]); assert.equal(second.ok,true);
  assert.equal(n.dealInvite(22,1,[first.inviteId,1]).ok,true);
  assert.equal(n.ofUnion(2,1).unionId,1);
  assert.equal(n.ofChar(chars[22]).unionId,1);
  assert.equal(n.dealInvite(22,1,[second.inviteId,1]).error,'already_nation');
  assert.equal(n.establish(22,1,['秦',4,20002]).error,'already_nation');
  assert.equal(n.moveCapital(22,1,[20002]).ok,false);
  assert.equal(n.invite(22,1,[3]).ok,false);
  assert.equal(n.removeUnion(22,1,[3]).ok,false);
  assert.equal(n.startStrategy(22,1,[1]).ok,false);
  assert.equal(n.markClear(22,1).ok,false);
  assert.equal(n.quitNation(11,1).error,'main_union_cannot_quit');
  assert.equal(n.moveCapital(11,1,[99999]).ok,false);
  assert.equal(n.quitNation(22,1).ok,true);
  assert.equal(n.ofUnion(2,1),null);
  assert.equal(n.dealInvite(22,1,[second.inviteId,1]).ok,true);
  n.onUnionDissolved(3,1);
  assert.equal(n.ofUnion(2,1),null);
  assert.equal(n.publicNations(1).length,1);
  assert.equal(n.moveCapital(11,1,[10001]).ok,true);
}
{
  const {n,data,states,chars,unions}=fixture();
  const a=n.establish(11,1,['燕',2,10001]); a.nation.readyAt=1;
  chars[11].fallen=true; n.tick(); assert.equal(n.ofUnion(1,1),null);
  chars[11].fallen=false;
  const b=n.establish(11,1,['燕',2,10001]); b.nation.readyAt=1;
  states[0].unionId=2; n.tick(); assert.equal(n.ofUnion(1,1),null);
  states[0].unionId=1;
  const c=n.establish(11,1,['燕',2,10001]); c.nation.readyAt=1;
  unions[1].leaderUid=22; n.tick(); assert.equal(n.ofUnion(1,1),null);
  unions[1].leaderUid=11;
  const d=n.establish(11,1,['燕',2,10001]); d.nation.readyAt=1;
  unions[1].level=0; n.tick(); assert.equal(n.ofUnion(1,1),null);
}
{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-nation-test-'));
  try {
    fs.mkdirSync(path.join(dir,'lib'));fs.mkdirSync(path.join(dir,'data'));
    fs.copyFileSync(path.join(root,'lib/union.js'),path.join(dir,'lib/union.js'));
    fs.writeFileSync(path.join(dir,'data/unions.json'),JSON.stringify({seq:1,unions:{1:{id:1,serverId:1,leaderUid:11,level:25,name:'测试'}}}));
    fs.writeFileSync(path.join(dir,'lib/world.js'),`const chars=[{userid:11,serverId:1,unionId:1},{userid:22,serverId:1,unionId:1}];module.exports={getCharacter:id=>chars.find(c=>c.userid===Number(id)),listCharacters:()=>chars,saveChars:()=>{},tickRes:()=>{}};`);
    fs.writeFileSync(path.join(dir,'lib/nation.js'),`module.exports={pending:true,isEstablishing(){return this.pending},onUnionDissolved(){this.dissolved=true}};`);
    const nation=require(path.join(dir,'lib/nation.js')),u=require(path.join(dir,'lib/union.js'));
    assert.equal(u.transferLeader(11,1,22).error,'nation_establishing');
    assert.equal(u.beginDemise(11,1,22).error,'nation_establishing');
    assert.equal(u.quit(11,1).error,'nation_establishing');
    assert.equal(u.setLeader(1,22).error,'nation_establishing');
    nation.pending=false;
    assert.equal(u.transferLeader(11,1,22).ok,true);
    assert.equal(u.dissolveUnion(1).ok,true);assert.equal(nation.dissolved,true);
  } finally { fs.rmSync(dir,{recursive:true,force:true}); }
}
console.log('PASS nation lifecycle: membership, permissions, countdown, capital and union dissolution');
