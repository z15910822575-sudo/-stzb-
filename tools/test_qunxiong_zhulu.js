'use strict';
const assert=require('assert');
const fs=require('fs'), os=require('os'), path=require('path');
const theme=require('../lib/qunxiong-zhulu'), servers=require('../lib/servers');
const originalGet=servers.get.bind(servers);
servers.get=id=>Number(id)===98765?{id:98765,season:'s2',scenario:'qunxiong_zhulu'}:
  Number(id)===98766?{id:98766,season:'s2'}:originalGet(id);
const world=require('../lib/world');
const make=(uid,region,merit=0)=>({userid:uid,serverId:98765,regionId:region,res:{wu_xun_total:merit}});
assert.equal(theme.faction(make(1,3)).id,'cao');
assert.equal(theme.faction(make(2,6)).id,'cao');
assert.equal(theme.faction({...make(3,3),serverId:98766}),null);
assert.equal(world.birthRegions(98765).length,9);
assert(world.birthRegions(98765).some(r=>r.region_id===3));
assert(!world.birthRegions(98766).some(r=>r.region_id===3));
for(const f of theme.cfg.factions){
  const city=world.mapCities().find(c=>c.wid===f.capital);
  assert.equal(theme.cityScore(city),50);
  assert([5,18].includes(require('../data/economy_market.json')[f.market].type));
}
const characters=[make(1,3,60000),make(2,3,49000),make(3,10,80000),make(4,5,90000)];
const cities=[{wid:4970652,city_type:8,description:'兖州州府'},
  ...Array.from({length:16},(_,i)=>({wid:100+i,city_type:8,description:'某郡城，郡治之所在'})),
  {wid:999,city_type:8,description:'中型城池'}];
const states=Object.fromEntries(cities.map(c=>[c.wid,{unionId:1,capturedBy:1,qunxiongFaction:'cao'}]));
const input={server:{id:98765,season:'s2',openTime:1},characters,unions:[],cities,states,
  hallLevel:()=>8,renownLevel:()=>8};
let result=theme.calculate(input);
assert.equal(result.standings[0].score,290);
assert.equal(result.recipients[0].rank,'征服');
assert.deepEqual(result.recipients[0].packs.map(p=>[p.id,p.free]),[[791,5],[704,5]]);
assert.equal(result.recipients[1].rank,'乱世');
assert.equal(result.recipients[2].rank,'乱世');
result=theme.calculate({...input,cities:cities.slice(0,1)});
assert.equal(result.recipients[0].rank,'割据');
assert.deepEqual(result.recipients[0].packs,[{id:792,total:20,free:0}]);
assert.equal(theme.calculate({...input,hallLevel:()=>7}).recipients[0].eligible,false);
assert.equal(theme.recruitTime(make(1,3)),0.9);
assert.deepEqual(theme.farmReward(make(1,3),{wood:100}),{wood:150});
assert.equal(theme.landLimit(make(1,4)),12);
assert.equal(theme.energy(make(1,7)),200000);
assert.equal(theme.trainingRatio(make(1,12)),0.5);
const fort=require('../lib/fort'), protection=require('../lib/nation-protection');
const biao=make(10,13), normal=make(11,3), yan=make(12,11);
assert.equal(theme.fortBonus(biao),50);
assert.equal(theme.campDiscount(biao),1);
assert.equal(theme.towerBonus(biao),1);
assert.equal(theme.constructionReduction(yan),1800);
const f={wid:1000101,configId:1,type:'要塞',durability:100};
assert.equal(fort.durability(biao,f),Math.min(fort.levelStats(biao,f).durability,150));
fort.damage(biao,f,20);
assert.equal(fort.durability(biao,f),130);
assert.equal(fort.used({...biao,forts:[{configId:202,buildPoint:10}]}),9);
assert.equal(fort.used({...normal,forts:[{configId:202,buildPoint:10}]}),10);
assert.equal(protection.factionBuildSeconds(normal,1000101,3600),3600);
assert.equal(protection.factionBuildSeconds(yan,1000101,3600),3600);
// 国家保护范围内生效，范围外及非本阵营保持原工期。
{
  const union=require('../lib/union'), nation=require('../lib/nation'), siege=require('../lib/npc-siege');
  const stubs=[
    [world,'junxianAt',()=>({junxian_id:999,name:'测试郡'})],
    [world,'mapCities',()=>[{wid:1000101,city_type:8,param:1,name:'测试城'}]],
    [world,'npcCityAt',()=>({wid:1000101})],
    [union,'unionOfChar',()=>({id:999})],
    [nation,'ofUnion',()=>({unionId:999,state:1,capitalWid:1000101})],
    [nation,'activeNations',()=>[{unionId:999,state:1,capitalWid:1000101}]],
    [siege,'owned',()=>[{wid:1000101,unionId:999}]]
  ];
  const saved=stubs.map(([o,k])=>o[k]);
  try {
    stubs.forEach(([o,k,v])=>o[k]=v);
    assert.equal(protection.factionBuildSeconds(yan,1000101,3600),1800);
    assert.equal(protection.factionBuildSeconds(yan,1000101,600),1);
    assert.equal(protection.factionBuildSeconds(normal,1000101,3600),3600);
  } finally {stubs.forEach(([o,k],i)=>o[k]=saved[i]);}
}


assert.equal(theme.recruitCost(make(1,10),{heroType:3}),0.9);
assert.equal(theme.recruitCost(make(1,10),{heroType:1}),1);
const regionAt=world.regionAt;
try {
  world.regionAt=()=>({id:13});
  assert.equal(theme.landProduction(make(1,13),1000101,{wood:100}).wood,130);
  world.regionAt=()=>({id:3});
  assert.equal(theme.landProduction(make(1,13),1000101,{wood:100}).wood,100);
} finally { world.regionAt=regionAt; }
const gates=require('../lib/qunxiong-map'),scope=require('../lib/land-scope');
assert.equal(gates.gates(98765).length,3);
assert.equal(gates.gates(98766).length,0);
assert.equal(world.npcCityAt(6160607,98765).name,'考城');
assert.equal(world.npcCityAt(6160607,98766),null);
const gate=gates.gates(98765)[0], siege=require('../lib/npc-siege');
assert(siege.prepare(gate,98765).enemy.waveCount>0);
assert(JSON.stringify(world.scenePayload(615,606,617,608,98765)).includes('考城'));
assert(!JSON.stringify(world.scenePayload(615,606,617,608,98766)).includes('考城'));
scope.run(98765,()=>assert.equal(world.landInfo(6160607).city,true));
scope.run(98766,()=>assert.notEqual(world.landInfo(6160607).city,true));
try {
  world.regionAt=(x)=>({id:x===10?3:4});
  assert.equal(gates.crossing(make(1,3),100000,110000).error,'qunxiong_gate_required');
  assert.equal(gates.crossing(make(1,3),100000,6160607).ok,true);
} finally { world.regionAt=regionAt; }
assert.equal(theme.marketItem(make(1,3),5).bought,0);
assert.equal(theme.marketItem({...make(1,3),qunxiongMarketDay:5},5).bought,1);
const economy=require('../lib/economy');
const oldSave=world.saveChars, oldTick=world.tickRes, oldEnsure=world.ensureRes;
world.saveChars=()=>{};world.tickRes=c=>c.res;world.ensureRes=c=>c.res;
try{
  const c=make(1,3);c.res.wood=100000;c.res.money=0;
  assert.equal(economy.purchase(c,1000006,1,100).error,'invalid');
  assert(economy.purchase(c,1000005,1,100).market);
  assert.equal(c.res.money,6500);
  assert.equal(economy.purchase(c,1000005,1,100).error,'invalid');
}finally{world.saveChars=oldSave;world.tickRes=oldTick;world.ensureRes=oldEnsure}
const pack=require('../lib/season-pack-free');
assert.equal(pack.status(704,{}, {total:2,usedFree:2},{id:704,total:3,free:3}).freeRemaining,1);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'qxz-test-'));
try{
  const entry={status:'completed',snapshot:{scenario:'qunxiong_zhulu',recipients:[result.recipients[0]]}};
  fs.writeFileSync(path.join(dir,'season_settlements.json'),JSON.stringify({'2:s2:123':entry}));
  const target={id:98767,season:'prep'};
  const ent=require('../lib/season-entitlements').createEntitlements({directory:dir,
    servers:{get:id=>Number(id)===98767?target:null},now:()=>101});
  const c={userid:1,serverId:98767,createTime:1,warPrepTransferKey:'war-prep:2:s2:123:1',
    warPrepTransferComplete:'war-prep:2:s2:123:1',qunxiongRewardStart:100};
  assert.equal(ent.windows(c)[792].quota.total,20);
  assert.deepEqual(ent.windows({...c,userid:2}),{});
}finally{fs.rmSync(dir,{recursive:true,force:true})}
console.log('群雄逐鹿测试通过');
