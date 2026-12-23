'use strict';
// Always run against a disposable copy of the save directory.
if (process.env.STZB_ECONOMY_TEST_SANDBOX !== '1') {
  const fs = require('fs'), os = require('os'), path = require('path');
  const { spawnSync } = require('child_process');
  const root = path.resolve(__dirname, '..');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-economy-test-'));
  try {
    for (const name of ['lib', 'data']) fs.cpSync(path.join(root, name), path.join(tmp, name), { recursive: true, filter: src => path.basename(src) !== 'portrait_assets' });
    fs.mkdirSync(path.join(tmp, 'tools'));
    fs.copyFileSync(__filename, path.join(tmp, 'tools', 'test_economy.js'));
    const run = spawnSync(process.execPath, [path.join(tmp, 'tools', 'test_economy.js')], {
      stdio: 'inherit', env: { ...process.env, STZB_ECONOMY_TEST_SANDBOX: '1' },
    });
    if (run.error) throw run.error;
    process.exitCode = run.status == null ? 1 : run.status;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
} else {
const assert = require('assert');
const world = require('../lib/world');
const schema = require('../lib/schema99991');
const e = require('../lib/economy');
const { char: c } = world.ensureCharacter(998877661, 9993, 'economy-test');
const now = 1797559200;
c.cityWid = 3870472;
c.builds = [
  { buildId: 13, level: 3, cityWid: c.cityWid },
  { buildId: 13, level: 4, previousLevel: 2, state: 1, cityWid: 3880472 },
  { buildId: 25, level: 1, cityWid: c.cityWid },
];
c.res = { ...c.res, money: 1000, moneyAccumulated: 2000, hufu: 500,
  skill: 0, policy: 0, wood: 100000, stone: 100000, iron: 100000, food: 100000,
  woodMax: 1000000, stoneMax: 1000000, ironMax: 1000000, foodMax: 1000000 };
delete c.economyRevenue; delete c.economyMarket;
assert.equal(e.cityTax(c), 5450);
assert.equal(e.revenueAmount(c), 8050);
assert.equal(e.exchangeRate(c), 40);
assert.equal(e.collect(c, 0, now).amount, 8050);
assert.equal(c.res.money, 9050);
assert.equal(c.res.moneyAccumulated, 10050);
assert.equal(e.collect(c, 0, now + 1).error, 'cooldown');
assert.equal(e.doubleRevenue(c, 0, now + 1).amount, 8050);
assert.equal(e.doubleRevenue(c, 0, now + 1).error, 'invalid');
assert.equal(e.collect(c, 0, now + 7200).amount, 8050);
assert.equal(e.collect(c, 0, now + 14400).amount, 8050);
assert.equal(e.collect(c, 0, now + 21600).error, 'daily_limit');
for (let i = 0; i < 3; i++) assert.equal(e.collect(c, 1, now + 21600).amount, 8050);
assert.equal(c.res.hufu, 440);
assert.equal(e.collect(c, 1, now + 21600).error, 'daily_limit');
assert.equal(e.collect(c, 0, e.midnight(now)).amount, 8050);
assert.equal(e.revenueRow(c, e.midnight(now)).length, schema.tableColumns('Tb_user_revenue').length);
let row = e.marketRow(c, now);
assert.equal(row.length, schema.tableColumns('Tb_user_black_market').length);
c.resTime=Math.floor(Date.now()/1000);
const beforePurchase={...c.res};
assert.equal(e.purchase(c, 1000001, 1, now).res, true);
assert.equal(c.res.money, beforePurchase.money+5000); assert.equal(c.res.wood, beforePurchase.wood-15000);
assert.equal(e.purchase(c, 1000001, 1, now).error, 'invalid');
assert.equal(e.purchase(c, 1000022, 1, now).res, true);
assert.equal(c.res.skill, 100); assert.equal(c.res.stone, beforePurchase.stone-16000);
assert.equal(e.refreshMarket(c, now).market, true); assert.equal(c.res.hufu, 390);
assert.equal(e.purchase(c, 1000001, 2, now).error, 'invalid');
assert.equal(e.exchange({builds:[]}, [3,10000,4,3000]).error, 'market_required');
const legacy={userid:42,economyMarket:{day:Math.floor((now+28800)/86400),refreshes:2,
  stock:[{id:1000103,bought:1},{id:1000232,bought:0}]}};
const migrated=e.marketRow(legacy,now);
assert(legacy.economyMarket.stock.some(x=>x.id===1000103&&x.bought===1));
assert(legacy.economyMarket.stock.some(x=>[1,2,3,4].includes(require('../data/economy_market.json')[x.id].costType)));
assert.equal(e.exchange(c, [3, 10000, 4, 4000]).res, true);
assert.equal(c.res.iron, 90000); assert.equal(c.res.food, 104000);
assert.equal(e.exchange(c, [3, 10000, 4, 9000]).error, 'invalid');
assert.equal(e.exchange(c, [3, 999999, 4, 400000]).error, 'invalid');
c.res.hufu = 0;
const before = JSON.stringify(c.economyMarket);
assert.equal(e.refreshMarket(c, now).error, 'hufu_not_enough');
assert.equal(JSON.stringify(c.economyMarket), before);
const login = JSON.parse(schema.build({ char: c, serverId: 9993 }));
const tables = Object.fromEntries(login[4][0].slice(1).filter(Array.isArray).map(x => [x[0], x[1]]));
assert.equal(tables.Tb_user_revenue[0][0], c.userid);
assert.equal(tables.Tb_user_black_market[0][0], c.userid);
assert.equal(tables.Tb_user_res[0][schema.tableColumns('Tb_user_res').indexOf('policy_point')], 0);
assert.equal(world.userCityRow(c)[29], 5450);
console.log('Economy checks passed');
}
