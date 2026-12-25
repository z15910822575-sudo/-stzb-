'use strict';
/**
 * 战斗系统（率土风格）
 *
 * 参与计算的要素：
 *   1. 武将属性：攻击 / 防御 / 谋略 / 速度（按等级成长）
 *   2. 兵种克制：骑兵克步兵，步兵克弓兵，弓兵克骑兵（克制方 +25% 伤害）
 *   3. 战法：每个武将 0~2 个，提供攻击/防御/谋略加成
 *   4. 阵法：锋矢(攻+15%防-10%) / 鱼鳞(防+20%) / 雁行(谋略+20%) / 无阵
 *   5. 士气：0~100，影响伤害系数（100 → ×1.0，50 → ×0.9）
 *   6. 速度：决定出手顺序（先手方首回合 +10% 伤害）
 *
 * 战斗按回合推进，最多 8 回合；任一方兵力低于 30% 或全灭即结束。
 * 胜负：回合结束时兵力比例高的一方获胜（全灭直接判负）。
 */

const gameConfig = require('./game-config');
const customHeroes = require('./custom-heroes');
const { moraleDamageFactor } = require('./combat-rules');
const casualties = require('./battle-casualties');

/**
 * 伤兵规则（2026-12-03 用户口径，所有小数一律向下取整）：
 *   受伤瞬间：死兵 = floor(X × 0.05)，伤兵 = floor(X × 0.95)
 *   每回合末：全部存量伤兵 × 0.87（不是只算本回合新增）
 *   武将阵亡：该武将剩余伤兵 × 0.6（一次性清掉 40%）
 *   恢复战法：消耗伤兵转回兵力，不能超过存量；急救在受伤瞬间，收益最高
 * ⚠️ 伤兵/死兵在伤害产生时逐次累积，战斗结束绝不能按总损失反推重算，
 *    否则衰减、急救、阵亡清算的结果会被全部覆盖。
 */
/** 伤害产生瞬间的死兵/伤兵拆分（各自向下取整） */
const {splitDamage,decayWounded,settleDeathWounded}=casualties;

/** 克制表：key 克 value */
const COUNTER = { 骑: '步', 步: '弓', 弓: '骑' };

/** 阵法：army_formation_id → 加成 */
const FORMATIONS = {
  0: { name: '无阵', atk: 1.0, def: 1.0, int: 1.0 },
  1: { name: '锋矢阵', atk: 1.15, def: 0.9, int: 1.0 },
  2: { name: '鱼鳞阵', atk: 0.95, def: 1.2, int: 1.0 },
  3: { name: '雁行阵', atk: 1.0, def: 1.0, int: 1.2 },
  4: { name: '长蛇阵', atk: 1.05, def: 1.05, int: 1.0 },
};

/**
 * 战法真实数据（data/skill_table.json，来自客户端 CfgSkill 全表 6553 条）
 *   type: active 主动 / pursuit 追击 / passive 被动 / none 内政
 *   prob: 发动率（0~1）
 *   dmg:  伤害率（描述里的「伤害率137.5%」→ 1.375）
 */
let SKILL_TABLE = null;
function loadSkillTable() {
  if (SKILL_TABLE) return SKILL_TABLE;
  try {
    SKILL_TABLE = require('../data/skill_table.json');
  } catch (e) {
    SKILL_TABLE = {};
  }
  return SKILL_TABLE;
}

/** 战法满级（原服 quality_level_id 1xx~6xx 都是 1..10） */
const SKILL_MAX_LEVEL = 10;

/**
 * 等级插值：1 级取 init，满级取 max。level<=1 时完全不变（兼容旧行为/单测）。
 * @returns {number} 插值后的比例
 */
function levelScale(level, init, max) {
  const lv = Math.max(1, Math.min(SKILL_MAX_LEVEL, Number(level) || 1));
  if (lv <= 1 || max === init) return init;
  return init + (max - init) * (lv - 1) / (SKILL_MAX_LEVEL - 1);
}

function skillById(id, level) {
  const n = Math.abs(Number(id) || 0);
  if (n === customHeroes.skillId) return { ...customHeroes.skill, dmg: 0, def: 0, growth: {} };
  if (!n) return { id: 0, name: '无', type: 'none', prob: 0, dmg: 0, def: 0 };
  const t = loadSkillTable()[String(n)];
  if (!t) return {id:n,name:`未知战法${n}`,type:'none',prob:0,dmg:0,def:0,effects:[]};
  // ★ 发动率随等级成长：tb_cfg_skill.probability_init → probability_max
  //   level<=1 取 t.prob（与旧行为完全一致），满级取 t.probMax。
  const prob = levelScale(level, Number(t.prob) || 0, Number(t.probMax) || 0);

  // ★ 效果成长（init_effect_ratio + value_add_max/9 每级、控制概率 prob_init→max）
  //   按 eid 建索引，rollSkills 用它算等级加成，1 级全部为 1 倍。
  const growth = {};
  for (const g of t.growth || []) {
    const ratioMul = (Number(g.initRatio) || 0) > 0
      ? levelScale(level, 1, 1 + (Number(g.addMax) || 0) / (Number(g.initRatio) || 1))
      : 1;
    growth[g.eid] = {
      ratioMul,
      prob: levelScale(level, (Number(g.probInit) || 0) / 100, (Number(g.probMax) || 0) / 100),
    };
  }

  return {
    id: n,
    name: t.name,
    type: (require('../data/battle_skill_rules.json')[String(n)] || {}).type || t.type,
    prob: Math.min(1, prob),
    dmg: Math.min(2, (Number(t.dmgRate) || 0) / 100),
    def: 0,
    distance: t.distance,
    prepare: t.prepare,
    buffValue: Number(t.buffValue) || 0,
    healRate: (Number(t.healRate) || 0) / 100,
    growth,
    effects: t.effects || [],
    kinds: t.kinds || [],
  };
}

/** 武将兵种：按 id 稳定分配 */
function heroType(heroId, typeOverride) {
  const cfg = require('./hero-attributes').row({heroId});
  const type = Number(typeOverride) || Number(cfg[6]);
  return ({1:'弓',2:'步',3:'骑'})[type > 10 ? type % 10 : type] || '步';
}

/** 单武将最终属性（等级成长 + 加点 + 战法） */
function heroStats(hero) {
  const b = require('./hero-attributes').stats(hero);
  const lv = Number(hero.level) || 1;
  // 优先用武将自带的真实战法，没有才按 id 散列
  const cfgRow=require('./hero-attributes').row(hero);
  const slots=Array.isArray(hero.skills) ? hero.skills.slice(0,3) : (Number(cfgRow[18])>0 ? [{id:Number(cfgRow[18]),level:1}] : []);
  const abilities=slots.map((x,i)=>({...skillById(x.id,x.level),level:Math.max(1,Math.min(10,Number(x.level)||1)),slot:i}));
  const troopType = Number(hero.heroType) || Number(cfgRow[6]);
  const troop = require('./hero-troop-features');
  const troopSkills = troop.skills(hero, troopType).map((x, i) => ({
    ...skillById(x.id, 1), name: x.name, type: 'passive', level: 1, slot: 3 + i
  }));
  abilities.push(...troopSkills);
  const gear=require('./gear');
  const feature=gear.features.get(Number(hero.gearInfo?.[2]));
  for (const id of (hero.gearSkills || [])) {
    const sk=skillById(id,1);
    const roll=feature && Number(feature[8])===Number(id) ? gear.featureRoll(feature[0]) : null;
    if(sk.id) abilities.push({...sk,type:'passive',level:1,slot:10+abilities.length,...(roll?{gearRoll:roll}:{})});
  }
  const first = slots[0];
  // ★ 战法等级参与成长：1 级与旧行为一致，满级发动率/效果量提升到配置上限
  const sk = abilities[0] || skillById(0,1);
  const result = {
    id: hero.id,
    heroId: hero.heroId,
    gearInfo: Array.isArray(hero.gearInfo) ? hero.gearInfo.slice() : [0,0,0],
    level: lv,
    advanceNum: Number(hero.advanceNum) || 0,
    awakeState: Number(hero.awakeState) || 0,
    heroTypeAdvance: Number(hero.heroTypeAdvance) || 0,
    featureIds: troop.activeIds(hero, troopType),
    heroFeatures: String(hero.heroFeatures || ''),
    type: heroType(hero.heroId, hero.heroType),
    gender: Number(cfgRow[22]) === 1 ? 'female' : 'male',
    camp: Number(cfgRow[3]) || 0,
    cost: Number(cfgRow[5]) || 0,
    skill: sk.name,
    skillId: sk.id || 0,
    skillObj: sk,
    skills: abilities,
    // 恢复类型：401 急救（受伤瞬间） / 402 休整（回合末）
    // 401 急救（受伤瞬间）/ 402 休整（回合末）；
    // 桃园结义这类用子技能(122)实现恢复的，按「每回合恢复」处理成 rest
    healType: (sk.effects || []).some((e) => e.eid === 401) ? 'first_aid'
      : (((sk.effects || []).some((e) => e.eid === 402) || (Number(sk.healRate) || 0) > 0) ? 'rest' : 'none'),
    healRate: Number(sk.healRate) || 0,
    // 207 不可回复兵力（禁疗）
    noHeal: (sk.effects || []).some((e) => e.eid === 207),
    // 271 造成恢复效果提高 / 281 受到恢复效果提高
    healOut: (sk.effects || []).some((e) => e.eid === 271) ? 1 + (Number(sk.buffValue) || 0) / 100 : 1,
    healIn: (sk.effects || []).some((e) => e.eid === 281) ? 1 + (Number(sk.buffValue) || 0) / 100 : 1,
    // 544 连击（200019 红颜铁骑）：每回合普攻两次
    doubleAttack: (sk.effects || []).some((e) => e.eid === 544),
    // 551 反击（200084 战伤无畏）：受普攻时反击，伤害率取战法 dmgRate
    counterRate: (sk.effects || []).some((e) => e.eid === 551) ? (Number(sk.dmg) || 0) : 0,
    skillType: sk.type,
    skillProb: sk.prob,
    skillDmg: sk.dmg,
    skillLevel: Math.max(1, Math.min(SKILL_MAX_LEVEL, Number(first && first.level) || 1)),
    atk: b.atk,
    def: b.def * (1 + (sk.def || 0)),
    int: b.int,
    spd: b.spd,
    siege: b.siege,
    // 攻击距离：3~5（大营要距离 5 才能打到敌方大营）
    range: Math.max(1, Number(hero.range) || Number(cfgRow[7]) || 1),
    troops: Number(hero.hp) || 0,
    wounded: Number(hero.wounded) || 0,
  };
  if (customHeroes.isCustom(hero.heroId)) {
    const exact = customHeroes.stats(lv);
    Object.assign(result, exact, b, { custom: 'yingzheng', name: '嬴政', range: 3 });
    for (const key of ['atk', 'def', 'int', 'spd']) result[key] += Number(hero[key + 'Add']) || 0;
  }
  return result;
}

/** 一方的部队汇总
 * @param {object} [building] 城建筑加成（lib/city-buildings.battleBonus）：
 *   {atk,def,int,spd, campPct, effects:{...}, reduction:{physical,strategy}}
 */
function sideStats(heroes, formationId, morale, building) {
  const b = building || null;
  const list = heroes
    .map((h) => {
      const st = heroStats(h);
      if (b) {
        // 四大营：攻/防/谋/速 各级 +2（满级 +20）+ 满级激活（武神巨像攻+10 / 沙盘阵图谋+10）
        if (b.atk) st.atk += b.atk;
        if (b.def) st.def += b.def;
        if (b.int) st.int += b.int;
        if (b.spd) st.spd += b.spd;
        // 点将台：同阵营部队全属性 ×(1 + 0.5%×等级)
        if (b.campPct) {
          const k = 1 + b.campPct;
          st.atk *= k; st.def *= k; st.int *= k; st.spd *= k;
        }
      }
      return Object.assign(st, { pos: h.pos || 'middle', startTroops: st.troops });
    })
    .filter((h) => h.troops > 0);
  // 称号组合加成：3 名非同名武将均属同一称号成员时全队加四维
  const title = require('./hero-titles').bonus(list);
  if (title) {
    const tb = title.bonus;
    for (const st of list) {
      if (tb.atk) st.atk += tb.atk;
      if (tb.def) st.def += tb.def;
      if (tb.int) st.int += tb.int;
      if (tb.spd) st.spd += tb.spd;
    }
  }
  const f = FORMATIONS[Number(formationId) || 0] || FORMATIONS[0];
  const m = Number.isFinite(Number(morale)) ? Math.max(0, Math.min(150, Number(morale))) : 110;
  const moraleFactor = moraleDamageFactor(m);

  const troops = list.reduce((a, h) => a + h.troops, 0);
  const avg = (k) => (list.length ? list.reduce((a, h) => a + h[k], 0) / list.length : 0);

  const baseTroops = list.filter((h) => h.pos === 'base').reduce((a, h) => a + h.troops, 0);

  return {
    heroes: list,
    troops,
    baseTroops,
    atk: avg('atk') * f.atk,
    def: avg('def') * f.def,
    int: avg('int') * f.int,
    spd: avg('spd'),
    formation: f.name,
    statMultipliers: {atk:f.atk,def:f.def,int:f.int,spd:1},
    morale: m,
    moraleFactor,
    reportSources: b && b.reportSources ? b.reportSources : [],
    // 建筑战斗特效：由 combat-runtime 在开战时落到武将身上
    buildingEffects: b && b.effects ? b.effects : null,
    // 守城减伤：武神巨像（受攻击伤害）/ 沙盘阵图（受策略攻击伤害），仅待命/驻守防守方
    damageReduction: b && b.reduction ? b.reduction : null,
  };
}

/** 兵种克制系数：attacker 对 defender */
function counterMul(aTypes, dTypes) {
  if (!aTypes.length || !dTypes.length) return 1;
  let hit = 0;
  for (const a of aTypes) {
    for (const d of dTypes) {
      if (COUNTER[a] === d) hit += 1;
      else if (COUNTER[d] === a) hit -= 1;
    }
  }
  const total = aTypes.length * dTypes.length;
  return 1 + (hit / total) * 0.25;   // 最多 ±25%
}

/**
 * 每回合判定战法发动
 * 主动/追击：概率 = 基础发动率 × 士气系数（士气只影响这两类）
 * 被动：恒定生效，不参与判定
 */
/** 属性效果 → 对应属性 */
const ATTR_OF = { 101: 'atk', 102: 'def', 103: 'int', 104: 'spd',
                  201: 'atk', 202: 'def', 203: 'int', 204: 'spd' };

/**
 * 控制效果细分（原服 eid）：
 *   501 混乱 / 503 暴走 / 505 挑衅 / 901 无法行动 → full（整回合不能动）
 *   502 犹豫 / 902 无法发动主动战法             → noActive（只能普攻）
 *   552 怯战 / 952 不能普通攻击                 → noAttack（只能放战法）
 * 未列出的控制统一按 full 处理，避免「加了新 eid 却完全无效」。
 */
const CONTROL_OF = {
  501: 'full', 503: 'full', 505: 'full', 901: 'full',
  502: 'noActive', 902: 'noActive', 702: 'noActive',
  552: 'noAttack', 952: 'noAttack', 752: 'noAttack',
};
/** 702 犹豫(预备) / 752 怯战(预备)：战前已布置，施加当回合就生效 */
const INSTANT_CONTROL = new Set([702, 752]);

/** 免疫名匹配：配置里叫「免疫怯战」，也可能写成「怯战免疫」 */
function isImmuneTo(side, name) {
  return (side && Array.isArray(side.immune) ? side.immune : []).some(
    (x) => String(x).includes(name) || name.includes(String(x)),
  );
}

/**
 * 战前阶段：指挥战法 / 阵法在正式对局前结算，不参与回合判定
 * 返回属性与伤害修正
 */
function preparePhase(side) {
  const mods = { atk: 0, def: 0, int: 0, spd: 0, dmgAmp: 0, dmgRed: 0, immune: [], applied: [] };

  for (const h of side.heroes) {
    const sk = h.skillObj || {};
    // 594 免疫类效果是常驻被动，不限于指挥/阵法（例：200025 魏武之泽 passive）
    for (const e of sk.effects || []) {
      if (e.kind === 'immune' && e.name) mods.immune.push(e.name);
    }
    if (h.skillType !== 'command' && h.skillType !== 'formation') continue;
    const v = (Number(sk.buffValue) || 0) / 100;   // 描述里的 9.4 → 0.094
    for (const e of sk.effects || []) {
      const attr = ATTR_OF[e.eid];
      if (attr) {
        const down = e.eid >= 200 && e.eid < 300;
        mods[attr] += down ? -v : v;
      } else if (e.kind === 'dmg_amp') mods.dmgAmp += v;
      else if (e.kind === 'dmg_red') mods.dmgRed += v;
    }
    mods.applied.push(sk.name);
  }
  return mods;
}

/** 把战前修正应用到一方 */
function applyMods(side, mods) {
  const clamp = (x) => Math.max(0.3, Math.min(3, x));
  side.atk *= clamp(1 + mods.atk);
  side.def *= clamp(1 + mods.def);
  side.int *= clamp(1 + mods.int);
  side.spd *= clamp(1 + mods.spd);
  side.dmgAmp = clamp(1 + mods.dmgAmp);
  side.dmgRed = clamp(1 + mods.dmgRed);
  side.preApplied = mods.applied;
  side.immune = mods.immune;
  return side;
}

function rollSkills(side, round, opts = {}) {
  let dmgBonus = 0;          // 战法额外伤害倍率（原先算了却从未被使用）
  let activeDamageBonus = 0;
  let control = 0;           // 控制目标几回合
  let heal = 0;              // 恢复比例
  const controlKinds = new Set();
  const instantKinds = new Set();
  const debuff = { atk: 0, def: 0, int: 0, spd: 0 };
  const triggered = [];

  // 131 发动率提高（200955 动如雷震）：先扫一遍，本方全体战法都吃这个加成。
  // 加成量取 buffValue/100（配置 100 → +100%），上限 +200%。
  let probBonus = 0;
  for (const h of side.heroes) {
    const sk = h.skillObj || {};
    if (!(sk.effects || []).some((e) => e.eid === 131)) continue;
    if (Math.random() < Math.min(1, h.skillProb)) {
      probBonus += (Number(sk.buffValue) || 0) / 100;
    }
  }
  probBonus = Math.max(0, Math.min(2, probBonus));

  for (const h of side.heroes) {
    if (h.troops <= 0) continue;
    const t = h.skillType;
    const isActiveLike = t === 'active' || t === 'pursuit';
    const isPassive = t === 'passive';          // 被动：条件触发，仍判定
    if (!isActiveLike && !isPassive) continue;   // 指挥/阵法：战前已结算
    const insight = opts.imperial && opts.imperial.insight(opts.sideIndex, h);
    if (opts.imperial) {
      if (!insight && ((opts.fullControl && isActiveLike) || (opts.noActive && t === 'active') || (opts.noAttack && t === 'pursuit'))) continue;
    } else if (opts.noActive && isActiveLike) continue;

    let prob = isActiveLike
      ? require('./morale').probability(h.skillProb * (1 + probBonus), side.morale)
      : Math.min(1, h.skillProb * (1 + probBonus));
    if (opts.imperial) prob = opts.imperial.modifyProbability(opts.sideIndex, h, t, prob);
    if (Math.random() >= prob) continue;
    if (opts.imperial) opts.imperial.recordSuccess(opts.sideIndex, t);

    triggered.push(h.skill);
    const sk = h.skillObj || {};
    const share = Math.max(0.1, Math.min(1, (h.troops || 0) / Math.max(1, side.troops)));
    const v = (Number(sk.buffValue) || 0) / 100;   // 配置里 9.4 表示 9.4%

    // 按效果类型累加。g = 该战法的等级成长参数（1 级全为 init，不改旧行为）
    const growth = sk.growth || {};
    for (const e of sk.effects || []) {
      const g = growth[e.eid] || {};
      if (e.kind === 'damage') {
        dmgBonus += (h.skillDmg || 0) * share;
        if (isActiveLike) activeDamageBonus += (h.skillDmg || 0) * share;
      } else if (e.kind === 'control' || INSTANT_CONTROL.has(e.eid)) {
        // 702/752 预备控制在配置里标成 kind=other，不是 control，必须按 eid 单独认
        // 控制触发概率随等级成长（如 200046 修罗姬返怯战 50%→75%）。
        // ★ 1 级保持旧行为（战法发动即必定控制），只有 level>1 才用原服概率判定，
        //   否则会把现有战斗/单测从必定控制改成 50% 概率，破坏平衡。
        const baseCp = ((h.skillLevel || 1) > 1 && Number(g.prob) > 0) ? g.prob : 1;
        const cp = baseCp < 1 ? require('./morale').probability(baseCp, side.morale) : baseCp;
        if (Math.random() < cp) {
          const kind = CONTROL_OF[e.eid] || 'full';
          controlKinds.add(kind);
          if (INSTANT_CONTROL.has(e.eid)) instantKinds.add(kind);
          control = Math.max(control, Number(e.rounds) || 1);
        }
      } else if (e.kind === 'heal') heal += 0.08 * share;
      else if (e.kind === 'debuff') {
        const attr = ATTR_OF[e.eid];    // 201 攻 / 202 防 / 203 谋 / 204 速
        if (attr) debuff[attr] -= v * share;   // 降低 → 负值
      }
      // 注：效果量成长（value_add_max）的量纲与 skill_table.buffValue 不一致，
      // 线上 11 个实际战法全是 0，暂无硬证据支撑换算，暂不接入战斗。
    }
    // 没有 effects 明细时退回伤害率
    if (!(sk.effects || []).length && h.skillDmg) {
      dmgBonus += h.skillDmg * share;
      if (isActiveLike) activeDamageBonus += h.skillDmg * share;
    }
  }
  return { dmgBonus, activeDamageBonus, control, controlKinds, instantKinds, debuff, heal, triggered, probBonus };
}

/**
 * 位置距离：1=前锋 2=中军 3=大营
 * 攻击距离 = |我方位置 - 对方位置| + 1，<= 武将攻击范围才能打到
 */
/**
 * 战线位置（从远到近）：
 *   我方  大营=1  中军=2  前锋=3
 *   敌方  前锋=4  中军=5  大营=6
 * 距离 = 两者位置编号之差的绝对值
 *   前锋→前锋=1，中军→敌大营=4，大营→敌大营=5
 */
const OUR_SLOT = { base: 1, middle: 2, front: 3 };
const ENEMY_SLOT = { front: 4, middle: 5, base: 6 };

function distanceOf(aPos, dPos) {
  const a = OUR_SLOT[aPos] ?? 2;
  const d = ENEMY_SLOT[dPos] ?? 5;
  return Math.abs(a - d);
}

function canHit(attacker, target) {
  return distanceOf(attacker.pos, target.pos) <= (attacker.range || 3);
}

/** 在攻击范围内随机选一个活着的目标 */
function pickTarget(attacker, enemies) {
  const reachable = enemies.filter((e) => e.troops > 0 && canHit(attacker, e));
  if (!reachable.length) return null;
  return reachable[Math.floor(Math.random() * reachable.length)];
}

/**
 * 模拟一场战斗（逐武将结算）
 * 每个武将按自己的攻击范围随机打一个目标，不是固定打前锋
 */
function simulateLegacy(A, B, opts = {}) {
  const maxRounds = opts.maxRounds || 8;
  const K = (opts.damageK ?? gameConfig.battleCfg().damageK) || 0.18;
  const hasEmperor = [...A.heroes, ...B.heroes].some(h => h.custom === 'yingzheng');
  const imperial = hasEmperor ? new (require('./custom-hero-trial').Trial)(A.heroes, B.heroes, { clone: false }) : null;
  for(const h of [...A.heroes,...B.heroes]){casualties.resetCasualties(h);h.wounded=Number(h.wounded)||0;}

  // 战前阶段：指挥战法 / 阵法先结算
  const preA = preparePhase(A);
  const preB = preparePhase(B);
  applyMods(A, preA);
  applyMods(B, preB);

  // 把战前修正摊到每个武将身上
  for (const h of A.heroes) { h.atk *= (A.dmgAmp || 1); h.def *= (A.dmgRed || 1); }
  for (const h of B.heroes) { h.atk *= (B.dmgAmp || 1); h.def *= (B.dmgRed || 1); }

  // 同类型恢复互相冲突：急救/休整 各只取最强的一个生效，不叠加
  const pickHealer = (side, type) => {
    let best = null;
    for (const h of side.heroes) {
      if (h.healType !== type || !(h.healRate > 0)) continue;
      if (!best || h.healRate > best.healRate) best = h;
    }
    return best;
  };
  A.firstAid = pickHealer(A, 'first_aid');
  A.restHealer = pickHealer(A, 'rest');
  B.firstAid = pickHealer(B, 'first_aid');
  B.restHealer = pickHealer(B, 'rest');

  const startA = A.heroes.reduce((a, h) => a + h.troops, 0);
  const startB = B.heroes.reduce((a, h) => a + h.troops, 0);
  A.troops = startA;
  B.troops = startB;

  const aFirst = A.spd >= B.spd;
  const firstBonus = 1.1;
  const roundsLog = [];
  let ctrlA = 0;
  let ctrlB = 0;
  let noActA = 0;   // 犹豫：本方不能发动主动战法
  let noActB = 0;
  let noAtkA = 0;   // 怯战：本方不能普攻（594 免疫怯战可挡）
  let noAtkB = 0;

  const alive = (side) => side.heroes.filter((h) => h.troops > 0);
  const healingAmount = (sideIndex, target, raw) => {
    if (!imperial) return raw;
    imperial.syncDeaths();
    if (target.troops <= 0 || target.noHeal) return 0;
    const reduction = Math.max(0, Math.min(1, Number(target.healReduction) || 0));
    return raw * (1 - reduction * (imperial.auras[sideIndex].edict ? 0.7 : 1));
  };
  const baseAliveOf = (side) => {
    const base = side.heroes.filter((h) => h.pos === 'base');
    return base.some((h) => h.troops > 0);
  };

  for (let r = 1; r <= maxRounds; r++) {
    if (!alive(A).length || !alive(B).length) break;
    const woundLoss=side=>side.heroes.reduce((n,h)=>n+h.lostWounded,0);
    const lostBefore=[woundLoss(A),woundLoss(B)];

    if (imperial) { imperial.round = r; imperial.syncDeaths(); }
    const skA = rollSkills(A, r, { noActive: noActA > 0, noAttack: noAtkA > 0, fullControl: ctrlA > 0, imperial, sideIndex: 0 });
    const skB = rollSkills(B, r, { noActive: noActB > 0, noAttack: noAtkB > 0, fullControl: ctrlB > 0, imperial, sideIndex: 1 });

    // 治疗：优先把伤兵救回来
    const healA = skA.heal ? Math.round(startA * skA.heal) : 0;
    const healB = skB.heal ? Math.round(startB * skB.heal) : 0;
    const doHeal = (side, amount) => {
      if (!amount) return 0;
      const list = side.heroes.filter((h) => (Number(h.wounded) || 0) > 0);
      if (!list.length) return 0;
      let left = amount;
      let healed = 0;
      for (const h of list) {
        if (left <= 0) break;
        const take = Math.min(h.wounded, Math.round(healingAmount(side === A ? 0 : 1, h, amount / list.length)), left);
        if (take <= 0) continue;
        h.wounded -= take;
        h.troops += take;
        left -= take;
        healed += take;
      }
      return healed;
    };
    const healedA = doHeal(A, healA);
    const healedB = doHeal(B, healB);

    // 702/752 预备控制：战前布置，施加当回合就禁止普攻
    const instNoAtkA = skB.instantKinds.has('noAttack') ? 1 : 0;
    const instNoAtkB = skA.instantKinds.has('noAttack') ? 1 : 0;
    // 普通控制延后一回合生效（本回合战法已在回合开头 roll 完）
    const aAct = ctrlA <= 0 && noAtkA <= 0 && !instNoAtkA;
    const bAct = ctrlB <= 0 && noAtkB <= 0 && !instNoAtkB;
    if (ctrlA > 0) ctrlA -= 1;
    if (ctrlB > 0) ctrlB -= 1;
    if (noActA > 0) noActA -= 1;
    if (noActB > 0) noActB -= 1;
    if (noAtkA > 0) noAtkA -= 1;
    if (noAtkB > 0) noAtkB -= 1;
    if (skA.controlKinds.has('full')) ctrlB = Math.max(ctrlB, skA.control);
    if (skB.controlKinds.has('full')) ctrlA = Math.max(ctrlA, skB.control);
    if (skA.controlKinds.has('noActive')) noActB = 1;
    if (skB.controlKinds.has('noActive')) noActA = 1;
    // 594 免疫怯战：只对「不能普攻」生效，不挡混乱/犹豫
    if (skA.controlKinds.has('noAttack') && !isImmuneTo(B, '怯战')) noAtkB = 1;
    if (skB.controlKinds.has('noAttack') && !isImmuneTo(A, '怯战')) noAtkA = 1;

    let dmgA = 0;   // A 打出的总伤害
    let dmgB = 0;

    const strike = (attackers, defenders, canAct, bonus, log) => {
      if (!canAct && !imperial) return 0;
      let total = 0;
      const sideIndex = defenders === B.heroes ? 0 : 1;
      const skills = sideIndex === 0 ? skA : skB;
      const extra = Math.max(0, Math.min(2, Number(skills.dmgBonus) || 0));
      const activeExtra = skills.dmgBonus > 0 ? extra * skills.activeDamageBonus / skills.dmgBonus : 0;
      for (const h of attackers) {
        if (!baseAliveOf(A)||!baseAliveOf(B)) break;
        if (h.troops <= 0) continue;
        if (!canAct && !(imperial && imperial.insight(sideIndex, h))) continue;
        // 544 连击（红颜铁骑）：每回合普攻两次，各自独立选目标、独立结算
        const hits = h.doubleAttack ? 2 : 1;
        for (let hit = 0; hit < hits && h.troops > 0 && baseAliveOf(A) && baseAliveOf(B); hit++) {
        const t = pickTarget(h, defenders);
        if (!t) continue;                       // 攻击范围内没有目标 → 打不到
        const cm = counterMul([h.type], [t.type]);
        const raw = h.troops * (h.atk / 100) * cm * (100 / (100 + t.def)) * K;
        const morale = (sideIndex === 0 ? A : B).moraleFactor ?? 1;
        const rawDmg = Math.round(morale * (imperial
          ? imperial.scaleDamage(sideIndex, t, raw * (bonus - activeExtra), raw * activeExtra)
          : raw * bonus));
        // 伤害产生瞬间就拆分死兵/伤兵（5% / 95%，各自向下取整）。
        // 逐次累积，后面不再按总损失重算 —— 否则急救和衰减会被抹掉。
        const { amount:dmg, dead, wounded, roundingLoss } = casualties.recordDamage(t,rawDmg);

        // 急救（401）：受伤瞬间立刻捞伤兵，此时伤兵还没经历任何衰减，收益最高
        let saved = 0;
        const aid = defenders === A.heroes ? A.firstAid : B.firstAid;
        if (aid && aid.healRate > 0 && !t.noHeal) {
          const amount = healingAmount(1 - sideIndex, t, dmg * aid.healRate * (aid.healOut || 1) * (t.healIn || 1));
          saved = Math.min(t.wounded, Math.floor(amount));
          t.wounded -= saved;
          t.troops += saved;
        }

        // 武将阵亡清算：兵力归零（且没被急救救回）→ 剩余伤兵 ×0.6，清掉 40%
        let deathSettle = 0;
        if (t.troops <= 0 && Number(t.wounded) > 0) {
          deathSettle = casualties.settleWounded(t,'collapse');
        }
        if (imperial) imperial.syncDeaths();

        total += dmg;
        log.push({ from: h.pos, to: t.pos, dmg, dead, wounded, roundingLoss, saved, deathSettle });

        // 551 反击（战伤无畏）：受普攻瞬间反打来源一次，伤害率取战法 dmgRate。
        // 反击不再触发对方反击，避免无限递归；也不吃急救/预备控制。
        if (baseAliveOf(A) && baseAliveOf(B) && t.counterRate > 0 && h.troops > 0) {
          let back = Math.round(
            t.troops * (t.atk / 100) * (100 / (100 + h.def)) * K * t.counterRate * ((sideIndex === 0 ? B : A).moraleFactor ?? 1),
          );
          if (imperial) back = Math.round(imperial.scaleDamage(1 - sideIndex, h, back));
          if (back > 0) {
            const sp = casualties.recordDamage(h,back);
            total += sp.amount;
            const deathSettle=h.troops<=0?casualties.settleWounded(h,'collapse'):0;
            log.push({ from: t.pos, to: h.pos, dmg: sp.amount, dead: sp.dead, wounded: sp.wounded, roundingLoss:sp.roundingLoss, deathSettle, counter: true });
            if (imperial) imperial.syncDeaths();
          }
        }
        }
      }
      return total;
    };

    // ★ 战法伤害加成：rollSkills 算出的 dmgBonus 以前从未传入 strike，
    //   1051 条 damage 类战法（攻击/策略伤害、燃烧、恐慌…）全部空转。
    //   上限 +200%，防止多条战法叠加后伤害失真。
    const clampBonus = (v) => Math.max(0, Math.min(2, Number(v) || 0));
    const bonusA = (r === 1 ? firstBonus : 1) + clampBonus(skA.dmgBonus);
    const bonusB = 1 + clampBonus(skB.dmgBonus);

    // debuff：施加方的降属性打到对方身上，本回合结算完立刻恢复（不跨回合）
    const clampDeb = (v) => Math.max(-0.5, Math.min(0, Number(v) || 0));
    const saved = [...A.heroes, ...B.heroes].map((h) => [h, h.atk, h.def, h.int, h.spd]);
    const applyDeb = (side, deb) => {
      for (const h of side.heroes) {
        h.atk *= 1 + clampDeb(deb.atk);
        h.def *= 1 + clampDeb(deb.def);
        h.int *= 1 + clampDeb(deb.int);
        h.spd *= 1 + clampDeb(deb.spd);
      }
    };
    applyDeb(B, skA.debuff);
    applyDeb(A, skB.debuff);

    const logA = [];
    const logB = [];
    try {
      if (aFirst) {
        dmgA = strike(alive(A), B.heroes, aAct, bonusA, logA);
        dmgB = strike(alive(B), A.heroes, bAct, bonusB, logB);
      } else {
        dmgB = strike(alive(B), A.heroes, bAct, bonusB, logB);
        dmgA = strike(alive(A), B.heroes, aAct, bonusA, logA);
      }
    } finally {
      for (const [h, a, d, i, s] of saved) { h.atk = a; h.def = d; h.int = i; h.spd = s; }
    }

    // 回合末顺序：先对【全部存量伤兵】衰减 13%，再结算回合末恢复。
    // 这样「重整旗鼓」这类回合末战法拿到的是衰减后的伤兵，收益低于受伤瞬间急救。
    const decay = (side) => {
      for (const h of side.heroes) {
        casualties.settleWounded(h,'decay');
      }
    };
    decay(A);
    decay(B);

    // 休整（402）：回合末恢复，同类型只取最强的一个；只能消耗现有伤兵
    const restHeal = (side) => {
      const healer = side.restHealer;
      if (!healer || !(healer.healRate > 0)) return 0;
      let n = 0;
      for (const h of side.heroes) {
        if (h.troops <= 0 || h.noHeal) continue;
        const amount = healingAmount(side === A ? 0 : 1, h, h.troops * healer.healRate * (healer.healOut || 1) * (h.healIn || 1));
        const back = Math.min(Number(h.wounded) || 0, Math.floor(amount));
        if (back > 0) { h.wounded -= back; h.troops += back; n += back; }
      }
      return n;
    };
    const restA = restHeal(A);
    const restB = restHeal(B);

    const hpA = A.heroes.reduce((a, h) => a + h.troops, 0);
    const hpB = B.heroes.reduce((a, h) => a + h.troops, 0);
    A.troops = hpA;
    B.troops = hpB;
    const baseA = A.heroes.filter((h) => h.pos === 'base').reduce((a, h) => a + h.troops, 0);
    const baseB = B.heroes.filter((h) => h.pos === 'base').reduce((a, h) => a + h.troops, 0);
    if (imperial) imperial.endRound();

    roundsLog.push({
      r, dmgA, dmgB, hpA, hpB, healA: healedA, healB: healedB, restA, restB,
      woundedA: A.heroes.reduce((a, h) => a + (Number(h.wounded) || 0), 0),
      woundedB: B.heroes.reduce((a, h) => a + (Number(h.wounded) || 0), 0),
      lostWoundedA:woundLoss(A)-lostBefore[0], lostWoundedB:woundLoss(B)-lostBefore[1],
      ctrl: { a: ctrlA, b: ctrlB },
      skA: skA.triggered, skB: skB.triggered,
      baseA, baseB,
      hitsA: logA, hitsB: logB,
      ...(imperial ? { imperial: imperial.auras.map(a => ({ stacks: a.stacks, edict: a.edict, removed: a.removed })) } : {}),
    });

    if (!alive(B).length || !baseAliveOf(B)) break;
    if (!alive(A).length || !baseAliveOf(A)) break;
  }

  // ⚠️ 这里曾经有 settleWounded()：战斗结束按总损失反推 94%/28% 重算伤兵，
  //    会直接覆盖掉伤害瞬间的 5/95 拆分、急救捞回、逐回合衰减、阵亡清算。
  //    伤兵/死兵现在只在伤害产生时逐次累积，战后不再重算。

  const endA = A.heroes.reduce((a, h) => a + h.troops, 0);
  const endB = B.heroes.reduce((a, h) => a + h.troops, 0);
  const aBaseDead = !baseAliveOf(A);
  const bBaseDead = !baseAliveOf(B);
  const result = (aBaseDead || endA <= 0) ? 'lose' : (bBaseDead || endB <= 0) ? 'win' : 'draw';

  return {
    win: result === 'win',
    result,
    rounds: roundsLog.length,
    roundsLog,
    hpA: endA,
    hpB: endB,
    startA,
    startB,
    aLoss: startA - endA,
    bLoss: startB - endB,
    aStats: A,
    bStats: B,
    woundedA: A.heroes.reduce((a, h) => a + (Number(h.wounded) || 0), 0),
    woundedB: B.heroes.reduce((a, h) => a + (Number(h.wounded) || 0), 0),
    deadA: A.heroes.reduce((a, h) => a + (Number(h.dead) || 0), 0),
    deadB: B.heroes.reduce((a, h) => a + (Number(h.dead) || 0), 0),
    preBattle: { a: preA.applied, b: preB.applied },
    ...(imperial ? { imperialEvents: imperial.events } : {}),
  };
}

/** 常规战斗使用逐武将/逐战法事件结算；自定义嬴政保留其专用试炼引擎。 */
function simulate(A,B,opts={}) {
  // 双方均须配置有兵力的大营。无效阵容不得进入战斗。
  const validBase=side=>side.heroes.some(h=>h.pos==='base'&&Number(h.troops)>0);
  if(!validBase(A)||!validBase(B)){
    const sum=side=>side.heroes.reduce((n,h)=>n+(Number(h.troops)||0),0);
    const hpA=sum(A),hpB=sum(B);
    return {result:'invalid',win:false,error:'army_base_empty',rounds:0,roundsLog:[],
      hpA,hpB,startA:hpA,startB:hpB,aLoss:0,bLoss:0,aStats:A,bStats:B,
      woundedA:0,woundedB:0,deadA:0,deadB:0,preBattle:{a:[],b:[]}};
  }
  const setup = side => ({ morale: side.morale, sources: [...(side.reportSources || [])] });
  const preBattleInfo = { a: setup(A), b: setup(B) };
  const result = [...A.heroes,...B.heroes].some(h=>h.custom==='yingzheng')
    ? simulateLegacy(A,B,opts)
    : require('./combat-runtime').simulate(A,B,{...opts,damageK:opts.damageK ?? gameConfig.battleCfg().damageK},
      {FORMATIONS,distanceOf,counterMul,skillById});
  return { ...result, preBattleInfo };
}

module.exports = {
  COUNTER, FORMATIONS, ATTR_OF, OUR_SLOT, ENEMY_SLOT, distanceOf,
  heroType, skillById, heroStats, sideStats, counterMul,
  preparePhase, applyMods, rollSkills, simulate,
  splitDamage, decayWounded, settleDeathWounded, CONTROL_OF, INSTANT_CONTROL, isImmuneTo,
};
