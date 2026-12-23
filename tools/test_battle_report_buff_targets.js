'use strict';
const assert=require('assert/strict');
const {segments}=require('../lib/battle-report-events');
const b={
 heroSnapshot:[{id:11,pos:'base',hp:100,skills:[{id:200204,type:'command'}]}],
 defenderSnapshot:[[{id:-1,pos:'base',hp:100},{id:-2,pos:'middle',hp:100}]],
 preBattle:{a:[
  {source:11,skillId:200204,kind:'buff',target:-1,eid:521,value:.25},
  {source:11,skillId:200204,kind:'buff',target:-1,eid:523,value:.25},
  {source:11,skillId:200204,kind:'buff',target:-2,eid:521,value:.25}
 ]},rounds:[]
};
const rows=segments(b);
assert(rows.includes('ja1,200204,6,521,25'));
assert(rows.includes('ja1,200204,6,523,25'));
assert(rows.includes('ja1,200204,5,521,25'));
assert(!rows.some(x=>x.startsWith('0v')));
console.log('PASS buff source, targets, effect IDs and values');
