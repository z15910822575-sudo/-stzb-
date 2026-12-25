'use strict';

// Preserve the four existing row IDs; new rows use their stable config IDs.
const ROW_IDS = {230010001:101970,230010101:101971,230010102:101972,230010107:101975};
const rowId = id => ROW_IDS[id] || Number(id);
const parts = text => String(text || '').split(';').filter(Boolean).map(x => x.split(',').map(Number));

function config(raw) {
  return {
    native: true,
    initTasks: [...raw.initTasks, ...raw.initStrategy].map(rowId),
    tasks: raw.tasks.map(t => ({...t, id:rowId(t.task_id),taskId:t.task_id,
      follow:parts(t.follow_tasks).map(x=>rowId(x[0])),items:t.rewards || []})),
  };
}

function sync(c, cfg, api) {
  c.tasks = c.tasks && typeof c.tasks === 'object' ? c.tasks : {};
  const byTask = new Map(cfg.tasks.map(t=>[t.taskId,t]));
  const activate = id => {
    if (!c.tasks[id]) c.tasks[id] = {progress:0,state:1,gotAward:0,receiveTime:Math.floor(Date.now()/1000)};
  };
  cfg.initTasks.forEach(activate);
  for (const t of cfg.tasks) if (c.tasks[t.id]?.gotAward) t.follow.forEach(activate);
  // ★ 性能：条件求值按需计算并按批次缓存。
  //   同一个角色一次 sync 会遍历几十个未完成任务，原来每次都重扫 1 万地块、
  //   重算产量与势力值，单次 getCharacter/90005 组装要 25~70ms。
  let landsCache, ratesCache, powerCache;
  // api.ownLands（可选）：调用方（如领奖前后的两次 sync）可复用同一份领地快照，
  // 免得第二次 sync 又对 1 万地块做一遍 Object.values + filter。
  const ownLands = () => landsCache || (landsCache = typeof api.ownLands === 'function' ? api.ownLands()
    : Object.values(api.lands(c.serverId))
      .filter(l => Number(l.owner) === Number(c.userid) && (!l.serverId || Number(l.serverId) === Number(c.serverId))));
  const rates = () => (ratesCache !== undefined ? ratesCache : (ratesCache = api.resRate(c)));
  const power = () => (powerCache !== undefined ? powerCache
    : (powerCache = typeof api.powerValue === 'function' ? Number(api.powerValue(c.userid)) || 0 : 0));
  for (const t of cfg.tasks) {
    const st = c.tasks[t.id];
    if (!st || st.gotAward) continue;
    const conditions = parts(t.conditions).slice(1);
    const values = conditions.map(([type, need, p1, p2]) => {
      // 7 为武将属性点分配次数。旧存档已有加点时补算一次。
      if (type === 7) {
        const count = Number(c.taskCounters?.heroPointAllocations) || 0;
        const allocated = (c.heroes || []).some(h => (h.attrs || []).slice(0, 4).some(v => Number(v) > 0));
        if (allocated && count < 1) {
          c.taskCounters = c.taskCounters || {};
          c.taskCounters.heroPointAllocations = 1;
        }
        return Math.max(count, allocated ? 1 : 0);
      }
      // 12：以 Lv.N 土地为中心筑建分城（p1 = 中心地块等级门槛）。
      // 中心等级优先取建城时记下的 centerLevel / originalLands，老存档退回地图层等级。
      if (type === 12) {
        const subs = c.subcities || [];
        let done = 0;
        for (const sub of subs) {
          const bs = (c.builds || []).filter(b => Number(b.cityWid) === Number(sub.wid) && Number(b.buildId) === 12);
          const built = !bs.length || bs.some(b => !Number(b.state) && Number(b.level) >= 1);
          if (!built) continue;
          let lv = Number(sub.centerLevel) || 0;
          if (!lv && sub.originalLands && sub.originalLands[String(sub.wid)]) lv = Number(sub.originalLands[String(sub.wid)].level) || 0;
          if (!lv && typeof api.landInfo === 'function') lv = Number((api.landInfo(sub.wid) || {}).level) || 0;
          if (lv >= Number(p1 || 1)) done++;
        }
        return Math.min(need, done);
      }
      if (type === 14) return (c.builds || []).filter(b => Number(b.buildId) === p1 && (b.state ? Number(b.previousLevel)||0 : Number(b.level)||0) >= p2).length;
      if (type === 15) return ownLands().filter(l => Number(l.level) >= p1).length;
      if (type === 17) return Number(rates()[{1:'wood',2:'stone',3:'iron',4:'food'}[p1]]) || 0;
      if (type === 22) return Math.min(need,(c.heroes||[]).filter(h=>Number(h.level)>=p1).length);
      if (type === 23) return Math.min(need,(c.heroes||[]).filter(h=>Number(h.skills?.[p1-1]?.id)>0).length);
      if (type === 24) return Math.min(need,(c.heroes||[]).reduce((n,h)=>n+(h.skills||[]).filter(sk=>Number(sk.id)>0&&Number(sk.level)>=p1).length,0));
      if (type === 26) {
        const heroes = new Set((c.heroes || []).map(h => Number(h.id)).filter(id => id > 0));
        const slots = {1: 'base', 2: 'middle', 3: 'front'};
        const slot = slots[p1];
        if (!slot) return 0;
        return Math.min(need, (c.armies || []).filter(a => {
          const ids = ['base', 'middle', 'front'].map(k => Number(a[k]));
          return heroes.has(Number(a[slot])) && ids.every(id => heroes.has(id)) && new Set(ids).size === 3;
        }).length);
      }
      if (type === 45) return Object.entries(c.taskCounters?.abandonedLandLevels || {})
        .reduce((n, [level, count]) => n + (Number(level) >= Math.max(1, p1 || 1) ? Number(count) || 0 : 0), 0);
      if (type === 46) {
        const heroes = new Map((c.heroes || []).map(h => [Number(h.id), h]));
        const maxTroops = Math.max(0, ...(c.armies || []).map(a =>
          ['front', 'middle', 'base'].reduce((n, slot) => n + (Number(heroes.get(Number(a[slot]))?.hp) || 0), 0)));
        return maxTroops >= p1 ? need : 0;
      }
      // 觉醒和进阶兼容旧角色，并保留已消耗武将产生的历史次数。
      if (type === 343) return Math.max(Number(c.taskCounters?.heroAwakenings) || 0,
        (c.heroes || []).filter(h => Number(h.awakeState) > 0).length);
      if (type === 51) return Math.max(Number(c.taskCounters?.heroAdvances) || 0,
        (c.heroes || []).reduce((n, h) => n + Math.max(0, Number(h.advanceNum) || 0), 0));
      if (type === 53) return power();
      // The tutorial text requires a successful reserve recruitment action; emit its configured completion value.
      if (type === 39) return Number(c.taskCounters?.reserveRecruitUses)>0 ? need : 0;
      if (type === 38) return Number(c.taskCounters?.expedition) || 0;
      if (type === 101) return c.tasks[byTask.get(p1)?.id]?.gotAward ? 1 : 0;
      // Other condition types remain incomplete until their real game state
      // is implemented; never turn an arbitrary event into a finished task.
      return Number(st.conditionValues?.[`${type}_${p1}_${p2}`]) || 0;
    });
    st.amounts = values;
    st.amountsNew = Object.fromEntries(conditions.map(([type,,p1,p2],i)=>[`${type}_${p1}_${p2}`,values[i]]));
    st.progress = values[0] || 0;
    const met = (cond, i) => values[i] >= cond[1];
    const complete = String(t.conditions).split(';')[0] === '0'
      ? conditions.some(met) : conditions.every(met);
    st.state = conditions.length && complete ? 2 : 1;
  }
}

function rows(c, cfg) {
  const rows=[],completed=[];
  for (const t of cfg.tasks) {
    const st=c.tasks?.[t.id];if(!st)continue;
    if(st.gotAward)completed.push([t.id,c.userid,t.taskId,st.receiveTime]);
    else rows.push([t.id,c.userid,t.taskId,(st.amounts||[]).map(String).join(';')+';',JSON.stringify(st.amountsNew||{}),st.state===2?1:0,0,st.receiveTime]);
  }
  return {rows,completed};
}

module.exports={config,sync,rows};
