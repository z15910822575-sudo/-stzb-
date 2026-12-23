'use strict';
/**
 * 行军（出征）链路自测
 * 覆盖：距离公式 / 最慢武将取速 / 单位耗时 / 秒数向上取整 /
 *      Tb_real_march(28列) 与 Tb_real_march_path(9列) 行合法 /
 *      Tb_army 行军态 / 到点结算后回城。
 */
const fs = require('fs');
const path = require('path');

process.env.NODE_ENV = 'test';
const w = require('../lib/world');
const s = require('../lib/schema99991');

const CHAR_FILE = path.join(__dirname, '..', 'data', 'characters.json');
const BACKUP = CHAR_FILE + '.test-backup';
if (fs.existsSync(CHAR_FILE)) fs.copyFileSync(CHAR_FILE, BACKUP);

let pass = 0;
let fail = 0;
function ok(name, cond, extra) {
  if (cond) { pass++; console.log(`  PASS ${name}${extra ? '  ' + extra : ''}`); }
  else { fail++; console.log(`  FAIL ${name}${extra ? '  ' + extra : ''}`); }
}
function eq(name, a, b) { ok(name, a === b, `实际=${JSON.stringify(a)} 期望=${JSON.stringify(b)}`); }

const ID = 888888;
const SV = 9999;
const CITY = 3870472;          // x=387 y=472
const TARGET = 3890474;        // x=389 y=474 → 距离 sqrt(4+4)=2.828

const base = {
  userid: ID, serverId: SV, name: 'test', cityWid: CITY,
  res: { hufu: 0, wood: 1e6, stone: 1e6, iron: 1e6, food: 1e6, money: 1e6 },
  heroes: [], armies: [], builds: [], marches: [],
  created: 1, bornWid: CITY,
};
fs.writeFileSync(CHAR_FILE, JSON.stringify({ [`${ID}:${SV}`]: base }, null, 2));
if (typeof w.reset === 'function') w.reset();

console.log('\n== 1. 距离与取速 ==');
eq('距离 x+2,y+2', Math.round(w.widDistance(CITY, TARGET) * 1000) / 1000, 2.828);
eq('相邻一格', w.widDistance(3870472, 3870473), 1);
eq('斜对角', Math.round(w.widDistance(3870472, 3870473 + 10000) * 1000) / 1000, 1.414);

const h1 = w.addHero(ID, SV, 100003).hero;   // 吕布 骑 spd=230 → 260
const h2 = w.addHero(ID, SV, 100700).hero;   // 朱治 步 spd=80  → 80
const h3 = w.addHero(ID, SV, 100160).hero;   // 张纮 弓 spd=42  → 52
for (const h of [h1, h2, h3]) { h.hp = 1000; h.hpMax = 1000; }

const armyId = w.armyIdOf(CITY);
w.ensureArmy(w.getCharacter(ID, SV));
w.setArmyHero(ID, SV, h1.id, armyId, 1);
w.setArmyHero(ID, SV, h2.id, armyId, 2);
w.setArmyHero(ID, SV, h3.id, armyId, 3);

const speeds = [h1, h2, h3].map((h) => w.heroMarchSpeed(h));
console.log('  三武将速度:', speeds.join(' / '));
eq('行军速度取最慢', w.armyMarchSpeed(w.getCharacter(ID, SV), (w.getCharacter(ID, SV).armies || [])[0]), Math.min(...speeds));

console.log('\n== 2. 发起行军 ==');
const r = w.startMarch(ID, SV, armyId, TARGET);
ok('startMarch 成功', r.ok, r.error || '');
const expectUnit = Math.max(1, Math.floor(3600 / r.speed));
const expectSecs = Math.max(1, Math.ceil(2.8284271247461903 * expectUnit));
eq('距离 1 位小数', r.march.distance, 2.8);
eq('单位耗时 = floor(3600/速度)', r.march.unitTime, expectUnit);
eq('秒数 = ceil(距离*单位耗时)', r.seconds, expectSecs);
eq('endTime - beginTime', r.march.endTime - r.march.beginTime, r.seconds);
console.log(`  速度=${r.speed} 单位耗时=${expectUnit}s/格 总耗时=${r.seconds}s（${(r.seconds / 60).toFixed(1)} 分）`);

const c2 = w.getCharacter(ID, SV);
eq('部队进入行军态', c2.armies[0].state, 1);
eq('部队目标格', c2.armies[0].targetWid, TARGET);
eq('Tb_army.speed 存 ×100', c2.armies[0].speed, r.speed * 100);
eq('存档里有 1 条行军', (c2.marches || []).length, 1);

console.log('\n== 3. 下发数据合法性 ==');
const t = s.tableIndex(c2);
eq('Tb_real_march 行数', (t['Tb_real_march'] || []).length, 1);
eq('Tb_real_march_path 行数', (t['Tb_real_march_path'] || []).length, 1);
eq('Tb_real_march 列数', (t['Tb_real_march'] || [[]])[0].length, s.tableColumns('Tb_real_march').length);
eq('Tb_real_march_path 列数', (t['Tb_real_march_path'] || [[]])[0].length, s.tableColumns('Tb_real_march_path').length);
const armyRow = (t['Tb_army'] || [])[0];
const ac = s.tableColumns('Tb_army');
eq('Tb_army.target_wid', armyRow[ac.indexOf('target_wid')], TARGET);
eq('Tb_army.state', armyRow[ac.indexOf('state')], 1);
eq('Tb_army.end_time', armyRow[ac.indexOf('end_time')], c2.marches[0].endTime);

console.log('\n== 4. 到达结算 ==');
// 把 endTime 拨到过去，模拟时间到
c2.marches[0].endTime = Math.floor(Date.now() / 1000) - 1;
w.saveChars();
const due = w.dueMarches();
eq('扫到 1 条到点行军', due.length, 1);
const c3 = w.getCharacter(ID, SV);
eq('行军已清空', (c3.marches || []).length, 0);
eq('部队退出行军态', c3.armies[0].state, 0);
console.log(`  结算结果: ${due[0].result.win ? '胜' : due[0].result.result}，` +
  `我方 ${due[0].result.power} vs 守军 ${due[0].result.enemyPower}，损兵 ${due[0].result.loss}`);
ok('部队有落位（驻守或回城）',
  [TARGET, CITY].includes(Number(c3.armies[0].resideWid)),
  `resideWid=${c3.armies[0].resideWid}`);

console.log('\n== 4.6 出征不再免费补兵（2026-12-08 口径）==');
{
  // 历史口径「出征/回城即补满」会让征兵永远失效；现在缺兵只能靠征兵补。
  // 这里断言：0 兵武将出征后仍然是 0 兵，且分到 0 兵不会影响其他武将继续出征。
  const cc = w.getCharacter(ID, SV);
  const a = cc.armies.find((x) => Number(x.armyId) === Number(armyId));
  a.state = 0; a.targetWid = 0; a.resideWid = CITY;
  const h0 = cc.heroes.find((h) => Number(h.id) === Number(a.front));
  h0.hp = 0; h0.hpMax = 100;
  // 另外两个位置给足兵，验证「一将 0 兵不影响整队出征」，同时看 0 兵将有没有被白送兵
  for (const k of ['middle', 'base']) {
    const hh = cc.heroes.find((h) => Number(h.id) === Number(a[k]));
    if (hh) { hh.hp = 1000; hh.hpMax = w.heroHpMax(hh); }
  }
  w.saveChars();
  const rr = w.startMarch(ID, SV, armyId, TARGET);
  ok('有 0 兵武将仍可出征', rr.ok, rr.error || '');
  ok('出征前不再白送兵力', rr.ok && Number(h0.hp) === 0,
    `hp=${h0.hp} 变更=${JSON.stringify((rr && rr.refilled) || [])}`);
  const cc2 = w.getCharacter(ID, SV);
  cc2.marches = [];
  const a2 = cc2.armies.find((x) => Number(x.armyId) === Number(armyId));
  a2.state = 0; a2.targetWid = 0; a2.resideWid = CITY;
  w.saveChars();
}

console.log('\n== 5. 拒绝条件 ==');
// 上一场打光了，补满兵再测拒绝分支
for (const h of w.getCharacter(ID, SV).heroes) h.hp = 1000;
w.saveChars();
const r2 = w.startMarch(ID, SV, armyId, CITY);
ok('同格出征被拒', !r2.ok && r2.error === 'same_wid', r2.error || '');
const r3 = w.startMarch(ID, SV, armyId, 9999999);
ok('超距被拒（可选）', !r3.ok || r3.distance <= w.MAX_MARCH_DISTANCE, r3.error || `距离 ${r3.distance}`);

console.log(`\n===== 结果：${pass} 通过 / ${fail} 失败 =====`);
if (fs.existsSync(BACKUP)) { fs.copyFileSync(BACKUP, CHAR_FILE); fs.unlinkSync(BACKUP); }
process.exit(fail ? 1 : 0);
