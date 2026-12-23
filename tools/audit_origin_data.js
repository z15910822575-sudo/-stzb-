'use strict';
/**
 * 原服数据审计 / 清洗规则生成
 *
 * 用途：
 *   1) 从 data/cmd_samples.json 里按「结构位置」精确提取原服玩家数据
 *      （不按全文正则，否则会把公告文案「福利公告」也当成玩家名）
 *   2) 生成 data/orig_scrub_rules.json —— 可手工编辑的清洗字典
 *   3) --check 校验清洗引擎的输出里是否还残留原服数据
 *
 * 用法：
 *   node tools/audit_origin_data.js            # 生成规则 + 打印报告
 *   node tools/audit_origin_data.js --check    # 只校验，不写文件
 */

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const SAMPLES = path.join(ROOT, 'data', 'cmd_samples.json');
const RULES_OUT = path.join(ROOT, 'data', 'orig_scrub_rules.json');

const samples = JSON.parse(fs.readFileSync(SAMPLES, 'utf8'));

/** 解析：样本既有标准 JSON，也有 Python repr（{'a': 1}），做一次容错 */
function parse(text) {
  if (text == null) return null;
  const t = String(text).trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch (e) { /* 继续 */ }
  try {
    // Python repr → JSON：单引号换双引号（样本里字符串内没有单引号，安全）
    return JSON.parse(t.replace(/'/g, '"'));
  } catch (e) { return null; }
}

function pick(cmd, field = 'recv') {
  const rec = samples[String(cmd)];
  return rec ? parse(rec[field]) : null;
}

const addName = (set, v) => { if (typeof v === 'string' && v.trim()) set.add(v.trim()); };
const addNum = (set, v) => { if (Number.isFinite(Number(v)) && Number(v) !== 0) set.add(Number(v)); };

/* ============ 按结构位置提取 ============ */

const names = new Set();
const uids = new Set();
const timestamps = new Set();
const perCmd = {};

function note(cmd, kind, n) {
  perCmd[cmd] = perCmd[cmd] || { name: 0, uid: 0, ts: 0 };
  perCmd[cmd][kind] += n;
}

/* 100 UNION_OVERVIEW → [0, [union_id, name, 0, 0, {…105 keys…}, …]]
 * 该行只有本人在同盟里才有内容；我们默认「无同盟」，整行清空 */
(function () {
  const r = pick(100);
  if (!Array.isArray(r) || !Array.isArray(r[1])) return;
  const row = r[1];
  addNum(uids, row[0]);
  addName(names, row[1]);
  const cfg = row[4];
  if (cfg && typeof cfg === 'object') {
    addName(names, cfg.name);
    addNum(uids, cfg.leader_id);
    addNum(uids, cfg.union_id);
    addNum(uids, cfg.vice_leader_id);
  }
  note(100, 'name', 1); note(100, 'uid', 1);
})();

/* 103 UNION_MEMBER_LIST → [[uid, name, …36 字段…], …] */
(function () {
  const r = pick(103);
  if (!Array.isArray(r)) return;
  for (const row of r) {
    if (!Array.isArray(row)) continue;
    addNum(uids, row[0]);
    addName(names, row[1]);
    addNum(timestamps, row[28]);
    note(103, 'uid', 1); note(103, 'name', 1);
  }
})();

/* 111 UNION_NEARBY_UNION_LIST → [[union_id, name, …, leader_uid, leader_name, …]] */
(function () {
  const r = pick(111);
  if (!Array.isArray(r)) return;
  for (const row of r) {
    if (!Array.isArray(row)) continue;
    addNum(uids, row[0]);
    addName(names, row[1]);
    addNum(uids, row[9]);
    addName(names, row[10]);
    note(111, 'uid', 2); note(111, 'name', 2);
  }
})();

/* 143 UNION_GET_ALL_MEMBER_LIST_FOR_CHAT → [[uid, 0, ''], …] */
(function () {
  const r = pick(143);
  if (!Array.isArray(r)) return;
  for (const row of r) {
    if (!Array.isArray(row)) continue;
    addNum(uids, row[0]);
    note(143, 'uid', 1);
  }
})();

/* 700 排行榜 → [[rank, uid, name, …]]（现已改真实数据，样本留作兜底） */
(function () {
  const r = pick(700);
  if (!Array.isArray(r)) return;
  const walk = (v) => {
    if (!Array.isArray(v)) return;
    if (v.length >= 3 && typeof v[2] === 'string') { addNum(uids, v[1]); addName(names, v[2]); }
    v.forEach(walk);
  };
  walk(r);
  note(700, 'uid', 1);
})();

/* 2100 聊天广播 → [id, ch, ?, uid, 'name#uid', content, ts, power, 0] */
(function () {
  const r = pick(2100);
  if (!Array.isArray(r)) return;
  addNum(uids, r[3]);
  if (typeof r[4] === 'string' && r[4].includes('#')) {
    addName(names, r[4].split('#')[0]);
  }
  addNum(timestamps, r[6]);
  note(2100, 'uid', 1);
})();

/* 191 / 2121 / 2125 / 6042 / 5049 / 510 / 5026 / 5028：扫「形如玩家名的 5 位 uid + 中文名」
 * 这些是未实现协议，走样本兜底，同样不该出现原服玩家。 */
for (const cmd of ['191', '2121', '2125', '6042', '6044', '5049', '510', '5026', '5028', '90005', '221', '226', '10']) {
  const r = pick(cmd);
  if (r == null) continue;
  const walk = (v, depth) => {
    if (depth > 8 || v == null) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'object') { Object.values(v).forEach((x) => walk(x, depth + 1)); return; }
    // 只收原服玩家 uid 段（15000~16999）。10000~14999 里混着资源量/建筑 id，
    // 整段替换会把「木 12000」改成 uid，界面数字就错了。
    if (typeof v === 'number' && v >= 15000 && v <= 16999) { addNum(uids, v); note(cmd, 'uid', 1); }
  };
  walk(r, 0);
}

/* 时间戳：原服所有样例都落在 1795xxxxxx（2026-11-27 前后），整批 rebase */
(function () {
  const walk = (v, depth) => {
    if (depth > 8 || v == null) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'object') { Object.values(v).forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'number' && v > 1700000000 && v < 1900000000) {
      timestamps.add(v);
      note('*', 'ts', 1);
    }
  };
  for (const rec of Object.values(samples)) {
    for (const f of ['send', 'recv']) {
      const v = (() => { try { return JSON.parse(String(rec[f])); } catch (e) { return null; } })();
      if (v != null) walk(v, 0);
    }
  }
})();

/* ---------- 输出 ---------- */

/* rebase 基准：取时间戳中位数，而不是最小值。
 * 样本里混着「活动开始于 2025-09」这类历史时间，用 min 当基准会把
 * 2026-11 的会话时间推到 2028 年。中位数落在原服抓包当天附近。 */
const tsSorted = [...timestamps].sort((a, b) => a - b);
const baseTs = tsSorted.length ? tsSorted[Math.floor(tsSorted.length / 2)] : 0;

const rules = {
  _note: '原服数据清洗字典。由 tools/audit_origin_data.js 生成，可手工增删。改完重启服务生效。',
  generatedAt: new Date().toISOString(),
  baseTs,
  replacement: {
    uid: 'virtual',
    name: '',
    timestamp: 'now',
  },
  uids: [...uids].sort((a, b) => a - b),
  names: [...names].sort((a, b) => b.length - a.length), // 长名优先，避免「天神」把「天神丨木木」拆坏
  timestamps: [...timestamps].sort((a, b) => a - b),
};

const check = process.argv.includes('--check');

console.log('=== 原服数据审计 ===');
console.log(`样本命令数：${Object.keys(samples).length}`);
console.log(`原服玩家/同盟 uid：${rules.uids.length} 个`);
console.log(`原服玩家/同盟名：${rules.names.length} 个`);
console.log(`原服时间戳基准：${rules.timestamps.length} 个`);
console.log('');
console.log('按命令分布：');
for (const [cmd, n] of Object.entries(perCmd)) {
  const label = samples[cmd] ? samples[cmd].name : cmd;
  console.log(`  ${String(cmd).padEnd(6)} ${String(label || '').padEnd(28)} uid ${String(n.uid).padStart(3)} / name ${String(n.name).padStart(3)}`);
}

if (!check) {
  fs.writeFileSync(RULES_OUT, JSON.stringify(rules, null, 2) + '\n');
  console.log(`\n已写出 ${path.relative(ROOT, RULES_OUT)}`);
} else {
  // 校验：加载清洗引擎，检查兜底回包是否还有残留
  const sanitize = require('../lib/origin-sanitize');
  let bad = 0;
  for (const cmd of Object.keys(samples)) {
    const out = sanitize.sample(cmd);
    if (out == null) continue;
    const hits = sanitize.findLeaks(out);
    if (hits.length) {
      bad += 1;
      console.log(`  ✗ ${cmd} ${samples[cmd].name || ''} 残留：${hits.slice(0, 5).join(' / ')}`);
    }
  }
  console.log(bad ? `\n仍有 ${bad} 条命令残留原服数据` : '\n✅ 全部样本回包已无原服数据');
  process.exitCode = bad ? 1 : 0;
}

module.exports = { rules };
