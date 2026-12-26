'use strict';
/* CDK 模块单测：短码 ST+3位数字、每角色各一次、奖励合并与文案、停用、限兑、过期、设置。 */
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

  // 2) 生成 + 短码格式 + 奖励合并 + 文案
  const rewards = [
    { kind: 'hufu', amount: 100000 },
    { kind: 'hufu', amount: 500 },
    { kind: 'yufu', amount: 300 },
    { kind: 'skill', amount: 20000 },
    { kind: 'reserve', amount: 5000 },
    { kind: 'resall', amount: 1000 },
    { kind: 'res', resKey: 'wood', amount: 800 },
  ];
  const g = cdk.generate({ count: 3, rewards, note: '测试批次', expiresDays: 0 });
  assert(g.ok, 'generate ok');
  assert(g.codes.length === 3, '3 codes');
  assert(g.codes.join(',') === 'ST001,ST002,ST003', 'ST+3 digits sequential');
  assert(g.codes.every((c) => /^ST\d{3}$/.test(c)), 'code format ST###');
  assert(g.entries[0].rewards.find((r) => r.kind === 'hufu').amount === 100500, 'merge hufu');
  assert(g.entries[0].expiresAt === 0, 'default permanent');
  assert(g.rewardText.includes('虎符 +100,500') && g.rewardText.includes('预备兵 +5,000') &&
    g.rewardText.includes('战法经验 +20,000') && g.rewardText.includes('木材 +800'), 'reward text');

  // 3) 校验 & 每角色一次（同一码所有角色都能各兑一次）
  const c1 = g.codes[0], c2 = g.codes[1], c3 = g.codes[2];
  assert(cdk.checkRedeem(c1.toLowerCase(), 1001, 3).ok, 'redeem check lower case');
  assert(cdk.checkRedeem('ST999', 1001, 3).error === 'code_not_found', 'not found');
  const m1 = cdk.markUsed(c1, { userid: 1001, serverId: 3, name: '测试角色A' });
  assert(m1 && m1.usedBy.length === 1 && m1.usedBy[0].userid === 1001, 'markUsed first');
  assert(cdk.checkRedeem(c1, 1001, 3).error === 'code_used', 'same char reused rejected');
  assert(cdk.checkRedeem(c1, 1002, 3).ok, 'other char can still redeem same code');
  const m2 = cdk.markUsed(c1, { userid: 1002, serverId: 3, name: '测试角色B' });
  assert(m2.usedBy.length === 2, 'two chars recorded');
  assert(cdk.checkRedeem(c1, 1002, 3).error === 'code_used', 'second char reused rejected');
  assert(cdk.checkRedeem(c1, 1003, 3).ok, 'third char still ok');
  assert(cdk.checkRedeem(c1, 1001, 4).ok, 'same uid on another server treated as another char');
  // 重复 markUsed 同一角色不重复记
  cdk.markUsed(c1, { userid: 1001, serverId: 3, name: '测试角色A' });
  assert(cdk.list().codes.find((x) => x.code === c1).usedCount === 2, 'dedupe same char');

  // 4) 全局开关
  assert(cdk.updateSettings({ enabled: false }).ok, 'disable cdk');
  assert(cdk.checkRedeem(c2, 1002, 3).error === 'cdk_disabled', 'cdk disabled');
  assert(cdk.updateSettings({ enabled: true }).ok, 'enable cdk');

  // 5) 每角色总限兑
  assert(cdk.updateSettings({ maxPerUser: 1 }).ok, 'limit 1');
  assert(cdk.checkRedeem(c2, 1001, 3).error === 'limit_reached', 'limit reached same user');
  assert(cdk.checkRedeem(c2, 1002, 3).error === 'limit_reached', 'limit reached user 1002');
  assert(cdk.checkRedeem(c2, 1003, 3).ok, 'other user ok');
  assert(cdk.updateSettings({ maxPerUser: 0 }).ok, 'unlimited');

  // 6) 停用/启用（已有人兑换过的码仍可停用，阻止后续角色兑换）
  assert(cdk.setDisabled(c1, true).ok, 'disable used code allowed');
  assert(cdk.checkRedeem(c1, 1003, 3).error === 'code_disabled', 'disabled code rejected');
  assert(cdk.setDisabled(c1, false).ok, 'enable used code');
  assert(cdk.checkRedeem(c1, 1003, 3).ok, 'enabled code ok for new char');
  assert(cdk.setDisabled(c2, true).ok, 'disable code');
  assert(cdk.checkRedeem(c2, 1003, 3).error === 'code_disabled', 'disabled code rejected');
  assert(cdk.setDisabled(c2, false).ok, 'enable code');

  // 7) 过期
  const d = JSON.parse(fs.readFileSync(tmp, 'utf8'));
  d.codes[c3].expiresAt = Date.now() - 1000;
  fs.writeFileSync(tmp, JSON.stringify(d));
  cdk.reload();
  assert(cdk.checkRedeem(c3, 1003, 3).error === 'code_expired', 'expired rejected');

  // 8) 列表与统计
  const list = cdk.list({ limit: 100 });
  assert(list.ok && list.counts.total === 3, 'list total');
  assert(list.counts.redemptions === 2 && list.counts.used === 1, 'list redemption counts');
  assert(list.counts.unused === 2 && list.counts.expired === 1, 'list status counts');
  assert(list.codes.find((x) => x.code === c1).status === 'unused', 'partially used code still available');
  assert(list.codes.find((x) => x.code === c1).usedCount === 2, 'list usedCount');
  assert(list.codes.find((x) => x.code === c1).lastUsedBy.name === '测试角色B', 'list lastUsedBy');
  const filteredUsed = cdk.list({ status: 'used' });
  assert(filteredUsed.total === 1 && filteredUsed.codes[0].code === c1, 'list filter used');
  const filteredExpired = cdk.list({ status: 'expired' });
  assert(filteredExpired.total === 1 && filteredExpired.codes[0].code === c3, 'list filter expired');
  const found = cdk.list({ q: '测试角色A' });
  assert(found.total === 1 && found.codes[0].code === c1, 'list search by redeemer');

  // 9) 继续生成接着编号
  const g2 = cdk.generate({ count: 1, rewards: [{ kind: 'reserve', amount: 10 }] });
  assert(g2.ok && g2.codes[0] === 'ST004', 'next serial ST004');

  console.log('test_cdk passed');
} finally {
  try { fs.unlinkSync(tmp); } catch (_) {}
}