'use strict';
const assert = require('assert');
const world = require('../lib/world');
world.saveChars = () => {}; // Isolated fixture, never write player data.
world.saveCharsSoon = () => {};
const ap = require('../lib/appearance-skin');
const march = require('../lib/march-appearance');
const schema = require('../lib/schema99991');
const c = { userid:123, serverId:1, cityWid:12345, builds:[{buildId:40,level:2,cityWid:12345}], heroes:[], forts:[], marches:[],
  armies:[{armyId:123451,state:0},{armyId:123452,state:0}] };
const line=ap.skins('march_line')[0], flag=ap.skins('march_flag')[0], plate=ap.skins('march_plate')[0];
const col=(table,row,key)=>row[schema.tableColumns(table).indexOf(key)];
for(const s of [line,flag,plate]) ap.apply(c,1,s.id);
assert.equal(ap.isCardUsing(c,line),false);
assert.equal(ap.isCardUsing(c,flag),false);
assert.equal(ap.isCardUsing(c,plate),true);
assert.equal(ap.applied(c,plate.id),true);
const packet=(s,act,city=12345,pos=1)=>[ap.appearanceHeroUid(c,s),act,city,pos];
const request=(s,act,city,pos)=>march.bindRequest(c,packet(s,act,city,pos));
assert.deepEqual(march.bind(c,request(line,1)).reply,packet(line,1));
assert.equal(march.bind(c,request(flag,1)).ok,true);
assert.equal(ap.isCardUsing(c,line),true);
const row=ap.appearanceHeroRow(c,line);
assert.equal(col('Tb_hero',row,'state'),2);
assert.equal(col('Tb_hero',row,'army_facade_bind_wid'),12345);
assert.equal(col('Tb_hero',row,'army_facade_bind_wid_pos'),1);
march.depart(c,c.armies[0],c.cityWid);
assert.deepEqual(march.mapFacades(c,c.armies[0]),[[101633,0],[101634,0],[101635,0]]);
const scene=world.marchSceneRow({userid:123,lastWid:12345,targetWid:12346,beginTime:1,endTime:10},c,c.armies[0]);
assert.deepEqual(scene[19],[101633,0]);
assert.deepEqual(scene[20],{1:[101634,0],2:[101635,0]});
// The client resolves each wire ID through Tb_cfg_hero before selecting a model.
const heroCfg = require('../data/hero_cfg.json');
assert.deepEqual([scene[19], ...Object.values(scene[20])].map(([id]) => Math.floor(heroCfg[String(id)].raw[30] / 1000)), [10,13,23]);
assert.deepEqual(march.mapFacades(c, {armyId:999}), []);
const emptyScene=world.marchSceneRow({userid:123,lastWid:12345,targetWid:12346,beginTime:1,endTime:10},c,{armyId:999});
assert.deepEqual(emptyScene[19],[]);
assert.deepEqual(emptyScene[20],{});
assert.equal(col('Tb_army',schema.armyRow(c,c.armies[0]),'army_nameplate'),101635);
assert.equal(march.bind(c,request(line,1,12345,2)).ok,false);
c.armies[0].state=1;
assert.equal(march.bind(c,request(line,2)).ok,false);
c.armies[0].state=0;
assert.equal(march.bind(c,request(line,2)).ok,true);
assert.equal(ap.isCardUsing(c,line),false);
const cancel=ap.activateCard(c,ap.appearanceHeroUid(c,plate),false);
assert.equal(cancel.state,false);
assert.equal(c.armies[0].marchPlateId,String(plate.itemId)); // Existing trip keeps its plate.
march.depart(c,c.armies[0],c.cityWid);
assert.equal(c.armies[0].marchPlateId,0);
assert.equal(ap.isCardUsing(c,plate),false);
assert.equal(march.bindRequest(c,[1,1,12345,1]),null);
assert.equal(march.bindRequest(c,[ap.appearanceHeroUid(c,line),1,12345,99]),null);
// The login snapshot must include owned cosmetic Tb_hero rows, including unbound cards.
const login = schema.build({char:c,serverId:1}, true);
const loginHeroes = login.find(entry => Array.isArray(entry) && entry[0] === 'Tb_hero')[1];
for (const skin of [line, flag, plate]) {
  const uid = ap.appearanceHeroUid(c, skin);
  assert.equal(loginHeroes.filter(row => Number(row[0]) === uid).length, 1, 'missing login card ' + skin.type);
}
// Real client request 6264 wraps each binding in an outer array.
const batch = march.bindBatch(c, [packet(line,1,12345,2)]);
assert.equal(batch.ok,true);
assert.deepEqual(batch.reply,packet(line,1,12345,2));
assert.equal(march.boundArmy(c,line),123452);
assert.equal(march.bindBatch(c, [packet(line,2,12345,2), [1,1,12345,1]]).ok,false);
assert.equal(march.boundArmy(c,line),123452); // Invalid batches leave state unchanged.
assert.equal(march.bindBatch(c, [packet(line,2,12345,2)]).ok,true);
// 单条、列表及额外包装使用相同校验，未拥有的卡仍须拒绝。
assert.equal(march.bindBatch(c, packet(line,1,12345,1)).ok,true);
assert.equal(march.bindBatch(c, [[ [packet(line,2,12345,1)] ]]).ok,true);
assert.equal(march.bindBatch(c, [[ap.appearanceHeroUid(c,line),1,123451]]).ok,true);
assert.equal(march.bindBatch(c, [[ap.appearanceHeroUid(c,line),2,123451]]).ok,true);
assert.equal(march.bindBatch(c, [[1,1,12345,1]]).ok,false);
console.log('march appearance tests passed');
