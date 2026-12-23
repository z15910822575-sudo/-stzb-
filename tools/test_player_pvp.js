'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-pvp-'));
try {
  for(const dir of ['lib','data'])fs.cpSync(path.join(root,dir),path.join(tmp,dir),{recursive:true});
  for(const file of ['characters','lands','battles'])fs.writeFileSync(path.join(tmp,'data',file+'.json'),'{}');
  const w=require(tmp+'/lib/world'),battle=require(tmp+'/lib/battle'),schema=require(tmp+'/lib/schema99991');
  const city=3890474,sid=1;
  function make(uid,cityWid,serverId=1) {
    const c={userid:uid,serverId,cityWid,name:'p'+uid,created:1,durability:1600,durabilityMax:1600,
      heroes:[{id:123456,heroId:100013,level:20,hp:2000,hpMax:2000,skills:[]}],
      armies:[{armyId:cityWid*10+1,base:123456,front:0,middle:0,state:0,resideWid:cityWid,lastResideWid:cityWid}],
      marches:[],builds:[10,40,42,44].map((buildId,i)=>({id:i+1,buildId,level:1,cityWid})),res:{},resTime:Math.floor(Date.now()/1000)};
    w.upsertCharacter(c);return c;
  }
  const a=make(1,3870472),d=make(2,city),cross=make(3,city,2);
  const realSim=battle.simulate;
  const started=w.startMarch(1,sid,a.armies[0].armyId,city+1);
  assert(started.ok,JSON.stringify(started));assert.equal(started.march.targetWid,city);
  a.marches=[];a.armies[0].state=0;a.armies[0].resideWid=a.cityWid;
  const guards=w.playerGarrisons(city,sid,1);
  assert.equal(guards.length,1,'主城待命部队参战，隔离其他区服');
  assert.notEqual(guards[0].combatHeroes[0].id,a.heroes[0].id,'双方实例编号相同也能独立战斗');
  assert.equal(w.playerGarrisons(city+1,sid,1).length,1,'主城附属格使用同一守军');
  assert.equal(w.startMarch(2,sid,d.armies[0].armyId,city+1).error,'friendly_land');
  battle.simulate=(x,y)=>{
    assert(y.heroes[0].id<0);assert.notEqual(x.heroes[0].id,y.heroes[0].id);
    for(const h of y.heroes){h.dead=100;h.wounded=100;h.troops-=200;} y.troops-=200;
    return {win:false,result:'draw',aLoss:0,bLoss:200,deadA:0,hpA:x.troops,hpB:y.troops,
      aStats:x,bStats:y,rounds:1,roundsLog:[]};
  };
  const army=a.armies[0],m={id:1,armyId:army.armyId,targetWid:city,originWid:a.cityWid,lastWid:a.cityWid,marchType:1};
  let r=w.arriveMarch(a,army,m);
  assert.equal(r.result,'draw');assert(r.nextBattleMarch);assert.equal(d.heroes[0].hp,1800);
  assert.equal(cross.heroes[0].hp,2000);assert.equal(w.getLand(city),null);
  assert.equal(w.listBattles(1).length,1);assert.equal(w.listBattles(2).length,1);
  let report=w.getBattle(r.defenseUpdates[0].battleIds[0]);
  assert.equal(report.defenderView,true);assert.equal(w.battleResultCode(report),6);
  assert.equal(w.battleReportOf(report,d).attack_role_id,'1');
  assert.equal(w.battleReportOf(report,d).defend_role_id,'2');
  assert(schema.battleIndexRow(report));assert(w.battleReportString(report).includes('5p'));
  battle.simulate=(x,y)=>{
    const before=y.troops;for(const h of y.heroes){h.dead=h.troops;h.troops=0;h.wounded=0;}y.troops=0;
    return {win:true,result:'win',aLoss:0,bLoss:before,deadA:0,hpA:x.troops,hpB:0,
      aStats:x,bStats:y,rounds:1,roundsLog:[]};
  };
  r=w.arriveMarch(a,army,r.nextBattleMarch);
  assert(r.win);assert(r.returnMarch);assert.equal(d.heroes[0].hp,0);assert.equal(cross.heroes[0].hp,2000);
  assert.equal(w.getLand(city),null,'主城不得变成普通领地');
  assert(d.durability<1600);assert.equal(w.listBattles(2).length,2);
  report=w.getBattle(r.defenseUpdates[0].battleIds[0]);assert.equal(w.battleResultCode(report),0);
  assert.equal(w.battleResultCode(w.getBattle(r.battleIds[0])),1);
  const idx=schema.tableIndex(d);
  assert.equal(idx.Tb_battle_report_defend.length,2);
  assert.equal(idx.Tb_battle_report_attack.length,0);
  battle.simulate=realSim;
  const a2=make(4,3900472),d2=make(5,3920474);
  const real=w.arriveMarch(a2,a2.armies[0],{id:1,armyId:a2.armies[0].armyId,targetWid:d2.cityWid,originWid:a2.cityWid,lastWid:a2.cityWid,marchType:1});
  assert(real.ok);assert.equal(real.defenseUpdates.length,1);
  assert.equal(w.listBattles(5).length,1);assert.equal(w.getLand(d2.cityWid),null);
  assert(w.battleReportString(w.getBattle(real.battleIds[0])).includes('5p'));
  console.log('PASS 主城接战、九格、同编号武将、双方战报、续战、城防与跨服隔离');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
