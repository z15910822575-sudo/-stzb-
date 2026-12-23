'use strict';
/**
 * 部队状态机自测（2026-12-09）
 *
 * 覆盖客户端会显示的 5 种状态所对应的 Tb_army 列组合：
 *   待命(0) / 行军(1) / 停留(5) / 驻守(7) + 重伤/疲劳所依赖的 hero.hp 与 shiqi
 *
 * 原服取值依据见 lib/world.js 的 ARMY_STATE 注释：
 *   log_old_0 协议 6 回执后 state=1；占领后驻留 state=5；
 *   log_old_5 协议 61 驻守后 state=7 + stay_wid + is_stay=1 + reside_when_finish=1。
 */
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'test';
const w = require('../lib/world');
const s = require('../lib/schema99991');

const CHAR_FILE = path.join(__dirname, '..', 'data', 'characters.json');
const BACKUP = CHAR_FILE + '.state-backup';
if (fs.existsSync(CHAR_FILE)) fs.copyFileSync(CHAR_FILE, BACKUP);

// ★ arriveMarch 打赢会写 lands.json（conquerLand）。一定先备份，
//   否则测试角色会把地块永久占走，污染真实存档/势力值测试。
const LANDS_FILE = path.join(__dirname, '..', 'data', 'lands.json');
const LANDS_BACKUP = LANDS_FILE + '.state-backup';
if (fs.existsSync(LANDS_FILE)) fs.copyFileSync(LANDS_FILE, LANDS_BACKUP);

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? '  ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? '  ' + extra : ''}`); }
}
function eq(name, a, b) { ok(name, a === b, `实际=${JSON.stringify(a)} 期望=${JSON.stringify(b)}`); }

const ID = 777777;
const SV = 9999;
const CITY = 3870472;
const TARGET = 3890474;

const base = {
  userid: ID, serverId: SV, name: 'state-test', cityWid: CITY,
  res: { hufu: 0, wood: 1e6, stone: 1e6, iron: 1e6, food: 1e6, money: 1e6 },
  heroes: [], armies: [], builds: [], marches: [],
  created: 1, bornWid: CITY,
};
fs.writeFileSync(CHAR_FILE, JSON.stringify({ [`${ID}:${SV}`]: base }, null, 2));
if (typeof w.reset === 'function') w.reset();

const armyId = w.armyIdOf(CITY);
const c0 = w.getCharacter(ID, SV);
w.ensureArmy(c0);
const heroes = [100003, 100700, 100160].map((hid) => w.addHero(ID, SV, hid).hero);
heroes.forEach((h, i) => w.setArmyHero(ID, SV, h.id, armyId, i + 1));
// ★ 2026-12-09 兵力口径改成「等级×100 + 兵营加成」后，1 级武将上限只有 100，
//   30000 兵会被 startMarch 钳回上限 → 打不过目标地块。这里把测试武将拉到 50 级，
//   用真实上限（5000/将）做战斗断言。
for (const h of heroes) {
  h.level = 50;
  h.hpMax = w.heroHpMax(h, w.getCharacter(ID, SV));
  h.hp = h.hpMax;
}
w.saveChars();

const armyOf = () => w.getCharacter(ID, SV).armies.find((a) => Number(a.armyId) === Number(armyId));
const rowOf = () => {
  const cols = s.tableColumns('Tb_army');
  const row = (s.tableIndex(w.getCharacter(ID, SV)).Tb_army || [])
    .find((r) => Number(r[0]) === Number(armyId)) || [];
  const g = (n) => row[cols.indexOf(n)];
  return { g, cols, row };
};

console.log('\n== 1. 待命：state=0，主城，无计时 ==');
{
  const a = armyOf();
  eq('state=0', Number(a.state), 0);
  const { g } = rowOf();
  eq('reside_wid=主城', Number(g('reside_wid')), CITY);
  eq('last_reside_wid=主城', Number(g('last_reside_wid')), CITY);
  eq('is_stay=0', Number(g('is_stay')), 0);
  eq('begin_time=0', Number(g('begin_time')), 0);
  eq('end_time=0', Number(g('end_time')), 0);
}

console.log('\n== 2. 出征：state=1，target 与计时齐备 ==');
{
  const r = w.startMarch(ID, SV, armyId, TARGET);
  ok('出征成功', r.ok, r.error || '');
  const a = armyOf();
  eq('state=1', Number(a.state), 1);
  eq('target_wid', Number(a.targetWid), TARGET);
  eq('last_reside_wid 仍为主城', Number(a.lastResideWid), CITY);
  eq('stay_wid 清空', Number(a.stayWid || 0), 0);
  eq('is_stay 清空', Number(a.isStay || 0), 0);
  const { g } = rowOf();
  ok('行里 begin_time>0', Number(g('begin_time')) > 0, `begin=${g('begin_time')}`);
  ok('行里 end_time>begin', Number(g('end_time')) > Number(g('begin_time')));
}

console.log('\n== 3. 到达并占领：state=5（停留），人在地块上 ==');
{
  const c = w.getCharacter(ID, SV);
  const a = armyOf();
  const m = (c.marches || [])[0];
  const res = w.arriveMarch(c, a, m);
  ok('战斗结算成功', res && res.ok, JSON.stringify({ win: res && res.win, err: res && res.error }));
  eq('state=5 停留', Number(a.state), 5);
  eq('reside_wid=目标地', Number(a.resideWid), TARGET);
  eq('last_reside_wid 仍是主城（判定「离家在外」的关键）', Number(a.lastResideWid), CITY);
  eq('target_wid 保留目标', Number(a.targetWid), TARGET);
  eq('is_stay=0（还不是驻守）', Number(a.isStay || 0), 0);
  eq('begin_time 归零', Number(a.beginTime || 0), 0);
  w.saveChars();
}

console.log('\n== 4. 驻守：state=7 + stay_wid + is_stay=1 ==');
{
  const r = w.stayArmy(ID, SV, armyId, TARGET);
  ok('驻守成功', r.ok, r.error || '');
  const a = armyOf();
  eq('state=7', Number(a.state), 7);
  eq('stay_wid=目标地', Number(a.stayWid), TARGET);
  eq('is_stay=1', Number(a.isStay), 1);
  eq('reside_when_finish=1', Number(a.resideWhenFinish), 1);
  ok('stay_count 累加', Number(a.stayCount) >= 1, String(a.stayCount));
  const { g } = rowOf();
  eq('行 stay_wid', Number(g('stay_wid')), TARGET);
  eq('行 is_stay', Number(g('is_stay')), 1);
  eq('行 reside_when_finish', Number(g('reside_when_finish')), 1);
  eq('行 last_reside_wid=主城', Number(g('last_reside_wid')), CITY);
}

console.log('\n== 5. 撤回 = 返程行军（有时间），到点才落城 ==');
{
  const r = w.callBackArmy(ID, SV, armyId);
  ok('撤回受理', r.ok, r.error || '');
  ok('不是瞬移，而是发起返程', !!r.march && Number(r.seconds) > 0,
    JSON.stringify({ seconds: r.seconds, home: r.home }));
  const a = armyOf();
  eq('返程中 state=1', Number(a.state), 1);
  eq('返程目标=主城', Number(a.targetWid), CITY);
  eq('返程起点=原驻地', Number(a.resideWid), TARGET);
  eq('last_reside_wid=主城', Number(a.lastResideWid), CITY);
  ok('begin/end 都有值', Number(a.beginTime) > 0 && Number(a.endTime) > Number(a.beginTime),
    `${a.beginTime}→${a.endTime}`);
  const { g } = rowOf();
  eq('行 target_wid=主城', Number(g('target_wid')), CITY);
  const marches = w.getCharacter(ID, SV).marches || [];
  const m = marches.find((x) => Number(x.armyId) === Number(armyId));
  ok('行军表插入一条 marchType=2', !!m && Number(m.marchType) === 2,
    JSON.stringify(m && { id: m.id, type: m.marchType, to: m.targetWid }));

  // 把返程时间拨到过去，交给 dueMarches 落城
  if (m) m.endTime = Math.floor(Date.now() / 1000) - 1;
  const due = w.dueMarches();
  ok('返程到点被处理', due.some((d) => Number(d.march.armyId) === Number(armyId)), `due=${due.length}`);
  eq('落城 state=0', Number(a.state), 0);
  eq('reside_wid=主城', Number(a.resideWid), CITY);
  eq('target_wid=0', Number(a.targetWid), 0);
  eq('stay_wid=0', Number(a.stayWid || 0), 0);
  eq('is_stay=0', Number(a.isStay || 0), 0);
  ok('返程不给战报', !due.some((d) => d.result && d.result.battleId));
  const row2 = rowOf();
  eq('行 target_wid=0', Number(row2.g('target_wid')), 0);
  eq('行军表已清空', (w.getCharacter(ID, SV).marches || []).length, 0);
}

console.log('\n== 5b. 行军途中撤退：从当前位置折返，旧行军不再结算 ==');
{
  // 重新驻守到目标地（此时 state=0，可再出征）
  w.stayArmy(ID, SV, armyId, TARGET);
  const r0 = w.startMarch(ID, SV, armyId, 3900470);
  ok('先出征到远端', r0.ok, r0.error || '');
  const a = armyOf();
  eq('出征中 state=1', Number(a.state), 1);
  // 把行军时间拨到一半，模拟「走到一半」
  const m0 = (w.getCharacter(ID, SV).marches || []).find((x) => Number(x.armyId) === Number(armyId));
  if (m0) {
    const now = Math.floor(Date.now() / 1000);
    m0.beginTime = now - 10;
    m0.endTime = now + 10;
  }
  const r = w.callBackArmy(ID, SV, armyId);
  ok('行军途中也能撤退（不再 army_busy）', r.ok, r.error || '');
  ok('返程时间 > 0', Number(r.seconds) > 0, String(r.seconds));
  ok('旧行军被清掉', (r.cleared || []).length === 1, JSON.stringify(r.cleared));
  const marches = w.getCharacter(ID, SV).marches || [];
  eq('只剩返程这一条', marches.length, 1);
  eq('返程 marchType=2', Number(marches[0].marchType), 2);
  eq('返程目标=主城', Number(marches[0].targetWid), CITY);
  ok('返程起点不是主城（从当前位置折返）', Number(marches[0].lastWid) !== CITY,
    String(marches[0].lastWid));
  // 到点落城
  marches[0].endTime = Math.floor(Date.now() / 1000) - 1;
  w.dueMarches();
  eq('落城 state=0', Number(a.state), 0);
  eq('reside_wid=主城', Number(a.resideWid), CITY);
}

console.log('\n== 6. 老存档迁移：野外 + state=0 → 停留 ==');
{
  // 模拟线上事故存档：部队 reside 在野外地块、last 在主城、state 写 0
  const c = w.getCharacter(ID, SV);
  const a = c.armies.find((x) => Number(x.armyId) === Number(armyId));
  a.state = 0; a.resideWid = TARGET; a.lastResideWid = CITY; a.targetWid = 0;
  a.stayWid = 0; a.isStay = 0;
  w.saveChars();
  // 重新读盘触发迁移
  fs.writeFileSync(CHAR_FILE, JSON.stringify(JSON.parse(fs.readFileSync(CHAR_FILE, 'utf8')), null, 2));
  if (typeof w.reset === 'function') w.reset();
  const c2 = w.getCharacter(ID, SV);
  const a2 = c2.armies.find((x) => Number(x.armyId) === Number(armyId));
  eq('迁移后 state=5', Number(a2.state), 5);
  eq('迁移后 target_wid 补成地块', Number(a2.targetWid), TARGET);
  eq('last_reside_wid 保持主城', Number(a2.lastResideWid), CITY);
}

console.log('\n== 7. 重伤与疲劳所依赖的列 ==');
{
  const c = w.getCharacter(ID, SV);
  const h = c.heroes.find((x) => Number(x.id) === Number(heroes[0].id));
  h.hp = 0;                                    // 重伤：兵力归零
  w.saveChars();
  const heroCols = s.tableColumns('Tb_hero');
  const hrow = (s.tableIndex(c).Tb_hero || []).find((r) => Number(r[0]) === Number(h.id)) || [];
  eq('Tb_hero.hp=0（客户端据此显示重伤）', Number(hrow[heroCols.indexOf('hp')]), 0);
  const { g } = rowOf();
  ok('Tb_army.shiqi 有值（疲劳判定依据）', Number(g('shiqi')) > 0, `shiqi=${g('shiqi')}`);
}

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
if (fs.existsSync(BACKUP)) { fs.copyFileSync(BACKUP, CHAR_FILE); fs.unlinkSync(BACKUP); }
if (fs.existsSync(LANDS_BACKUP)) { fs.copyFileSync(LANDS_BACKUP, LANDS_FILE); fs.unlinkSync(LANDS_BACKUP); }
process.exit(fail ? 1 : 0);
