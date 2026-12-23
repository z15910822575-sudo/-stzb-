'use strict';

const features = require('../data/hero_type_features.json');
const innate = require('../data/hero_type_innate.json');
const LEARN_COST = 400;

// 每个兵种一行，后两列是两个特性 ID。武将特性卡使用另一张表。
function slots(value) {
  const result = new Map();
  for (const row of String(value || '').split(';')) {
    const [type, a = 0, b = 0] = row.split(',').map(Number);
    if (!type || !innate[String(type)] && ![1, 2, 3].includes(type)) continue;
    const list = result.get(type) || [0, 0];
    // 兼容旧服务曾写入的 type,feature,state 格式。
    const legacy = b > 0 && b <= 2;
    const ids = legacy ? [a] : [a, b];
    for (let slot = 0; slot < ids.length; slot++) {
      const id = ids[slot];
      if (!features[String(id)] || list.includes(id)) continue;
      if (!list[slot]) list[slot] = id;
    }
    result.set(type, list);
  }
  return result;
}
function serialize(map) {
  return [...map].map(([type, ids]) => [type, ...ids].join(',') + ';').join('');
}
function activeIds(hero, type) {
  const learned = slots(hero.heroTypeFeatures).get(Number(type)) || [];
  return [...new Set([Number(innate[String(type)]) || 0, ...learned].filter(id => features[String(id)]))];
}
function skills(hero, type) {
  return activeIds(hero, type).flatMap(id => {
    const feature = features[String(id)];
    return feature.skills.map((skillId, index) => ({
      id: skillId, name: feature.name.split(';')[index] || feature.name,
      featureId: id
    }));
  });
}
module.exports = { features, innate, LEARN_COST, slots, serialize, activeIds, skills };
