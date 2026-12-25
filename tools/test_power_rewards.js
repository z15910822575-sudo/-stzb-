'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'power-rewards-'));
try {
  fs.mkdirSync(path.join(tmp, 'lib'));
  fs.mkdirSync(path.join(tmp, 'data'));
  fs.copyFileSync(path.join(__dirname, '../lib/mail.js'), path.join(tmp, 'lib/mail.js'));
  const mail = require(path.join(tmp, 'lib/mail'));
  const { PowerRewards, earnedSteps } = require('../lib/power-rewards');
  const file = path.join(tmp, 'data/power-rewards.json'), notices = [];
  const make = () => new PowerRewards({ file, mail, notify: (...args) => notices.push(args) });
  let rewards = make();
  assert.equal(earnedSteps(4999), 0);
  assert.equal(rewards.sync(12, 1, 4999), 0);
  assert.equal(rewards.sync(12, 1, 5000), 1);
  assert.equal(rewards.sync(12, 1, 5999), 0);
  assert.equal(rewards.sync(12, 1, 6500), 1);
  assert.equal(rewards.sync(12, 1, 5000), 0);
  rewards = make();
  assert.equal(rewards.sync(12, 1, 6500), 0);
  assert.equal(rewards.sync(12, 1, 999999), 28);
  assert.equal(rewards.sync(12, 1, 40000), 0);
  const messages = mail.list(12, 1).filter(m => m.sourceKey?.startsWith('power-milestone'));
  assert.equal(messages.length, 30);
  assert(messages.every(m => m.reward[0][0] === 98 && m.reward[0][1] === 10000));
  assert(messages[0].body.includes('势力值达到 5000'));
  assert(messages[1].body.includes('势力值达到 6000'));
  assert(messages[29].body.includes('势力值达到 34000'));
  mail.claim(12, 1, messages[0].id);
  assert.equal(rewards.sync(12, 1, 5000), 0);
  assert.equal(rewards.sync(12, 2, 5000), 1);
  assert.equal(rewards.sync(13, 1, 5000), 1);
  // If the ledger write fails after the mail is flushed, retry must not duplicate.
  const save = rewards.save;
  rewards.save = () => { throw new Error('disk failure'); };
  assert.throws(() => rewards.sync(14, 1, 5000), /disk failure/);
  rewards = make();
  assert.equal(rewards.sync(14, 1, 5000), 1);
  assert.equal(mail.list(14, 1).filter(m => m.sourceKey?.startsWith('power-milestone')).length, 1);
  assert.equal(notices.length, 33);
  const { Leaderboard } = require('../lib/leaderboard');
  const character = { userid: 12, serverId: 1, createTime: 1, name: 'test' };
  let power = 2000;
  const board = new Leaderboard({
    file: path.join(tmp, 'board.json'), mail,
    servers: { get: () => ({ id: 1, season: 's1', openTime: 1 }) },
    world: { powerValues: () => new Map([[12, power]]), listCharacters: () => [character], powerValue: () => power }
  });
  const calls = [];
  board.powerRewards = { sync: (...args) => calls.push(args) };
  board.checkpoint(1);
  power = 3000;
  board.powerChanged(character);
  assert.deepEqual(calls, [[12, 1, 2000], [12, 1, 3000]]);
  console.log('PASS 势力奖励 5000 起档、每 1000+1 档、30 万封顶、分区、领取、重启及失败重试');
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }
