'use strict';
const assert = require('assert');
const fs = require('fs'), os = require('os'), path = require('path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-market-settings-'));
try {
  for (const d of ['lib','data']) fs.mkdirSync(path.join(dir,d));
  for (const f of ['market-settings.js','config-center.js','economy.js'])
    fs.copyFileSync(path.join(__dirname,'../lib',f),path.join(dir,'lib',f));
  for (const f of ['economy_market.json','market_settings.json'])
    fs.copyFileSync(path.join(__dirname,'../data',f),path.join(dir,'data',f));
  fs.writeFileSync(path.join(dir,'lib/world.js'), `module.exports={
    ensureRes:c=>c.res,tickRes:c=>c.res,saveChars:()=>{}
  };`);
  fs.writeFileSync(path.join(dir,'lib/schema99991.js'), 'module.exports={typedEconomyRow:(n,v)=>v};');
  fs.writeFileSync(path.join(dir,'lib/nation-strategies.js'), 'module.exports={marketPacks:()=>[],buyMarketPack:()=>null};');
  const market = require(path.join(dir,'lib/market-settings'));
  const center = require(path.join(dir,'lib/config-center'));
  const economy = require(path.join(dir,'lib/economy'));
  const initial = center.read('market_settings');
  assert.deepStrictEqual(market.validate(initial), []);
  assert(!center.save('market_settings',{...initial,refreshCost:-1}).ok);
  assert(!center.save('market_settings',{...initial,poolIds:[999999]}).ok);
  const cfg = {poolIds:[1000001,1000022],initialIds:[1000001,1000022],coinSlots:1,skillSlots:1,
    refreshCost:7,overrides:{1000001:{costType:2,cost:20,amount:100}}};
  const saved = center.save('market_settings',cfg); assert(saved.ok);
  const c = {userid:1,res:{wood:1000,stone:1000,iron:1000,food:1000,money:0,skill:0,hufu:10}};
  const now = 1797559200;
  assert.equal(economy.marketRow(c,now).good_info,'1000001,0;1000022,0;');
  assert(economy.purchase(c,1000001,1,now).res);
  assert.equal(c.res.stone,980); assert.equal(c.res.money,100);
  assert.equal(economy.purchase(c,1000001,1,now).error,'invalid');
  assert(economy.refreshMarket(c,now).market); assert.equal(c.res.hufu,3);
  assert.equal(economy.refreshMarket(c,now).error,'hufu_not_enough');
  assert(center.restore('market_settings',saved.backup).ok);
  assert.equal(market.settings().refreshCost,50);
  console.log('Market settings regression passed');
} finally { fs.rmSync(dir,{recursive:true,force:true}); }
