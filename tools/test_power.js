/**
 * 势力值单测（只在内存里改 landsCache，结束时把 data/lands.json 写回原样）
 *
 * 依据：游戏内「势力值说明」面板截图
 *   土地 Lv1..9 = 3 / 9 / 19 / 37 / 158 / 197 / 237 / 280 / 325
 * 原服校验：玩家 12771 领地 109 块、Tb_user.power=17882，与按等级累加吻合。
 */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const LANDS = path.join(ROOT, 'data', 'lands.json');
const snap = fs.existsSync(LANDS) ? fs.readFileSync(LANDS) : null;

let pass = 0;
let fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (extra ? '  → ' + extra : '')); }
}

try {
  const world = require(path.join(ROOT, 'lib', 'world'));

  console.log('== 1. 分值表与面板一致 ==');
  {
    const t = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'power_value.json'), 'utf8'));
    const want = { 1: 3, 2: 9, 3: 19, 4: 37, 5: 158, 6: 197, 7: 237, 8: 280, 9: 325 };
    let same = true;
    for (const [k, v] of Object.entries(want)) if (Number(t.land[k]) !== v) { same = false; console.log(`    Lv${k} 期望 ${v} 实际 ${t.land[k]}`); }
    ok(same, '土地 Lv1-9 分值逐项一致');
    ok(t.guardCity && t.guardCity['10'] === 700, '守军城区 Lv10=700（面板独有的一行）');
    ok(t.personalBuild && t.personalBuild['戍城'] === 300, '个人建筑 戍城=300');
    ok(t.scenic && t.scenic['9'] === 325, '名胜古迹 Lv9=325');
  }

  console.log('\n== 2. 势力值 = 土地等级分值之和 ==');
  {
    const UID = 900001;
    const cache = world.lands();
    // 造 3 块地：Lv1 / Lv5 / Lv9，另加一块别人的 Lv7 不应计入
    cache['9000001'] = { owner: UID, level: 1, time: 1 };
    cache['9000002'] = { owner: UID, level: 5, time: 1 };
    cache['9000003'] = { owner: UID, level: 9, time: 1 };
    cache['9000004'] = { owner: 123456, level: 7, time: 1 };
    const p = world.powerValue(UID);
    ok(p === 3 + 158 + 325, 'Lv1+Lv5+Lv9 = 486', String(p));
    ok(world.landCount(UID) === 3, '只算自己的 3 块', String(world.landCount(UID)));
    ok(world.powerValue(123456) === 237, '别的玩家只算他的 Lv7', String(world.powerValue(123456)));
    ok(world.powerValue(0) === 0, 'uid=0 返回 0');
    ok(world.powerValue(777777) === 0, '无地玩家势力值 0');

    // 等级缺失/越界兜底
    cache['9000005'] = { owner: UID, level: 0, time: 1 };
    cache['9000006'] = { owner: UID, level: 99, time: 1 };
    const p2 = world.powerValue(UID);
    ok(p2 === 3 + 158 + 325 + 3 + 325, 'level 0 按 Lv1、99 按 Lv9 兜底', String(p2));

    delete cache['9000001']; delete cache['9000002']; delete cache['9000003'];
    delete cache['9000004']; delete cache['9000005']; delete cache['9000006'];
  }

  console.log('\n== 3. Tb_user 下发值与实测领地一致 ==');
  {
    const schema = require(path.join(ROOT, 'lib', 'schema99991'));
    const all = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'characters.json'), 'utf8'));
    const key = Object.keys(all).find((k) => (all[k].heroes || []).length > 3);
    if (!key) {
      console.log('  跳过：本机存档没有武将');
    } else {
      const [uid, sid] = key.split(':').map(Number);
      const c = world.getCharacter(uid, sid);
      const cols = schema.tableColumns('Tb_user');
      const row = (schema.tableIndex(c).Tb_user || [])[0] || [];
      const power = Number(row[cols.indexOf('power')]);
      const land = Number(row[cols.indexOf('land_count')]);
      ok(power === world.powerValue(uid), `power 列 = ${power} 与实际分值之和一致`, `期望 ${world.powerValue(uid)}`);
      ok(land === Math.max(1, world.landCount(uid)), `land_count 列 = ${land}`);
      // ★ 名望按原服 Tb_user 实抓值下发（1200000/1200000、每地 6000），
      //   以前用 20000 会让客户端算出「领地上限 2」，玩家占不了地。
      ok(Number(row[cols.indexOf('renown_cur')]) === 1200000, 'renown_cur = 1200000（原服口径）');
      ok(Number(row[cols.indexOf('renown_max')]) === 1200000, 'renown_max = 1200000');
      ok(Number(row[cols.indexOf('renown_add')]) === 6000, 'renown_add = 6000（每块地消耗）');
      ok(1200000 / 6000 >= 100, '换算出领地上限 >= 100 块');
    }
  }
} catch (e) {
  fail++;
  console.log('  ✗ 异常：' + e.message);
} finally {
  if (snap) fs.writeFileSync(LANDS, snap);
  console.log('\nlands.json 已还原');
}

console.log(`结果：${pass} 通过 / ${fail} 失败`);
process.exit(fail ? 1 : 0);
