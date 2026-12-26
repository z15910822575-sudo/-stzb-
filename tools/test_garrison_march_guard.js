'use strict';
// 驻守/要塞待命出征口径隔离回归：
// 1) 普通土地/野外驻守（GARRISON）不能直接出征、换点驻守或调往其他据点，必须先撤回原出发地；
// 2) 驻守正在建造的要塞，要塞建成后可原地调动进入要塞，转为要塞待命（IDLE+要塞所在地），再从要塞正常出征；
// 3) 野外停留（STAY）仍可正常出征，不受本次拦截影响。
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process'), assert = require('assert');

if (!process.env.GARRISON_GUARD_CHILD) {
  const root = path.resolve(__dirname, '..'), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-garrison-guard-'));
  try {
    fs.cpSync(path.join(root, 'lib'), path.join(dir, 'lib'), { recursive: true });
    fs.cpSync(path.join(root, 'config'), path.join(dir, 'config'), { recursive: true });
    fs.cpSync(path.join(root, 'data'), path.join(dir, 'data'), {
      recursive: true,
      filter: p => !/^(characters|lands|accounts|sessions|battles|unions|nations)\.json(?:\.|$)/.test(path.basename(p))
        && !/^(portrait_|cdn$|_config_backups$)/.test(path.basename(p)),
    });
    for (const name of ['characters', 'lands']) fs.writeFileSync(path.join(dir, 'data', name + '.json'), '{}');
    fs.mkdirSync(path.join(dir, 'tools'));
    fs.copyFileSync(__filename, path.join(dir, 'tools', path.basename(__filename)));
    const r = cp.spawnSync(process.execPath, [path.join(dir, 'tools', path.basename(__filename))], {
      stdio: 'inherit', env: { ...process.env, GARRISON_GUARD_CHILD: '1' },
    });
    process.exitCode = r.status ?? 1;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
} else {
  const w = require('../lib/world');
  const fort = require('../lib/fort');
  const schema = require('../lib/schema99991');
  const chars = w.allChars();
  for (const k of Object.keys(chars)) delete chars[k];
  const city = 3870472, landA = 3900472, landB = 3900473, landC = 3900474, fortWid = 3900475, landD = 3900476;
  const uid = 901, sid = 1, aid = city * 10 + 1;
  const lands = w.lands(sid);
  for (const k of Object.keys(lands)) delete lands[k];
  const c = {
    userid: uid, serverId: sid, cityWid: city, name: 'test', createTime: Math.floor(Date.now() / 1000) - 10000,
    heroes: [{ id: 1, heroId: 100003, level: 20, hp: 2000, hpMax: 2000, armyId: aid, skills: [] }],
    armies: [{ armyId: aid, base: 1, front: 0, middle: 0, state: 0, resideWid: city, lastResideWid: city }],
    marches: [], builds: [
      { id: 1, buildId: 40, level: 5, state: 0, cityWid: city },
      { id: 2, buildId: 42, level: 5, state: 0, cityWid: city },
      { id: 3, buildId: 10, level: 8, state: 0, cityWid: city },
    ], forts: [], res: { wood: 1000000, iron: 1000000, stone: 1000000, food: 1000000, hufu: 1000,
      woodMax: 1000000, ironMax: 1000000, stoneMax: 1000000, foodMax: 1000000 },
    resTime: Math.floor(Date.now() / 1000),
  };
  chars[uid + ':' + sid] = c;
  lands[landA] = { owner: uid, serverId: sid, level: 5 };
  lands[landB] = { owner: 0, serverId: sid, level: 3 };
  lands[landC] = { owner: 0, serverId: sid, level: 3 };
  lands[fortWid] = { owner: uid, serverId: sid, level: 5 };
  lands[landD] = { owner: uid, serverId: sid, level: 3 };
  c.forts.push({ wid: fortWid, configId: 1, endTime: 0, name: '前线要塞', durability: 200 });
  const army = c.armies[0];

  // 先建立普通土地驻守状态
  army.state = w.ARMY_STATE.GARRISON;
  army.resideWid = landA; army.lastResideWid = city; army.targetWid = landA; army.stayWid = landA;
  army.isStay = 1; army.resideWhenFinish = 1;

  // 1. 驻守状态不能直接出征
  let r = w.startMarch(uid, sid, aid, landB);
  assert.equal(r.ok, false, '驻守中不应允许直接出征');
  assert.equal(r.error, 'garrison_need_recall');
  assert.equal(c.marches.length, 0);
  assert.equal(army.state, w.ARMY_STATE.GARRISON);

  // 2. 驻守状态不能直接换点驻守，但原地重复驻守保持幂等
  r = w.stayArmy(uid, sid, aid, landD);
  assert.equal(r.ok, false); assert.equal(r.error, 'garrison_need_recall');
  r = w.stayArmy(uid, sid, aid, landA);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(army.state, w.ARMY_STATE.GARRISON);

  // 3. 驻守状态不能直接调往其他据点
  r = w.transferArmy(uid, sid, aid, fortWid);
  assert.equal(r.ok, false); assert.equal(r.error, 'garrison_need_recall');

  // 4. 撤回后回到原出发地，才可再次出征
  const recall = w.callBackArmy(uid, sid, aid);
  assert.equal(recall.ok, true, JSON.stringify(recall));
  assert.equal(recall.march.targetWid, city, '撤回必须回到原出发地');
  const arrived = w.dueMarches(recall.march.endTime + 1);
  assert.equal(arrived.length, 1);
  assert.equal(army.state, w.ARMY_STATE.IDLE);
  assert.equal(army.resideWid, city);
  assert.equal(army.lastResideWid, city);
  r = w.startMarch(uid, sid, aid, landB);
  assert.equal(r.ok, true, '回到出发地后应可再次出征：' + JSON.stringify(r));
  assert.ok(r.march);
  // 清掉这次测试出征，回到主城待命
  c.marches = []; army.state = w.ARMY_STATE.IDLE; army.resideWid = city; army.targetWid = 0;
  army.stayWid = 0; army.isStay = 0; army.resideWhenFinish = 0; army.beginTime = 0; army.endTime = 0;

  // 5. 特殊情况：驻守正在建造的要塞，建成后可原地调动进入要塞转为待命，再从要塞正常出征
  const buildFort = { wid: fortWid, configId: 1, endTime: Math.floor(Date.now() / 1000) + 60, name: '在建要塞' };
  c.forts = [buildFort];
  army.state = w.ARMY_STATE.GARRISON;
  army.resideWid = fortWid; army.lastResideWid = city; army.targetWid = fortWid; army.stayWid = fortWid;
  army.isStay = 1; army.resideWhenFinish = 1;
  // 建造完成
  fort.settle(buildFort.endTime + 1);
  assert.equal(buildFort.endTime, 0, '要塞应已建成');
  assert.equal(army.state, w.ARMY_STATE.GARRISON, '要塞建成本身不应跳过调动直接变成待命');
  r = w.startMarch(uid, sid, aid, landB);
  assert.equal(r.ok, false, '未进驻要塞的驻守部队仍不能直接出征');
  assert.equal(r.error, 'garrison_need_recall');
  // 原地调动进入要塞 = 要塞待命
  r = w.transferArmy(uid, sid, aid, fortWid);
  assert.equal(r.ok, true, JSON.stringify(r));
  assert.equal(r.march, undefined, '已在要塞所在地，进入要塞不应再走行军');
  assert.equal(army.state, w.ARMY_STATE.IDLE);
  assert.equal(army.resideWid, fortWid);
  assert.equal(army.lastResideWid, fortWid);
  assert.equal(army.stayWid || 0, 0);
  assert.equal(army.isStay || 0, 0);
  assert.equal(w.armyAtFort(c, army), true, '要塞待命应被识别为据点驻留');
  const cols = schema.tableColumns('Tb_army');
  const row = schema.armyRow(c, army);
  assert.equal(Number(row[cols.indexOf('state')]), 5, '客户端 Tb_army 应为要塞驻留态 5');
  assert.equal(Number(row[cols.indexOf('reside_wid')]), fortWid);
  // 从要塞正常出征并撤回仍回到要塞
  r = w.startMarch(uid, sid, aid, landB);
  assert.equal(r.ok, true, '要塞待命应可正常出征：' + JSON.stringify(r));
  assert.equal(r.march.originWid, fortWid);
  const back = w.callBackArmy(uid, sid, aid);
  assert.equal(back.ok, true, JSON.stringify(back));
  if (back.march) w.dueMarches(back.march.endTime + 1);
  assert.equal(army.state, w.ARMY_STATE.IDLE);
  assert.equal(army.resideWid, fortWid);
  assert.equal(army.lastResideWid, fortWid);

  // 6. 野外停留（STAY）仍允许再次出征
  c.marches = [];
  army.state = w.ARMY_STATE.STAY;
  army.resideWid = landA; army.lastResideWid = city; army.targetWid = landA; army.stayWid = landA;
  army.isStay = 0; army.resideWhenFinish = 0;
  r = w.startMarch(uid, sid, aid, landC);
  assert.equal(r.ok, true, '野外停留应仍可出征：' + JSON.stringify(r));

  console.log('PASS 普通驻守拦截、撤回后出征、要塞进驻待命后出征、野外停留放行');
  process.exit(0);
}