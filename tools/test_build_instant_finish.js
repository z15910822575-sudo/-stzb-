'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-instant-'));
function makeChar(w, uid, cityWid, now) {
  const c = {
    userid: uid, serverId: 1, cityWid, name: '测试', createTime: now - 200000,
    cityType: 1, heroes: [], armies: [],
    builds: [{ id: 1, cityWid, buildId: 13, level: 1, state: 0 }],
    res: { ...w.RES_DEFAULT, wood: 999999, stone: 999999, iron: 999999, food: 999999, hufu: 100 },
    resTime: now,
  };
  w.upsertCharacter(c);
  return c;
}
let passed = false;
try {
  fs.cpSync(root + '/lib', tmp + '/lib', { recursive: true });
  fs.mkdirSync(tmp + '/data');
  for (const name of fs.readdirSync(root + '/data')) {
    if (!/\.(json|txt)$/.test(name) || /^(characters|lands|battles|accounts|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url)(\.|$)/.test(name)) continue;
    fs.copyFileSync(root + '/data/' + name, tmp + '/data/' + name);
  }
  fs.cpSync(root + '/data/map', tmp + '/data/map', { recursive: true });
  for (const name of ['characters', 'lands', 'battles']) fs.writeFileSync(tmp + '/data/' + name + '.json', '{}');
  const w = require(tmp + '/lib/world');
  const now = Math.floor(Date.now() / 1000);
  const wid = 5150816;

  // 连升 3 级：一次立即完成全部 3 级，扣 60 虎符（20/级）。
  const c = makeChar(w, 900556, wid, now);
  let r = w.upgradeBuild(c.userid, 1, 13, undefined, wid, 3);
  assert(r.ok, 'upgradeBuild 3 级应成功');
  assert.equal(r.build.state, 1);
  assert.equal(r.build.upgradeQueue.length, 2);
  const f = w.finishBuild(c.userid, 1, 1, wid);
  assert(f.ok);
  assert.equal(f.levels, 3);
  assert.equal(f.hufuCost, 60);
  assert.equal(c.res.hufu, 40);
  assert.equal(f.build.level, 4);
  assert.equal(f.build.state, 0);
  assert.equal(f.build.upgradeQueue, undefined);

  // 虎符只够 2 级，计划 3 级：整次拒绝，不改建筑、不扣虎符。
  r = w.upgradeBuild(c.userid, 1, 13, undefined, wid, 3);
  assert(r.ok);
  const lv = r.build.level, queueLen = r.build.upgradeQueue.length;
  const deny = w.finishBuild(c.userid, 1, 1, wid);
  assert.equal(deny.ok, false);
  assert.equal(deny.error, 'hufu_not_enough');
  assert.equal(deny.need, 60);
  assert.equal(deny.have, 40);
  assert.equal(c.res.hufu, 40);
  assert.equal(c.builds[0].state, 1);
  assert.equal(c.builds[0].level, lv);
  assert.equal(c.builds[0].upgradeQueue.length, queueLen);

  // 单级立即完成扣 20 虎符。
  const c2 = makeChar(w, 900557, wid + 1, now);
  c2.res.hufu = 25;
  r = w.upgradeBuild(c2.userid, 1, 13, undefined, wid + 1, 1);
  assert(r.ok);
  const f2 = w.finishBuild(c2.userid, 1, 1, wid + 1);
  assert(f2.ok);
  assert.equal(f2.levels, 1);
  assert.equal(f2.hufuCost, 20);
  assert.equal(c2.res.hufu, 5);
  assert.equal(f2.build.level, 2);
  assert.equal(f2.build.state, 0);
  passed = true;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (passed) {
  console.log('PASS 立即完成：连升3级一次完成并扣60虎符、虎符不足拒绝、单级扣20虎符');
  process.exit(0);
}
