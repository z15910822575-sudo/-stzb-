'use strict';
const assert = require('assert');
const p = require('../lib/internal-provisions');
const recruitment = require('../lib/recruitment');
const originalNow = Date.now;
let now = 1800000000;
Date.now = () => now * 1000;
try {
  const c = {userid:12,serverId:2,cityWid:3870472,subcities:[{wid:3880472}],builds:[],
    reserve:{count:100,time:now,rate:582,max:24600}};
  let saved = 0;
  const fake = {
    lands:sid => {
      assert.equal(sid,2);
      return {1:{owner:12,serverId:2,level:4},2:{owner:12,serverId:2,level:6},
        3:{owner:13,serverId:2,level:9},4:{owner:12,serverId:1,level:9},
        5:{owner:12,serverId:2,level:4}};
    },
    landInfo:wid => ({resType:wid === 5 ? '粮' : '木'}),
    landConfigId:(_,level) => level*10+( _ === '5' ? 4 : 1),
    tickRes:char => char.res,
    resRate:() => ({wood:5000,stone:5000,iron:5000,food:5000}),
    saveChars:() => saved++
  };
  assert.equal(p.recruit(c,999,fake).error,'请选择己方城池');
  assert.equal(p.deduction(c,'wood',now-3600,now),0);
  assert.equal(p.effectiveRate(c,fake.resRate(),now).wood,5000);
  const first = p.recruit(c,c.cityWid,fake);
  assert.equal(first.amount,582*12);
  const count = c.reserve.count;
  now += 3600;
  assert.equal(recruitment.reserve(c).count,count);
  assert.ok(p.recruit(c,3880472,fake).error);
  now += 11*3600;
  assert.equal(recruitment.reserve(c).count,count);
  now += 3600;
  assert.equal(recruitment.reserve(c).count,count+582);
  now += 11*3600;
  const sub = p.recruit(c,3880472,fake);
  assert.ok(sub.amount > 0);
  assert.equal(c.subcities[0].reserve.freezeUntil,now+43200);
  c.res = {wood:999,woodMax:1000,stone:0,stoneMax:1000,iron:0,ironMax:1000,food:0,foodMax:1000};
  const rates = p.maxLandRates(c,fake);
  assert.equal(rates.wood, require('../data/land_production.json').outputs['61'].wood);
  assert.equal(rates.stone,0);
  const w = p.warehouse(c,fake);
  assert.equal(w.reward.wood,1);
  assert.ok(w.reward.food > 0);
  assert.equal(c.res.wood,1000);
  assert.equal(p.deduction(c,'wood',now,now+3600),3600/24);
  assert.equal(p.deduction(c,'wood',now-3600,now+90000),86400/24);
  assert.equal(p.deduction(c,'wood',now+86400,now+90000),0);
  assert.equal(p.effectiveRate(c,fake.resRate(),now+86400).wood,5000);
  assert.ok(p.warehouse(c,fake).error);
  assert.equal(saved,3);
  now += 86400;
  assert.ok(p.warehouse(c,fake).error); // Full or no remaining capacity.
  console.log('募兵、实仓、冷却、暂停结算与区服隔离测试通过');
} finally { Date.now = originalNow; }
