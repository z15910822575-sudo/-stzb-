'use strict';

// 公开公告仅确认实力差距过大时减奖，未公布系数。以下为项目拟合参数。
const RULES = Object.freeze({ troopsPerMerit: 5, freeRatio: 1.5, penaltyPower: 2, extraSkillWeight: 0.15 });

function nonnegative(n) { return Math.max(0, Number(n) || 0); }

function strength(heroes) {
  const active = (heroes || []).map(h => ({
    troops: nonnegative(h.troops ?? h.hp),
    level: Math.max(1, Math.min(50, Number(h.level) || 1)),
    skills: new Set((Array.isArray(h.skills) ? h.skills : [])
      .map(s => Number(s && s.id) || 0).filter(id => id > 0)).size,
  })).filter(h => h.troops > 0);
  const troops = active.reduce((n, h) => n + h.troops, 0);
  if (!troops) return 0;
  const level = active.reduce((n, h) => n + h.level * h.troops, 0) / troops;
  const extraSkills = active.reduce((n, h) => n + Math.max(0, h.skills - 1) * h.troops, 0) / troops;
  return Math.sqrt(troops * level) * (1 + RULES.extraSkillWeight * extraSkills);
}

function multiplier(own, enemy) {
  const a = strength(own), b = strength(enemy);
  if (!a || !b) return 0;
  return Math.min(1, Math.pow(RULES.freeRatio / (a / b), RULES.penaltyPower));
}

function rawMerit(netLoss, own, enemy) {
  return nonnegative(netLoss) / RULES.troopsPerMerit * multiplier(own, enemy);
}
function wholeMerit(raw) { return Math.max(0, Math.floor(nonnegative(raw) + 1e-9)); }

module.exports = { RULES, strength, multiplier, rawMerit, wholeMerit };
