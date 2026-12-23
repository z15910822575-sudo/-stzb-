'use strict';
const assert=require('node:assert/strict');
const {segments}=require('../lib/battle-report-events');
const b={
 heroSnapshot:[{id:11,pos:'base',hp:100},{id:12,pos:'middle',hp:100},{id:13,pos:'front',hp:100}],
 defenderSnapshot:[{id:21,pos:'base',hp:100},{id:22,pos:'middle',hp:100},{id:23,pos:'front',hp:100}],
 preBattle:{a:[
  ...[11,12,13].map(target=>({source:13,target,skillId:200027,kind:'attribute',eid:104,amount:45.11,value:141.57,unit:'flat'})),
  {source:13,target:21,skillId:200001,kind:'attribute',eid:101,amount:20,value:120,unit:'flat'}
 ],b:[{source:23,target:22,skillId:200027,kind:'attribute',eid:104,amount:30,value:130,unit:'flat'}]},rounds:[]
};
const rows=segments(b);
for(const row of ['0y3,200027,1,45.11,141.57','0y3,200027,2,45.11,141.57','0y3,200027,3,45.11,141.57','0v3,200001,6,20,120','0y4,200027,5,30,130'])
 assert(rows.includes(row),row);
console.log('PASS 固定属性战报施法者、目标、属性及双方槽位');
