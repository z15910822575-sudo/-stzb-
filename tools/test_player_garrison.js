'use strict';
const fs=require('fs'), os=require('os'), path=require('path'), assert=require('assert/strict');
const root=path.resolve(__dirname,'..'), tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-garrison-'));
try {
  for(const dir of ['lib','data']) fs.cpSync(path.join(root,dir),path.join(tmp,dir),{recursive:true});
  for(const file of ['characters','lands','battles']) fs.writeFileSync(path.join(tmp,'data',file+'.json'),'{}');
  const w=require(tmp+'/lib/world'), battle=require(tmp+'/lib/battle');
  const wid=3890474, sid=1;
  function make(uid,serverId=1) {
    const cityWid=3870472+uid*10000;
    const c={userid:uid,serverId,cityWid,bornWid:cityWid,name:'test'+uid,created:1,
      heroes:[{id:uid*100,heroId:100013,level:20,hp:2000,hpMax:2000,skills:[]}],
      armies:[{armyId:uid*10+1,base:uid*100,front:0,middle:0,state:0,resideWid:cityWid,lastResideWid:cityWid}],
      marches:[],builds:[],res:{},resTime:Math.floor(Date.now()/1000)};
    w.upsertCharacter(c); return c;
  }
  const attacker=make(1), defender=make(2), other=make(3,2);
  w.conquerLand(wid,defender.userid,1,sid);
  w.getLand(wid).protectEndTime=0;
  // 本测试同时验证战后占领，预先将领地耐久设为 1。
  w.getLand(wid).durability=1;
  const stay=w.stayArmy(2,sid,defender.armies[0].armyId,wid);
  assert(stay.ok);
  if(stay.march) w.dueMarches(stay.march.endTime);
  // 同坐标的另一区服使用自己的主城，避免跨服读取同一份领地归属。
  other.cityWid=wid;other.armies[0].resideWid=wid;other.armies[0].lastResideWid=wid;
  assert(w.stayArmy(3,2,other.armies[0].armyId,wid).ok);
  assert.equal(w.playerGarrisons(wid,sid,1).length,1,'跨服部队不参与接战');
  let seen=0;
  battle.simulate=(a,b)=>{
    seen=b.troops;
    for(const h of b.heroes){h.dead=100;h.wounded=100;h.troops-=200;}
    b.troops-=200;
    return {win:false,result:'draw',aLoss:0,bLoss:200,deadA:0,hpA:a.troops,hpB:b.troops,
      aStats:a,bStats:b,rounds:1,roundsLog:[]};
  };
  const army=attacker.armies[0], march={id:1,armyId:army.armyId,targetWid:wid,
    originWid:attacker.cityWid,lastWid:attacker.cityWid,marchType:1};
  let result=w.arriveMarch(attacker,army,march);
  assert(seen>0);assert.equal(result.result,'draw');assert(result.nextBattleMarch);
  assert.equal(defender.heroes[0].hp,1800);assert.equal(defender.heroes[0].wounded,100);
  assert.equal(other.heroes[0].hp,2000);assert.equal(Number(w.getLand(wid).owner),2);
  battle.simulate=(a,b)=>{
    const before=b.troops;
    for(const h of b.heroes){h.dead=h.troops;h.troops=0;h.wounded=0;}
    b.troops=0;
    return {win:true,result:'win',aLoss:0,bLoss:before,deadA:0,hpA:a.troops,hpB:0,
      aStats:a,bStats:b,rounds:1,roundsLog:[]};
  };
  result=w.arriveMarch(attacker,army,result.nextBattleMarch);
  assert(result.win);assert.equal(w.getLand(wid).owner,1);
  assert.equal(defender.heroes[0].hp,0);assert(result.defenseUpdates[0].retreat.march);
  assert.equal(defender.armies[0].state,w.ARMY_STATE.RETURN);
  defender.armies[0].state=w.ARMY_STATE.STAY;
  defender.armies[0].resideWid=wid;
  assert.equal(w.playerGarrisons(wid,sid,2).length,0,'停留不参与驻守');
  console.log('PASS 驻守接战、平局续战、战损、撤回、领地归属与跨服隔离');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
