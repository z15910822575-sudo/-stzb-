/**
 * 征兵模块单测（本地存档副本上跑，结束后还原 data/characters.json）
 *
 * 覆盖 2026-12-08 修的四处：
 *   1. 补兵真的加到 hp、扣木/铁/粮三种资源（与 Tb_hero 列69 单价同源）
 *   2. 满兵 → reasons='full'（以前静默返回 0，玩家看到「点了没反应」）
 *   3. 资源不足 → reasons='no_res'，按可负担数量征
 *   4. 列 69 recurit_unit_res_cost 非空（客户端算征兵消耗的唯一来源）
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'characters.json');
const snap = fs.readFileSync(FILE);

let pass = 0;
let fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (extra ? '  → ' + extra : '')); }
}

try {
  const world = require(path.join(ROOT, 'lib', 'world'));
  const s = require(path.join(ROOT, 'lib', 'schema99991'));

  // 找一个有武将的角色
  const all = JSON.parse(snap.toString());
  const key = Object.keys(all).find((k) => (all[k].heroes || []).length);
  const c0 = all[key];
  const UID = c0.userid;
  const SID = c0.serverId;
  const char = world.getCharacter(UID, SID);
  const hero = char.heroes.find((h) => Number(h.armyId) > 0) || char.heroes[0];

  console.log(`\n[场景 1] 正常征兵  hero=${hero.id} lv${hero.level} ${hero.hp}/${hero.hpMax}`);
  hero.hp = 0;
  char.res.wood = 100000; char.res.iron = 100000; char.res.food = 100000;
  // tickRes 会按产出速率补资源，断言扣费前把产出清 0，否则算不准
  char.res.woodAdd = 0; char.res.ironAdd = 0; char.res.foodAdd = 0;
  char.resTime = Math.floor(Date.now() / 1000);
  const unit = world.recruitUnitCost();
  const r1 = world.recruit(UID, SID, [[hero.id, 50]]);
  ok(r1.ok === true, 'recruit 返回 ok');
  ok(r1.total === 50, '征到 50 兵', `total=${r1.total}`);
  ok(hero.hp === 50, 'hp 加到 50', `hp=${hero.hp}`);
  ok(char.res.wood === 100000 - 50 * unit.wood, '扣木材', `wood=${char.res.wood}`);
  ok(char.res.iron === 100000 - 50 * unit.iron, '扣铁矿', `iron=${char.res.iron}`);
  ok(char.res.food === 100000 - 50 * unit.food, '扣粮', `food=${char.res.food}`);
  ok(r1.reasons[0][1] === 'ok', 'reason=ok', JSON.stringify(r1.reasons));

  console.log('\n[场景 2] 满兵');
  hero.hp = hero.hpMax;
  const r2 = world.recruit(UID, SID, [[hero.id, 100]]);
  ok(r2.total === 0, '满兵征 0', `total=${r2.total}`);
  ok(r2.reasons[0][1] === 'full', 'reason=full', JSON.stringify(r2.reasons));

  console.log('\n[场景 3] 资源不足');
  hero.hp = 0;
  char.res.wood = 0; char.res.iron = 0; char.res.food = unit.food * 7;
  const r3 = world.recruit(UID, SID, [[hero.id, 100]]);
  ok(r3.total === 0, '木/铁为 0 时征不到兵', `total=${r3.total}`);
  ok(r3.reasons[0][1] === 'no_res', 'reason=no_res', JSON.stringify(r3.reasons));

  console.log('\n[场景 4] heroUid 不存在');
  const r4 = world.recruit(UID, SID, [[1, 10]]);
  ok(r4.total === 0 && r4.reasons[0][1] === 'not_found', 'reason=not_found', JSON.stringify(r4.reasons));

  console.log('\n[场景 5] Tb_hero 行：列 69 单价 + 征兵列');
  const t = s.tableIndex(char);
  const cols = s.tableColumns('Tb_hero');
  const row = (t['Tb_hero'] || []).find((x) => Number(x[0]) === Number(hero.id));
  ok(!!row, 'Tb_hero 行存在');
  ok(row && String(row[69] || '').length > 0, '列69 recurit_unit_res_cost 非空', JSON.stringify(row && row[69]));
  ok(row && /^\d+,\d+(,\d+,\d+)*$/.test(String(row[69])), '列69 格式 = id,值,...', JSON.stringify(row && row[69]));
  ok(row && row[12] === 0 && row[13] === 0, 'hp_adding/hp_end_time 为 0', `${row && row[12]}/${row && row[13]}`);
  ok(row && row.length === cols.length, '行列数与协议一致', `${row && row.length}/${cols.length}`);

  console.log('\n[场景 6] 资源域行 Tb_user_res 扣费列可推');
  const res = s.resRow(char);
  ok(!!res && res.length === s.tableColumns('Tb_user_res').length, 'resRow 结构正常');
} catch (e) {
  fail++;
  console.log('异常：' + e.message + '\n' + (e.stack || '').split('\n')[1]);
} finally {
  fs.writeFileSync(FILE, snap);
  console.log('\n存档已还原');
}

console.log(`\n结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
