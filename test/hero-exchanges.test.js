'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const rules = require('../lib/season-rules');
rules.rulesForId = id => ({1:{collectionCatalog:null},2:{collectionCatalog:'s2'},3:{collectionCatalog:'s2'}}[id] || {});
const svc = require('../lib/hero-exchanges');
const fresh = () => ({userid:7,serverId:2,heroes:[
  {id:11,heroId:100016},{id:12,heroId:100065},{id:13,heroId:100068},
  {id:14,heroId:100030},{id:15,heroId:100031},{id:16,heroId:100032}
],armies:[]});

test('season catalog and native specific and generic recipes', () => {
  assert.equal(svc.catalog(1).length,0);
  assert.equal(svc.catalog(2).length,10);
  assert.equal(svc.catalog(3).length,10);
  assert.equal(svc.byHeroId(110500).skillId,200784);
  assert.equal(svc.validate(fresh(),2,1,[13,11,12]).ok,true);
  assert.equal(svc.validate(fresh(),2,6,[14,15,16]).ok,true);
  assert.equal(svc.validate(fresh(),1,1,[11,12,13]).ok,false);
});
test('invalid, duplicate, deployed and already exchanged materials are rejected', () => {
  const c=fresh();
  assert.equal(svc.validate(c,2,1,[11,11,13]).ok,false);
  assert.equal(svc.validate(c,2,1,[11,12,99]).ok,false);
  assert.equal(svc.validate(c,2,1,[11,12,14]).ok,false);
  c.armies=[{front:12}];
  assert.equal(svc.validate(c,2,1,[11,12,13]).ok,false);
  c.armies=[];c.heroes[0].armyId=9;
  assert.equal(svc.validate(c,2,1,[11,12,13]).ok,false);
  c.heroes[0].armyId=0;c.heroExchanges={1:{heroExchangeId:1,complete:true}};
  assert.equal(svc.validate(c,2,1,[11,12,13]).error,'already_exchanged');
});
test('exchange consumes once, returns advanced material and records login row', () => {
  const c=fresh(), path=require.resolve('../lib/world'), old=require.cache[path];
  let saved=0;
  require.cache[path]={id:path,filename:path,loaded:true,exports:{
    getCharacter:()=>c,
    consumeHeroMaterial:(char,server,id)=>{
      const i=char.heroes.findIndex(h=>h.id===id), [h]=char.heroes.splice(i,1);
      if(h.id===12){const refund={id:21,heroId:h.heroId};char.heroes.push(refund);return {refund};}
      return {};
    },
    addHero:(u,s,id)=>{const hero={id:22,heroId:id};c.heroes.push(hero);return {hero};},
    saveChars:()=>{saved++;}
  }};
  try {
    const first=svc.exchange(7,2,1,[11]);
    assert.equal(first.ok,true);assert.equal(first.hero,null);
    assert.deepEqual(svc.row(c,1),[1,7,1,'100016']);
    const second=svc.exchange(7,2,1,[12]);
    assert.equal(second.refunds.length,1);
    assert.deepEqual(svc.row(c,1),[1,7,1,'100016,100065']);
    const last=svc.exchange(7,2,1,[13]);
    assert.equal(last.hero.heroId,110500);
    assert.deepEqual(svc.row(c,1),[1,7,1,'']);
    assert.equal(svc.flags(c),'1,1;');
    assert.equal(svc.exchange(7,2,1,[21]).ok,false);
    assert.equal(saved,3);
  } finally { if(old)require.cache[path]=old;else delete require.cache[path]; }
});
test('collection cards have the correct main skill and protocol row shapes', () => {
  const world=require('../lib/world'), schema=require('../lib/schema99991');
  const h={id:123456,heroId:110500,level:50,skills:world.heroInitialSkills(110500),
    energy:1000000,energyTime:Math.floor(Date.now()/1000)};
  const c={userid:987654,serverId:2,heroes:[h],armies:[],builds:[]};
  assert.equal(world.heroMainSkill(110500),200784);
  assert.deepEqual(h.skills,[{id:200784,level:1}]);
  assert.equal(schema.heroRow(c,h).length,schema.tableColumns('Tb_hero').length);
  assert.equal(schema.heroTempRow(c,h).length,schema.tableColumns('Tb_hero_temp').length);
  assert.deepEqual(schema.tableColumns('Tb_hero_exchange'),['id','userid','hero_exchange_id','hero_cost']);
});
