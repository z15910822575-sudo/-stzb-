'use strict';

// Native renown tasks are automatic milestones. Their condition values and
// completion flags live in separate client tables.
const cfg = require('../data/renown_native.json');
const MAX_RENOWN = 1200000;      // 官方基础名望上限：12000 名望
const INITIAL_RENOWN = 200000;   // 官方新势力初始名望：2000（名望等级 平Ⅰ）
const ALTAR_RENOWN = 60000;      // 官方社稷坛：每级名望上限 +600
const number = x => Math.max(0, Number(x) || 0);
// 当前名望：未初始化（新角色）按官方初始 2000 名望算，不再写死满值 12000。
function current(c) { return c.renownCur == null ? INITIAL_RENOWN : number(c.renownCur); }

function configuration(openTime) {
  const t = Number(openTime) || 1795688262;
  return cfg.tasks.filter(x => x.group === 0 && t >= x.from && t <= x.to);
}

// 官方口径：名望上限 = 基础 12000 名望 + 社稷坛每级 +600 名望（主城/分城均计入）。
function maxRenown(c) {
  const altar = (c.builds || []).filter(b => Number(b.buildId) === 43)
    .reduce((sum, b) => sum + ALTAR_RENOWN * number(b.state ? b.previousLevel : b.level), 0);
  return MAX_RENOWN + altar + require('./policy-effects').scalar(c, 1001);
}

function levelConfig(openTime) {
  const t = Number(openTime) || 1795688262;
  return cfg.levels.filter(x => x.group === 0 && t >= x.from && t <= x.to)
    .sort((a,b) => a.level - b.level);
}

function addRenown(c, amount) {
  const n = number(amount);
  const cap = maxRenown(c);
  const cur = Math.min(cap, current(c));
  c.renownCur = Math.min(cap, cur + n);
  c.renownExceed = number(c.renownExceed) + Math.max(0, cur + n - cap);
}

// Native interval is 3600 seconds, with a cumulative time-gain limit of 1m.
function settleTime(c, now = Math.floor(Date.now() / 1000)) {
  if (!number(c.renownTime)) { c.renownTime = now; return true; }
  if (now <= c.renownTime || number(c.renownGetByTime) >= 1000000) return false;
  const numerator = (now - c.renownTime) * 6000 + number(c.renownTimeRemainder);
  const gained = Math.min(1000000 - number(c.renownGetByTime), Math.floor(numerator / 3600));
  c.renownTime = now;
  c.renownTimeRemainder = numerator % 3600;
  if (gained > 0) {
    c.renownGetByTime = number(c.renownGetByTime) + gained;
    addRenown(c, gained);
  }
  // 关键：时间前进但没产出（gained=0）不算 changed。
  // 旧实现每次 sync 都返回 true，导致读一行 Tb_army 也触发整份角色存档。
  return gained > 0;
}

function metrics(c, api) {
  const lands = Object.values(api.lands(c.serverId)).filter(l => Number(l.owner) === Number(c.userid) &&
    (!l.serverId || Number(l.serverId) === Number(c.serverId)));
  const heroes = new Map((c.heroes || []).map(h => [Number(h.id), h]));
  const armyTroops = (c.armies || []).map(a => ['base', 'middle', 'front']
    .reduce((sum, pos) => sum + number(heroes.get(Number(a[pos]))?.hp), 0));
  const builds = (c.builds || []).filter(b => !b.state);
  const level = b => number(b.level);
  const military = new Set([30, 31, 32, 33, 34, 35, 36, 37, 40, 42, 160]);
  const points = new Set([31, 32, 33, 34, 35, 36, 160]);
  const has = (ids, lv) => builds.some(b => ids.has(Number(b.buildId)) && level(b) >= lv) ? 1 : 0;
  const caps = api.buildCaps || {};
  const maxBuildings = builds.filter(b => {
    const cityType = Number(b.cityType) || 1;
    const max = Number(caps[cityType]?.[b.buildId]);
    return max > 0 && level(b) >= max;
  }).length;
  const counters = c.renownCounters || {};
  return {
    1: api.powerValue(c.userid),
    2: lands.filter(l => Number(l.level) === 8).length,
    3: lands.filter(l => Number(l.level) === 9).length,
    4: Math.max(0, ...armyTroops),
    5: Math.max(0, Number(require('./fort').used(c)) || 0),
    6: Array.isArray(c.outposts) && c.outposts.some(x => [3, 4].includes(Number(x.cityType))) ? 1 : 0,
    7: has(military, 10),
    8: has(points, 10),
    9: has(new Set([30]), 20),
    10: maxBuildings,
    11: number(counters.cityDamage),
    12: number(counters.cityKills),
    13: number(counters.wuXun),
    14: number(counters.siegeDamage),
    15: number(counters.enemyLandCaptures),
  };
}

function sync(c, api) {
  const tasks = configuration(api.openTime);
  if (!tasks.length) return { tasks: [], conditions: [], changed: false };
  const values = metrics(c, api);
  const initial = !c.renownTaskState;
  const state = c.renownTaskState || (c.renownTaskState = {});
  let changed = settleTime(c) || initial;
  for (const task of tasks) {
    if (state[task.id]) continue;
    if (number(values[task.conditionId]) < Number(task.target)) continue;
    state[task.id] = true;
    changed = true;
    // Existing characters may already have received historical rewards.
    // Only credit transitions observed after the first synchronization.
    if (!initial) {
      for (const pair of String(task.rewards || '').split(';')) {
        const [id, amount] = pair.split(',').map(Number);
        if (id === 11 && amount > 0) addRenown(c, amount);
      }
    }
  }
  // Apply banked renown when a completed altar raises the cap.
  const cap = maxRenown(c), cur = current(c);
  const transfer = Math.min(number(c.renownExceed), Math.max(0, cap - cur));
  if (transfer > 0) {
    c.renownCur = cur + transfer;
    c.renownExceed -= transfer;
    changed = true;
  }
  const levels = levelConfig(api.openTime);
  const level = Math.max(1, ...levels.filter(x => current(c) >= x.renown).map(x => x.level));
  if (c.renownRewardLevel == null) {
    c.renownRewardLevel = level;
    changed = true;
  } else if (level > c.renownRewardLevel) {
    const res = api.ensureRes(c);
    for (const row of levels.filter(x => x.level > c.renownRewardLevel && x.level <= level)) {
      for (const pair of String(row.rewards || '').split(';')) {
        const [id, amount] = pair.split(',').map(Number);
        if (id === 5 && amount > 0) res.money = number(res.money) + amount;
        if (id === 98 && amount > 0) res.hufu = number(res.hufu) + amount;
      }
    }
    c.renownRewardLevel = level;
    changed = true;
  }
  // Older saves have reward progress but never received the guide completion
  // or the displayed assessment level. Repair those existing sessions once.
  // New roles keep the client's normal first-time guide.
  if (!c.renownGuideStateVersion) {
    if (!initial && c.renownRewardLevel != null) {
      const tips = require('./client-tips');
      const season = c.clientTips?.season || {};
      const column = key => c.clientTipsColumns?.season?.[key] ?? 0;
      if (!(Number(c.clientTips?.permanent?.[3126]) > 0))
        tips.set(c, 'permanent', 3126, Math.floor(Date.now() / 1000),
          c.clientTipsColumns?.permanent?.[3126] ?? 0);
      if (!(Number(season[2347]) >= Number(c.renownRewardLevel)))
        tips.set(c, 'season', 2347, c.renownRewardLevel, column(2347));
    }
    c.renownGuideStateVersion = 1;
    changed = true;
  }
  const uid = Number(c.userid);
  return {
    changed,
    tasks: tasks.map(t => [uid * 1000 + t.id % 1000, uid, t.id, '', '', state[t.id] ? 1 : 0]),
    conditions: Array.from({length: 15}, (_, i) => [uid * 100 + i + 1, uid, i + 1, number(values[i + 1])]),
  };
}

function record(c, delta) {
  c.renownCounters = c.renownCounters || {};
  for (const [key, value] of Object.entries(delta))
    c.renownCounters[key] = number(c.renownCounters[key]) + number(value);
}

module.exports = { MAX_RENOWN, INITIAL_RENOWN, ALTAR_RENOWN, current, maxRenown, levelConfig, configuration, addRenown, settleTime, metrics, sync, record };
