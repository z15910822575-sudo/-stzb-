'use strict';

// 隔离的自定义武将试验场。不会写存档、发客户端帧或进入正式卡池。
// 对手技能是明确标注的测试模型；不声称还原正式战斗引擎的全部战法。
const config = require('../data/custom_heroes.json').yingzheng;
const rules = config.skill;
const clamp = (n, low = 0, high = 1) => Math.max(low, Math.min(high, n));
const activeLike = type => type === 'active' || type === 'pursuit';

function createYingzheng({ level = 50, troops = 10000, id = config.id } = {}) {
  const stats = Object.fromEntries(Object.keys(config.base).map(key =>
    [key, config.base[key] + Math.max(0, level - 1) * config.growth[key]]));
  return { ...stats, id, name: config.name, faction: config.faction,
    custom: 'yingzheng', pos: config.position, range: config.range,
    troops, maxTroops: troops, wounded: 0, skills: [] };
}

class Trial {
  constructor(a, b, { random = Math.random, clone = true } = {}) {
    this.sides = clone ? [structuredClone(a), structuredClone(b)] : [a, b];
    this.random = random;
    this.round = 0;
    this.events = [];
    this.counts = [0, 0];
    this.auras = this.sides.map(side => {
      const owner = side.find(h => h.custom === 'yingzheng' && h.troops > 0);
      return { owner, established: !!owner, stacks: 0, edict: false, removed: false,
        firstHits: new Set() };
    });
    for (let side = 0; side < 2; side++) {
      for (const hero of this.sides[side]) {
        hero.maxTroops ??= hero.troops;
        hero.wounded ??= 0;
        hero.skills ??= [];
      }
      if (this.auras[side].established) this.log('定鼎', { side });
    }
  }

  log(type, detail = {}) { this.events.push({ round: this.round, type, ...detail }); }

  // 定鼎为战前已建立指挥；阵亡只撤去动态伐诛/帝诏/秦律，不撤去基础保底。
  syncDeaths() {
    for (let side = 0; side < 2; side++) {
      const aura = this.auras[side];
      if (aura.owner && aura.owner.troops <= 0 && !aura.removed) {
        aura.stacks = 0;
        aura.edict = false;
        aura.removed = true;
        this.log('帝王陨落', { side, cleared: ['伐诛', '帝诏', '秦律', '洞察'] });
      }
    }
  }

  insight(side, hero) {
    this.syncDeaths();
    return this.auras[side].edict && this.auras[side].owner === hero;
  }

  canUse(side, hero, type) {
    if (hero.troops <= 0) return false;
    if (type === 'command' || type === 'passive') return true;
    if (this.insight(side, hero)) return true;
    const states = hero.control || {};
    if (states.confused) return false;
    if (type === 'active' && states.hesitant) return false;
    if ((type === 'normal' || type === 'pursuit') && states.disarmed) return false;
    return true;
  }

  probability(side, hero, skill) {
    this.syncDeaths();
    let chance = clamp((skill.prob ?? 1) * (hero.probMultiplier ?? 1));
    return this.modifyProbability(side, hero, skill.type, chance);
  }

  modifyProbability(side, hero, type, chance) {
    this.syncDeaths();
    if (type !== 'command' && this.auras[1 - side].edict)
      chance *= rules.edictProbabilityMultiplier;
    // 取最大值而非相加。发动条件不满足时仍不能发动。
    if (activeLike(type)) {
      const floor = Math.max(this.auras[side].established ? rules.probabilityFloor : 0,
        hero.probabilityFloor || 0);
      chance = Math.max(chance, floor);
    }
    return clamp(chance);
  }

  scaleDamage(side, target, basic, activeDamage = 0) {
    this.syncDeaths();
    const own = this.auras[side], enemy = this.auras[1 - side];
    let value = (basic + activeDamage * (1 - enemy.stacks * rules.enemySkillReductionPerStack))
      * (1 + own.stacks * rules.allyDamagePerStack);
    value *= 1 - clamp(target.damageReduction || 0) * (own.edict ? 0.7 : 1);
    if (enemy.established && !enemy.firstHits.has(target.id) && value > 0) {
      value *= 0.7;
      enemy.firstHits.add(target.id);
    }
    return Math.max(0, value);
  }

  recordSuccess(side, type) {
    if (activeLike(type)) this.counts[side]++;
  }

  endRound() {
    this.syncDeaths();
    // 两侧按本轮已成功次数同时结算；多段伤害只记录一次发动。
    for (let side = 0; side < 2; side++) {
      const aura = this.auras[side];
      if (!aura.owner || aura.removed) continue;
      const old = aura.stacks;
      aura.stacks = Math.min(rules.maxStacks, old + this.counts[1 - side]);
      if (aura.stacks !== old) this.log('伐诛', { side, from: old, to: aura.stacks });
      if (aura.stacks === rules.maxStacks && !aura.edict) {
        aura.edict = true;
        this.log('帝诏', { side, starts: '当前回合末立即生效，后续事件受影响' });
      }
    }
    this.counts = [0, 0];
  }

  damage(side, attacker, target, raw, type) {
    if (this.sides.some(s=>!s.some(h=>h.pos==='base'&&h.troops>0))) return 0;
    this.syncDeaths();
    const own = this.auras[side], enemy = this.auras[1 - side];
    let value = Math.max(0, raw) * (1 + own.stacks * rules.allyDamagePerStack);
    if (activeLike(type)) value *= 1 - enemy.stacks * rules.enemySkillReductionPerStack;
    const reduction = clamp(target.damageReduction || 0);
    // 忽略减伤量的30%，例如50%减伤变为35%，不是减去30个百分点。
    value *= 1 - reduction * (own.edict ? 1 - rules.reductionIgnoreRatio : 1);
    if (enemy.established && !enemy.firstHits.has(target.id) && value > 0) {
      value *= 1 - rules.firstHitReduction;
      enemy.firstHits.add(target.id);
    }
    const amount = Math.min(target.troops, Math.max(0, Math.floor(value)));
    target.troops -= amount;
    target.wounded += Math.floor(amount * 0.95);
    this.log('伤害', { side, from: attacker.name, to: target.name, skillType: type, amount });
    this.syncDeaths(); // 下一次伤害（包括同一多段技能）立即移除阵亡来源。
    return amount;
  }

  heal(side, target, raw) {
    this.syncDeaths();
    if (target.troops <= 0 || target.noHeal) return 0;
    // 禁疗不属于减伤，不可被秦律穿透；只有明确的恢复衰减参数参与此处。
    const reduction = clamp(target.healReduction || 0);
    const value = raw * (1 - reduction * (this.auras[side].edict ? 0.7 : 1));
    const amount = Math.max(0, Math.min(target.wounded, target.maxTroops - target.troops,
      Math.floor(value)));
    target.wounded -= amount;
    target.troops += amount;
    this.log('恢复', { side, to: target.name, amount });
    return amount;
  }

  target(side, hero, distance = 5) {
    const slot = { front: 1, middle: 2, base: 3 };
    return this.sides[1 - side].find(h => h.troops > 0 &&
      (slot[hero.pos] || 2) + (slot[h.pos] || 2) - 1 <= distance);
  }

  useSkill(side, hero, skill) {
    if (!this.canUse(side, hero, skill.type)) return false;
    const target = skill.heal ? this.sides[side].find(h => h.troops > 0 && h.wounded > 0)
      : this.target(side, hero, skill.distance ?? 5);
    if (!target || this.random() >= this.probability(side, hero, skill)) return false;
    this.recordSuccess(side, skill.type);
    this.log('战法发动', { side, hero: hero.name, skill: skill.name, skillType: skill.type });
    if (skill.heal) this.heal(side, target, hero.troops * skill.heal);
    else for (let n = 0; n < (skill.hits || 1) && target.troops > 0 && hero.troops > 0; n++) {
      const raw = hero.troops * (hero.atk / 100) * 100 / (100 + target.def) * (skill.rate || 0.1);
      this.damage(side, hero, target, raw, skill.type);
    }
    return true;
  }

  run(maxRounds = 8) {
    const defeated = side => {
      const base = this.sides[side].find(h => h.pos === 'base');
      return !base || base.troops <= 0;
    };
    for (this.round = 1; this.round <= maxRounds; this.round++) {
      const order = this.sides.flatMap((heroes, side) => heroes.map(hero => ({ hero, side })))
        .sort((a, b) => b.hero.spd - a.hero.spd);
      for (const { hero, side } of order) {
        if (defeated(0) || defeated(1)) break;
        if (hero.troops <= 0) continue;
        for (const skill of hero.skills.filter(s => s.type === 'active' || s.type === 'passive'))
          this.useSkill(side, hero, skill);
        if (defeated(0) || defeated(1)) break;
        const target = this.target(side, hero, hero.range ?? 3);
        if (target && this.canUse(side, hero, 'normal')) {
          this.damage(side, hero, target,
            hero.troops * (hero.atk / 100) * 100 / (100 + target.def) * 0.1, 'normal');
          for (const skill of hero.skills.filter(s => s.type === 'pursuit'))
            this.useSkill(side, hero, skill);
        }
        if (defeated(0) || defeated(1)) break;
      }
      this.endRound();
      if (defeated(0) || defeated(1)) break;
    }
    return { result: defeated(0) ? 'lose' : defeated(1) ? 'win' : 'draw',
      rounds: Math.min(this.round, maxRounds), sides: this.sides,
      auras: this.auras.map(a => ({ stacks: a.stacks, edict: a.edict, removed: a.removed })),
      events: this.events };
  }
}

module.exports = { config, createYingzheng, Trial };
