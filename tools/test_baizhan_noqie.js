'use strict';
// 百战无怯(200252) 回归：官方口径 10 级 = 中军/前锋 战斗开始已叠 3 层（每层 20%，共 60% 受到攻击/策略伤害降低）；
// 造成伤害后 +1 层（最多 3 层）；每回合开始（第 1 回合保持满层，第 2 回合起）与受到攻击/策略攻击伤害后失去 1 层并恢复兵力（恢复率 200%）。
const assert=require('node:assert/strict');
const B=require('../lib/battle');
const mk=(id,pos,skills=[])=>({id,heroId:100790,level:40,hp:12000,pos,range:5,skills:skills.map(id=>({id,level:10}))});
const a=B.sideStats([mk(1,'base',[200252]),mk(2,'middle',[200252]),mk(3,'front',[200252])],0,100);
const b=B.sideStats([mk(4,'base'),mk(5,'middle'),mk(6,'front')],0,100);
const old=Math.random;Math.random=()=>.4;
let r;try{r=B.simulate(a,b,{maxRounds:2});}finally{Math.random=old;}
const pre=r.preBattle.a.filter(e=>Number(e.skillId)===200252&&e.kind==='buff');
assert.equal(pre.filter(e=>e.target===2).length,2,'中军获得 2 条减伤状态');
assert.equal(pre.filter(e=>e.target===3).length,2,'前锋获得 2 条减伤状态');
assert.equal(pre.filter(e=>e.target===1).length,0,'大营不生效');
for(const e of pre) assert(Math.abs(e.value-.6)<1e-9,`开局应为 3 层 60%，实际 ${e.value}`);
const R1=r.roundsLog[0].events,R2=r.roundsLog[1].events;
assert(!R1.some(e=>Number(e.skillId)===200252&&e.kind==='buff'&&!e.actionActor),'第1回合开始不掉层');
const hits=R1.filter(e=>e.kind==='physical'&&e.target===2&&e.calc);
assert.equal(hits.length,3,'中军第1回合被普攻 3 次');
const near=(v,n)=>Math.abs(v-n)<1e-6;
assert(near(hits[0].calc.red,60),'第1次受击应为 60% 减伤');
assert(near(hits[1].calc.red,40),'掉 1 层后 40%');
assert(near(hits[2].calc.red,20),'再掉 1 层后 20%');
const heals=R1.filter(e=>Number(e.skillId)===200252&&e.kind==='heal'&&e.target===2);
assert.equal(heals.length,3,'每次受到伤害后恢复兵力');
assert(heals.every(e=>e.amount>0));
assert(R2.some(e=>Number(e.skillId)===200252&&e.kind==='buff'&&!e.actionActor&&e.target===3&&Math.abs(e.value-.4)<1e-9),'第2回合开始前锋掉 1 层到 40%');
console.log('PASS 百战无怯(200252)：开局3层60%、仅中军/前锋、第1回合不掉层、受击掉层回血200%、第2回合起回合开始掉层');
