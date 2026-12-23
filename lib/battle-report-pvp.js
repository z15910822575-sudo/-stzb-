'use strict';

// Older reports sometimes marked system guards as PvP solely by land ownership.
// Real player combat snapshots use the reserved negative instance-id range.
function isPvpReport(b) {
  if (!b) return false;
  if (typeof b.pvpCombat === 'boolean') return b.pvpCombat;
  if (!b.pvp) return false;
  const rows = Array.isArray(b.defenderSnapshot?.[0])
    ? b.defenderSnapshot[0] : (b.defenderSnapshot || []);
  return rows.some(h => Number(h.id) <= -10000000);
}

function shownMerit(b, fromKills) {
  if (!isPvpReport(b)) return 0;
  const stored = Math.max(0, Math.floor(Number(b.pvpMerit) || 0));
  if (b.pvpMeritVersion || stored > 0) return stored;
  // 旧 PvP 战报 pvpMerit 落库为 0（分波武勋补算之前）：按本波歼敌补算，口径同 wuxunForKills。
  return Math.max(0, Math.floor(Number(fromKills(b.enemySoldierLoss ?? b.enemyLoss)) || 0));
}

module.exports = { isPvpReport, shownMerit };
