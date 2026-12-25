'use strict';
// 扫荡自己的土地：不改归属/免战/弃地，战报结果码必须是 Victory(1) 而不是 PersonalOccupied(2)。
const fs = require('fs'), path = require('path'), os = require('os'), a = require('assert/strict');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-own-'));
let clock = 1800000000;
const originalNow = Date.now;
Date.now = () => clock * 1000;
try {
  fs.cpSync(root + '/lib', tmp + '/lib', { recursive: true });
  fs.cpSync(root + '/data', tmp + '/data', { recursive: true });
  if (fs.existsSync(root + '/config')) fs.cpSync(root + '/config', tmp + '/config', { recursive: true });
  if (fs.existsSync(root + '/node_modules')) fs.symlinkSync(root + '/node_modules', tmp + '/node_modules', 'dir');
  for (const f of ['characters', 'lands', 'battles']) fs.writeFileSync(tmp + '/data/' + f + '.json', '{}');
  const w = require(tmp + '/lib/world');
  const battle = require(tmp + '/lib/battle');
  const city = 1100110;

  function character(uid, heroIds) {
    const armyId = city * 10 + 1;
    const heroes = heroIds.map((heroId, i) => ({
      id: i + 1, heroId, level: 38, exp: 0, hp: 8000, hpMax: 8000,
      skills: [{ id: 200000 + (heroId % 1000), level: 1 }],
    }));
    const c = {
      userid: uid, serverId: 1, name: '扫荡' + uid, createTime: clock - 1000, beginnerProfile: true,
      cityWid: city, heroes,
      armies: [{ armyId, base: 1, middle: heroes[1] ? 2 : 0, front: 0, state: 0, resideWid: city }],
      marches: [], builds: [
        { id: 1, buildId: 40, level: 1, state: 0, cityWid: city },
        { id: 2, buildId: 10, level: 8, state: 0, cityWid: city },
      ], res: { wood: 1e5, iron: 1e5, stone: 1e5, food: 1e5 },
    };
    w.upsertCharacter(c);
    return c;
  }
  function ownLand(wid, uid, level) {
    w.conquerLand(wid, uid, level, 1);
    const land = w.getLand(wid, 1);
    land.time = clock - 10000;
    land.protectEndTime = clock + 3600;
    return land;
  }

  // 1) 真实战斗：扫荡自家 1 级地，胜利后战报是 Victory(1)，不是占领(2)
  const target = city + 7;
  const c = character(999001, [100023, 100027]);
  const land = ownLand(target, c.userid, 1);
  const before = { time: land.time, protectEndTime: land.protectEndTime };
  let r = w.startMarch(c.userid, 1, c.armies[0].armyId, target);
  a(r.ok, r.error);
  a.equal(r.march.sweepTarget, true, '扫荡自家地要在出征单上记 sweepTarget');
  clock = r.march.endTime;
  let due = w.dueMarches(clock).find(x => x.char.userid === c.userid);
  a(due.result.win, '扫荡1级地应胜利');
  a.equal(due.result.previousOwner, c.userid);
  a.equal(w.getLand(target, 1).time, before.time, '扫荡不得改写占领时间');
  a.equal(w.getLand(target, 1).protectEndTime, before.protectEndTime, '扫荡不得刷新免战');
  a.equal(w.getLand(target, 1).owner, c.userid, '扫荡不得改变归属');
  const b1 = w.getBattle(due.result.battleId);
  a.equal(b1.sweep, true, '扫荡战报必须带 sweep 标记');
  a.equal(w.battleResultCode(b1), 1, '扫荡胜利战报结果码应为 Victory(1)');
  a.equal(w.battleReportOf(b1, c).result, 1, '111字段战报 result 应为 1');
  a(b1.expGains && b1.expGains.length === 2 && b1.expGains.every(g => g.gain > 0), '扫荡应给武将经验');
  a(due.result.returnMarch, '未勾选停留时扫荡后应自动返回');
  clock = due.result.returnMarch.endTime;
  w.dueMarches(clock);
  a.equal(c.armies[0].state, 0, '返回后部队应待命');
  a.equal(c.armies[0].resideWid, city, '返回后部队应回主城');
  a.equal(w.listBattles(c.userid).length, 1, '返程落城不得再产生战报');

  // 2) 多波扫荡：每一波都是 Victory(1)；正常占领仍是 [1,2]
  const calls = [];
  const realSimulate = battle.simulate;
  battle.simulate = (A, B) => {
    calls.push([A.troops, B.troops]);
    const aa = JSON.parse(JSON.stringify(A)), bb = JSON.parse(JSON.stringify(B));
    const loss = Math.min(1000, aa.troops);
    aa.heroes[0].troops -= loss; aa.troops -= loss;
    for (const h of bb.heroes) h.troops = 0;
    bb.troops = 0;
    return {
      win: true, result: 'win', startA: A.troops, startB: B.troops, hpA: aa.troops, hpB: 0,
      aLoss: loss, bLoss: B.troops, deadA: 10, aStats: aa, bStats: bb,
      rounds: 1, roundsLog: [{ r: 1, events: [] }], preBattle: { a: [], b: [] },
    };
  };
  const c2 = character(999002, [100023]);
  const lv6 = city + 10;
  ownLand(lv6, c2.userid, 6);
  r = w.startMarch(c2.userid, 1, c2.armies[0].armyId, lv6);
  a(r.ok, r.error);
  clock = r.march.endTime;
  due = w.dueMarches(clock).find(x => x.char.userid === c2.userid);
  a.equal(due.result.battleIds.length, 2, '6级地应拆两波战报');
  const sweepCodes = due.result.battleIds.map(id => w.battleResultCode(w.getBattle(id)));
  a.deepEqual(sweepCodes, [1, 1], '多波扫荡每一波都应是 Victory(1)');
  a(due.result.battleIds.every(id => w.getBattle(id).sweep === true));
  a(due.result.returnMarch, '多波扫荡后应返回');
  clock = due.result.returnMarch.endTime;
  w.dueMarches(clock);
  a.equal(c2.armies[0].state, 0);

  // 真实 6 级资源地（放在主城旁边，避免超出出征距离/落进其他城池城区）
  const capture = city + 11;
  w.conquerLand(capture, 999, 6, 1);
  const capLand = w.getLand(capture, 1);
  capLand.owner = 0; capLand.time = 0; capLand.protectEndTime = 0;
  r = w.startMarch(c2.userid, 1, c2.armies[0].armyId, capture);
  a(r.ok, r.error);
  clock = r.march.endTime;
  due = w.dueMarches(clock).find(x => x.char.userid === c2.userid);
  const captureCodes = due.result.battleIds.map(id => w.battleResultCode(w.getBattle(id)));
  a.deepEqual(captureCodes, [1, 2], '正常占领仍是中间波1、最后一波2');
  a(due.result.battleIds.every(id => !w.getBattle(id).sweep));
  battle.simulate = realSimulate;

  // 3) 旧战报无 sweep 标记：按领地占领时间推断
  const legacySweep = { userid: c.userid, serverId: 1, wid: target, time: before.time + 100, win: true, intermediate: false, outcome: 'win' };
  a.equal(w.battleResultCode(legacySweep), 1, '旧扫荡战报推断为 Victory(1)');
  const legacyCapture = { userid: c.userid, serverId: 1, wid: target, time: before.time, win: true, intermediate: false, outcome: 'win' };
  a.equal(w.battleResultCode(legacyCapture), 2, '占领当秒的战报仍是占领(2)');
  a.equal(w.battleResultCode({ ...legacySweep, userid: 123 }), 2, '非本人领地不按扫荡处理');
  a.equal(w.battleResultCode({ ...legacySweep, win: false, outcome: 'draw' }), 6, '扫荡平局仍是 Draw(6)');
  a.equal(w.battleResultCode({ ...legacySweep, win: false, outcome: 'lose' }), 0, '扫荡失败仍是 Defeated(0)');

  // 4) 扫荡平局续战：续战胜利的战报同样带 sweep 标记
  const c3 = character(999003, [100023]);
  const drawLand = city + 12;
  ownLand(drawLand, c3.userid, 6);
  let drawCalls = 0;
  battle.simulate = (A, B) => {
    const aa = JSON.parse(JSON.stringify(A)), bb = JSON.parse(JSON.stringify(B));
    const win = ++drawCalls > 1;
    if (win) { for (const h of bb.heroes) h.troops = 0; bb.troops = 0; }
    else { bb.heroes[0].troops = Math.max(1, bb.heroes[0].troops - 100); bb.troops -= 100; }
    return {
      win, result: win ? 'win' : 'draw', startA: A.troops, startB: B.troops,
      hpA: aa.troops, hpB: bb.troops, aLoss: 0, bLoss: 100, deadA: 0, aStats: aa, bStats: bb,
      rounds: 1, roundsLog: [{ r: 1, events: [] }], preBattle: { a: [], b: [] },
    };
  };
  r = w.startMarch(c3.userid, 1, c3.armies[0].armyId, drawLand);
  a(r.ok, r.error);
  clock = r.march.endTime;
  due = w.dueMarches(clock).find(x => x.char.userid === c3.userid);
  a.equal(due.result.result, 'draw');
  a(due.result.nextBattleMarch, '扫荡平局应安排续战');
  a.equal(w.battleResultCode(w.getBattle(due.result.battleId)), 6);
  clock = due.result.nextBattleMarch.endTime;
  due = w.dueMarches(clock).find(x => x.char.userid === c3.userid);
  a.equal(due.result.win, true, '续战应胜利');
  const cont = w.getBattle(due.result.battleId);
  a.equal(cont.sweep, true, '续战战报也要标记扫荡');
  a.equal(w.battleResultCode(cont), 1, '续战胜利应为 Victory(1)');
  a.equal(w.getLand(drawLand, 1).owner, c3.userid);
  battle.simulate = realSimulate;

  // 5) 普通出征（非扫荡）到点时目标已是自己的地（途中被己方先占 / 重启重放旧行军）：
  //    不能当成扫荡再打一遍满血守军，不产生新战报，部队直接返程
  const c4 = character(999004, [100023]);
  const raceWid = city + 13;
  const before4 = w.listBattles(c4.userid).length;
  r = w.startMarch(c4.userid, 1, c4.armies[0].armyId, raceWid);
  a(r.ok, r.error);
  a.equal(r.march.sweepTarget, false, '攻打无主地不是扫荡单');
  ownLand(raceWid, c4.userid, 1);
  clock = r.march.endTime;
  due = w.dueMarches(clock).find(x => x.char.userid === c4.userid);
  a.equal(due.result.skipped, true, '目标已归自己时不再开战');
  a.equal(due.result.reason, 'own_land_after_order');
  a.equal(due.result.battleId, undefined, '不得生成重复战报');
  a.equal(w.listBattles(c4.userid).length, before4, '战报数量不变');
  a(due.result.returnMarch, '按到达自有地直接返程');
  clock = due.result.returnMarch.endTime;
  w.dueMarches(clock);
  a.equal(c4.armies[0].state, 0, '返程后部队待命');
  a.equal(c4.armies[0].resideWid, city);

  console.log('PASS 扫荡自地：不刷新免战/不改归属/胜利战报Victory(1)非占领(2)/多波均1/正常占领仍[1,2]/旧战报推断/平局续战标记/非扫荡单到点已归自己不开战');
} finally {
  Date.now = originalNow;
  fs.rmSync(tmp, { recursive: true, force: true });
}
process.exit(0);
