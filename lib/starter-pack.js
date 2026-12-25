'use strict';
// 落地开荒队（用户 2026-12-25 口径）：5★马超 / 5★魏延 / 5★甄洛，
// 附赠战法「先驱突击」「战必断金」与 5 万战法经验。
// 说明：新号统率 8.0（S1 新区开局口径），马超(3.0)+魏延(3.0)+甄洛(2.0)=8.0 三将一次上齐。
const STARTER_HEROES = [100013, 100649, 100015]; // 5★马超(群骑)、5★魏延(蜀步)、5★甄洛(群弓)
const STARTER_SKILLS = [[200233, 0], [200228, 2]]; // [战法id, 武将下标]
const SKILL_EXP = 50000;

function grant(world, char) {
  if (!char || !Number(char.userid)) return null;
  if (Number(char.starterPackGranted)) return null;
  char.starterPackGranted = 1;
  const uid = Number(char.userid), sid = Number(char.serverId);
  const heroes = [];
  for (const heroId of STARTER_HEROES) {
    try {
      const r = world.addHero(uid, sid, heroId, { character: char, deferSave: true, level: 1 });
      if (r && r.hero) heroes.push(r.hero);
    } catch (e) { console.error('[starter-pack] 发将失败 ' + heroId + '：' + e.message); }
  }
  for (const [skillId, idx] of STARTER_SKILLS) {
    const h = heroes[idx];
    if (!h) continue;
    try {
      world.preserveResetSkill(char, skillId); // 进战法库，客户端「战法」里可见可装配
      h.skills = Array.isArray(h.skills) ? h.skills : [];
      if (!h.skills.some((s) => Number(s && s.id) === Number(skillId))) {
        while (h.skills.length < 2) h.skills.push({ id: 0, level: 0 });
        h.skills[1] = { id: Number(skillId), level: 1 };
      }
    } catch (e) { console.error('[starter-pack] 发战法失败 ' + skillId + '：' + e.message); }
  }
  // 上阵：大营(马超)、中军(甄洛)、前锋(魏延)。
  const armies = char.armies || [];
  const army = armies.find((a) => Number(a.armyId) === Number(char.cityWid) * 10 + 1) || armies[0];
  if (army) {
    const put = (pos, hero) => {
      if (!hero) return false;
      const next = [army.front, army.middle, army.base]
        .filter(Boolean)
        .filter((id) => Number(id) !== Number(hero.id))
        .concat([Number(hero.id)]);
      try { if (world.armyCommandCheck(char, next)) return false; } catch (_) { return false; }
      army[pos] = Number(hero.id);
      hero.armyId = Number(army.armyId);
      hero.pos = pos === 'base' ? 1 : pos === 'middle' ? 2 : 3;
      return true;
    };
    put('base', heroes[0]);
    put('middle', heroes[2]);
    put('front', heroes[1]);
  }
  const res = char.res || (char.res = {});
  res.skill = (Number(res.skill) || 0) + SKILL_EXP;
  char.starterPack = { heroes: heroes.map((h) => Number(h.heroId)), skillExp: SKILL_EXP, time: Math.floor(Date.now() / 1000) };
  return char.starterPack;
}

module.exports = { grant, STARTER_HEROES, STARTER_SKILLS, SKILL_EXP };
