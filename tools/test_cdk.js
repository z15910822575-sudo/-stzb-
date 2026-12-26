'use strict';
/* CDK 模块单测：生成、奖励合并与文案、兑换校验、核销、停用、限兑、过期、设置。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const tmp = path.join(os.tmpdir(), 'stzb-cdk-test-' + process.pid + '.json');
process.env.STZB_CDK_FILE = tmp;
try { fs.unlinkSync(tmp); } catch (_) {}

const cdk = require(path.join(__dirname, '..', 'lib', 'cdk'));

function assert(cond, msg) { if (!cond) throw new Error('FAIL: ' + msg); }

try {
  // 1) 非法配置
  assert(!cdk.generate({ count: 0, rewards: [{ kind: 'hufu', amount: 1 }] }).ok, 'count 0');
  assert(!cdk.generate({ count: 1, rewards: [] }).ok, 'empty rewards');
  assert(!cdk.generate({ count: 1, rewards: [{ kind: 'hufu', amount: 0 }] }).ok, 'amount 0');
  assert(!cdk.generate({ count: 1, rewards: [{ kind: 'res', resKey: 'gold', amount: 1 }] }).ok, 'bad resKey');
  assert(!cdk.generate({ count: 1, rewards: [{ kind: 'item', itemId: 999999999, amount: 1 }] }).ok, 'unknown item');

  // 2) 生成 + 合并 + 文案
  const rewards = [
    { kind: 'hufu', amount: 100000 },
    { kind: 'hufu', amount: 500 },
    { kind: 'yufu', amount: 300 },
    { kind: 'skill', amount: 20000 },
    { kind: 'reserve', amount: 5000 },
    { kind: 'resall', amount: 1000 },
    { kind: 'res', resKey: 'wood', amount: 800 },
  ];
  const g = cdk.generate({ count: 3, rewards, note: '测试批次', expiresDays: 0, prefix: 'test' });
  assert(g.ok, 'generate ok');
  assert(g.codes.length === 3, '3 codes');
  assert(g.entries[0].rewards.find((r) => r.kind === 'hufu').amount === 100500, 'merge hufu');
  assert(g.codes.every((c) => /^TEST(-[A-Z2-9]{4}){3}$/.test(c)), 'code format');
  assert(g.rewardText.includes('虎符 +100,500') && g.rewardText.includes('预备兵 +5,000') &&
    g.rewardText.includes('战法经验 +20,000') && g.rewardText.includes('木材 +800'), 'reward text');

  // 3) 校验 & 核销
  const c1 = g.codes[0], c2 = g.codes[1], c3 = g.codes[2];
  assert(cdk.checkRedeem(c1.toLowerCase(), 1001, 3).ok, 'redeem check lower case');
  assert(cdk.checkRedeem('NO-SUCH-CODE', 1001, 3).error === 'code_not_found', 'not found');
  const m = cdk.markUsed(c1, { userid: 1001, serverId: 3, name: '测试角色' });
  assert(m && m.used && m.usedBy.userid === 1001, 'markUsed');
  assert(cdk.checkRedeem(c1, 1001, 3).error === 'code_used', 'reused rejected');

  // 4) 全局开关
  assert(cdk.updateSettings({ enabled: false }).ok, 'disable cdk');
  assert(cdk.checkRedeem(c2, 1002, 3).error === 'cdk_disabled', 'cdk disabled');
  assert(cdk.updateSettings({ enabled: true }).ok, 'enable cdk');

  // 5) 每角色限兑
  assert(cdk.updateSettings({ maxPerUser: 1 }).ok, 'limit 1');
  assert(cdk.checkRedeem(c2, 1001, 3).error === 'limit_reached', 'limit reached same user');
  assert(cdk.checkRedeem(c2, 1002, 3).ok, 'other user ok');
  cdk.markUsed(c2, { userid: 1002, serverId: 3, name: '玩家B' });
  assert(cdk.updateSettings({ maxPerUser: 0 }).ok, 'unlimited');

  // 6) 停用/启用
  assert(cdk.setDisabled(c3, true).ok, 'disable code');
  assert(cdk.checkRedeem(c3, 1003, 3).error === 'code_disabled', 'disabled code rejected');
  assert(cdk.setDisabled(c3, false).ok, 'enable code');
  assert(cdk.checkRedeem(c3, 1003, 3).ok, 'enabled code ok');
  assert(!cdk.setDisabled(c1, true).ok, 'used code cannot disable');

  // 7) 过期
  const d = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  d.codes[c3].expiresAt = Date.now() - 1000;
  fs.writeFileSync(tmp, JSON.stringify(d));
  cdk.reload();
  assert(cdk.checkRedeem(c3, 1003, 3).error === 'code_expired', 'expired rejected');

  // 8) 列表与统计
  const list = cdk.list({ limit: 100 });
  assert(list.ok && list.counts.total === 3, 'list total');
  assert(list.counts.used === 2 && list.counts.expired === 1, 'list counts');
  const filtered = cdk.list({ status: 'expired' });
  assert(filtered.total === 1 && filtered.codes[0].code === c3, 'list filter expired');
  assert(list.codes.find((x) => x.code === c1).usedBy.name === '测试角色', 'list usedBy');

  console.log('test_cdk passed');
} finally {
  try { fs.unlinkSync(tmp); } catch (_) {}
}