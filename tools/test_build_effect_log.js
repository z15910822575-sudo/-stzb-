'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-efflog-'));
function makeChar(w, uid, cityWid, now) {
  const c = {
    userid: uid, serverId: 1, cityWid, name: '测试', createTime: now - 200000,
    cityType: 1, heroes: [], armies: [],
    builds: [{ id: 1, cityWid, buildId: 20, level: 0, state: 0 }],
    res: { ...w.RES_DEFAULT, wood: 999999, stone: 999999, iron: 999999, food: 999999,
      woodMax: 100000, stoneMax: 100000, ironMax: 100000, foodMax: 100000, hufu: 100 },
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
    if (!/\.(json|txt)$/.test(name) || /^(characters|lands|battles|accounts|npc_sieges|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url)(\.|$)/.test(name)) continue;
    fs.copyFileSync(root + '/data/' + name, tmp + '/data/' + name);
  }
  for (const d of ['map', 'seasons']) fs.cpSync(root + '/data/' + d, tmp + '/data/' + d, { recursive: true });
  fs.cpSync(root + '/config', tmp + '/config', { recursive: true });
  for (const name of ['characters', 'lands', 'battles']) fs.writeFileSync(tmp + '/data/' + name + '.json', '{}');
  const w = require(tmp + '/lib/world'), schema = require(tmp + '/lib/schema99991');
  const now = Math.floor(Date.now() / 1000);
  const wid = 4350835;
  const col = (table, row, name) => row[schema.tableColumns(table).indexOf(name)];

  // 立即连升 3 级仓库：一次只写一条 log_type=31，param 记录最终等级 3；res_max 同步到 100000+70000。
  const c = makeChar(w, 900601, wid, now);
  let r = w.upgradeBuild(c.userid, 1, 20, undefined, wid, 3);
  assert(r.ok, '仓库连升 3 级应成功');
  const f = w.finishBuild(c.userid, 1, 1, wid);
  assert(f.ok && f.levels === 3);
  assert(c.gameLogs && c.gameLogs.length === 1, '立即完成连升队列只写 1 条城建日志');
  const log = c.gameLogs[0];
  assert.equal(Number(log[1]), c.userid);
  assert.equal(Number(log[2]), 0);
  assert.equal(Number(log[3]), 31);
  assert.deepEqual(JSON.parse(log[4]), ['测试', 20, 3, wid, 1]);
  assert(log[5] > 0);
  assert.deepEqual(f.gameLog, log);
  assert.equal(col('Tb_build_effect_user', schema.userEffectRow(c), 'res_max'), 170000, '仓库 3 级后个人资源上限');
  assert.equal(col('Tb_build_effect_city', schema.cityEffectRow(c), 'res_max'), 70000, '仓库 3 级城池建筑效果');

  // 到期自然完成：写一条日志，log_time 用实际到期时间；资源上限同步 +10000。
  const c2 = makeChar(w, 900602, wid + 1, now);
  r = w.upgradeBuild(c2.userid, 1, 20, undefined, wid + 1, 1);
  assert(r.ok);
  c2.builds[0].endTime = now - 5;
  const due = w.settleDueBuilds(now).find(d => d.char.userid === c2.userid);
  assert(due && due.gameLogs.length === 1, '自然完成写 1 条城建日志');
  assert.deepEqual(JSON.parse(c2.gameLogs[0][4]), ['测试', 20, 1, wid + 1, 1]);
  assert.equal(Number(c2.gameLogs[0][5]), now - 5, '自然完成日志时间取到期时间');
  assert.equal(col('Tb_build_effect_user', schema.userEffectRow(c2), 'res_max'), 110000);
  assert.equal(col('Tb_build_effect_city', schema.cityEffectRow(c2), 'res_max'), 10000);

  // 登录表按当前角色下发两张表，不透传原玩家数据。
  const tables = schema.build({ char: c, serverId: 1 }, true);
  const entries = new Map();
  for (let i = 1; i < tables.length; i++) {
    if (Array.isArray(tables[i]) && Array.isArray(tables[i][1])) entries.set(tables[i][0], tables[i][1]);
  }
  const effRows = entries.get('Tb_build_effect_user') || [];
  const logRows = entries.get('Tb_user_game_log') || [];
  assert.equal(effRows.length, 1, '登录表 Tb_build_effect_user 仅当前角色 1 行');
  assert.equal(Number(col('Tb_build_effect_user', effRows[0], 'userid')), c.userid);
  assert.equal(col('Tb_build_effect_user', effRows[0], 'res_max'), 170000);
  assert.equal(logRows.length, 1, '登录表 Tb_user_game_log 下发当前角色日志');
  assert.equal(Number(logRows[0][0]), Number(log[0]));
  passed = true;
} finally {
  fs.rmSync(tmp, { recursive: true, force: true });
}
if (passed) {
  console.log('PASS 建筑个人效果与城建日志：仓库res_max同步、连升只记最终等级、自然完成逐级记录、登录表生成');
  process.exit(0);
}
