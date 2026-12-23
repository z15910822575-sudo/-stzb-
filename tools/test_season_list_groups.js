'use strict';
const assert = require('node:assert/strict');
const {classicListGroupName, visible, entryError} = require('../lib/season-entry');
const s1 = {id: 1, name: '第一服', season: 's1'};
const s2a = {id: 2, name: '第二服', season: 's2', status: 'maintenance'};
const s2b = {id: 3, name: '第三服', season: 's2'};
assert.equal(classicListGroupName(s1), '');
assert.equal(classicListGroupName(s2a), 'S2');
assert.equal(classicListGroupName(s2b), 'S2');
// The client calls int(combine_name[1:]); a display-name suffix breaks 20003.
for (const server of [s2a, s2b, {id: 4, season: 'prep'}]) {
  const group = classicListGroupName(server);
  assert.match(group, /^S[0-9]+$/);
  assert.equal(Number(group.slice(1)), 2);
}
assert.notEqual(s2a.id, s2b.id);
assert.equal(visible(s2a, null), false);
assert.equal(visible(s2a, {createTime: 1}), true);
assert.match(entryError(s2a), /维护/);
console.log('season list groups OK');
