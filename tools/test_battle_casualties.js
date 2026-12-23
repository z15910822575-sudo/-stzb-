'use strict';
const assert=require('node:assert/strict');
const C=require('../lib/battle-casualties');
const B=require('../lib/battle');
const {capture}=require('../lib/battle-wave-reports');

{
  const h={troops:1000,wounded:0}; C.resetCasualties(h);
  assert.deepEqual(C.recordDamage(h,101),{amount:101,dead:5,wounded:95,roundingLoss:1});
  assert.equal(C.settleWounded(h,'decay'),13);
  assert.equal(C.settleWounded(h,'collapse'),33);
  assert.equal(h.troops+h.wounded+h.dead,1000);
  assert.equal(h.dead,52);
  assert.equal(h.dead,h.deadDirect+h.deadRounding+h.deadDecay+h.deadCollapse);
  assert.equal(h.lostWounded,h.deadDecay+h.deadCollapse);
  assert.equal(C.recordDamage(h,9999).amount,899);
}
const hero=(id,hp,pos,skills=[])=>({id,heroId:100003,level:40,hp,pos,range:5,skills});
const side=heroes=>B.sideStats(heroes,0,100);
function check(a,b,rounds) {
  const initial=[a,b].map(s=>s.heroes.map(h=>h.troops+h.wounded));
  const r=B.simulate(a,b,{maxRounds:rounds});
  for(const [i,s] of [r.aStats,r.bStats].entries())for(const [j,h] of s.heroes.entries()){
    assert.equal(h.troops+h.wounded+h.dead,initial[i][j]);
    assert.equal(h.dead,h.deadDirect+h.deadRounding+h.deadDecay+h.deadCollapse);
    assert.equal(h.lostWounded,h.deadDecay+h.deadCollapse);
  }
  assert.equal(r.deadA,r.aStats.heroes.reduce((n,h)=>n+h.dead,0));
  assert.equal(r.deadB,r.bStats.heroes.reduce((n,h)=>n+h.dead,0));
  const report=capture({r,heroSnapshot:a.heroes.map(h=>({id:h.id,heroId:h.heroId,hp:initial[0][a.heroes.indexOf(h)]})),defenderSnapshot:[],defenderBase:b,level:1});
  assert.equal(report.myLoss,r.deadA); assert.equal(report.enemyDead,r.deadB);
  return r;
}
const random=Math.random; Math.random=()=>0;
try {
  const r=check(side([hero(1,10000,'base')]),side([hero(2,100,'base')]),1);
  assert(r.bStats.heroes[0].deadCollapse>0,'致命伤触发重伤清算');
  assert(r.bStats.heroes[0].deadDecay>0,'最后一回合仍衰减');
  const t=check(side([hero(3,10000,'base')]),side([hero(4,10000,'base')]),1);
  assert(t.deadA+t.deadB>0);
  assert(t.aStats.heroes[0].deadDecay+t.bStats.heroes[0].deadDecay>0);
} finally {Math.random=random;}
console.log('PASS 伤亡守恒、取整、重伤清算、末回合衰减及战报');
