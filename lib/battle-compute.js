'use strict';

// Only plain battle inputs enter this module. It has no access to world settlement.
const fs = require('fs');
const path = require('path');
const battle = require('./battle');
const DATA_DIR = process.env.STZB_DATA_DIR || path.join(__dirname, '..', 'data');
const MORALE_INITIAL = require('./morale').RULES.initial;

let _heroCfgMap = null;
let _heroSkillsSnap = null;
function localHeroInitialSkills(heroId) {
  try {
    const collection = require('./hero-exchanges').byHeroId(heroId);
    let mainSkill = collection ? Number(collection.skillId) || 0 : 0;
    if (!mainSkill) {
      const custom = require('./custom-heroes');
      if (custom.isCustom(heroId)) mainSkill = Number(custom.skillId) || 0;
    }
    if (!mainSkill) {
      if (!_heroCfgMap) {
        _heroCfgMap = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hero_cfg.json'), 'utf8'));
        const custom = require('./custom-heroes');
        if (custom && custom.heroId) _heroCfgMap[String(custom.heroId)] = custom.heroConfig();
      }
      const cfg = _heroCfgMap[String(Number(heroId))] || {};
      mainSkill = Number(Array.isArray(cfg.raw) ? cfg.raw[18] : 0) || 0;
    }
    if (!mainSkill) {
      if (!_heroSkillsSnap) { try { _heroSkillsSnap = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hero_skills.json'), 'utf8')); } catch (_) { _heroSkillsSnap = {}; } }
      const known = _heroSkillsSnap[String(heroId)] || [];
      const fallback = known.find(x => Number(x && x[0]) > 0);
      mainSkill = fallback ? Number(fallback[0]) : 0;
    }
    return mainSkill > 0 ? [{ id: mainSkill, level: 1 }] : [];
  } catch (_) { return []; }
}

// 轻量输入签名（扁平数字数组）：校验版本未变前提下每波双方兵力/属性是否一致，避免全对象树深比较
function waveSig(side) {
  if (!side || !Array.isArray(side.heroes)) return [];
  const out = [];
  for (const h of side.heroes) {
    out.push(Number(h.id) || 0, Number(h.troops) || 0, Number(h.wounded) || 0,
      Math.round(Number(h.atk) || 0), Math.round(Number(h.def) || 0), Math.round(Number(h.int) || 0), Math.round(Number(h.spd) || 0));
  }
  out.push(Math.round(Number(side.troops) || 0));
  return out;
}
function sameWaveSig(a, b) {
  if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// 与 world.js 原 battleDefender 等价（world.js 直接调用本函数，主线程与 Worker 共用唯一实现）
function battleDefender(enemy, options, i, wid) {
  const B = options.defenderStates && options.defenderStates[i]
    ? JSON.parse(JSON.stringify(options.defenderStates[i]))
    : sideStatsFromLineup(enemy, i, wid);
  if (B.heroes.some(h => !Array.isArray(h.skills))) {
    const restored = battle.sideStats(B.heroes.map(h => ({
      id: h.id, heroId: h.heroId, level: h.level, hp: h.troops, pos: h.pos,
      skills: localHeroInitialSkills(h.heroId),
    })), 0, B.morale ?? MORALE_INITIAL);
    for (const h of restored.heroes) { const old = B.heroes.find(x => x.id === h.id); h.wounded = Number(old && old.wounded) || 0; }
    Object.assign(B, restored);
  }
  return B;
}
function sideStatsFromLineup(enemy, i, wid) {
  const preset = enemy.lineups && enemy.lineups[i];
  const team = preset || require('./land-defenders').lineup(wid, enemy.level, i, enemy.waves[i]);
  return battle.sideStats(team.heroes, 0, MORALE_INITIAL);
}

function nextAAfterWave(r) {
  const next = Object.assign({}, r.aStats, { heroes: r.aStats.heroes.map(h => Object.assign({}, h, {
    troops: Number(h.troops) || 0, wounded: Number(h.wounded) || 0, dead: 0,
  })) });
  next.troops = next.heroes.reduce((n, h) => n + (Number(h.troops) || 0), 0);
  return next;
}

function applyResidue(base, r) {
  const d = JSON.parse(JSON.stringify(base));
  d.troops = r.hpB;
  for (const h of d.heroes) {
    const st = r.bStats.heroes.find(x => Number(x.id) === Number(h.id));
    h.troops = Number(st && st.troops) || 0;
    h.wounded = Number(st && st.wounded) || 0;
  }
  return d;
}

function simulateOneTeam(A0, waves, lineups, level, initDefStates, opts, wid) {
  let A = A0;
  const localDefStates = initDefStates || [];
  const waveOut = [];
  let lastResult = waves.length ? 'draw' : 'win';
  let brokeAt = -1, brokeBase = null;
  for (let i = 0; i < waves.length; i++) {
    const B = battleDefender({ waves, level, lineups }, { defenderStates: localDefStates }, i, wid);
    const sigA = waveSig(A), sigB = waveSig(B);
    const result = battle.simulate(A, B, opts);
    waveOut.push({ result, sigA, sigB });
    lastResult = result.result;
    if (result.result !== 'win') {
      brokeAt = i;
      brokeBase = applyResidue(B, result);
      A = nextAAfterWave(result);
      break;
    }
    A = nextAAfterWave(result);
  }
  let remWaves = [], remLineups = [], nextDefStates = [];
  if (brokeAt >= 0) {
    remWaves = waves.slice(brokeAt);
    remLineups = lineups.slice(brokeAt);
    nextDefStates.push(brokeBase);
    for (let j = brokeAt + 1; j < waves.length; j++) {
      nextDefStates.push(battleDefender({ waves, level, lineups }, { defenderStates: localDefStates }, j, wid));
    }
  } else if (waves.length && lastResult !== 'win') {
    // waves 为空或异常兜底
    remWaves = []; remLineups = []; nextDefStates = [];
  }
  return { waveOut, nextEnemy: { waves: remWaves, lineups: remLineups, level }, nextDefStates };
}

function computeWaves(job, timing) {
  if (job && job.kind === 'chain') {
    const { lite, opts, wid, baseRev, firstA, restA0s } = job;
    let curWaves = (lite.waves || []).slice();
    let curLineups = (lite.lineups || []).slice();
    let curDefStates = (lite.defenderStates || []).slice();
    const level = lite.level;
    const out = [];
    const teamCount = 1 + (restA0s ? restA0s.length : 0);
    for (let t = 0; t < teamCount; t++) {
      const A0 = t === 0 ? firstA : restA0s[t - 1];
      if (!A0 || !curWaves.length) {
        out.push({ expectedRev: baseRev + t, waves: [] });
        continue;
      }
      const start = timing ? require('perf_hooks').performance.now() : 0;
      const r = simulateOneTeam(A0, curWaves, curLineups, level, curDefStates, opts, wid);
      if (timing) timing.computeMs += require('perf_hooks').performance.now() - start;
      for (const w of r.waveOut) w.expectedRev = baseRev + t;
      out.push({ expectedRev: baseRev + t, waves: r.waveOut });
      curWaves = r.nextEnemy.waves; curLineups = r.nextEnemy.lineups;
      curDefStates = r.nextDefStates;
    }
    return out;
  }

  // 单队多波：不回传 input 全量深拷贝，只回传 result 与轻量兵力签名
  let A = job.A;
  const results = [];
  const Bs = job.Bs || [];
  for (let i = 0; i < Bs.length; i++) {
    const B = Bs[i];
    const sigA = waveSig(A), sigB = waveSig(B);
    const start = timing ? require('perf_hooks').performance.now() : 0;
    const result = battle.simulate(A, B, job.opts);
    if (timing) timing.computeMs += require('perf_hooks').performance.now() - start;
    results.push({ result, sigA, sigB, expectedRev: job.siegeRevision });
    if (result.result !== 'win') break;
    A = nextAAfterWave(result);
  }
  return results;
}

module.exports = { computeWaves, battleDefender, waveSig, sameWaveSig };
