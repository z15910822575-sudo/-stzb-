'use strict';

// 只读核对 S1 到 S2 的角色保留范围。预览不会修改任何存档。
function calculate(source, target, sourceCharacters, targetCharacters) {
  if (!source || !target || (source.season || 's1') !== 's1' || target.season !== 's2' ||
      Number(source.id) === Number(target.id)) throw new Error('请选择不同的 S1 来源区服和 S2 目标区服');
  const existing = new Set(targetCharacters.map(c => Number(c.userid)));
  const players = sourceCharacters.filter(c => Number(c.createTime) > 0).map(c => {
    const heroes = Array.isArray(c.heroes) ? c.heroes : [];
    const skills = c.researchedSkills && typeof c.researchedSkills === 'object' ? c.researchedSkills : {};
    const currency = Object.fromEntries(['hufu','yufu'].map(k => [k, Math.max(0, Math.floor(Number(c.res?.[k]) || 0))]));
    return { uid: Number(c.userid), name: String(c.name || ''), targetExists: existing.has(Number(c.userid)),
      heroes: heroes.length, advanced: heroes.filter(h => Number(h.advanceNum) > 0).length,
      awakened: heroes.filter(h => Number(h.awakeState) > 0).length,
      troopUnlocked: heroes.filter(h => String(h.heroTypeExt || '').split(',').some(v => Number(v) > 0)).length,
      researched: Object.keys(skills).filter(k => Number(k) > 0 && skills[k]).length, currency };
  }).sort((a,b) => a.uid-b.uid);
  return { sourceId: Number(source.id), targetId: Number(target.id), players,
    conflicts: players.filter(p => p.targetExists).length };
}

function preview(source, target, world = require('./world')) {
  if (!source || !target || (source.season || 's1') !== 's1' || target.season !== 's2')
    throw new Error('请选择 S1 来源区服和 S2 目标区服');
  return calculate(source, target, world.listCharacters(source.id), world.listCharacters(target.id));
}
module.exports = { calculate, preview };
