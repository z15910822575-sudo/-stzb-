'use strict';
// 5028 segment 13 uses ShortMsgType.OCCUPY_LAND (6), with a JSON payload.
function build(result, battle, armyId, joinId, wid) {
  if (!result?.win || !battle || battle.pvp || battle.npcSiege || battle.develop || battle.defenderView)
    return null;
  if (!result.landCaptured && !battle.sweep && !result.landNotCaptured) return null;
  const id = Number(battle.id), army = Number(armyId), join = Number(joinId), target = Number(wid);
  if (![id, army, join, target].every(n => Number.isSafeInteger(n) && n > 0)) return null;
  const code = result.landCaptured ? 2 : 1;
  return {[id]: [6, JSON.stringify([army, join, code, target])]};
}
module.exports = {build};
