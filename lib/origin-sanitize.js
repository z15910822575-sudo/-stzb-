'use strict';
/**
 * 原服数据清洗引擎
 *
 * 背景：cmd_samples.json 是原服 4 小时会话的抓包转录，里面每一帧都带着原服玩家
 * （uid 15038~16479、名字「天神丨木木」、同盟「天神」/「秦丨秦时明月」）的个人数据。
 * 未实现的协议走样本兜底时，这些数据会直接出现在本服玩家的界面上。
 *
 * 本模块做三件事：
 *   1) uid  → 0（或配置值）
 *   2) 名字 → 空（或配置值），长名优先替换，避免「天神」把「天神丨木木」拆坏
 *   3) 时间戳 → 整体 rebase 到当前时间，保留相对间隔（否则赛季/邮件时间停在 2026-11-27）
 *
 * 规则来自 data/orig_scrub_rules.json（可手工编辑），按 mtime 热加载。
 */

const fs = require('fs');
const path = require('path');

const RULES_FILE = path.join(__dirname, '..', 'data', 'orig_scrub_rules.json');
const SAMPLES_FILE = path.join(__dirname, '..', 'data', 'cmd_samples.json');

const TS_MIN = 1700000000;
const TS_MAX = 1900000000;

let rulesCache = { mtime: 0, rules: null };
let rulesCheckedAt = 0;
let samplesCache = null;
/** 原服 uid → 本地虚拟 uid。必须稳定且唯一：
 *  - 用 0 会让 5026 这类「以 uid 为 key 的字典」全部塌成同一个 key，数据丢失
 *  - 用原值又不叫清洗
 *  所以映射到 900000 起的本地段，同一进程内保持引用一致。 */
let uidMap = new Map();

function localUid(orig, rules) {
  const repl = rules.replacement.uid;
  if (typeof repl === 'number' && repl > 0) return repl;
  if (uidMap.has(orig)) return uidMap.get(orig);
  const next = 900001 + uidMap.size;
  uidMap.set(orig, next);
  return next;
}

function loadRules() {
  if (rulesCache.rules && Date.now() - rulesCheckedAt < 1000) return rulesCache.rules;
  rulesCheckedAt = Date.now();
  try {
    const st = fs.statSync(RULES_FILE);
    if (rulesCache.rules && rulesCache.mtime === st.mtimeMs) return rulesCache.rules;
    const raw = JSON.parse(fs.readFileSync(RULES_FILE, 'utf8'));
    const names = (raw.names || []).filter((n) => typeof n === 'string' && n.length)
      .sort((a, b) => b.length - a.length); // 长名优先
    const rules = {
      names,
      nameSet: new Set(names),
      uids: new Set((raw.uids || []).map(Number).filter(Number.isFinite)),
      timestamps: (raw.timestamps || []).map(Number).filter(Number.isFinite),
      replacement: Object.assign({ uid: 0, name: '', timestamp: 'now' }, raw.replacement || {}),
    };
    rules.baseTs = Number(raw.baseTs) || (rules.timestamps.length
      ? rules.timestamps.slice().sort((a, b) => a - b)[Math.floor(rules.timestamps.length / 2)]
      : TS_MIN);
    rulesCache = { mtime: st.mtimeMs, rules };
    uidMap = new Map();
    return rules;
  } catch (e) {
    // 规则文件缺失时退化为「只清时间戳」，至少不让原服时间泄露
    return {
      names: [], nameSet: new Set(), uids: new Set(), timestamps: [],
      baseTs: TS_MIN, replacement: { uid: 0, name: '', timestamp: 'now' },
    };
  }
}

function loadSamples() {
  if (samplesCache) return samplesCache;
  try { samplesCache = JSON.parse(fs.readFileSync(SAMPLES_FILE, 'utf8')); } catch (e) { samplesCache = {}; }
  return samplesCache;
}

function tsShift(rules) {
  if (rules.replacement.timestamp !== 'now') return 0;
  return Math.floor(Date.now() / 1000) - rules.baseTs;
}

/** 纯文本清洗：名字（长优先）+ 独立出现的原服 uid */
function scrubText(text, ctx) {
  if (typeof text !== 'string' || !text) return text;
  const rules = loadRules();
  const repl = ctx && ctx.name !== undefined ? String(ctx.name) : rules.replacement.name;
  let out = text;
  for (const n of rules.names) {
    if (out.includes(n)) out = out.split(n).join(repl);
  }
  // 「名字#uid」被清成「#0」很难看，统一走同一个 uid 映射
  out = out.replace(/#(\d+)/g, (m, id) => (
    rules.uids.has(Number(id)) ? `${repl}#${localUid(Number(id), rules)}` : m
  ));
  if (rules.uids.size) {
    out = out.replace(/(^|[^\d])(1[0-9]{4})(?![\d])/g, (m, pre, num) => (
      rules.uids.has(Number(num)) ? `${pre}${localUid(Number(num), rules)}` : m
    ));
  }
  return out;
}

/** 深度清洗：uid / 时间戳走数值替换，字符串走 scrubText */
function scrubDeep(value, ctx, depth = 0) {
  if (depth > 12 || value == null) return value;
  const rules = loadRules();
  if (Array.isArray(value)) return value.map((v) => scrubDeep(v, ctx, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value)) {
      // ★ key 也可能是原服 uid（5026 就是 {"15344": [...]}）。不洗 key 会漏。
      const k2 = (typeof k === 'string' && /^\d{4,6}$/.test(k) && rules.uids.has(Number(k)))
        ? String(localUid(Number(k), rules))
        : scrubText(k, ctx);
      out[k2] = scrubDeep(value[k], ctx, depth + 1);
    }
    return out;
  }
  if (typeof value === 'number') {
    if (rules.uids.has(value)) return localUid(value, rules);
    if (value > TS_MIN && value < TS_MAX) {
      const shift = tsShift(rules);
      return shift ? value + shift : value;
    }
    return value;
  }
  if (typeof value === 'string') return scrubText(value, ctx);
  return value;
}

/** 解析样本（既有标准 JSON，也有 Python repr），失败返回 undefined */
function parseLoose(text) {
  if (text == null) return undefined;
  const t = String(text).trim();
  if (!t) return undefined;
  try { return JSON.parse(t); } catch (e) { /* 继续 */ }
  try { return JSON.parse(t.replace(/'/g, '"')); } catch (e) { return undefined; }
}

/**
 * 取某条命令「清洗后」的样本应答。
 * 返回值保持字符串形态（与原 cmd-samples.get 一致），解析失败时退化为文本替换。
 */
function sample(cmd, ctx) {
  const rec = loadSamples()[String(cmd)];
  if (!rec || rec.recv == null) return null;
  const raw = String(rec.recv);
  const parsed = parseLoose(raw);
  if (parsed === undefined) return scrubText(raw, ctx);
  return JSON.stringify(scrubDeep(parsed, ctx));
}

/** 取原服样本「清洗前」的结构（供 b-class 当骨架用） */
function rawSample(cmd) {
  const rec = loadSamples()[String(cmd)];
  if (!rec || rec.recv == null) return undefined;
  return parseLoose(String(rec.recv));
}

/** 残留检测：返回命中的原服数据描述（用于审计与单测） */
function findLeaks(value, limit = 20) {
  const rules = loadRules();
  const hits = [];
  const walk = (v, depth) => {
    if (depth > 12 || v == null || hits.length >= limit) return;
    if (Array.isArray(v)) { v.forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'object') { Object.values(v).forEach((x) => walk(x, depth + 1)); return; }
    if (typeof v === 'number') {
      if (rules.uids.has(v)) hits.push(`uid:${v}`);
      if (v > TS_MIN && v < TS_MAX && rules.timestamps.includes(v)) hits.push(`ts:${v}`);
      return;
    }
    if (typeof v === 'string') {
      for (const n of rules.names) if (v.includes(n)) hits.push(`name:${n}`);
      const m = v.match(/(^|[^\d])(1[0-9]{4})(?![\d])/g);
      if (m) for (const g of m) {
        const num = Number(String(g).replace(/[^\d]/g, ''));
        if (rules.uids.has(num)) hits.push(`uid-str:${num}`);
      }
    }
  };
  walk(value, 0);
  return [...new Set(hits)];
}

/** 清理缓存（改规则后调试用） */
function reload() { rulesCache = { mtime: 0, rules: null }; samplesCache = null; }

module.exports = {
  loadRules, scrubText, scrubDeep, sample, rawSample, findLeaks, reload,
  RULES_FILE,
};
