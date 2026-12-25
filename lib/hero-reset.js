'use strict';

// 保存实际消耗的卡种。进阶素材的多余红度由原消耗流程单独返还。
function remember(hero, kind, cards) {
  hero.resetMaterials = hero.resetMaterials || {};
  const entries = hero.resetMaterials[kind] || [];
  hero.resetMaterials[kind] = entries.concat(cards.map(c => Number(c.heroId)));
}

function reset(userid, serverId, uid) {
  const w = require('./world');
  const c = w.getCharacter(userid, serverId);
  const h = c && (c.heroes || []).find(x => Number(x.id) === Number(uid));
  if (!h) return { ok: false, error: '武将不存在' };
  const armyId = Number(h.armyId) || 0;
  const army = (c.armies || []).find(a => Number(a.armyId) === armyId && armyId);
  if (h.recruitment || (army && Number(army.state)) ||
      (armyId && (c.marches || []).some(m => Number(m.armyId) === armyId)))
    return { ok: false, error: '武将正在征兵或部队未待命' };
  if (Number(h.affairState) || Number(h.gearId) || Number(h.gearid_u))
    return { ok: false, error: '请先解除武将的其他任务或装备' };

  if (Number(h.heroTypeAdvance) && (h.resetMaterials?.typeAdvance || []).length !== 2)
    return { ok: false, error: '兵种进阶材料记录不可用，未执行重置' };

  const main = Number(w.heroMainSkill(h.heroId));
  const skills = Array.isArray(h.skills) ? h.skills : [];
  let invested = 0;
  for (const s of skills) if (Number(s.id) && Number(s.level) > 1)
    invested += w.skillTotalExpAtLevel(s.id, s.level);
  const oldSkillIds = skills.filter(s => Number(s.id) && Number(s.id) !== main).map(s => Number(s.id));
  const refund = Math.floor(invested * (Number(w.skillProtoCfg().forgetRefundRate) || 0));

  const typeCfg = require('../data/hero_type_cfg.json');
  const ext = [...new Set(String(h.heroTypeExt || '').split(',').map(Number).filter(n => n > 0))];
  const counts = {
    awake: Number(h.awakeState) ? (Number(w.skillProtoCfg().awakeMaterialCount) || 2) : 0,
    policy: Number(h.policyAwaken) ? 2 : 0,
    typeAdvance: Number(h.heroTypeAdvance) ? 2 : 0,
    type: ext.reduce((n, id) => n + (Number(typeCfg.unlocks[String(id)]?.count) || 0), 0),
  };
  const records = h.resetMaterials || {};
  const ids = [];
  for (const kind of Object.keys(counts)) {
    const known = Array.isArray(records[kind]) ? records[kind].filter(n => Number(n) > 0) : [];
    ids.push(...known.slice(0, counts[kind]).map(Number));
    // 老存档没有消耗记录时，使用同星级、阵营、兵种的侍卫卡。
    const missing = Math.max(0, counts[kind] - known.length);
    if (!missing) continue;
    const cfg = require('../data/hero_cfg.json');
    const raw = cfg[String(h.heroId)]?.raw || [];
    const stars = require('../data/hero_star.json');
    const star = Number(stars[String(h.heroId)]) || Number(raw[4]) + 1;
    const guard = Object.keys(cfg).find(id => {
      const v = cfg[id], r = v.raw || [];
      return v.name === '侍卫' && (Number(stars[id]) || Number(r[4]) + 1) === star
        && Number(r[3]) === Number(raw[3]) && Number(r[6]) === Number(raw[6]);
    });
    if (!guard) return { ok: false, error: '历史素材记录缺失且无匹配侍卫卡，未执行重置' };
    for (let i = 0; i < missing; i++) ids.push(Number(guard));
  }
  const heroCfg = require('../data/hero_cfg.json');
  if (ids.some(id => !heroCfg[String(id)])) return { ok: false, error: '返还素材配置异常，未执行重置' };

  const res = w.ensureRes(c);
  const policyPoints = Number(h.policyAwaken) ? Math.max(0, (Number(h.policyLevel) || 1) - 1) : 0;
  const settlePolicy = Number(h.policyAwaken) && Number(h.policyState) === 2 && policyPoints > 0;
  if (settlePolicy) {
    w.tickRes(c, { persist: false });
    require('./hero-energy').settlePolicyChange(c);
    require('./farm').ensureFarm(c);
  }
  // 保留武将等级、经验、进阶与属性分配，重置养成战法和兵种。
  for (const s of skills) if (Number(s.id) && Number(s.id) !== main)
    w.preserveResetSkill(c, s.id);
  h.skills = w.heroInitialSkills(h.heroId);
  h.awakeState = 0;
  h.hp = 0;
  h.wounded = 0;
  h.dead = 0;
  h.hurtEndTime = 0;
  h.lastHeroType = Number(h.heroType) || 0;
  const cfg = require('../data/hero_cfg.json')[String(h.heroId)]?.raw || [];
  h.heroType = Number(cfg[6]) || 1;
  h.heroTypeEffect = 0;
  h.heroTypeExt = h.heroTypeAvailable = h.heroTypeFeatures = h.heroFeatures = '';
  h.heroTypeAdvance = 0;
  if (Number(h.policyAwaken)) {
    h.policyAwaken = 0;
    h.policyLevel = Number(h.policyState) ? 1 : 0;
    res.policy = (Number(res.policy) || 0) + policyPoints;
  }
  h.resetMaterials = {};
  res.skill = (Number(res.skill) || 0) + refund;
  if (settlePolicy) {
    require('./farm').ensureFarm(c);
    w.tickRes(c, { persist: false });
  }
  const added = ids.map(heroId => w.addHero(userid, serverId, heroId, { deferSave: true }).hero);
  w.saveChars(c);
  return { ok: true, hero: h, char: c, added, refund, policyPoints, oldSkillIds };
}
module.exports = { remember, reset };
