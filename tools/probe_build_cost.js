/**
 * 只读校验：城内 25 个建筑的「下一级」消耗是否都能取到。
 * 不写 data/characters.json。
 *
 * 用法：node tools/probe_build_cost.js [userid] [serverId]
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const world = require(path.join(ROOT, 'lib', 'world'));

const userid = Number(process.argv[2] || 571286);
const serverId = Number(process.argv[3] || 1);

const table = world.buildCostTable();
console.log(`build_cost.json：${Object.keys(table).length} 个建筑、${Object.values(table).reduce((n, v) => n + Object.keys(v).length, 0)} 条等级行`);

const cap = world.cityBuildLevelCap();
const char = world.getCharacter(userid, serverId);
if (!char) {
  console.error(`找不到角色 ${userid}:${serverId}`);
  process.exit(1);
}
const byId = new Map((char.builds || []).map((b) => [Number(b.buildId), b]));
console.log(`角色 ${userid}:${serverId} 建筑 ${(char.builds || []).length} 个；资源 ${JSON.stringify(char.res)}\n`);

let miss = 0;
for (const idStr of Object.keys(cap).map(Number).sort((a, b) => a - b)) {
  const b = byId.get(idStr);
  const lv = b ? Number(b.level) || 1 : 0;
  const next = lv + 1;
  const cost = world.buildUpgradeCost(idStr, next);
  if (!cost) {
    miss += 1;
    console.log(`  ${String(idStr).padStart(3)}  当前 ${lv} / 上限 ${cap[idStr]}  → 升 ${next} 级：无消耗配置`);
    continue;
  }
  console.log(`  ${String(idStr).padStart(3)}  当前 ${lv} / 上限 ${cap[idStr]}  → 升 ${next} 级：木 ${cost.wood}  石 ${cost.stone}  铁 ${cost.iron}`);
}
console.log(`\n无配置的建筑：${miss}`);

// 城主府全等级序列（人工核对用）
const seq = table['10'] || {};
console.log('\n城主府(10) 全等级：');
for (const l of Object.keys(seq).map(Number).sort((a, b) => a - b)) {
  const c = seq[String(l)].cost;
  console.log(`  ${l} 级  木 ${c.wood}  石 ${c.stone}  铁 ${c.iron}  时间 ${seq[String(l)].time}s`);
}
