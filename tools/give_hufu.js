/**
 * GM：给账号发虎符（抽卡货币，落 Tb_user.hufu_cur）。
 *
 * 用法：
 *   node tools/give_hufu.js 571286 1 1000000
 *   参数：userid serverId 数量(默认 1000000)
 *
 * 注意：直接读写 data/characters.json。服务在跑时有并发覆盖风险，
 * 远端请先 systemctl stop stzb-mock 再执行，执行完再 start。
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const world = require(path.join(ROOT, 'lib', 'world'));
const schema99991 = require(path.join(ROOT, 'lib', 'schema99991'));

const userid = Number(process.argv[2] || 571286);
const serverId = Number(process.argv[3] || 1);
const amount = Number(process.argv[4] || 1000000);

const before = world.getCharacter(userid, serverId);
if (!before) {
  console.error(`找不到角色 ${userid}:${serverId}`);
  console.error('现有角色：', world.listCharacters().map((c) => `${c.userid}:${c.serverId}`).join(', '));
  process.exit(1);
}
const old = (before.res && Number(before.res.hufu)) || 0;

const r = world.giveHufu(userid, serverId, amount);
if (!r || !r.ok) {
  console.error('发放失败');
  process.exit(1);
}

console.log(`角色 ${userid}:${serverId} 「${r.char.name}」`);
console.log(`  虎符 ${old} -> ${r.hufu}  (+${amount})`);

// 校验 Tb_user 行里 hufu_cur 真的被填上、且行长度与列定义一致
const cols = schema99991.tableColumns('Tb_user');
const idx = cols.indexOf('hufu_cur');
console.log(`  Tb_user.hufu_cur 列号 ${idx}，行长度 ${r.userRow.length}/${cols.length}，取值 ${r.userRow[idx]}`);
if (r.userRow.length !== cols.length) {
  console.error('  !!! Tb_user 行长度不匹配，99991 下发会失败');
  process.exit(1);
}
if (Number(r.userRow[idx]) !== Number(r.hufu)) {
  console.error('  !!! hufu_cur 与内存值不一致');
  process.exit(1);
}
console.log('  OK');
