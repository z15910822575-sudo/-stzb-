'use strict';
const fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'wound-return-'));
try {
  const root=path.resolve(__dirname,'..');
  for(const dir of ['lib','data','cfg']) if(fs.existsSync(path.join(root,dir)))
    fs.cpSync(path.join(root,dir),path.join(tmp,dir),{recursive:true});
  const file=path.join(tmp,'data/characters.json');
  const c=Object.values(JSON.parse(fs.readFileSync(file)))[0];
  c.heroes=[]; c.armies=[]; c.marches=[];
  fs.writeFileSync(file,JSON.stringify({[c.userid+':'+c.serverId]:c}));
  const w=require(path.join(tmp,'lib/world')), battle=require(path.join(tmp,'lib/battle'));
  const rec=require(path.join(tmp,'lib/recruitment'));
  const ch=w.getCharacter(c.userid,c.serverId);
  const ids=[100003,100160,100700].map(id=>w.addHero(c.userid,c.serverId,id,{level:5}).hero.id);
  const army={armyId:999,front:ids[0],middle:ids[1],base:ids[2],resideWid:ch.cityWid};
  ch.armies.push(army);
  for(const h of ch.heroes) h.hp=300;
  const enemyHeroes=[100003,100160,100700].map((id,i)=>({id:-i-1,heroId:id,level:5,hp:10000,pos:['front','middle','base'][i],skills:[{id:0}]}));
  const side=battle.sideStats(enemyHeroes,0,100);
  for(const h of side.heroes){h.atk=1000000;h.spd=1000000;h.range=5;}
  const result=w.resolveBattle(ch,army,123456,1,{enemy:{level:1,waves:[side.troops],soldiers:side.troops},defenderStates:[side]});
  assert.equal(result.result,'lose');
  assert(result.perHero.some(h=>h.wounded>0),'战败应保留伤兵');
  const down=ch.heroes.find(h=>h.hp===0);
  assert(down && down.hurtEndTime>Date.now()/1000,'兵力归零应有重伤倒计时');
  w.refreshArmyTroops(ch,army); rec.settle(ch,w.heroHpMax);
  assert.equal(down.hp,0,'重伤期间不能立即补兵');
  const living=ch.heroes.find(h=>h.id!==down.id);
  living.hp=30;living.wounded=25;living.hurtEndTime=0;
  rec.settle(ch,w.heroHpMax);w.refreshArmyTroops(ch,army);
  assert.equal(living.hp,30,'存活低兵力不能自动补到100');
  w.settleHome(ch,army);
  assert.equal(living.hp,55);assert.equal(living.wounded,0);assert.equal(down.hp,0);
  down.hurtEndTime=Math.floor(Date.now()/1000)-1;
  rec.settle(ch,w.heroHpMax);assert(down.hp>=100);assert.equal(down.hurtEndTime,0);
  console.log('PASS 战败伤兵、重伤计时、低兵力与返城恢复');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
