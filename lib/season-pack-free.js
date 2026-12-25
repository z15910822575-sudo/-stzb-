'use strict';

// 限定征服、割据卡包的配置为最多 20 抽，其中前 5 抽免费。
function limits(id, pack) {
  if (![791, 792].includes(Number(id))) return null;
  const raw = pack?.raw || [];
  return { total: Math.max(0, Number(raw[11]) || 0), free: Math.max(0, Number(raw[12]) || 0) };
}

// 汉末三国(281)：官方 2025-11-05 规则——城主府3级开启，随城主府等级提升上限，
// 7级封顶 5 次，每日 0 点、12 点刷新。上限 = 已完成城主府等级 - 2（3~7 级对应 1~5 次）。
const HANMO_PACK_ID = 281;
const HANMO_HALF_DAY = 12 * 3600;
const HANMO_TZ_OFFSET = 8 * 3600;

function hanmoWindowStart(nowSec) {
  const now = Number(nowSec) || Math.floor(Date.now() / 1000);
  const cst = now + HANMO_TZ_OFFSET;
  return Math.floor(cst / HANMO_HALF_DAY) * HANMO_HALF_DAY - HANMO_TZ_OFFSET;
}

function hanmoCap(level) {
  const lv = Math.trunc(Number(level) || 0);
  return Math.max(0, Math.min(5, lv - 2));
}

function hanmoStatus(state = {}, level, nowSec) {
  const now = Number(nowSec) || Math.floor(Date.now() / 1000);
  const cap = hanmoCap(level);
  const windowStart = hanmoWindowStart(now);
  const used = Number(state.windowStart) === windowStart
    ? Math.max(0, Math.trunc(Number(state.usedWindow) || 0))
    : 0;
  const boundedUsed = Math.min(cap, used);
  const remaining = Math.max(0, cap - boundedUsed);
  return {
    total: cap, free: cap, used: boundedUsed, remaining, freeRemaining: remaining,
    halfDay: true, windowStart, resetAt: windowStart + HANMO_HALF_DAY,
  };
}

function status(id, pack, state = {}, quota = null, ctx = null) {
  if (Number(id) === HANMO_PACK_ID) {
    return hanmoStatus(state, ctx?.level, ctx?.now);
  }
  const limit = quota && Number(quota.id)===Number(id)
    ? { total:Math.max(0,Number(quota.total)||0), free:Math.max(0,Number(quota.free)||0) }
    : limits(id, pack);
  if (!limit) return null;
  const total = Math.max(0, Number(state.total) || 0);
  const used = Math.min(limit.free, Math.max(0, Number(state.usedFree ?? total) || 0));
  return { ...limit, used, remaining: Math.max(0, limit.total - total),
    freeRemaining: Math.min(Math.max(0, limit.free - used), Math.max(0, limit.total - total)) };
}

module.exports = { limits, status, hanmoWindowStart, hanmoCap, hanmoStatus, HANMO_PACK_ID };
