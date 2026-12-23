'use strict';

// 限定征服、割据卡包的配置为最多 20 抽，其中前 5 抽免费。
function limits(id, pack) {
  if (![791, 792].includes(Number(id))) return null;
  const raw = pack?.raw || [];
  return { total: Math.max(0, Number(raw[11]) || 0), free: Math.max(0, Number(raw[12]) || 0) };
}

function status(id, pack, state = {}, quota = null) {
  const limit = quota && Number(quota.id)===Number(id)
    ? { total:Math.max(0,Number(quota.total)||0), free:Math.max(0,Number(quota.free)||0) }
    : limits(id, pack);
  if (!limit) return null;
  const total = Math.max(0, Number(state.total) || 0);
  const used = Math.min(limit.free, Math.max(0, Number(state.usedFree ?? total) || 0));
  return { ...limit, used, remaining: Math.max(0, limit.total - total),
    freeRemaining: Math.min(Math.max(0, limit.free - used), Math.max(0, limit.total - total)) };
}

module.exports = { limits, status };
