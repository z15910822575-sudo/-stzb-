'use strict';
const fs=require('fs'),path=require('path'),os=require('os'),assert=require('assert');
const root=path.resolve(__dirname,'..');
const config=process.env.STZB_TEST_CONFIG_DIR || path.join(root,'data');
const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-s2-rules-'));
try {
  fs.mkdirSync(path.join(tmp,'lib')); fs.mkdirSync(path.join(tmp,'data','map','template'),{recursive:true});
  fs.mkdirSync(path.join(tmp,'data','seasons','s2'),{recursive:true});
  for(const f of ['season-map-rules','land-scope','servers','card-pack-seasons','city-defenders','npc-siege','land-defenders'])
    fs.copyFileSync(path.join(root,'lib',f+'.js'),path.join(tmp,'lib',f+'.js'));
  for(const f of ['map/template/city.json','city_defenders.json','land_defenders.json'])
    fs.copyFileSync(path.join(config,f),path.join(tmp,'data',f));
  for(const f of ['map-rules.json','defenders.json'])
    fs.copyFileSync(path.join(root,'data/seasons/s2',f),path.join(tmp,'data/seasons/s2',f));
  fs.writeFileSync(path.join(tmp,'data/servers.json'),JSON.stringify([{id:1,name:'S1',season:'s1'},{id:2,name:'S2',season:'s2'}]));
  const rules=require(path.join(tmp,'lib/season-map-rules'));
  const siege=require(path.join(tmp,'lib/npc-siege'));
  const cities=JSON.parse(fs.readFileSync(path.join(tmp,'data/map/template/city.json')));
  const configRules=JSON.parse(fs.readFileSync(path.join(tmp,'data/seasons/s2/map-rules.json')));
  let changed=0;
  for(const [wid,rule] of Object.entries(configRules.gateLevels)){
    const city=cities[wid], s2=rules.cityFor(city,2);
    assert.equal(rules.cityFor(city,1).param,city.param);
    assert.equal(s2.param%100,rule.level);
    assert.equal(siege.display(city,2).total,rule.level===5?12:18);
    assert.equal(siege.view(city,2).durability,s2.durability_max);
    if(city.param!==s2.param)changed++;
  }
  assert.equal(Object.keys(configRules.gateLevels).length,51);
  assert.equal(changed,5);
  assert.equal(rules.landWaves(5,1),null);
  const native=require(path.join(tmp,'data/seasons/s2/defenders.json'));
  const land=require(path.join(tmp,'lib/land-defenders'));
  const expected=[[200],[600],[2550],[7200],[10800],[19800,19800],[25200,25200],[30000,30000],[36000,36000]];
  expected.forEach((waves,i)=>{
    assert.deepEqual(rules.landWaves(i+1,2),waves);
    for(let wave=0;wave<waves.length;wave++){
      const team=land.lineup(123456,i+1,wave,waves[wave],2);
      assert.equal(team.heroes.reduce((a,h)=>a+h.hp,0),waves[wave]);
      assert(native.land[i+1].lineups.some(t=>t.armyId===team.armyId));
    }
  });
  for(const [wid,entry] of Object.entries(native.cityOverrides)){
    const city=rules.cityFor(cities[wid],2);
    assert.equal(city.param,entry.param);
    const profile=native.params[entry.param];
    assert(profile);
    assert.equal(siege.display(city,2).total,profile.count);
    assert.equal(siege.view(city,2).durability,entry.durabilityMax);
    const prepared=siege.prepare(city,2);
    assert.equal(prepared.enemy.waves.length,profile.count+1);
    assert.equal(prepared.enemy.lineups[0].armyId,native.guards[city.param%100].armyId);
  }
  assert.equal(rules.cityFor(cities['7870633'],2).param,61605);
  assert.equal(rules.cityFor(cities['7870633'],1).param,61606);
  assert.notEqual(land.lineup(123456,3,0,2550,2).armyId,0);
  console.log('S2 关卡规则测试通过，51 座关卡、5 座等级变更，S1 保持原值');
} finally {fs.rmSync(tmp,{recursive:true,force:true});}
