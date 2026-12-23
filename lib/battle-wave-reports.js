'use strict';
const {FIELDS}=require('./battle-casualties');
// 每封战报只保存该队实际交战的阵容、兵力和事件。
function capture({ r, heroSnapshot, defenderSnapshot, defenderBase, level, intermediate, expGains }) {
  const perHero = heroSnapshot.map(h => {
    const end = r.aStats.heroes.find(x => Number(x.id) === h.id);
    return { id: h.id, heroId: h.heroId, before: h.hp, after: Number(end?.troops) || 0,
      wounded: Number(end?.wounded) || 0, ...Object.fromEntries(FIELDS.map(k=>[k,Number(end?.[k])||0])) };
  });
  const lineup = { heroes: defenderBase.heroes.map(h => ({
    id: h.id, heroId: h.heroId, level: h.level, pos: h.pos, hp: h.troops,
    skills: h.skills || [],
  })) };
  const soldiers = Number(r.startB) || 0;
  return {
    win: r.win, result: r.result, intermediate: intermediate && r.win,
    soldiersBefore: r.startA, myPower: r.startA, enemyPower: soldiers,
    myLoss: r.deadA, enemyLoss: r.bLoss, enemyDead:r.deadB, soldierLoss:r.aLoss,
    wounded:r.woundedA, dead:r.deadA, lossWounded:perHero.reduce((n,h)=>n+h.lostWounded,0), perHero, heroSnapshot,
    defenderSnapshot: [defenderSnapshot],
    enemy: { level, soldiers, waves: [soldiers], lineups: [lineup],
      heroes: [lineup.heroes.map(h => h.heroId)] },
    roundsLog: r.roundsLog, preBattle: r.preBattle, preBattleInfo: r.preBattleInfo,
    expGains, waves: [{ wave: 1, soldiers, win: r.win, result: r.result,
      aLoss: r.aLoss, bLoss: r.bLoss, rounds: r.rounds }],
    detail: { my: { heroes: r.aStats.heroes }, enemy: { waves: [soldiers], level } },
  };
}
module.exports = { capture };
