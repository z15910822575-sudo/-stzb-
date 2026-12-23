/**
 * GM：给账号发一封带附件的邮件（停服时可用的离线版）。
 *
 * 口径：
 *   虎符 → 真附件 item 2000000098（客户端附件栏显示「虎符」，领取后进 Tb_user.hufu_cur）
 *   玉符 → mail.grant，不渲染；领取时由服务端加到 Tb_user.yuan_bao_cur
 *
 * 用法：
 *   node tools/send_mail.js <userid> <serverId> [hufu] [yufu] [标题] [正文]
 *   例：node tools/send_mail.js 571286 1 1000000 1000000 "GM补偿" "恭喜主公"
 *
 * 服务在跑时更推荐 HTTP（不用停服、发完立刻推 3758）：
 *   curl -u admin:密码 -X POST http://127.0.0.1:9000/api/gm/mail \
 *        -H 'Content-Type: application/json' \
 *        -d '{"userid":571286,"serverId":1,"hufu":1000000,"yufu":1000000}'
 */
const path = require('path');
const ROOT = path.join(__dirname, '..');
const world = require(path.join(ROOT, 'lib', 'world'));
const mail = require(path.join(ROOT, 'lib', 'mail'));

const a = process.argv.slice(2);
const userid = Number(a[0] || 571286);
const serverId = Number(a[1] || 1);
const hufu = Math.trunc(Number(a[2]) || 0);
const yufu = Math.trunc(Number(a[3]) || 0);
const title = a[4] || 'GM 补偿';
const userBody = a[5] || '';

const c = world.getCharacter(userid, serverId);
if (!c) {
  console.error(`找不到角色 ${userid}:${serverId}`);
  console.error('现有角色：', world.listCharacters().map((x) => `${x.userid}:${x.serverId}`).join(', '));
  process.exit(1);
}

const reward = [];
const attach = [];
if (hufu > 0) {
  reward.push([2000000098, hufu]);
  attach.push(`item,2000000098,${hufu};`);
}

const parts = [];
if (hufu > 0) parts.push(`${hufu} 虎符`);
if (yufu > 0) parts.push(`${yufu} 玉符`);
let body = userBody || `主公，为您补发 ${parts.join(' + ')}，点「领取」到账。`;
if (yufu > 0) body += `\n\n（附件栏只列虎符，玉符 ${yufu} 在领取时一并到账。）`;

const m = mail.send(userid, serverId, {
  title,
  from: '系统',
  body,
  reward,
  attachText: attach.join(''),
  grant: yufu > 0 ? { yufu } : undefined,
});

const box = mail.inbox(userid, serverId);
console.log(`已发信 ${userid}:${serverId} 「${c.name}」`);
console.log(`  邮件 id ${m.id}，标题「${m.title}」`);
console.log(`  附件 reward ${JSON.stringify(m.reward)}，grant ${JSON.stringify(m.grant || {})}`);
console.log(`  收件箱现有 ${box.length} 封，带附件 ${box.filter((r) => r[6] === 1).length} 封`);
console.log(`  未领取 ${mail.unclaimedCount(userid, serverId)} 封`);
