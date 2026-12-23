'use strict';
const assert = require('assert');
const me = require('../lib/map-events');
const tags = require('../data/world_event_tags.json');
const now = 1800000000;
const base = { serverId: 1, wid: 4470181, time: now-60, userid: 42, pvpCombat: true };
const rows = me.battleEvents([
  {...base, id: 1, joinId: 1, myPower: 10000, enemyPower: 10000},
  {...base, id: 2, joinId: 2, myPower: 20000, enemyPower: 20000},
  {...base, id: 3, joinId: 3, myPower: 60000, enemyPower: 60000, intermediate: true},
  {...base, id: 4, joinId: 3, myPower: 60000, enemyPower: 60000},
  {...base, id: 5, joinId: 3, defenderView: true, myPower: 60000, enemyPower: 60000},
  {...base, id: 6, serverId: 2},
  {...base, id: 7, time: now-86401},
  {...base, id: 8, sweep: true},
  {...base, id: 9, intermediate: true},
], 1, now, () => ({unionId: 1002}));
assert.strictEqual(rows.length, 3);
assert.deepStrictEqual(rows.map(r=>r[2]).sort(), [1,2,3]);
assert.deepStrictEqual(rows.map(r=>r[0]).sort(), [1,2,3]);
assert(rows.every(r=>r.length===19 && JSON.parse(r[7]).union_id===1002));
assert.deepStrictEqual(Object.values(tags).filter(t=>t.tag_type===1).map(t=>t.name),
  ['小型战役','中型战役','大型战役']);
const c = {userid: 42, cityWid: 4470178};
const list=me.list(c,1);
assert.strictEqual(list.length,5);
assert.strictEqual(new Set(list.map(e=>e.eventId)).size,3);
assert(me.claim(c,1,list[0].id).ok);
assert.strictEqual(me.claim(c,1,list[0].id).error,'already');
assert.strictEqual(me.claim(c,1,999).error,'not_found');
assert.deepStrictEqual(me.worldEvents(null,999999),[]);
console.log('Map event types, grouping, isolation and claims verified');
