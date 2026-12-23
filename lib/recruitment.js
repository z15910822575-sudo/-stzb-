'use strict';
const timings = require('../data/recruit_timing.json');
const heroCfg = require('../data/hero_cfg.json');
const nowSeconds = () => Math.floor(Date.now() / 1000);
const RESOURCES = ['wood','stone','iron','food','money'];
function reserve(c, cityWid = c.cityWid) {
  const now = nowSeconds();
  const main = !cityWid || Number(cityWid) === Number(c.cityWid);
  const sub = main ? null : (c.subcities || []).find(x => Number(x.wid) === Number(cityWid));
  if (!main && !sub) return reserve(c, c.cityWid);
  const holder = main ? c : sub;
  holder.reserve = holder.reserve || { count: main ? 4045 : 0, time: now, rate: 582, max: 24600 };
  const r = holder.reserve;
  // 预备役所(36)：满 20 级 上限 +9000（450/级）；恢复时间 -4%/级（满 -80%）
  // 募兵所(37)：满 10 级 技「预备兵恢复时间 -15%」；预备役所满 20 级 技「-15%」
  // baseMax：第一次接管时把已有上限存成基线，只做加法，绝不把玩家已有的上限/库存砍掉。
  const gb = require('./city-buildings');
  const wid = Number(cityWid) || Number(c.cityWid) || 0;
  const add = gb.reserveCapAdd(c, wid) + require('./policy-effects').reserveCapacityBonus(c);
  if (r.baseMax == null) r.baseMax = Math.max(0, (Number(r.max) || 0) - (Number(r.added) || 0));
  // 外部（GM 邮件等）把上限抬过的部分并入基线，保证只增不减
  if (Number(r.max) > (Number(r.baseMax) || 0) + (Number(r.added) || 0)) r.baseMax = Number(r.max) - (Number(r.added) || 0);
  const max = Math.max(1, (Number(r.baseMax) || 0) + add);
  r.added = add;
  const policy = require('./policy-effects').mainReserveRate(c);
  const rate = Math.max(1, Math.round(582 * gb.reserveRateMul(c, wid) * Math.max(0, 1 + policy.ratio) + policy.flatPerHour));
  // 先按旧速率把这段时间结算掉，再切到新速率/新上限（建筑升级后立即生效，不回溯）
  const elapsed = Math.max(0, now - Math.max(Number(r.time) || now, Number(r.freezeUntil) || 0));
  const oldRate = Number(r.rate) || rate;
  const gain = Math.floor((elapsed * oldRate + (r.remainder || 0)) / 3600);
  r.remainder = (elapsed * oldRate + (r.remainder || 0)) % 3600;
  r.max = max; r.rate = rate;
  r.count = r.count >= r.max ? r.count : Math.min(r.max, r.count + gain); r.time = now;
  if (r.count >= r.max) r.remainder = 0;
  if (Number(r.freezeUntil) && now >= Number(r.freezeUntil)) delete r.freezeUntil;
  return r;
}
function settle(c, hpMax) {
  const changed = [], now = nowSeconds();
  for (const h of c.heroes || []) {
    // Healthy heroes without a queue require no settlement or city lookup.
    if (!h.recruitment && !(Number(h.wounded) > 0) && !(Number(h.hurtEndTime) > 0)) continue;
    let dirty = false;
    const max = hpMax(h, c);
    // 仅重伤冷却结束后恢复最低兵力，存活的低兵力武将不自动补兵。
    const hurtUntil = Number(h.hurtEndTime) || 0;
    if ((Number(h.hp) || 0) <= 0 && hurtUntil > 0 && hurtUntil <= now) {
      h.hp = Math.min(max, Math.max(100, Number(h.wounded) || 0));
      h.wounded = 0;
      h.hurtEndTime = 0;
      dirty = true;
    }
    let q = h.recruitment;
    if (q) {
      q.count=Math.max(0,Math.trunc(Number(q.count)||0));
      q.applied=Math.max(0,Math.min(q.count,Math.trunc(Number(q.applied)||0)));
      const queueDuration=Math.max(1,Number(q.end)-Number(q.begin));
      const trained=Math.min(q.count,Math.floor(q.count*Math.max(0,now-Number(q.begin))/queueDuration));
      const added=Math.min(Math.max(0,max-(Number(h.hp)||0)),Math.max(0,trained-q.applied));
      if(added>0){h.hp+=added;q.applied+=added;dirty=true;}
      const pending=q.count-q.applied,room=Math.max(0,max-h.hp);
      if(pending>room){
        const count=pending-room,refund={};
        for(const key of RESOURCES){
          const amount=Math.floor(count*(Number(q.unit&&q.unit[key])||0)+1e-8);refund[key]=amount;
          if(c.res)c.res[key]=Math.min(Number(c.res[key+'Max'])||Infinity,(Number(c.res[key])||0)+amount);
        }
        c.recruitmentRepairHistory=(c.recruitmentRepairHistory||[]).concat([{heroId:h.id,time:now,cancelled:count,refund}]).slice(-100);
        if(room>0){
          const seconds=Math.max(1,Math.ceil(duration(h,room,c)));
          h.recruitment={...q,count:room,applied:0,begin:now,end:now+seconds};
        }else delete h.recruitment;
        dirty=true;
      }else if(pending<=0 || now>=q.end){delete h.recruitment;dirty=true;}
      else {
        // 队列剩余时间修正：正常进度下 end 与「剩余兵量 × 单兵时长」应基本一致。
        // 旧存档/停机/修复后会出现「只剩 349 兵却还要 2 小时」的异常倒计时，
        // 这里按剩余 pending 重算一次，不改已征到的兵力。
        const remainingSeconds=duration(h,pending,c);
        if(Number(q.end)-now>remainingSeconds+Math.max(120,Math.ceil(remainingSeconds*0.5))){
          h.recruitment={...q,count:pending,applied:0,begin:now,end:now+remainingSeconds};
          dirty=true;
        }
      }
    }
    if (dirty) changed.push(h);
  }
  return changed;
}
function duration(h, count, c) {
  const cfg = heroCfg[String(h.heroId)] || {};
  const t = timings[String(h.heroType || cfg.f6)] || timings['1'];
  const pair = t.countryFactors.find(x => Number(x[0]) === Number(cfg.f3));
  const base = Math.ceil(t.secondsPerSoldier * (pair ? pair[1] / 1000 : 1));
  // 募兵所(37)：每级 -7%（满 10 级 -70%）；点将台同阵营满 10 级再 ×0.8（乘法叠加）
  let mul = 1;
  if (c) {
    const gb = require('./city-buildings');
    mul = gb.recruitTimeMul(c, gb.armyCityWid(c, { armyId: h.armyId }), Number(cfg.f3) || gb.heroCamp(h));
  }
  if (c) mul *= require('./policy').recruitModifiers(c, h).time *
    require('./qunxiong-zhulu').recruitTime(c);
  return Math.max(1, Math.ceil(count * base * mul));
}
function recruit(c, list, options, ctx) {
  const changed = settle(c, ctx.hpMax), touched = [], reasons = [], detail = [];
  let total = 0;
  const reserveMode = options.type === 1;
  const seen = new Set();
  const gb = require('./city-buildings'), active = new Map();
  const armyOf = h => (c.armies || []).find(x => ['base','middle','front'].some(k => Number(x[k]) === Number(h.id)))
    || (Number(h.armyId) ? (c.armies || []).find(x => Number(x.armyId) === Number(h.armyId)) : null);
  const wildAt = army => army && [0,2].includes(Number(army.state)||0)
    ? ctx.wildFortAt?.(c,Number(army.resideWid||c.cityWid)) : null;
  const cityOf = army => Number(wildAt(army)?.wid) || gb.armyCityWid(c, army);
  for (const h of c.heroes || []) {
    if (!h.recruitment) continue;
    const a = armyOf(h);
    if (a) {
      const wid = cityOf(a);
      if (!active.has(wid)) active.set(wid, new Set());
      active.get(wid).add(Number(a.armyId));
    }
  }
  let reserveTroops=0, bonusStock=null;
  for (const [uid, amount] of list || []) {
    const h = (c.heroes || []).find(x => Number(x.id) === Number(uid));
    if (!h) { reasons.push([uid, 'not_found']); continue; }
    if (seen.has(Number(uid))) continue; seen.add(Number(uid)); touched.push(h);
    if (h.recruitment && !reserveMode) { reasons.push([uid, 'busy']); continue; }
    const army = armyOf(h);
    const moving = army && (c.marches || []).some(m => Number(m.armyId) === Number(army.armyId));
    const wild = wildAt(army);
    const atHome = army && (require('./army-return-plan').city(c, Number(army.resideWid || c.cityWid)) || (wild && !reserveMode))
      && [0,2].includes(Number(army.state) || 0);
    const fieldReserve = reserveMode && army && ctx.canUseCityReserve(c, army);
    if (!army || moving || (!atHome && !fieldReserve)) {
      reasons.push([uid, reserveMode ? 'outside_supply' : 'not_in_city']); continue;
    }
    const room = Math.max(0, ctx.hpMax(h,c) - h.hp);
    let count = Math.min(Math.max(0, Math.trunc(Number(amount)||0)), room);
    if (!room) { reasons.push([uid,'full']); continue; }
    if (!count) { reasons.push([uid,'zero']); continue; }
    const city = cityOf(army), queues = active.get(city) || new Set();
    if (!reserveMode && !queues.has(Number(army.armyId)) && queues.size >= (wild ? 1 : gb.queues(c, city))) {
      reasons.push([uid,'queue_full']); continue;
    }
    // Production passes the per-hero price function used by the client cost string.
    // Object prices remain supported for isolated callers.
    const priced = typeof ctx.unit === 'function';
    const base = priced ? ctx.unit(h,c) : (ctx.unit || {});
    const costs = priced || reserveMode ? {} : require('./policy').recruitModifiers(c, h).costs;
    const unit = Object.fromEntries(RESOURCES.map(k => [k, Math.max(0, Number(base[k]) || 0) * (costs[k] ?? 1)]));
    if (wild && !reserveMode) unit.money += 2;
    const stock = reserveMode ? reserve(c, city) : null;
    if (reserveMode) count = Math.min(count, stock.count);
    else for (const k of RESOURCES) if (unit[k]>0) count = Math.min(count, Math.floor((Number(c.res[k])||0)/unit[k]));
    if (count <= 0) { reasons.push([uid,reserveMode?'no_reserve':'no_res']); continue; }
    if (reserveMode) {
      stock.count -= count; bonusStock ||= stock; h.hp += count;reserveTroops+=count;
      const q = h.recruitment;
      if (q) {
        // 普通征兵已预付资源：预备兵替代尚未征完的兵，不能再次扣资源或重复产兵。
        const pending = q.count - q.applied;
        const remaining = Math.max(0, pending - count);
        if (!remaining) delete h.recruitment;
        else {
          const now = nowSeconds();
          const seconds = Math.max(1, Math.ceil((q.end - now) * remaining / pending));
          h.recruitment = { ...q, count: remaining, applied: 0, begin: now, end: now + seconds };
        }
      }
    }
    else {
      const paidUnit = {};
      for (const k of RESOURCES) {
        const paid = Math.ceil(count * unit[k] - 1e-8);
        if (paid > 0) c.res[k] = (Number(c.res[k]) || 0) - paid;
        paidUnit[k] = paid / count;
      }
      const begin=nowSeconds();
      h.recruitment={count, applied:0, begin, end:begin+duration(h,count,c), unit:paidUnit};
      queues.add(Number(army.armyId)); active.set(city, queues);
    }
    h.hpMax=ctx.hpMax(h,c);total+=count;detail.push(`${uid}:${count}`);reasons.push([uid,'ok']);changed.push(h);
  }
  if(reserveTroops>0){
    c.taskCounters=c.taskCounters||{};c.taskCounters.reserveRecruitUses=(Number(c.taskCounters.reserveRecruitUses)||0)+1;c.taskCounters.reserveRecruitSoldiers=(Number(c.taskCounters.reserveRecruitSoldiers)||0)+reserveTroops;
    const bonus=require('./policy-effects').reserveRecruitBonus(c);
    const stock=bonusStock || reserve(c);
    stock.count=Math.min(stock.max,stock.count+bonus.reserve);
    const day=Math.floor((nowSeconds()+28800)/86400);
    if(bonus.energy>0 && c.lastReserveEnergyDay!==day) {
      const energy=require('./hero-energy');
      const armies=new Set(changed.map(h=>Number(h.armyId)).filter(Boolean));
      for(const h of c.heroes||[]) if(armies.has(Number(h.armyId))) {
        const snap=energy.snapshot(h,c); h.energy=Math.min(snap.cap,snap.value+bonus.energy); h.energyTime=snap.time;
        if(!changed.includes(h))changed.push(h);
      }
      c.lastReserveEnergyDay=day;
    }
  }
  return {ok:true,char:c,total,changed,touched,reasons,detail};
}
function cancel(c, ids, ctx) {
  const changed=settle(c,ctx.hpMax), refund=[],touched=[];
  for(const uid of ids){const h=(c.heroes||[]).find(x=>Number(x.id)===Number(uid)),q=h&&h.recruitment;
    if(h)touched.push(h);
    if(!q){refund.push(0);continue;}
    const remaining=q.count-q.applied;
    for(const k of RESOURCES) {
      const amount=Math.floor(remaining*(Number(q.unit?.[k])||0)+1e-8);
      if(amount>0)c.res[k]=Math.min(Number(c.res[k+'Max'])||Infinity,(Number(c.res[k])||0)+amount);
    }
    delete h.recruitment;changed.push(h);refund.push(remaining);
  }
  return {ok:true,char:c,changed,touched,total:0,reasons:[],detail:[],refund};
}
module.exports={reserve,settle,duration,recruit,cancel};
