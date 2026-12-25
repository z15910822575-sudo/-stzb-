'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-military-test-'));
process.env.STZB_MILITARY_STATE_FILE = path.join(dir, 'state.json');
const u = { id: 1002, serverId: 1, name: '测试盟', level: 20, leaderUid: 1 };
const unionPath = require.resolve('../lib/union');
const worldPath = require.resolve('../lib/world');
require.cache[unionPath] = { id: unionPath, filename: unionPath, loaded: true,
  exports: { unionOfChar: c => c?.unionId === 1002 ? u : null, officialId: c => c.userid === 1 ? 1 : 0 } };
require.cache[worldPath] = { id: worldPath, filename: worldPath, loaded: true,
  exports: { widXY: w => ({x: Math.floor(w / 10000), y: w % 10000}) } };
const m = require('../lib/union-military-strategy');
const leader = { userid: 1, unionId: 1002, name: '盟主' };
const member = { userid: 2, unionId: 1002 };
const outsider = { userid: 3, unionId: 9 };
const t = 1790000000, wid = 5000500;
try {
  assert(m.start(member, [10, wid, '进攻', 0], t).error);
  assert(m.start(outsider, [10, wid, '', 0], t).error);
  assert(m.start(leader, [10, -1, '', 0], t).error);
  assert(m.start(leader, [10, wid, '进攻', 0], t).ok);
  assert.equal(m.effect(member, 5020502, 'attackSpeed', t), 0.2);
  assert.equal(m.effect(member, 5030500, 'attackSpeed', t), 0);
  assert.equal(m.effect(outsider, wid, 'attackSpeed', t), 0);
  assert.equal(m.effect(member, wid, 'garrisonSpeed', t), 0);
  assert.equal(m.effect(member, wid, 'attackSpeed', t + 1800), 0);
  assert(m.start(leader, [10, wid, '', 0], t + 1800).error);
  assert(m.start(leader, [11, wid, '', 0], t).ok);
  assert(m.start(leader, [12, wid, '', 0], t).ok);
  assert(m.start(leader, [13, wid, '', 0], t).ok);
  assert(m.start(leader, [14, wid, '', 0], t).ok);
  assert.equal(m.effect(member, wid, 'siege', t), 20);
  assert.equal(m.effect(member, 5050505, 'fortBuild', t), 1800);
  const init = m.payload(u, t);
  assert.equal(init[0], 0);
  assert.equal(init[2].length, 3);
  assert.equal(init[1], init[2][0].id);
  assert.equal(init[2][2].strategy_id, 14);
  assert.equal(init[2][2].participants, '');
  const push = m.payload(u, t, init[2][2]);
  assert.deepEqual(push, [0, init[2][2].id, [init[2][2]]]);
  assert.equal(JSON.parse(fs.readFileSync(process.env.STZB_MILITARY_STATE_FILE))['1:1002'].records.length, 5);
  console.log('Union military strategy checks passed');
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
