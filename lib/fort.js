'use strict';

const cfg = require('../data/fort_native.json');
const levels = require('../data/fort_levels.json').levels;
const configCenter = require('./config-center');
const world = () => require('./world');
const servers = () => require('./servers');
const now = () => Math.floor(Date.now() / 1000);
const resources = {1:'wood', 2:'stone', 3:'iron', 4:'food'};
const BUILD_ID = 11;
// 采垦场配置与资源地类型一一对应。
const CAMPS = {202:1,203:2,204:3,205:4};
function camp(f) { return CAMPS[Number(f && f.configId)] || 0; }
function buildIdOf(f) { return camp(f) ? Number(f.configId) : BUILD_ID; }

function building(c, wid) {
  return (c.builds || []).find(b => Number(b.cityWid) === Number(wid) && Number(b.buildId) === buildIdOf(get(c,wid))) || null;
}
function ensureBuilding(c, f) {
  if (Number(f.endTime) > 0 || building(c, f.wid)) return false;
  const builds = c.builds ||= [];
  const id = Math.max(0, ...builds.map(b => Number(b.id) || 0)) + 1;
  builds.push({id, buildId:buildIdOf(f), cityWid:Number(f.wid), cityType:camp(f) ? 76 : cfg.fort.cityType, level:1, state:0});
  return true;
}
/** 开工即写 Tb_user_build 施工行（state=1, previousLevel=0），与城内建筑/分城同一套口径，
 *  客户端靠这一行进入「建造中」并计时；完工时转 state=0 才会换成正式模型。 */
function startBuilding(c, f) {
  const builds = c.builds ||= [];
  const id = Math.max(0, ...builds.map(b => Number(b.id) || 0)) + 1;
  const row = {id, buildId:buildIdOf(f), cityWid:Number(f.wid), cityType:camp(f) ? 76 : cfg.fort.cityType,
    level:1, previousLevel:0, state:1, endTime:Number(f.endTime) || 0};
  builds.push(row);
  return row;
}
/** 施工行 → 完工行。老存档（完工时才有行）仍走 ensureBuilding 补齐。 */
function completeBuilding(c, f) {
  const b = building(c, f.wid);
  if (!b) return ensureBuilding(c, f);
  b.state = 0;
  b.endTime = 0;
  delete b.previousLevel;
  return true;
}
function ensureBuildings(c) {
  let changed = false;
  for (const f of c.forts || []) if (ensureBuilding(c, f)) changed = true;
  if (changed) world().saveCharsSoon(1000);
}
// 原服抓包：完工采垦场 world_city.facade 按 param 用单字符，202→˗ 203→˘ 204→˙ 205→˚；
// 完工要塞 facade="w"。施工中为空串，客户端据此画建造脚手架。
const CAMP_FACADE = {202:'˗', 203:'˘', 204:'˙', 205:'˚'};
function worldFacade(f) {
  if (Number(f.endTime) > 0) return '';
  return camp(f) ? (CAMP_FACADE[Number(f.configId)] || '') : 'w';
}
// facade3d（Tb_world_city.facade3d / 5028 第13列）：要塞="11,等级"，采垦场原服固定空串。
function facade(c, f) {
  if (camp(f) || Number(f.endTime) > 0) return '';
  const b = building(c, f.wid);
  const level = b ? (Number(b.state) ? Number(b.previousLevel) : Number(b.level)) : 1;
  return level > 0 ? `11,${level}` : '';
}
function nationBonus(c, f) {
  return require('./nation-strategies').fortification(c, Number(f.wid)) ? 200 : 0;
}
function levelStats(c, f) {
  if (camp(f)) return {durability:150 + nationBonus(c, f), capacity:0}; // 原服采垦场 150/150（100基础+50加成）
  const b = building(c, f.wid);
  const level = b ? (Number(b.state) ? Number(b.previousLevel) : Number(b.level)) : 1;
  const s = levels[String(level)] || levels['1'];
  // 原服要塞耐久 = 100基础 + 等级加成（Lv1 200 / Lv2 250 / Lv3 325 / Lv4 400）
  const effects=require('./policy-effects');
  return {...s, capacity:Number(s.capacity)+effects.scoutCapacity(c,f), durability:effects.fortDurability(c,f,100 + Number(s.durability)) + nationBonus(c, f) + require('./qunxiong-zhulu').fortBonus(c)};
}
/** 当前耐久：老存档没有 durability 字段时按满耐久处理；0 是合法值。 */
function durability(c, f) {
  const max = Math.max(1, Number(levelStats(c, f).durability) || 1);
  if (f && f.durability !== undefined && f.durability !== null && Number.isFinite(Number(f.durability))) {
    const oldNation = Number(f.nationDurabilityBonus) || 0;
    const oldFaction = Number(f.qunxiongDurabilityBonus) || 0;
    const faction = camp(f) ? 0 : require('./qunxiong-zhulu').fortBonus(c);
    return Math.max(0, Math.min(max, Math.floor(Number(f.durability) - oldNation - oldFaction + nationBonus(c, f) + faction)));
  }
  return max;
}
/** 攻打玩家要塞：扣耐久。只有战斗胜利才调用；返回 destroyed 时由 world 负责拆建筑/释放地块。 */
function damage(c, f, amount) {
  const max = Math.max(1, Number(levelStats(c, f).durability) || 1);
  const cur = durability(c, f);
  const dmg = Math.min(cur, Math.max(0, Math.floor(Number(amount) || 0)));
  f.durability = Math.max(0, cur - dmg);
  f.nationDurabilityBonus = nationBonus(c, f);
  f.qunxiongDurabilityBonus = camp(f) ? 0 : require('./qunxiong-zhulu').fortBonus(c);
  f.durabilityTime = now();
  return { damage: dmg, durability: f.durability, max, destroyed: f.durability <= 0 };
}
/** 耐久归零：移除要塞/采垦场与对应建筑，并释放原地块（回到无主状态）。 */
function destroy(c, f) {
  const w = world();
  const shared = require('./shared-fort');
  const changes = shared.evict(c,f);
  if (changes.length) shared.notify({changes});
  const removedBuilds = (c.builds || []).filter(b => Number(b.cityWid) === Number(f.wid));
  w.tickRes(c, { persist: false });
  c.forts = (c.forts || []).filter(x => x !== f);
  c.builds = (c.builds || []).filter(b => Number(b.cityWid) !== Number(f.wid));
  const lands = w.lands(c.serverId);
  const land = lands[String(f.wid)];
  if (land && Number(land.owner) === Number(c.userid)) {
    // 保留地块等级/类型，只清归属；直接 delete 会让客户端把原地块刷成 Lv.1 空地。
    land.owner = 0;
    land.time = 0;
    land.protectEndTime = 0;
    delete land.abandonBeginTime;
    delete land.abandonEndTime;
    delete land.abandonTaskCounted;
  }
  w.tickRes(c, { persist: false });
  w.saveLands();
  return { ok: true, char: c, fort: f, removedBuilds, wid: Number(f.wid) };
}
function occupiedSlots(c, f, armyId) {
  const occupied = new Set((c.armies || []).filter(a => Number(a.armyId) !== Number(armyId)
    && Number(a.lastResideWid) === Number(f.wid)).map(a => Number(a.armyId)));
  for (const m of c.marches || []) if (m.transfer && Number(m.targetWid) === Number(f.wid)
    && Number(m.armyId) !== Number(armyId)) occupied.add(Number(m.armyId));
  return occupied.size;
}
function available(c, f, armyId) {
  if (!f || camp(f) || Number(f.endTime) > 0) return false;
  return require('./shared-fort').canEnter(c, c, f, armyId);
}
function remainingSlots(c, f) {
  return require('./shared-fort').capacity(c, f).remaining;
}
function related(c) {
  return require('./shared-fort').related(c);
}

function buildSeconds() {
  try {
    const n = configCenter.read('fort_config')?.buildSeconds;
    if (Number.isSafeInteger(n) && n >= 1 && n <= 604800) return n;
  } catch (_) {}
  return 10;
}

function buildPointTotal(c) {
  const openTime = Number(servers().get(c.serverId)?.openTime) || 1795688262;
  const version = openTime >= 1621389600 ? '1' : '0';
  const renownCur = require('./renown').current(c);
  let total = 0;
  for (const [threshold, value] of cfg.points[version]) {
    if (threshold > renownCur) break;
    total = value;
  }
  return total;
}

function get(c, wid) {
  return (c.forts || []).find(f => Number(f.wid) === Number(wid)) || null;
}
function at(wid, sid) {
  for (const c of world().listCharacters(sid)) {
    const f = get(c, wid);
    if (f) return {char:c, fort:f};
  }
  return null;
}
function used(c) {
  return (c.forts || []).reduce((sum, f) => sum + (Math.max(1,(Number(f.buildPoint) || cfg.fort.buildPoint) - (camp(f) ? require('./qunxiong-zhulu').campDiscount(c) : 0))), 0) +
    (c.subcities || []).reduce((sum, s) => sum + (s.garrisonConfigId ? 200 : 0), 0);
}
function cost() {
  return Object.fromEntries(Object.entries(cfg.fort.cost).map(([id, n]) => [resources[id], n]));
}
function row(c, f) {
  const max = levelStats(c, f).durability, cur = durability(c, f);
  return world().worldCityRow({
    cityWid:f.wid, cityType:camp(f) ? 76 : cfg.fort.cityType, cityParam:camp(f) ? Number(f.configId) : cfg.fort.id,
    userid:c.userid, unionId:c.unionId||0, name:f.name, facade:worldFacade(f), facade3d:facade(c, f),
    fortShare:require('./shared-fort').count(f) > 0 ? 1 : 0,
    durability:cur, durabilityMax:max, durabilityTime:Number(f.durabilityTime) || f.beginTime,
    cityState:f.endTime ? 1 : 0, cityBeginTime:f.endTime ? f.beginTime : 0,
    cityEndTime:f.endTime || 0,
  });
}
function fortFacadeChunkInfo(c, f) {
  // 客户端 chunk 消息 WORLD_CITY_FACADE_NEW(=1)：{book_type: [heroid, end_time]}
  try {
    if (!c || camp(f) || Number(f.endTime) > 0) return {};
    const ap = require('./appearance-skin');
    const active = ap.activeFortFacade ? ap.activeFortFacade(c) : null;
    if (!active) return {};
    return {[String(active.bookType || 0)]: [Number(active.itemId) || 0, Number(active.endTime) || 0]};
  } catch (_e) { return {}; }
}
function scene(c, f) {
  const t = f.beginTime || now();
  const max = levelStats(c, f).durability, cur = durability(c, f);
  // 与客户端 receiveNewChunkDataParam 的 WORLD_CITY 字段位置一致。
  const cityType=camp(f) ? 76 : cfg.fort.cityType, param=camp(f) ? Number(f.configId) : cfg.fort.id;
  const shared=require('./shared-fort');
  const stats=shared.count(f) ? shared.capacity(c,f) : null;
  return {0:[cityType, param, Number(c.userid), Number(c.unionId)||0, 0, worldFacade(f), f.name || '要塞',
    0, f.endTime ? 1 : 0, 0, f.endTime ? t : 0, f.endTime || 0, 0, facade(c, f),
    0, 0, 0, 0, 0, -1, 0],
    1: fortFacadeChunkInfo(c, f),
    2:stats ? [stats.slots>0?1:0,stats.max,stats.remaining,stats.slots,stats.shareRemaining,''] : [0,0,0,0,0,''],
    21:[cityType,cur,max,Number(f.durabilityTime)||t]};
}
/** Tb_user_fortify（原服 13 列）：只用于施工中的要塞/采垦场（倒计时展示）。
 *  原服抓包：完工建筑该表无行（玩家 8 要塞 11 采垦场全是空表）——完工行反而会搞挂客户端面板。 */
const FORTIFY_COLS = ('city_wid,build_id,name,userid,state,begin_time,end_time,' +
  'durability_cur,durability_time,next_release_time,last_release_time,attack_wid,army_id').split(',');
function fortifyRow(c, f) {
  const row = new Array(FORTIFY_COLS.length).fill(0);
  const set = (name, v) => { const i = FORTIFY_COLS.indexOf(name); if (i >= 0) row[i] = v; };
  set('city_wid', Number(f.wid));
  set('build_id', buildIdOf(f));
  set('name', String(f.name || ''));
  set('userid', Number(c.userid));
  set('state', Number(f.endTime) > 0 ? 1 : 0);
  set('begin_time', Number(f.beginTime) || 0);
  set('end_time', Number(f.endTime) || 0);
  set('durability_cur', durability(c, f));
  set('durability_time', Number(f.durabilityTime) || Number(f.beginTime) || 0);
  return row;
}

function build(uid, sid, wid, configId, name, shareState) {
  const w = world(), c = w.getCharacter(uid, sid), pos = Number(wid);
  if (!c) return {ok:false, error:'character_not_found'};
  const resource=CAMPS[Number(configId)] || 0;
  if (Number(configId) !== cfg.fort.id && !resource) return {ok:false, error:'unknown_fort'};
  const land = w.getLand(pos,sid);
  if (!land || Number(land.owner) !== Number(uid) ||
      (land.serverId && Number(land.serverId) !== Number(sid)) || land.abandonEndTime ||
      w.npcCityAt(pos) || w.landInfo(pos).terrain === '水域' || at(pos,sid))
    return {ok:false, error:'invalid_land'};
  if (resource) {
    if (!require('./policy').systemPolicies(c)[201135]) return {ok:false,error:'policy_required'};
    if (Number(land.level)<3 || w.landConfigId(pos,land.level)%10!==resource)
      return {ok:false,error:'camp_land'};
    const sites=[{wid:Number(c.cityWid),range:5},...(c.subcities||[]).map(s=>({wid:Number(s.wid),range:4}))];
    if (!sites.some(s=>Math.abs(Math.floor(pos/10000)-Math.floor(s.wid/10000))+
        Math.abs(pos%10000-s.wid%10000)<=s.range)) return {ok:false,error:'camp_supply'};
  }
  const point=resource ? Math.max(1,10-require('./qunxiong-zhulu').campDiscount(c)) : cfg.fort.buildPoint;
  if (used(c) + point > buildPointTotal(c))
    return {ok:false, error:'build_point'};
  const title = String(name || (resource ? '采垦场' : '要塞')).trim();
  if (!title || [...title].length > 12) return {ok:false, error:'invalid_name'};
  w.tickRes(c);
  const res = w.ensureRes(c), basePrice = resource ? {wood:1500,stone:2200,iron:1500,food:1500} : cost();
  const modifiers = require('./policy-effects').buildModifiers(c,{wid:pos,targetWid:pos,external:true,upgrade:false});
  const price = Object.fromEntries(Object.entries(basePrice).map(([k,v])=>[k,Math.max(0,Math.ceil(v*(modifiers.costs[k]??1)))]));
  if (Object.entries(price).some(([k,n]) => Number(res[k] || 0) < n))
    return {ok:false, error:'resources'};
  if (Number(shareState) === 1 && !resource && !require('./shared-fort').eligible(c))
    return {ok:false,error:'share_policy'};
  for (const [k,n] of Object.entries(price)) res[k] -= n;
  const start = now();
  const rawSeconds = resource ? 20 : buildSeconds();
  const baseTime = require('./nation-protection').buildSecondsFor(c, pos, Math.max(1,Math.ceil(rawSeconds*modifiers.time)));
  const buildTime = resource ? baseTime : Math.max(1, require('./nation-strategies').constructionSeconds(c, baseTime) -
    require('./union-military-strategy').effect(c, pos, 'fortBuild'));
  const finalTime = resource ? buildTime : require('./nation-protection').factionBuildSeconds(c,pos,buildTime);
  const f = {wid:pos, type:resource ? '采垦场' : '要塞', configId:Number(configId), name:title,
    buildPoint:resource ? 10 : point, beginTime:start, endTime:start + finalTime, paidCost:price};
  if (Number(shareState) === 1 && !resource) {
    f.shareCount = 1;
  }
  (c.forts ||= []).push(f);
  startBuilding(c, f);
  w.saveChars(c);
  return {ok:true, char:c, fort:f};
}
function remove(uid, sid, wid, cancel) {
  const w=world(), c=w.getCharacter(uid,sid), f=c && get(c,wid);
  if (!f) return {ok:false,error:'fort_not_found'};
  if (cancel !== !!f.endTime) return {ok:false,error:'invalid_state'};
  if (require('./shared-fort').occupants(c,f).some(x=>x.guest)) return {ok:false,error:'army_present'};
  if ((c.armies || []).some(a => Number(a.resideWid) === Number(wid) ||
      Number(a.targetWid) === Number(wid) || Number(a.lastResideWid) === Number(wid))) return {ok:false,error:'army_present'};
  w.tickRes(c,{persist:false}); // 结算到拆除/取消时刻（旧 rate）
  if (cancel) {
    const res=w.ensureRes(c);
    for (const [k,n] of Object.entries(f.paidCost || {}))
      res[k] = Math.min(Number(res[k+'Max']) || Infinity, (Number(res[k]) || 0) + n);
  }
  const removedBuilds = (c.builds || []).filter(b => Number(b.cityWid) === Number(wid));
  c.forts=c.forts.filter(x=>x!==f);
  w.tickRes(c,{persist:false}); // 新 rate：要塞拆除后地块恢复产量 / 取消建造恢复 / 采垦场加成移除
  c.builds = (c.builds || []).filter(b => Number(b.cityWid) !== Number(wid));
  w.saveChars(c);
  return {ok:true,char:c,fort:f,removedBuilds};
}
function settle(time = now()) {
  const done=[];
  for (const c of world().listCharacters()) {
    for (const f of c.forts || []) {
      if (Number(f.endTime) > 0 && Number(f.endTime) <= time) {
        world().tickRes(c,{persist:false}); // 结算到完工时刻（旧 rate）
        f.endTime=0;
        delete f.paidCost;
        completeBuilding(c, f);
        f.durability=levelStats(c, f).durability;
        f.durabilityTime=now();
        world().tickRes(c,{persist:false}); // 完工后新 rate：采垦场 +1200 / 要塞地块产量移除
        done.push({char:c,fort:f});
      }
    }
  }
  if (done.length) world().saveCharsSoon(1000);
  return done;
}
module.exports = {buildPointTotal, used, get, at, row, scene, build, remove, settle, building, ensureBuildings, facade, levelStats, durability, damage, destroy, available, remainingSlots, related, camp, fortifyRow};
