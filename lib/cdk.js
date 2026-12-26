'use strict';
/**
 * CDK 兑换码：后台生成并配置奖励，玩家在充值商城兑换到当前角色。
 *
 * 数据落盘 data/cdk-codes.json（/data/* 已被 .gitignore 忽略，不随代码提交）。
 * 兑换码为固定短码 ST + 3 位数字（如 ST001）；所有角色均可兑换，但同一角色每个码只能兑换一次；
 * 默认永久有效（后台可按需设置有效期天数）；支持全局开关、停用/启用、每角色总兑换次数（0=不限）。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const FILE = process.env.STZB_CDK_FILE || path.join(__dirname, '..', 'data', 'cdk-codes.json');
const RES_KEYS = ['wood', 'stone', 'iron', 'food'];
const RES_NAME = { wood: '木材', stone: '石头', iron: '铁', food: '粮食' };
const KINDS = ['hufu', 'yufu', 'skill', 'reserve', 'resall', 'res', 'item'];
const MAX_AMOUNT = 1000000000;
const MAX_CODES = 200;
const MAX_SERIAL = 999; // ST001 ~ ST999
const CODE_RE = /^ST(\d{3})$/;

function emptyData() {
  return { version: 2, settings: { enabled: true, maxPerUser: 0 }, codes: {}, batches: [] };
}

let cache = null;

function sanitizeUser(u) {
  if (!u || typeof u !== 'object') return null;
  return {
    userid: Number(u.userid) || 0,
    serverId: Number(u.serverId) || 0,
    name: String(u.name || '').slice(0, 64),
    at: Number(u.at) || 0,
  };
}

function normalizeEntry(e) {
  if (!e || typeof e !== 'object') return false;
  if (Array.isArray(e.usedBy)) {
    e.usedBy = e.usedBy.map(sanitizeUser).filter(Boolean);
  } else if (e.usedBy && typeof e.usedBy === 'object') {
    // 兼容旧数据：单次使用记录转成角色列表
    const u = sanitizeUser(e.usedBy);
    e.usedBy = u ? [Object.assign(u, { at: u.at || Number(e.usedAt) || 0 })] : [];
  } else {
    e.usedBy = [];
  }
  e.used = e.usedBy.length > 0;
  e.usedAt = Number(e.usedAt) || (e.usedBy.length ? Number(e.usedBy[e.usedBy.length - 1].at) || 0 : 0);
  return true;
}

function load() {
  if (cache) return cache;
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    const d = emptyData();
    if (raw && typeof raw === 'object') {
      if (raw.settings && typeof raw.settings === 'object') {
        d.settings.enabled = raw.settings.enabled !== false;
        d.settings.maxPerUser = Math.max(0, Math.trunc(Number(raw.settings.maxPerUser) || 0));
      }
      if (raw.codes && typeof raw.codes === 'object') {
        for (const k of Object.keys(raw.codes)) {
          const e = raw.codes[k];
          if (normalizeEntry(e)) d.codes[k] = e;
        }
      }
      if (Array.isArray(raw.batches)) d.batches = raw.batches;
    }
    cache = d;
  } catch (_) {
    cache = emptyData();
  }
  return cache;
}

function save() {
  const d = load();
  const tmp = FILE + '.tmp.' + process.pid;
  fs.writeFileSync(tmp, JSON.stringify(d, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, FILE);
}

function reload() { cache = null; return load(); }

function normalizeCode(v) {
  return String(v == null ? '' : v).trim().toUpperCase().replace(/\s+/g, '');
}

function fmt(n) {
  return String(Math.floor(Number(n) || 0)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

function rewardItemText(r) {
  if (!r || !r.kind) return '';
  switch (r.kind) {
    case 'hufu': return `虎符 +${fmt(r.amount)}`;
    case 'yufu': return `玉符 +${fmt(r.amount)}`;
    case 'skill': return `战法经验 +${fmt(r.amount)}`;
    case 'reserve': return `预备兵 +${fmt(r.amount)}`;
    case 'resall': return `木材/石头/铁/粮食 各 +${fmt(r.amount)}`;
    case 'res': return `${RES_NAME[r.resKey] || r.resKey} +${fmt(r.amount)}`;
    case 'item': {
      let nm = '';
      try { nm = require('./item-whitelist').nameOf(r.itemId); } catch (_) {}
      return `道具 ${nm || r.itemId} ×${fmt(r.amount)}`;
    }
    default: return '';
  }
}

function rewardText(rewards) {
  return (Array.isArray(rewards) ? rewards : []).map(rewardItemText).filter(Boolean).join(' + ');
}

function normalizeRewards(input) {
  if (!Array.isArray(input)) return { ok: false, error: '奖励配置无效' };
  const merged = new Map();
  for (const raw of input) {
    if (!raw || typeof raw !== 'object') return { ok: false, error: '奖励配置无效' };
    const kind = String(raw.kind || '').trim();
    if (!KINDS.includes(kind)) return { ok: false, error: '不支持的奖励类型：' + kind };
    const amount = Math.trunc(Number(raw.amount));
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > MAX_AMOUNT) {
      return { ok: false, error: '奖励数量需为 1 ~ 1,000,000,000 的整数' };
    }
    let resKey = '';
    let itemId = 0;
    if (kind === 'res') {
      resKey = String(raw.resKey || '').trim();
      if (!RES_KEYS.includes(resKey)) return { ok: false, error: '单项资源类型无效' };
    }
    if (kind === 'item') {
      itemId = Math.trunc(Number(raw.itemId));
      if (!Number.isSafeInteger(itemId) || itemId <= 0) return { ok: false, error: '道具 ID 无效' };
      try {
        if (!require('./item-whitelist').isKnown(itemId)) {
          return { ok: false, error: `道具 ${itemId} 不在客户端道具白名单中` };
        }
      } catch (_) {
        return { ok: false, error: '道具白名单不可用' };
      }
    }
    const key = kind + ':' + (resKey || itemId || '');
    const prev = merged.get(key);
    if (prev) {
      prev.amount += amount;
      if (prev.amount > MAX_AMOUNT) return { ok: false, error: '合并后的奖励数量过大' };
    } else {
      merged.set(key, kind === 'res' ? { kind, resKey, amount }
        : (kind === 'item' ? { kind, itemId, amount } : { kind, amount }));
    }
  }
  const rewards = [...merged.values()];
  if (!rewards.length) return { ok: false, error: '请至少配置一项奖励' };
  return { ok: true, rewards };
}

function statusOf(entry, now) {
  if (entry.disabled) return 'disabled';
  if (entry.expiresAt && now > Number(entry.expiresAt)) return 'expired';
  return 'unused'; // 可用（所有角色可各兑换一次）
}

function hasUsed(entry, userid, serverId) {
  const uid = Number(userid) || 0;
  const sid = Number(serverId) || 0;
  return (entry.usedBy || []).some((u) => Number(u.userid) === uid && Number(u.serverId) === sid);
}

function nextSerial(codes) {
  let max = 0;
  for (const k of Object.keys(codes || {})) {
    const m = CODE_RE.exec(k);
    if (m) max = Math.max(max, Number(m[1]));
  }
  return max;
}

function generate(opt = {}) {
  const count = Math.trunc(opt.count === undefined || opt.count === null || opt.count === '' ? 1 : Number(opt.count));
  if (!Number.isSafeInteger(count) || count < 1 || count > MAX_CODES) {
    return { ok: false, error: `生成数量需为 1 ~ ${MAX_CODES}` };
  }
  const nr = normalizeRewards(opt.rewards);
  if (!nr.ok) return nr;
  const note = String(opt.note || '').trim().slice(0, 200);
  const expiresDays = Math.trunc(Number(opt.expiresDays) || 0);
  if (!Number.isSafeInteger(expiresDays) || expiresDays < 0 || expiresDays > 3650) {
    return { ok: false, error: '有效期天数需为 0 ~ 3650（0 表示永久）' };
  }
  const d = load();
  const now = Date.now();
  const expiresAt = expiresDays > 0 ? now + expiresDays * 86400000 : 0;
  const text = rewardText(nr.rewards);
  const batchId = 'B' + now.toString(36).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
  let serial = nextSerial(d.codes);
  if (serial + count > MAX_SERIAL) {
    const left = Math.max(0, MAX_SERIAL - serial);
    return { ok: false, error: `短兑换码不足：ST001 ~ ST${String(MAX_SERIAL).padStart(3, '0')} 只剩 ${left} 个` };
  }
  const codes = [];
  const entries = [];
  while (codes.length < count) {
    serial += 1;
    const code = 'ST' + String(serial).padStart(3, '0');
    if (d.codes[code]) continue;
    const entry = {
      code,
      rewards: nr.rewards.map((r) => ({ ...r })),
      rewardText: text,
      note,
      createdAt: now,
      expiresAt,
      batchId,
      disabled: false,
      used: false,
      usedBy: [],
      usedAt: 0,
    };
    d.codes[code] = entry;
    codes.push(code);
    entries.push(entry);
  }
  d.batches.unshift({ id: batchId, count, createdAt: now, note, expiresAt, rewards: nr.rewards.map((r) => ({ ...r })), rewardText: text });
  if (d.batches.length > 50) d.batches.length = 50;
  save();
  return { ok: true, batchId, codes, entries, rewardText: text };
}

function checkRedeem(code, userid, serverId) {
  const raw = normalizeCode(code);
  if (!raw) return { ok: false, error: 'empty_code', msg: '请输入兑换码' };
  const d = load();
  if (d.settings.enabled === false) return { ok: false, error: 'cdk_disabled', msg: '兑换码功能暂未开放' };
  if (raw.length > 64) return { ok: false, error: 'code_not_found', msg: '兑换码不存在' };
  const entry = d.codes[raw];
  if (!entry) return { ok: false, error: 'code_not_found', msg: '兑换码不存在' };
  if (entry.disabled) return { ok: false, error: 'code_disabled', msg: '兑换码已停用' };
  const now = Date.now();
  if (entry.expiresAt && now > Number(entry.expiresAt)) {
    return { ok: false, error: 'code_expired', msg: '兑换码已过期' };
  }
  if (hasUsed(entry, userid, serverId)) {
    return { ok: false, error: 'code_used', msg: '该角色已兑换过此兑换码' };
  }
  const limit = Number(d.settings.maxPerUser) || 0;
  if (limit > 0) {
    const uid = Number(userid) || 0;
    const sid = Number(serverId) || 0;
    let used = 0;
    for (const e of Object.values(d.codes)) {
      if (e && hasUsed(e, uid, sid)) used += 1;
    }
    if (used >= limit) return { ok: false, error: 'limit_reached', msg: `每个角色最多兑换 ${limit} 次，已达上限` };
  }
  return { ok: true, code: entry.code, entry };
}

function markUsed(code, who = {}) {
  const raw = normalizeCode(code);
  const d = load();
  const entry = d.codes[raw];
  if (!entry) return null;
  if (!Array.isArray(entry.usedBy)) entry.usedBy = [];
  const uid = Number(who.userid) || 0;
  const sid = Number(who.serverId) || 0;
  if (!entry.usedBy.some((u) => Number(u.userid) === uid && Number(u.serverId) === sid)) {
    const at = Date.now();
    entry.usedBy.push({
      userid: uid,
      serverId: sid,
      name: String(who.name || '').slice(0, 64),
      at,
    });
    entry.used = true;
    entry.usedAt = at;
    save();
  }
  return entry;
}

function setDisabled(code, disabled) {
  const raw = normalizeCode(code);
  const d = load();
  const entry = d.codes[raw];
  if (!entry) return { ok: false, error: 'not_found', msg: '兑换码不存在' };
  entry.disabled = !!disabled;
  save();
  return { ok: true, entry };
}

function list(opt = {}) {
  const q = String(opt.q || '').trim().toUpperCase();
  const status = String(opt.status || '').trim();
  const limit = Math.min(500, Math.max(1, Math.trunc(Number(opt.limit) || 200)));
  const d = load();
  const now = Date.now();
  const all = Object.values(d.codes).sort((a, b) => Number(b.createdAt) - Number(a.createdAt));
  const counts = { total: 0, unused: 0, used: 0, disabled: 0, expired: 0, redemptions: 0 };
  for (const e of all) {
    counts.total += 1;
    counts[statusOf(e, now)] += 1;
    const n = Array.isArray(e.usedBy) ? e.usedBy.length : 0;
    counts.redemptions += n;
    if (n > 0) counts.used += 1;
  }
  const filtered = all.filter((e) => {
    if (status === 'used') {
      if (!(Array.isArray(e.usedBy) && e.usedBy.length > 0)) return false;
    } else if (status && statusOf(e, now) !== status) {
      return false;
    }
    if (q) {
      const names = (e.usedBy || []).map((u) => u.name || '').join(' ');
      const hay = [e.code, e.note || '', e.rewardText || '', names].join(' ').toUpperCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
  return {
    ok: true,
    settings: { enabled: d.settings.enabled !== false, maxPerUser: Number(d.settings.maxPerUser) || 0 },
    counts,
    total: filtered.length,
    codes: filtered.slice(0, limit).map((e) => {
      const usedBy = Array.isArray(e.usedBy) ? e.usedBy : [];
      const last = usedBy.length ? usedBy[usedBy.length - 1] : null;
      return {
        code: e.code,
        rewards: e.rewards || [],
        rewardText: e.rewardText || rewardText(e.rewards),
        note: e.note || '',
        createdAt: e.createdAt || 0,
        expiresAt: e.expiresAt || 0,
        disabled: !!e.disabled,
        used: usedBy.length > 0,
        usedCount: usedBy.length,
        usedAt: e.usedAt || 0,
        usedBy: usedBy.slice(-20),
        lastUsedBy: last ? sanitizeUser(last) : null,
        status: statusOf(e, now),
      };
    }),
  };
}

function getSettings() {
  const s = load().settings;
  return { enabled: s.enabled !== false, maxPerUser: Number(s.maxPerUser) || 0 };
}

function updateSettings(opt = {}) {
  const d = load();
  if (opt.enabled !== undefined) d.settings.enabled = !!opt.enabled;
  if (opt.maxPerUser !== undefined) {
    const n = Math.trunc(Number(opt.maxPerUser));
    if (!Number.isSafeInteger(n) || n < 0 || n > 100000) {
      return { ok: false, error: '每角色限兑次数需为 0 ~ 100000' };
    }
    d.settings.maxPerUser = n;
  }
  save();
  return { ok: true, settings: getSettings() };
}

module.exports = {
  FILE, MAX_SERIAL, normalizeCode, rewardText, rewardItemText, normalizeRewards, generate,
  checkRedeem, markUsed, setDisabled, list, getSettings, updateSettings, reload,
};