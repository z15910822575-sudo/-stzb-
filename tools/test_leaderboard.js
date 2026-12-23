'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { Leaderboard, dayAt, dayLabel } = require('../lib/leaderboard');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-rank-test-'));
let time = Date.parse('2026-12-22T15:59:30Z') / 1000;
const chars = [
  {userid:1,serverId:1,name:'甲',createTime:100,res:{wu_xun_total:70}},
  {userid:2,serverId:1,name:'乙',createTime:100},
  {userid:3,serverId:1,name:'丙',createTime:100},
  {userid:4,serverId:1,name:'丁',createTime:100},
  {userid:5,serverId:2,name:'戊',createTime:100}
];
const powers = new Map([[1,100],[2,80],[3,50],[4,10],[5,200]]);
const shards = [{id:1,season:'s1',openTime:1},{id:2,season:'s1',openTime:1}];
const world = {
  listCharacters: sid => chars.filter(c => c.serverId === sid),
  powerValues: () => powers
};
const servers = { get: sid => shards.find(s => s.id === Number(sid)), list: () => shards };
const messages = new Map();
let fail = false;
const mail = {
  send(uid, sid, opt) {
    if (fail) throw Error('temporary failure');
    const key = sid + ':' + uid + ':' + opt.sourceKey;
    if (!messages.has(key)) messages.set(key, { ...opt, id:messages.size + 1 });
    return messages.get(key);
  },
  flush() {}
};
const opts = {file:path.join(dir,'rank.json'), world, servers, mail, now:() => time};
try {
  let b = new Leaderboard(opts);
  assert.equal(dayLabel(dayAt(time)), '2026-12-22');
  b.tick();
  assert.equal(b.view(1,'merit','season').rows[0].value, 70);
  assert.equal(b.view(1,'power','daily').rows.length, 0);
  for (const [i, n] of [30,20,20,5].entries()) {
    b.record(chars[i], 'merit', n);
    b.record(chars[i], 'siege', n);
    b.record(chars[i], 'land', n);
    powers.set(i + 1, powers.get(i + 1) + n);
  }
  b.record(chars[4], 'land', 999);
  b.tick();
  assert.deepEqual(b.view(1,'land','daily').rows.map(r => r.uid), [1,2,3,4]);
  assert.deepEqual(b.view(1,'power','daily').rows.map(r => r.value), [30,20,20,5]);
  assert.equal(messages.size, 0);
  time += 60;
  fail = true;
  assert.throws(() => b.settle(1), /temporary failure/);
  fail = false;
  b = new Leaderboard(opts);
  b.tick();
  assert.equal(messages.size, 13);
  assert.equal([...messages.values()].filter(m => m.reward[0][1] === 100000).length, 5);
  b.tick();
  assert.equal(messages.size, 13);
  assert.equal(b.view(1,'merit','daily').rows.length, 0);
  assert.equal(b.view(1,'merit','season').rows[0].value, 100);
  assert.equal(b.view(2,'land','season').rows[0].value, 999);
  shards[0].season = 's2';
  assert.equal(b.view(1,'merit','season').rows.length, 0);
  b.record(chars[1], 'merit', 7);
  assert.equal(b.view(1,'merit','season').rows[0].value, 7);
  assert.equal(messages.size, 13);
  assert.throws(() => b.view(1,'bad','daily'));
  assert.throws(() => b.view(3,'land','daily'));
  console.log('leaderboard tests passed');
} finally { fs.rmSync(dir, {recursive:true, force:true}); }
