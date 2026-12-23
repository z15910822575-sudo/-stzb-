'use strict';
const assert = require('assert');
const { summarizeStreakMembers: summarize } = require('../lib/world');
const npc = (id, outcome = 'win') => ({ id, time:id, outcome, win:outcome === 'win',
  pvpCombat:false, pvpMerit:0, pvpMeritVersion:1 });
const pvp = (id, merit = 0, outcome = 'win') => ({ ...npc(id, outcome),
  pvpCombat:true, pvpMerit:merit });
assert.equal(summarize([]), null);
assert.equal(summarize([npc(1)]), null);
assert.deepEqual(summarize([npc(1), npc(2)]), { count:2, xwc:0 });
assert.deepEqual(summarize([pvp(1), pvp(2)]), { count:2, xwc:0 });
assert.deepEqual(summarize([npc(1), pvp(2, 17, 'lose')]), { count:2, xwc:1700 });
assert.deepEqual(summarize([npc(3), pvp(1, 12), npc(2)]), { count:3, xwc:1200 });
// 同一队战平后续战不重复计队。
assert.equal(summarize([npc(1, 'draw'), npc(2, 'draw'), npc(3)]), null);
assert.deepEqual(summarize([npc(1, 'draw'), npc(2), npc(3, 'lose')]), { count:2, xwc:0 });
assert.deepEqual(summarize([npc(1), npc(2, 'draw'), npc(3), npc(4)]), { count:3, xwc:0 });
console.log('streak conditions tests passed');
