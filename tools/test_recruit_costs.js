'use strict';
const assert=require('assert/strict'),world=require('../lib/world'),rec=require('../lib/recruitment');
let now=1800000000;const clock=Date.now;Date.now=()=>now*1000;
try {
  const h={id:947303,heroId:100013,level:10,hp:100,armyId:51508161};
  const army={armyId:h.armyId,base:h.id,state:0,resideWid:5150816};
  const c={userid:1,serverId:1,cityWid:5150816,heroes:[h],armies:[army],marches:[],builds:[],
    res:{wood:10000,stone:10000,iron:10000,food:10000,money:10000}};
  const cost=world.recruitUnitCost(h,c);
  assert.equal(cost.wood,6);assert.equal(cost.iron,15);assert.equal(cost.food,18);
  const ctx={hpMax:()=>1000,unit:world.recruitUnitCost,canUseCityReserve:()=>true};
  const r=rec.recruit(c,[[h.id,100]],{type:0},ctx);
  assert.equal(r.total,100);assert.equal(c.res.wood,9400);assert.equal(c.res.iron,8500);assert.equal(c.res.food,8200);
  assert.equal(h.hp,100);assert(h.recruitment);
  const cancel=rec.cancel(c,[h.id],ctx);assert.equal(cancel.refund[0],100);
  assert.equal(c.res.wood,10000);assert.equal(c.res.iron,10000);assert.equal(c.res.food,10000);
  h.recruitment={count:100,applied:0,begin:now-10,end:now+10000,unit:{wood:6,iron:15,food:18}};
  rec.settle(c,ctx.hpMax);assert(h.recruitment.end<now+10000,'异常过长队列需要重算');
  now=h.recruitment.end;rec.settle(c,ctx.hpMax);assert.equal(h.hp,200);assert(!h.recruitment);
  const city=5150816, sub=5160816;
  const hs=Array.from({length:5},(_,i)=>({id:100+i,heroId:100013,level:10,hp:100}));
  const armies=hs.map((x,i)=>({armyId:(i===4?sub:city)*10+i+1,base:x.id,state:0,resideWid:i===4?sub:city}));
  const qchar={userid:2,serverId:1,cityWid:city,subcities:[{wid:sub}],heroes:hs,armies,marches:[],
    builds:[],res:{wood:100000,iron:100000,food:100000}};
  const qctx={hpMax:()=>1000,unit:{wood:1,iron:1,food:1},canUseCityReserve:()=>true};
  const start=i=>rec.recruit(qchar,[[hs[i].id,10]],{type:0},qctx);
  assert.equal(start(0).total,10);
  assert.equal(start(1).reasons[0][1],'queue_full');
  assert.equal(start(4).total,10,'分城队列独立');
  qchar.builds=[{buildId:40,level:3,state:0,cityWid:city}];
  assert.equal(start(1).total,10);assert.equal(start(2).reasons[0][1],'queue_full');
  qchar.builds[0].level=5;
  assert.equal(start(2).total,10);assert.equal(start(3).reasons[0][1],'queue_full');
  rec.cancel(qchar,[hs[0].id],qctx);
  assert.equal(start(3).total,10,'取消后释放队列');
  console.log('PASS 武将单价、资源扣退、队列进度、城池队列和校场等级');
} finally {Date.now=clock;}
