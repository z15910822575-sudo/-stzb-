/**
 * GM：给账号发虎符 / 玉符。
 *
 * 口径：
 *   虎符 → Tb_user.hufu_cur      （抽卡消耗）
 *   玉符 → Tb_user.yuan_bao_cur  （充值货币，1 元 : 10 玉符）
 * 两者都在 Tb_user 上，不在 Tb_user_res，客户端顶栏分开显示。
 *
 * 用法：
 *   node tools/give_currency.js <userid> <serverId> <hufu> <yufu> [--abs]
 *   例：node tools/give_currency.js 571286 1 1000000 1000000
 *   纯玉符：node tools/give_currency.js 571286 1 0 1000000
 *   置为而不是累加：加 --abs
 *
 * 注意：直接读写 data/characters.json。服务在跑时有并发覆盖风险，
 * 远端请先 systemctl stop stzb-mock 再执行，执行完再 start。
 * 服务在跑时想立刻生效、不重启，可用 HTTP 接口：
 *   curl -u admin:密码 -X POST http://127.0.0.1:9000/api/gm/currency \
 *        -H 'Content-Type: application/json' -d '{"userid":571286,"serverId":1,"hufu":1000000,"yufu":1000000}'
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const world = require(path.join(ROOT, 'lib', 'world'));
const schema99991 = require(path.join(ROOT, 'lib', 'schema99991'));

const args = process.argv.slice(2);
const absolute = args.includes('--abs');
const nums = args.filter((a) => !a.startsWith('--'));

const userid = Number(nums[0] || 571286);
const serverId = Number(nums[1] || 1);
const hufu = nums[2] === undefined ? 0 : Number(nums[2]);
const yufu = nums[3] === undefined ? 0 : Number(nums[3]);

const before = world.getCharacter(userid, serverId);
if (!before) {
  console.error(`找不到角色 ${userid}:${serverId}`);
  console.error('现有角色：', world.listCharacters().map((c) => `${c.userid}:${c.serverId}`).join(', '));
  process.exit(1);
}
const oldHufu = Number((before.res && before.res.hufu) || 0);
const oldYufu = Number((before.res && before.res.yufu) || 0);

const r = world.giveCurrency(userid, serverId, { hufu, yufu, absolute });
if (!r || !r.ok) {
  console.error('发放失败');
  process.exit(1);
}

console.log(`角色 ${userid}:${serverId} 「${r.char.name}」${absolute ? '（置为）' : '（累加）'}`);
if (hufu) console.log(`  虎符 ${oldHufu} -> ${r.hufu}`);
if (yufu) console.log(`  玉符 ${oldYufu} -> ${r.yufu}`);

// 校验 Tb_user 行里两列真的被填上、且行长度与列定义一致
const cols = schema99991.tableColumns('Tb_user');
const iHufu = cols.indexOf('hufu_cur');
const iYufu = cols.indexOf('yuan_bao_cur');
console.log(`  hufu_cur 列号 ${iHufu} = ${r.userRow[iHufu]}，yuan_bao_cur 列号 ${iYufu} = ${r.userRow[iYufu]}`);
console.log(`  行长度 ${r.userRow.length}/${cols.length}`);
let bad = false;
if (r.userRow.length !== cols.length) {
  console.error('  !!! Tb_user 行长度不匹配，99991 下发会失败');
  bad = true;
}
if (Number(r.userRow[iHufu]) !== Number(r.hufu)) {
  console.error('  !!! hufu_cur 与内存值不一致');
  bad = true;
}
if (Number(r.userRow[iYufu]) !== Number(r.yufu)) {
  console.error('  !!! yuan_bao_cur 与内存值不一致');
  bad = true;
}
console.log(bad ? '  FAIL' : '  OK');
if (bad) process.exit(1);
