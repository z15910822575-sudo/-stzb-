'use strict';
const assert = require('assert/strict');
const cfg = require('../data/policy_cfg.json'), heroes = require('../data/hero_cfg.json');
const e = require('../lib/policy-effects'), p = require('../lib/policy');
function card(policy,id,extra={}) {
  const row=Object.values(heroes).find(x=>Number(x.raw?.[39])===policy);
  assert(row, 'missing policy '+policy);
  return {id,heroId:row.raw[0],policyState:2,policyLevel:1,...extra};
}
const city=5000500, sub=5100500, aid=city*10+1;
const c={cityWid:city,subcities:[{wid:sub}],systemPolicies:{},heroes:[],
  armies:[{armyId:aid,front:1,middle:2,base:3,state:0}],res:{},renownCur:200000};
const target={id:1,heroId:100008,armyId:aid,hp:500};
c.heroes=[target,{id:2,heroId:100016,armyId:aid,hp:500},{id:3,heroId:100023,armyId:aid,hp:500},card(110004,4)];
let m=p.recruitModifiers(c,target);
assert.equal(m.time,1-Number(cfg.details[1100040].values.split(',')[0])/10000);
assert.equal(p.recruitModifiers(c,c.heroes[1]).time,1);
c.heroes.push(card(110069,5,{policyWid:city}));
const infantry={id:6,heroId:Number(Object.keys(heroes).find(id=>Number(heroes[id].raw?.[6])===1)),armyId:aid,hp:500};
c.heroes.push(infantry);c.armies[0].base=6;
m=p.recruitModifiers(c,infantry);
assert.equal(m.costs.wood,1-Number(cfg.details[1100690].values.split(',')[0])/10000);
assert.equal(m.costs.iron,1);
c.heroes.at(-1).policyState=1;
c.heroes[4].policyWid=sub;
assert.equal(p.recruitModifiers(c,infantry).costs.wood,1);
const b={cityWid:city,subcities:[{wid:sub}],systemPolicies:{},heroes:[card(310019,10,{policyWid:sub})]};
assert.equal(e.buildModifiers(b,{wid:city}).costs.stone,1);
assert.equal(e.buildModifiers(b,{wid:sub}).costs.stone,.9);
assert.equal(e.buildModifiers(b,{wid:sub}).costs.wood,1);
const r={cityWid:city,systemPolicies:{},heroes:[card(210001,11)]};
assert.equal(require('../lib/renown').maxRenown(r),1201200);
const tax={cityWid:city,systemPolicies:{},heroes:[card(410008,12)]};
assert.equal(p.taxAmount(tax,10000,city),10000);
assert.equal(p.taxAmount(tax,10000,0),10000+Number(cfg.details[4100080].values.split(',')[0]));
const cond={hero:card(213020,13),level:1,d:cfg.details[2130202]};
assert.equal(e.condition(c,cond),false);
c.renownCur=1500000;assert.equal(e.condition(c,cond),true);
const land={level:5};const landC={cityWid:city,systemPolicies:{},heroes:[card(310018,14)]};
const out=e.landProduction(landC,5000500,land,{wood:100});
assert(out.wood>100);
console.log('PASS hero policy scope, levels, resources, building, tax, renown and land');
const world=require('../lib/world');world.tickRes=world.saveChars=()=>{};
const appoint={cityWid:city,subcities:[{wid:sub}],forts:[{wid:5200500,type:'要塞',endTime:0}],
  systemPolicies:{},heroes:[card(110015,20,{policyState:1})],res:{}};
assert(!p.appoint(appoint,20,5200500).error);
assert.equal(appoint.heroes[0].policyWid,5200500);
assert(p.appoint(appoint,20,sub).error);
const min={cityWid:city,systemPolicies:{},heroes:[
  {id:31,heroId:100008,armyId:aid,hp:900},{id:32,heroId:100016,armyId:aid,hp:200},
  card(110163,33,{policyWid:city})],armies:[{armyId:aid,front:31,middle:32,base:0}]};
assert.equal(p.recruitModifiers(min,min.heroes[0]).cost,1);
assert.equal(p.recruitModifiers(min,min.heroes[1]).cost,.94);
console.log('PASS facility appointment and lowest-troop recruitment scope');

const cavalry=Number(Object.keys(heroes).find(id=>Number(heroes[id].raw?.[6])===3));
const combat={cityWid:city,systemPolicies:{},heroes:[{id:41,heroId:cavalry,level:20,armyId:aid},card(110066,42)],
  armies:[{armyId:aid,front:41,resideWid:city}]};
assert.equal(e.battleEffect(combat,2008,combat.heroes[0],combat.armies[0],{pve:true}).ratio,
  Number(cfg.details[1100660].values.split(',')[0])/10000);
combat.heroes[1]=card(110081,42,{policyWid:5200500});
combat.forts=[{wid:5200500,type:'要塞'}];combat.armies[0].resideWid=5200500;
assert.equal(e.battleEffect(combat,2019,combat.heroes[0],combat.armies[0],{win:true}).flat,
  -Number(cfg.details[1100810].values.split(',')[0]));
console.log('PASS battle experience and injury policy scope');

const gb=require('../lib/city-buildings'), recruitment=require('../lib/recruitment'), farm=require('../lib/farm');
const reserveChar={cityWid:city,systemPolicies:{},heroes:[card(110075,51,{policyWid:city})]};
assert.equal(e.mainReserveRate(reserveChar).flatPerHour,30);
assert.equal(recruitment.reserve(reserveChar).rate,612);
reserveChar.heroes[0].policyWid=sub;
assert.equal(recruitment.reserve(reserveChar).rate,582);
reserveChar.heroes=[card(110190,52)];
assert.equal(recruitment.reserve(reserveChar).rate,640);
const guard={cityWid:city,subcities:[{wid:sub}],builds:[{cityWid:sub,buildId:66,level:1,state:0}],
  systemPolicies:{},heroes:[card(110083,53,{policyWid:sub})]};
assert.equal(gb.guardHp(guard,sub),400);
assert.equal(gb.guardHp(guard,city),0);
guard.heroes[0].policyWid=city;
assert.equal(gb.guardHp(guard,sub),300);
const today=Math.floor(Date.now()/1000);
const decreeChar={userid:1,serverId:1,cityWid:city,systemPolicies:{},heroes:[card(210063,54),card(110361,55),card(414045,57)],
  armies:[{armyId:aid,state:0,resideWid:city,base:56}],farm:{cur:2,max:25,time:today},
  res:{},lastServantFarmDispatchTime:0};
decreeChar.heroes.push({id:56,heroId:100008,hp:500});
world.getCharacter=()=>decreeChar;
world.getLand=()=>({owner:1,serverId:1});
world.landInfo=()=>({terrain:'土地',city:false});
world.armyUnlockError=world.armyCommandCheck=()=>null;
world.startMarch=()=>({ok:true,march:{}});
const servant=farm.startServantFarm(1,1,sub,1);
assert(servant.ok);
assert.equal(decreeChar.farm.cur,1);
assert.equal(servant.servant.lastDuctFarmDecree,1);
assert.equal(decreeChar.res.coin,400);
assert.equal(e.firstServantFarmDiscount(decreeChar,today),0);
const training=farm.startArmyTraining(1,1,[sub,aid,0,1,0]);
assert(training.ok);
assert.equal(decreeChar.farm.cur,1);
assert.equal(training.army.lastDuctTrainingDecree,0);
assert.equal(training.march.farmAction.cost,3);
assert.equal(decreeChar.res.coin,400);
assert.equal(e.firstTrainingFree(decreeChar,today),false);
assert.equal(farm.startArmyTraining(1,1,[sub,aid,0,1,0]).error,'decree_not_enough');
assert.equal(farm.startServantFarm(1,1,sub+1,1).error,'decree_not_enough');
console.log('PASS reserve, city guard and first daily decree policies');
const civic={cityWid:city,subcities:[{wid:sub}],systemPolicies:{},heroes:[card(210042,61,{policyWid:sub}),
  card(410009,62,{policyWid:sub})],builds:[{cityWid:sub,buildId:20,level:1,state:0},
    {cityWid:sub,buildId:13,level:2,state:0}]};
assert.equal(gb.warehouseCapTotal(civic),10750);
assert.equal(require('../lib/economy').cityTaxBase(civic,sub),2720);
civic.heroes.forEach(h=>{h.policyWid=city;});
assert.equal(gb.warehouseCapTotal(civic),10000);
assert.equal(require('../lib/economy').cityTaxBase(civic,sub),2600);
console.log('PASS subcity warehouse and residence policy scope');
const siege=require('../lib/city-siege');
const district={cityWid:city,subcities:[{wid:sub}],systemPolicies:{},heroes:[card(110082,71,{policyWid:city})]};
assert.equal(siege.cap({char:district,wid:city,main:true},true),225);
assert.equal(siege.cap({char:district,wid:sub,main:false},true),100);
district.heroes=[card(310003,72,{policyWid:sub})];
assert.equal(siege.cap({char:district,wid:sub,main:false},true),250);
assert.equal(siege.cap({char:district,wid:sub,main:false},false),100);
assert.equal(e.firstFarmCoinBonus(decreeChar,today),4000);
world.getLand=wid=>Number(wid)===sub?{owner:1,serverId:1}:null;
world.landConfigId=()=>0;world.landLevel=()=>1;
world.allChars=()=>({test:decreeChar});world.saveCharsSoon=()=>{};
servant.servant.endTime=today-1;
assert.equal(farm.settleServantFarms().length,1);
assert.equal(decreeChar.res.coin,4400);
assert.equal(e.firstFarmCoinBonus(decreeChar,today),0);
console.log('PASS district durability and first daily farming coin reward');
const marchPolicy={systemPolicies:{},heroes:[card(110001,81)]};
assert.equal(e.marchBase(marchPolicy,[100,200]),75);
marchPolicy.heroes[0].policyLevel=10;
assert.equal(e.marchBase(marchPolicy,[100,200]),150);
marchPolicy.heroes[0].policyState=0;
assert.equal(e.marchBase(marchPolicy,[100,200]),100);
console.log('PASS average-based marching policy');
