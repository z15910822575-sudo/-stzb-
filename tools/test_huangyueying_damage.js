'use strict';
const assert = require('assert/strict'), battle = require('../lib/battle');
const random = Math.random;
Math.random = () => 0;
const hero = (id, heroId, hp, pos, skill) => ({
  id, heroId, hp, pos, level: 50, skills: skill ? [{ id: skill, level: 10 }] : [],
});
function fight(sourceHp, evade = false) {
  const a = battle.sideStats([hero(1, 100020, sourceHp, 'front', 200020),
    hero(2, 100013, 20000, 'base')], 0, 100);
  const b = battle.sideStats([hero(3, 100180, 20000, 'front', evade ? 200037 : 0),
    hero(4, 100180, 20000, 'base')], 0, 100);
  return battle.simulate(a, b, { maxRounds: 6 });
}
function ticks(result, target) {
  return result.roundsLog.map(r => r.events.filter(e =>
    e.source === 1 && e.skillId === 200020 && e.target === target && e.kind === 'strategy'));
}
try {
  const normal = fight(5000), byRound = ticks(normal, 4);
  assert.deepEqual(byRound.map(x => x.length), [1, 1, 2, 2, 3, 3]);
  for (const [firstRound, index] of [[0, 0], [2, 1], [4, 2]]) {
    const damage = byRound[firstRound][index].damage;
    assert(damage > 0);
    for (let r = firstRound; r < byRound.length; r++) assert.equal(byRound[r][index].damage, damage);
  }
  assert(normal.aStats.heroes[0].troops < 5000);
  const dead = fight(100);
  assert.equal(dead.aStats.heroes[0].troops, 0);
  assert.deepEqual(ticks(dead, 4).map(x => x.length), [1, 1, 2, 2, 3, 3]);
  const evade = fight(5000, true);
  assert(evade.preBattle.b.some(e => e.eid === 714 && e.target === 3));
  assert(ticks(evade, 3)[0].length > 0, '匠心不竭应无视规避');
  console.log('PASS 黄月英伤害锁定、1/3/5回合叠加、阵亡后持续、无视规避');
} finally {
  Math.random = random;
}
