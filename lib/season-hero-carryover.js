'use strict';

// 合服保留培养状态，部队兵种、政策施政及赛季内强化重新开始。
function snapshot(h) {
  const materials = {};
  for (const key of ['awake','type','typeAdvance','policy']) {
    if (Array.isArray(h.resetMaterials?.[key]))
      materials[key] = h.resetMaterials[key].map(Number).filter(n => Number.isSafeInteger(n) && n > 0);
  }
  return {
    heroId:Number(h.heroId), advanceNum:Math.max(0,Math.trunc(Number(h.advanceNum)||0)),
    awakeState:Number(h.awakeState)||0, policyAwaken:Number(h.policyAwaken)||0,
    heroTypeExt:String(h.heroTypeExt||''), heroTypeAvailable:String(h.heroTypeAvailable||''),
    heroTypeAdvance:Number(h.heroTypeAdvance)||0, resetMaterials:materials
  };
}
function restore(hero, saved) {
  const cfg = require('../data/hero_cfg.json')[String(saved.heroId)];
  const base = Number(cfg?.f6 || cfg?.raw?.[6]) || Number(hero.heroType) || 1;
  Object.assign(hero, {
    advanceNum:Number(saved.advanceNum)||0, awakeState:Number(saved.awakeState)||0,
    policyAwaken:Number(saved.policyAwaken)||0, policyState:0, policyLevel:0, policyWid:0, policyTime:0,
    heroType:base, heroTypeEffect:0, heroTypeExt:String(saved.heroTypeExt||''),
    heroTypeAvailable:String(saved.heroTypeAvailable||''), heroTypeAdvance:Number(saved.heroTypeAdvance)||0,
    heroTypeFeatures:'', heroFeatures:'', heroFeaturesHiddenCount:0, heroFeaturesTotalCount:0,
    heroFeaturesTime:0, featureFlag:0, resetMaterials:structuredClone(saved.resetMaterials||{})
  });
  return hero;
}
function identities(c) {
  return structuredClone(c.heroIdentities || {});
}
module.exports = {snapshot, restore, identities};
