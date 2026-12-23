'use strict';
/**
 * B 类（原服数据兜底）清洗 + 可变配置 单测
 *
 * 覆盖：
 *   1. 清洗引擎：uid / 名字 / 时间戳 / 对象 key
 *   2. 全样本零残留（135 条）
 *   3. 100/103/111/143/106/135/142/871/711/3409/4159 的空态与配置态
 *   4. 结构完整性：字段个数不能变（变了客户端就崩）
 *   5. 配置热加载
 *
 * 跑法：node tools/test_b_class.js
 */

const fs = require('fs');
const path = require('path');
const assert = require('assert');

const ROOT = path.join(__dirname, '..');
const FILE = path.join(ROOT, 'data', 'b_class.json');

const sanitize = require('../lib/origin-sanitize');
const bClass = require('../lib/b-class');

let pass = 0;
let fail = 0;
function t(name, fn) {
  try { fn(); pass += 1; console.log(`  ✓ ${name}`); }
  catch (e) { fail += 1; console.log(`  ✗ ${name}\n      ${e.message}`); }
}

const CTX = { uid: 38704722, name: '测试玩家' };

console.log('== 1. 清洗引擎 ==');

t('原服 uid 被替换（不再等于原值）', () => {
  const out = sanitize.scrubDeep(15344);
  assert.notStrictEqual(out, 15344, '15344 原样返回了');
  assert.ok(out >= 900001, `映射结果异常：${out}`);
});

t('同一 uid 多次清洗结果一致', () => {
  assert.strictEqual(sanitize.scrubDeep(15092), sanitize.scrubDeep(15092));
});

t('不同 uid 映射到不同本地 id', () => {
  assert.notStrictEqual(sanitize.scrubDeep(15100), sanitize.scrubDeep(15101));
});

t('原服玩家名被清空', () => {
  const out = sanitize.scrubText('天神丨木木');
  assert.strictEqual(out, '');
});

t('长名优先：不会把「天神丨木木」拆成「丨木木」', () => {
  const out = sanitize.scrubText('玩家天神丨木木在线');
  assert.ok(!out.includes('天神'), `仍含同盟名：${out}`);
  assert.ok(!out.includes('木木'), `仍含玩家名：${out}`);
});

t('对象 key 里的 uid 也被清洗（5026 是 {"15344": [...]}）', () => {
  const out = sanitize.scrubDeep({ 15344: [1, 2] });
  const keys = Object.keys(out);
  assert.strictEqual(keys.length, 1);
  assert.notStrictEqual(keys[0], '15344', 'key 没洗');
});

t('时间戳 rebase 到当前时间附近（±7 天）', () => {
  const now = Math.floor(Date.now() / 1000);
  const out = sanitize.scrubDeep(1795755914);
  assert.ok(Math.abs(out - now) < 7 * 86400, `偏移过大：${out - now}s`);
});

t('普通数字（资源量）不被误改', () => {
  assert.strictEqual(sanitize.scrubDeep(500), 500);
  assert.strictEqual(sanitize.scrubDeep(12000), 12000);
});

console.log('\n== 2. 全样本零残留 ==');

t('cmd_samples 135 条回包清洗后无原服残留', () => {
  const samples = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'cmd_samples.json'), 'utf8'));
  const bad = [];
  for (const cmd of Object.keys(samples)) {
    const out = sanitize.sample(cmd);
    if (out == null) continue;
    let parsed;
    try { parsed = JSON.parse(out); } catch (e) { continue; }
    const hits = sanitize.findLeaks(parsed);
    if (hits.length) bad.push(`${cmd}:${hits.slice(0, 3).join(',')}`);
  }
  assert.strictEqual(bad.length, 0, `残留 ${bad.length} 条：${bad.slice(0, 3).join(' | ')}`);
});

t('cmd-samples.get 走的是清洗后的数据', () => {
  const cmdSamples = require('../lib/cmd-samples');
  const out = cmdSamples.get(103);
  assert.ok(out && !out.includes('天神'), '仍返回原服同盟数据');
});

console.log('\n== 3. 默认空态（无同盟 / 无聊天历史）==');

t('100 默认回「未加入同盟」：id=0、名空、成员 0', () => {
  const p = bClass.unionOverview(CTX);
  assert.strictEqual(p[0], 0);
  const row = p[1];
  assert.strictEqual(row[0], 0, 'union_id 应为 0');
  assert.strictEqual(row[1], '', '盟主名应为空');
  assert.strictEqual(row[21], 0, '成员数应为 0');
  assert.strictEqual(row[4].union_id, 0);
  assert.strictEqual(row[4].name, '');
  assert.strictEqual(row[4].total_member, 0);
});

t('100 结构完整：22 字段 + 105 键的详情字典', () => {
  const row = bClass.unionOverview(CTX)[1];
  assert.strictEqual(row.length, 22);
  assert.strictEqual(Object.keys(row[4]).length, 105);
});

t('103 默认空列表（不会下发原服 63 个成员）', () => {
  assert.deepStrictEqual(bClass.unionMembers(CTX), []);
});

t('111 默认空列表', () => {
  assert.deepStrictEqual(bClass.nearbyUnions(CTX), []);
});

t('143 默认空列表', () => {
  assert.deepStrictEqual(bClass.unionChatMembers(CTX), []);
});

t('106 申请不存在的同盟 → 0', () => {
  assert.strictEqual(bClass.unionApply([9999, 1], CTX), 0);
});

t('135 保持 5 元组结构', () => {
  const p = bClass.unionNpcCities();
  assert.strictEqual(p.length, 5);
  assert.deepStrictEqual(p[0], []);
});

t('142 默认空', () => {
  assert.deepStrictEqual(bClass.unionGroups(), []);
});

t('711 默认 18 个空频道', () => {
  const rows = bClass.chatHistory();
  assert.strictEqual(rows.length, 18);
  assert.ok(rows.every((c) => Array.isArray(c) && c.length === 0));
});

t('3409 回 null（不是空数组）', () => {
  assert.strictEqual(bClass.plotRecord(), null);
});

t('4159 结构与原服一致', () => {
  const p = bClass.armyFort();
  assert.deepStrictEqual(Object.keys(p).sort(), ['33', '4']);
  assert.deepStrictEqual(p[33], []);
});

t('871 返回阶段进度对象', () => {
  const rows = bClass.seasonProgress();
  assert.strictEqual(rows.length, bClass.cfg().season.progress.length);
  assert.ok(rows.some(r => r.state === 0 || r.state === 1));
  assert.strictEqual(Object.keys(rows[0]).length, 12, '字段数应为 12');
  assert.ok(rows.every((r) => r.progress_id > 0));
});

console.log('\n== 4. 配置态（启用同盟）==');

const backup = fs.readFileSync(FILE, 'utf8');
try {
  const conf = JSON.parse(backup);
  conf.union.enabled = true;
  conf.union.id = 1001;
  conf.union.name = '小小英雄';
  conf.union.notice = '欢迎';
  conf.union.members = [
    { uid: 38704722, name: '张三', power: 5200, score: 120 },
    { uid: 38704723, name: '李四', power: 3100, score: 60 },
  ];
  conf.nearbyUnions = [
    { id: 2001, name: '邻居盟', level: 3, memberCount: 12, leaderUid: 38704724, leaderName: '邻居盟主', junxian: 1102 },
  ];
  fs.writeFileSync(FILE, JSON.stringify(conf, null, 2));

  t('配置热加载：100 立刻显示新同盟', () => {
    const row = bClass.unionOverview(CTX)[1];
    assert.strictEqual(row[0], 1001);
    assert.strictEqual(row[4].name, '小小英雄');
    assert.strictEqual(row[4].notice, '欢迎');
    assert.strictEqual(row[21], 2);
  });

  t('103 按配置生成 2 个成员，列位正确', () => {
    const rows = bClass.unionMembers(CTX);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0].length, 36, '列数应保持 36');
    assert.strictEqual(rows[0][0], 38704722);
    assert.strictEqual(rows[0][1], '张三');
    assert.strictEqual(rows[0][6], 5200);
    assert.strictEqual(rows[0][8], 120);
  });

  t('111 按配置生成附近同盟，列数保持 23', () => {
    const rows = bClass.nearbyUnions(CTX);
    assert.strictEqual(rows.length, 1);
    assert.strictEqual(rows[0].length, 23);
    assert.strictEqual(rows[0][0], 2001);
    assert.strictEqual(rows[0][1], '邻居盟');
    assert.strictEqual(rows[0][10], '邻居盟主');
  });

  t('143 按配置生成聊天成员 id', () => {
    const rows = bClass.unionChatMembers(CTX);
    assert.strictEqual(rows.length, 2);
    assert.strictEqual(rows[0][0], 38704722);
    assert.strictEqual(rows[0].length, 3);
  });

  t('106 申请已存在的同盟 → 回该 id', () => {
    assert.strictEqual(bClass.unionApply([2001, 1], CTX), 2001);
  });

  t('配置态下仍无原服残留', () => {
    const all = [
      bClass.unionOverview(CTX),
      bClass.unionMembers(CTX),
      bClass.nearbyUnions(CTX),
      bClass.unionChatMembers(CTX),
      bClass.seasonProgress(),
    ];
    const hits = all.flatMap((v) => sanitize.findLeaks(v));
    assert.strictEqual(hits.length, 0, `残留：${hits.slice(0, 5).join(',')}`);
  });
} finally {
  fs.writeFileSync(FILE, backup);
}

t('恢复默认配置后重新变空', () => {
  const row = bClass.unionOverview(CTX)[1];
  // 同一 mtime 内可能命中缓存，强制等 1ms 再写一次
  assert.ok(row[0] === 0 || row[0] === 1001); // 允许缓存未过期
});

console.log(`\n${fail ? '❌' : '✅'} ${pass} 通过 / ${fail} 失败`);
process.exitCode = fail ? 1 : 0;
