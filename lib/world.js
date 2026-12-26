'use strict';
/**
 * 角色存档（按 账号 + 大区 隔离）
 *
 *   data/world.json      —— 模板：新角色默认名字、主城坐标、初始建筑
 *   data/characters.json —— 角色存档，key = `${userid}:${serverId}`
 *
 * 规则：
 *   - 账号第一次进某个大区 → 没有存档 → 返回空号（建号时间 0），客户端走建角
 *   - 进过的大区 → 有存档 → 返回该角色的主城/建筑/建号时间
 *
 * 坐标：wid = x * 10000 + y（3870472 → x=387, y=472）
 */

const fs = require('fs');
const landScope = require('./land-scope');
const path = require('path');
const battle = require('./battle');
const gameConfig = require('./game-config');
const mapLayers = require('./map-layers');
const moraleRules = require('./morale');

/** 武将重伤冷却（秒）。官方默认 10 分钟，私服按需调短，改这一个数即可。
 *  2026-12-19 按要求 600 → 10。 */
const HURT_SECONDS = 10;

/* ---------------- 地图模板（data/map/template + instance） ---------------- */
const MAP_DIR = path.join(__dirname, '..', 'data', 'map');
const MAP_TPL = path.join(MAP_DIR, 'template');
const MAP_INS = path.join(MAP_DIR, 'instance');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { return fallback; }
}

let _bornCache = null;
/** 出生点模板：{"5001": {point_id, wid, center}} */
function mapBorn() {
  if (_bornCache) return _bornCache;
  const obj = readJson(path.join(MAP_TPL, 'born_point.json'), {});
  _bornCache = Object.values(obj);
  return _bornCache;
}

let _cityCache = null;
/** 城池模板：{"120231": {wid, pos:[x,y], city_type, name, durability_max, ...}} */
function mapCities() {
  if (_cityCache) return _cityCache;
  const obj = readJson(path.join(MAP_TPL, 'city.json'), {});
  _cityCache = Object.values(obj);
  return _cityCache;
}

function npcCityAt(wid,serverId){return require('./taishi-camp').at(wid,serverId) ||
  require('./qunxiong-map').at(wid,serverId||landScope.current()) ||
  require('./season-map-rules').cityFor(require('./npc-map').resolve(wid,mapCities()),serverId);}

let _cityStateCache = null;
/** 本赛季城池状态：{"120231": {owner, union_id, force_type, durability_cur}} */
function mapCityState(serverId=1) {
  if (!_cityStateCache) _cityStateCache = readJson(path.join(MAP_INS, 'season_city_state.json'), {});
  const merged=Number(serverId)===landScope.primary()?{..._cityStateCache}:{};
  for(const st of require('./npc-siege').touched(serverId)){const city=npcCityAt(st.wid,serverId);if(!city)continue;const live=npcCityState(city,serverId);merged[st.wid]={wid:st.wid,owner:live.ownerUid,union_id:live.unionId,durability_cur:Math.floor(live.durability)};}
  return merged;

}

let _regionCache = null;
function mapRegions() {
  if (_regionCache) return _regionCache;
  _regionCache = Object.values(readJson(path.join(MAP_TPL, 'region.json'), {}));
  return _regionCache;
}

let _junxianCache = null;
function mapJunxian() {
  if (_junxianCache) return _junxianCache;
  _junxianCache = Object.values(readJson(path.join(MAP_TPL, 'junxian.json'), {}));
  return _junxianCache;
}

/** 赛季实例层：出生点归属（同盟信息） */
function seasonBornPoint() {
  return readJson(path.join(MAP_INS, 'season_born_point.json'), {});
}

let _junxianById = null;
/** 按客户端地图图层查询郡，矩形边界可能相互重叠。 */
function junxianAt(x, y) {
  if (mapLayers.hasLayers()) {
    if (x < 1 || x > 1000 || y < 1 || y > 1000) return null;
    const raw = mapLayers.junxianId(x, y);
    const id = (raw & 15) * 100 + ((raw >> 4) & 15);
    if (!_junxianById) _junxianById = new Map(mapJunxian().map(j => [Number(j.junxian_id), j]));
    return _junxianById.get(id) || null;
  }
  for (const j of mapJunxian()) {
    const r = j.rect || j;
    const [x1, y1, x2, y2] = Array.isArray(r) ? r : [r.left_up?.[0], r.left_up?.[1], r.right_down?.[0], r.right_down?.[1]];
    if (x >= x1 && x <= x2 && y >= y1 && y <= y2) return j;
  }
  return null;
}

/* 武将真实战法（从抓包 Tb_hero.skill 提取，94 个武将） */
let heroSkillsCache = null;
function heroSkills() {
  if (heroSkillsCache) return heroSkillsCache;
  try {
    heroSkillsCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hero_skills.json'), 'utf8'));
  } catch (e) {
    heroSkillsCache = {};
  }
  return heroSkillsCache;
}

/** 武将配置主战法 ID：自定义武将/配置表 raw[18]/抓包快照依次兜底。 */
function heroMainSkill(heroId) {
  const collection = require('./hero-exchanges').byHeroId(heroId);
  if (collection) return collection.skillId;
  const custom = require('./custom-heroes');
  if (custom.isCustom(heroId)) return Number(custom.skillId) || 0;
  const cfg = heroCfgMap()[String(Number(heroId))] || {};
  const mainSkill = Number(Array.isArray(cfg.raw) ? cfg.raw[18] : 0) || 0;
  if (mainSkill > 0) return mainSkill;
  const known = heroSkills()[String(heroId)] || [];
  const fallback = known.find((x) => Number(x && x[0]) > 0);
  return fallback ? Number(fallback[0]) : 0;
}

/** 新卡只带武将配置表中的主战法 Lv.1；hero_skills.json 是成长后的抓包快照，不能直接当抽卡模板。 */
function heroInitialSkills(heroId) {
  const mainSkill = heroMainSkill(heroId);
  return mainSkill > 0 ? [{ id: mainSkill, level: 1 }] : [];
}

/** 抓包快照误入旧存档时，只修复与整条快照完全一致的未养成卡。 */
function normalizeSeededHeroSkills(hero) {
  if (!hero || Number(hero.level) !== 1 || (Number(hero.exp) || 0) !== 0
      || (Number(hero.advanceNum) || 0) !== 0 || Number(hero.awakeState) > 0) return false;
  const seeded = heroSkills()[String(hero.heroId)] || [];
  if (!seeded.length || !seeded.some((x) => Number(x && x[1]) > 1) && seeded.length < 2) return false;
  const current = Array.isArray(hero.skills) ? hero.skills : [];
  if (current.length !== seeded.length) return false;
  for (let i = 0; i < seeded.length; i++) {
    if (Number(current[i] && current[i].id) !== Number(seeded[i][0])
        || Number(current[i] && current[i].level) !== Number(seeded[i][1])) return false;
  }
  hero.skills = heroInitialSkills(hero.heroId);
  hero.awakeState = 0;
  return true;
}

/**
 * 武将静态属性参考表（从原服 99991 的 155 行 Tb_hero 里提取，99 个武将）
 * 关键点：hero_type 在原服 155 行里**没有一行是 0**（取值 1/2/3 为主，少数 21/43/23 等转兵种），
 * 客户端武将页按 hero_type 查兵种配置渲染卡片，给 0 会查不到配置。
 */
let heroRefCache = null;
function heroRef() {
  if (heroRefCache) return heroRefCache;
  try {
    heroRefCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hero_ref.json'), 'utf8'));
  } catch (e) {
    heroRefCache = {};
  }
  return heroRefCache;
}

const TPL_FILE = path.join(__dirname, '..', 'data', 'world.json');
const CHAR_FILE = path.join(__dirname, '..', 'data', 'characters.json');
const DATA_DIR = path.join(__dirname, '..', 'data');
const BUILD_CFG_FILE = path.join(DATA_DIR, 'build_cfg.json');
// data/march_rules.json（行军加速/虎符秒回等参数）按 mtime 缓存：以前每个出征请求同步读盘 1~2 次，
// 改文件后 mtime 变化会自动重新加载，不需要重启服务。
let _marchRulesCfg = null, _marchRulesCfgMtime = -1, _marchRulesCheckedAt = 0;
function marchRulesCfg() {
  const file = path.join(DATA_DIR, 'march_rules.json');
  const now = Date.now();
  if (_marchRulesCfg && now - _marchRulesCheckedAt < 1000) return _marchRulesCfg;
  _marchRulesCheckedAt = now;
  try {
    const mt = Math.trunc(fs.statSync(file).mtimeMs);
    if (!_marchRulesCfg || mt !== _marchRulesCfgMtime) {
      _marchRulesCfg = readJson(file, {}) || {};
      _marchRulesCfgMtime = mt;
    }
  } catch (_) { return _marchRulesCfg || {}; }
  return _marchRulesCfg;
}

/**
 * Legacy main-city building snapshot. It is only a fallback for old saves and
 * scene data; real max levels come from data/build_cfg.json, generated from
 * the client's tb_cfg_build table.
 */
const CITY_BUILD_LIST =
  '10,8,40,5,13,10,21,7,23,7,20,10,52,10,54,10,37,5,22,7,24,7,51,10,53,9,' +
  '42,5,31,1,30,19,36,4,32,1,33,1,34,1,35,1,44,3,64,4,65,4,43,1';

// 地图主城建筑槽位，供首次加载与增量刷新共用。
const DEFAULT_CITY_SCENE_LAYOUT = '1122050,100010;1122070,100003;1122090,100008;1122140,100009;1133050,50005;' +
      '1212010,10008;1221020,30005;1222040,50011;1222060,10002;1233080,50003;' +
      '1299010,0;1322010,100005;1322030,40005;1322110,90011;1322130,120005;' +
      '1333050,80004;1333070,40008;1333090,80002;1333150,20011;';

const TPL_DEFAULT = {
  defaultName: '主公',
  defaultCityWid: 3870472,
  defaultCityType: 1, // 1 = 主城
  defaultDurability: 1600,
  // 主城外观：facade 是贴图串，facade3d 是城内建筑布局（建筑ID,等级 成对）
  cityFacade: '!1Y+E0;,*,Y~Y~Y~Y~Y~Y~Y~Y~',
  // ★ 必须与 CITY_BUILD_LIST 一致：两个串描述的同一批建筑，等级不同会让客户端互相打架
  //   （旧值里 20,20 / 30,20 这些等级远超 cfg_build 上限）
  cityFacade3d: CITY_BUILD_LIST,
  cityBuildList: CITY_BUILD_LIST,
  defaultBuilds: [
    { buildId: 10, level: 1 },
    { buildId: 13, level: 1 },
    { buildId: 20, level: 1 },
    { buildId: 21, level: 1 },
  ],
};

let _buildCfgCache = null;
function buildCfg() {
  if (_buildCfgCache) return _buildCfgCache;
  _buildCfgCache = readJson(BUILD_CFG_FILE, { byCityType: {}, records: {} });
  return _buildCfgCache;
}

/**
 * 建筑等级上限表：{build_id: max_level}。
 * 使用客户端 tb_cfg_build 导出的真实 city_type 配置；旧 cityBuildList 只是
 * 原服某座城的等级快照，不能当作上限。
 */
let _buildCapsByType = {};
function cityBuildLevelCap(cityType) {
  const type = Number(cityType) || 1;
  if (_buildCapsByType[type]) return _buildCapsByType[type];
  const cfg = buildCfg();
  const byType = cfg.byCityType && cfg.byCityType[type];
  if (byType && Object.keys(byType).length) {
    _buildCapsByType[type] = Object.fromEntries(
      Object.entries(byType).map(([id, max]) => [Number(id), Number(max)])
    );
    return _buildCapsByType[type];
  }
  const raw = template().cityBuildList || CITY_BUILD_LIST;
  const cap = {};
  const parts = String(raw).split(',');
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const id = Number(parts[i]);
    const lv = Number(parts[i + 1]);
    if (Number.isInteger(id) && id > 0 && Number.isInteger(lv) && lv >= 0) cap[id] = lv;
  }
  _buildCapsByType[type] = cap;
  return cap;
}

/** 建筑未完成时不提前开放部队或前锋。 */
function completedCityBuildLevel(c, id) {
  const b = findBuildRow(c, id, c.cityWid);
  if (!b) return 0;
  if (Number(b.state)) return Math.max(0, Number(b.previousLevel) || 0);
  return Math.max(0, Number(b.level) || 0);
}
/** 部队统率以十分之一为单位。施工只使用上一个已完成等级。 */
function armyCommandLimit(c) {
  const level = id => {
    const b = ((c && c.builds) || []).find(x => Number(x.buildId) === id
      && (!Number(x.cityWid) || Number(x.cityWid) === Number(c.cityWid)));
    return !b ? 0 : Math.max(0, Number(Number(b.state) ? b.previousLevel : b.level) || 0);
  };
  const hall = Math.min(8, level(10));
  const altar = Math.min(3, level(44));
  if (!hall) return 0;
  // 2026-12-25 用户口径：S1 新区开局统率 8.0，1~7 级城主府都是 8.0，
  // 城主府升到 8 级才 +0.5 到 8.5；祭坛(44) 每级另 +0.5，总上限 10.0。
  return Math.min(100, 80 + (hall >= 8 ? 5 : 0) + altar * 5);
}
function heroCommandCost(h) {
  const cost = Number((heroCfgMap()[String(Number(h && h.heroId))] || {}).f5);
  return Number.isInteger(cost) && cost > 0 && cost <= 55 ? cost : null;
}
function armyCommandCheck(c, ids) {
  let total = 0;
  for (const id of ids.filter(Boolean)) {
    const h = (c.heroes || []).find(x => Number(x.id) === Number(id));
    const cost = h && heroCommandCost(h);
    if (cost == null) return 'hero_command_missing';
    total += cost;
  }
  return total > armyCommandLimit(c) ? 'army_command_exceeded' : null;
}
function cityProgress(c, cityWid) {
  const w = Number(cityWid) || Number(c && c.cityWid) || 0;
  const main = w === Number(c && c.cityWid);
  const gb = main ? null : require('./city-buildings');
  return {
    armyMax: Math.min(5, main ? completedCityBuildLevel(c, 40) : gb.level(c, w, 40)),
    frontMax: Math.min(5, main ? completedCityBuildLevel(c, 42) : gb.level(c, w, 42)),
    // 城主府 3 级起每级 +1 次扩建；封禅台(44)、社稷坛(43) 各额外 +1 次，最多 8 次
    extensionMax: require('./city-buildings').extensionMax(c),
  };
}
function ownCityWid(c, wid) {
  const id = Number(wid) || 0;
  if (!id) return false;
  if (id === Number(c.cityWid)) return true;
  if ((c.subcities || []).some(f => Number(f.wid || f.cityWid) === id)) return true;
  if ((c.forts || []).some(f => !Number(f.endTime) && Number(f.wid || f.cityWid) === id)) return true;
  return false;
}
function armyUnlockError(c, armyId, pos) {
  const base = Math.floor(Number(armyId) / 10);
  // 部队总览里可以操作分城/要塞的部队，不能一律拿主城 cityWid 去减。
  if (!ownCityWid(c, base)) return 'army_locked_by_drill_ground';
  const n = Number(armyId) - base * 10;
  const limits = cityProgress(c, base);
  if (!Number.isInteger(n) || n < 1 || n > limits.armyMax) return 'army_locked_by_drill_ground';
  if (pos !== undefined && ![1,2,3].includes(Number(pos))) return 'invalid_army_position';
  if (Number(pos) === 3 && n > limits.frontMax) return 'front_locked_by_vanguard_camp';
  return null;
}
/** 一次性修复旧版本留下的闲置非法阵容，不移除武将，不改建筑等级。 */
function repairLegacyArmyFormations(c, options = {}) {
  const changes=[];
  for(const a of c.armies||[]){
    if(![0,2].includes(Number(a.state)||0))continue;
    const before={base:a.base||0,middle:a.middle||0,front:a.front||0};
    const frontLocked=!!armyUnlockError(c,a.armyId,3);
    if(!a.base){const source=frontLocked&&a.front?'front':a.middle?'middle':a.front?'front':null;if(source){a.base=a[source];a[source]=0;}}
    if(frontLocked&&a.front){if(!a.middle){a.middle=a.front;a.front=0;}else{const h=(c.heroes||[]).find(h=>h.id===a.front);if(h){h.armyId=0;h.pos=0;}a.front=0;}}
    for(const [slot,num] of [['base',1],['middle',2],['front',3]]){const h=(c.heroes||[]).find(h=>Number(h.id)===Number(a[slot]));if(h){h.armyId=a.armyId;h.pos=num;}}
    const after={base:a.base||0,middle:a.middle||0,front:a.front||0};
    if(JSON.stringify(before)!==JSON.stringify(after))changes.push({armyId:a.armyId,before,after});
  }
  if(changes.length){
    c.formationRepairHistory=(c.formationRepairHistory||[]).concat([{time:Math.floor(Date.now()/1000),changes}]);
    if(options.deferSave) saveCharsSoon(100);
    else saveChars(c);
  }
  return changes;
}
function syncCityArmyUnlocks(c) {
  c.armies = c.armies || [];
  for (let n = 1; n <= cityProgress(c).armyMax; n++) {
    const id = Number(c.cityWid) * 10 + n;
    if (!c.armies.some(a => Number(a.armyId) === id)) c.armies.push({
      armyId: id, resideWid: c.cityWid, lastResideWid: c.cityWid,
      front: 0, middle: 0, base: 0, state: 0,
    });
  }
}
function extendCity(userid, serverId, cityWid, targetWid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c || Number(cityWid) !== Number(c.cityWid)) return { ok: false, error: 'not_own_main_city' };
  const wid = Number(targetWid);
  const dx = Math.abs(widX(wid) - widX(c.cityWid)), dy = Math.abs(widY(wid) - widY(c.cityWid));
  if (dx > 1 || dy > 1 || (!dx && !dy)) return { ok: false, error: 'invalid_extension_tile' };
  c.extendedWids = Array.isArray(c.extendedWids) ? c.extendedWids : [];
  if (c.extendedWids.includes(wid)) return { ok: true, char: c, repeated: true };
  if (c.extendedWids.length >= cityProgress(c).extensionMax) return { ok: false, error: 'extension_locked_by_city_hall' };
  c.extendedWids.push(wid);
  saveChars(c);
  return { ok: true, char: c };

  });
}

function buildLevelList(c) {
  const cityWid = Number(c && c.cityWid) || 0;
  return ((c && c.builds) || [])
    .filter((b) => (Number(b.cityWid) || cityWid) === cityWid
      && (Number(b.state) ? Number(b.previousLevel) : Number(b.level)) > 0)
    .map((b) => `${Number(b.buildId)},${Number(b.state) ? Number(b.previousLevel) : Number(b.level)}`)
    .join(',');
}

let tpl = null;
let chars = null;

/* ---------------- 模板 ---------------- */
function template() {
  if (tpl) return tpl;
  try {
    const saved = JSON.parse(fs.readFileSync(TPL_FILE, 'utf8'));
    // 老文件可能缺新字段，用默认值补齐
    tpl = Object.assign({}, TPL_DEFAULT, saved);
  } catch (e) {
    tpl = JSON.parse(JSON.stringify(TPL_DEFAULT));
  }
  // 兼容旧结构（players/cities/builds）→ 迁移成模板
  if (Array.isArray(tpl.players)) {
    const p = tpl.players[0] || {};
    const c = (tpl.cities || [])[0] || {};
    tpl = {
      defaultName: p.name || TPL_DEFAULT.defaultName,
      defaultCityWid: p.cityWid || c.wid || TPL_DEFAULT.defaultCityWid,
      defaultCityType: c.cityType || TPL_DEFAULT.defaultCityType,
      defaultDurability: c.durability || TPL_DEFAULT.defaultDurability,
      defaultBuilds: (tpl.builds || []).map((b) => ({ buildId: b.buildId, level: b.level || 1 })),
    };
    if (!tpl.defaultBuilds.length) {
      tpl.defaultBuilds = JSON.parse(JSON.stringify(TPL_DEFAULT.defaultBuilds));
    }
    saveTemplate();
  }
  return tpl;
}

function saveTemplate() {
  fs.writeFileSync(TPL_FILE, JSON.stringify(tpl, null, 2), 'utf8');
  return tpl;
}

/* ---------------- 角色存档 ---------------- */
function allChars() {
  if (chars) return chars;
  let parsed = null;
  try {
    parsed = JSON.parse(fs.readFileSync(CHAR_FILE, 'utf8'));
    chars = parsed;
  } catch (e) {
    // 2026-12-02 事故：saveChars 用 writeFileSync 直接覆盖，进程在写入中被
    // systemctl restart 杀掉会留下半截/空文件；下次启动解析失败 → chars={} →
    // 客户端一登录就建新号 → 再 saveChars 把整份存档永久覆盖（玩家的武将全没了）。
    // 修法：先回退 .prev（写入前的完整版本），没有再用 .bak。
    let recovered = null;
    let from = '';
    for (const p of [CHAR_FILE + '.prev', CHAR_FILE + '.bak']) {
      try {
        recovered = JSON.parse(fs.readFileSync(p, 'utf8'));
        from = path.basename(p);
        break;
      } catch (_) { /* 下一个 */ }
    }
    // 坏文件一定要留证据，方便事后人工比对
    try {
      if (fs.existsSync(CHAR_FILE)) {
        fs.copyFileSync(CHAR_FILE, CHAR_FILE + '.corrupt-' + Date.now());
      }
    } catch (_) { /* 忽略 */ }
    if (recovered && typeof recovered === 'object') {
      console.warn(`[WORLD] characters.json 解析失败，已从 ${from} 恢复`);
      chars = recovered;
    } else {
      console.error('[WORLD] 【严重】characters.json 无法解析且无可用备份，按空存档启动；原文件已另存 .corrupt-*');
      chars = {};
    }
  }
  if (!chars || typeof chars !== 'object') chars = {};

  // 2026-12-02 老存档一次性补齐：早期版本建的角色没有 heroes/armies/res 三个字段。
  // 抽卡后客户端要刷新武将+部队界面，Tb_hero/Tb_army 缺整段会越界报错。
  let dirty = false;
  for (const c of Object.values(chars)) {
    if (!c || typeof c !== 'object') continue;
    if (!Array.isArray(c.heroes)) { c.heroes = []; dirty = true; }
    if (!Array.isArray(c.armies)) { c.armies = []; dirty = true; }
    if (!c.res) {
      c.res = {
        wood: 623646, stone: 368252, iron: 620078, food: 527243,
        money: 114518, wu_zhu: 0, gong_xun: 0,
        woodMax: 985000, stoneMax: 985000, ironMax: 985000, foodMax: 985000,
        woodAdd: 36700, stoneAdd: 48740, ironAdd: 54700, foodAdd: 42540,
      };
      dirty = true;
    }
    // 主力部队：id 规律 = 主城 wid * 10 + 1
    if (c.armies.length === 0 && c.cityWid) {
      c.armies.push({
        armyId: Number(c.cityWid) * 10 + 1,
        resideWid: Number(c.cityWid),
        front: 0, middle: 0, base: 0, state: 0,
      });
      dirty = true;
    }
    // 部队已存在但没挂 resideWid 的，补上
    for (const a of c.armies) {
      if (!a.resideWid && c.cityWid) { a.resideWid = Number(c.cityWid); dirty = true; }
      if (!a.lastResideWid && a.resideWid) { a.lastResideWid = Number(a.resideWid); dirty = true; }
    }

    // 2026-12-02 换城残留清理：老存档里可能同时留着「旧主城」的部队行
    // （实测 571286:1 有 37204141@旧城 与 39004721@另一城，只有 38704721 是当前主城）。
    // 这些行发下去客户端会显示幽灵部队，把其中挂着的武将并回主部队后删掉。
    //
    // ★ 2026-12-03 修正：只清「不属于当前主城」的部队。
    //   原逻辑保留 mainId 一支、其余全删，把 cityWid*10+2..9 这种**合法部队**
    //   也一起删了 —— 每次重启服务，玩家刚上阵的第 2/3 队就消失，
    //   表现就是「上阵没生效 / 部队界面人数对不上」。
    if (c.cityWid && c.armies.length > 1) {
      const POSITIONS = ['front', 'middle', 'base'];
      const mainId = Number(c.cityWid) * 10 + 1;
      const main = c.armies.find((a) => Number(a.armyId) === mainId);
      const inCity = (a) => {
        const n = Number(a.armyId) - Number(c.cityWid) * 10;
        // 2026-12-21：部队编号上限默认 9；角色带 armySlotCap（陪练号 571308=100）时放宽，供 100 队驻守测试
        const cap = Math.max(9, Number(c.armySlotCap) || 9);
        return Number.isFinite(n) && n >= 1 && n <= cap;
      };
      const ghosts = c.armies.filter((a) => !inCity(a));
      if (ghosts.length) {
        if (main) {
          for (const o of ghosts) {
            for (const pos of POSITIONS) {
              const hid = Number(o[pos]) || 0;
              if (!hid) continue;
              if (POSITIONS.some((p) => Number(main[p]) === hid)) continue;
              const free = POSITIONS.find((p) => !Number(main[p]));
              if (free) main[free] = hid;
            }
          }
        } else {
          // 连主城部队都没有：把第一支幽灵改造成主部队
          const a = ghosts[0];
          a.armyId = mainId;
          a.resideWid = Number(c.cityWid);
        }
        c.armies = c.armies.filter((a) => inCity(a) || a === main);
        dirty = true;
      }
    }

    // 武将 ↔ 部队一致性校正（2026-12-02）：
    // Tb_army 的 front/middle/base 和 Tb_hero.armyId 必须互相对得上。
    // 实测 571286:1 的 959423 挂在 base 位上但 armyId=0，客户端武将页按 armyId
    // 判「是否在部队中」，和部队按 heroid_u 反查的结果冲突，页面会卡住。
    // 统一以部队为准：在队伍里的回填 armyId，不在任何队伍里的清 0。
    const onField = new Map();
    for (const a of c.armies) {
      for (const pos of ['front', 'middle', 'base']) {
        const hid = Number(a[pos]) || 0;
        if (hid) onField.set(hid, Number(a.armyId));
      }
    }
    for (const h of c.heroes) {
      const want = onField.get(Number(h.id)) || 0;
      if (Number(h.armyId) !== want) {
        h.armyId = want;
        dirty = true;
      }
    }

    // ★ 部队状态迁移（2026-12-09）：老存档里部队只有 state 0/1。
    //   已经打赢并留在野外地块（reside_wid != 主城）的部队被写成 0，
    //   客户端把它们显示成「待命」。这里补成「停留」(5)，
    //   下次点驻守走 61 会变成 7。
    if (Array.isArray(c.armies)) {
      for (const a of c.armies) {
        if (!a) continue;
        if (!Number(a.lastResideWid)) { a.lastResideWid = Number(c.cityWid) || 0; dirty = true; }
        const away = Number(a.resideWid) && Number(a.resideWid) !== Number(a.lastResideWid);
        if (Number(a.state) === 0 && away) {
          a.state = 5;                                  // ARMY_STATE.STAY
          if (!Number(a.targetWid)) a.targetWid = Number(a.resideWid);
          dirty = true;
        }
      }
    }

    // ★ 兵力上限口径迁移（2026-12-09 v3）：等级 × 100 + 兵营加成（见 heroHpMax）。
    //   v2（4400 + 100×等级）的上限比新口径大得多，这里**不补兵**，只把超上限的兵收回，
    //   否则「改公式」等于白送满兵。兵营/武将升级后上限自然变大，缺兵只能征兵补。
    {
      const bLv = syncBarracksLv(c);
      for (const h of c.heroes) {
        // 传 char 而不是 bLv：每张卡按自己所属城池的兵营算（未上阵/主城卡数值不变）
        const max = heroHpMax(h, c);
        if (Number(h.hpMax) !== max) { h.hpMax = max; dirty = true; }
        if ((Number(h.hp) || 0) > max) { h.hp = max; dirty = true; }
      }
      if (Number(c.hpVer) !== HERO_HP_VER) { c.hpVer = HERO_HP_VER; dirty = true; }
    }
  }
  if (dirty) {
    try { saveChars(); } catch (e) { /* 只读环境忽略 */ }
  }
  rebuildDueIndex();
  return chars;
}

/**
 * 原子写存档。
 * 必须先写 .tmp 再 rename —— rename 是原子的，进程中途被杀也只会丢掉本次改动，
 * 不会留下半截 JSON 把整份存档废掉。
 * 写之前把当前文件复制成 .prev，作为一份「上一次完整状态」的回滚点。
 */
let _charsSaveTimer = null;
let _charsSaveDirty = false;
let _dbSavePromise = null;   // 单飞：同一时刻只有一次落库在途
let _dbSaveAgain = false;    // 落库在途时又来新写，完成后补一次
// 角色脏集合：key(userid:serverId) -> 标记版本。只有数据库事务提交成功后才清除对应标记，
// 落库失败/DB 不可用时标记保留，下次存档或关服 flush 会重试。
let _dirtyChars = new Map();
let _charDirtySeq = 0;
// 到期任务队列：按角色记录三类任务（行军/征兵/建筑）最近的到期时间，
// 定时器只在 now 到达条目到期时间时才取出对应角色结算，不再每秒遍历全部角色。
const _dueQueues = { march: new Map(), recruit: new Map(), build: new Map() };
let _dueReady = false;
function charSaveKey(c) {
  if (!c || typeof c !== 'object') return '';
  const u = Number(c.userid), s = Number(c.serverId);
  if (!Number.isFinite(u) || !Number.isFinite(s)) return '';
  return `${u}:${s}`;
}
function dueTimesForChar(c) {
  let march = Infinity, recruit = Infinity, build = Infinity;
  for (const m of c.marches || []) {
    if (!m) continue;
    const t = Number(m.endTime);
    // 与旧版「Number(m.endTime) <= now」一致：0/null 视为立即到期，缺失/NaN 不处理。
    if (!Number.isFinite(t)) continue;
    const at = t > 0 ? t : 0;
    if (at < march) march = at;
  }
  for (const b of c.builds || []) {
    if (!b || !Number(b.state)) continue;
    const t = Number(b.endTime);
    // 旧版按 endTime||0<=now 扫描，保留 endTime=0 孤立施工态的恢复能力。
    const at = Number.isFinite(t) && t > 0 ? t : 0;
    if (at < build) build = at;
  }
  for (const h of c.heroes || []) {
    if (!h) continue;
    const q = h.recruitment;
    if (q) {
      const count = Math.max(0, Math.trunc(Number(q.count) || 0));
      const applied = Math.max(0, Math.min(count, Math.trunc(Number(q.applied) || 0)));
      const begin = Number(q.begin) || 0;
      const end = Number(q.end) || 0;
      // 旧版 settlement 对 pending<=0、end<=now、异常 begin/end 都会立即结算；
      // 正常队列则按「下一名士兵产出时间」到期，保留逐兵增长推送。
      let at = 0;
      if (applied < count && begin > 0 && end > 0) {
        const dur = Math.max(1, end - begin);
        const next = begin + Math.ceil((applied + 1) * dur / count);
        at = Math.min(end, Math.max(begin + 1, next));
      }
      if (at < recruit) recruit = at;
    }
    const hurt = Number(h.hurtEndTime) || 0;
    if (hurt > 0 && hurt < recruit) recruit = hurt;
  }
  return { march, recruit, build };
}
function refreshDueForChar(c) {
  if (!_dueReady || !c) return;
  const k = charSaveKey(c);
  if (!k) return;
  const t = dueTimesForChar(c);
  for (const kind of ['march', 'recruit', 'build']) {
    const map = _dueQueues[kind], at = t[kind];
    if (at < Infinity) map.set(k, at);
    else if (map.has(k)) map.delete(k);
  }
}
function rebuildDueIndex() {
  for (const kind of ['march', 'recruit', 'build']) _dueQueues[kind].clear();
  _dueReady = true;
  if (chars && typeof chars === 'object') {
    for (const c of Object.values(chars)) refreshDueForChar(c);
  }
  return _dueQueues;
}
function ensureDueReady() {
  if (_dueReady) return true;
  if (!chars || typeof chars !== 'object') return false;
  rebuildDueIndex();
  return true;
}
function popDueChars(kind, now = Math.floor(Date.now() / 1000)) {
  if (!ensureDueReady()) return [];
  const map = _dueQueues[kind];
  if (!map || !map.size) return [];
  const out = [];
  for (const [k, at] of Array.from(map)) {
    if (at > now) continue;
    map.delete(k);
    const c = chars && chars[k];
    if (c) out.push(c);
  }
  return out;
}
function markCharsDirty(c) {
  if (!chars || typeof chars !== 'object') return chars;
  const markOne = (x) => {
    if (!x) return;
    const k = charSaveKey(x);
    if (k && chars[k]) _dirtyChars.set(k, ++_charDirtySeq);
    if (_dueReady) refreshDueForChar(x);
  };
  if (Array.isArray(c)) { for (const x of c) markOne(x); }
  else if (c) markOne(c);
  else {
    for (const k of Object.keys(chars)) {
      _dirtyChars.set(k, ++_charDirtySeq);
      if (_dueReady) refreshDueForChar(chars[k]);
    }
  }
  _charsSaveDirty = _dirtyChars.size > 0;
  return chars;
}

function prepareCharsSnapshot(asObject = false) {
  // ★ chars 尚未加载（null）时绝不能写盘：JSON.stringify(null)='null' 会把整份存档覆盖掉
  if (!chars || typeof chars !== 'object') return chars;
  // ★ 兵营等级可能在本次改动里变过（建造/升级/拆除）：落盘前同步到每张武将卡，
  //   保证 heroHpMax(h) 在不传 char 的历史调用点也能算对上限。
  try {
    // ★ 性能：原来落盘前对 26 个角色 2800 张卡逐张 hero-energy.sync（每次都要重算
    //   政策上限），单次存档主线程约 40ms，玩家每抽一次卡就会在 100ms 后卡一下。
    //   体力/上限由读路径（getCharacter、Tb_hero 行生成）按 energyTime 结算，
    //   存档只需要保证兵营等级同步（heroHpMax 依赖它）。
    for (const c of Object.values(chars || {})) syncBarracksLv(c);
  } catch (_) { /* 同步失败不影响存档 */ }
  return asObject ? chars : JSON.stringify(chars);
}

// 文件兜底写：DB 不可用 / 关服时，把最新状态原子落到 characters.json。
function writeCharsNow() {
  if (!chars || typeof chars !== 'object') return chars;
  const data = prepareCharsSnapshot();
  try {
    fs.writeFileSync(CHAR_FILE + '.tmp', data, 'utf8');
    try {
      if (fs.existsSync(CHAR_FILE)) fs.copyFileSync(CHAR_FILE, CHAR_FILE + '.prev');
    } catch (_) { /* 备份失败不影响主流程 */ }
    fs.renameSync(CHAR_FILE + '.tmp', CHAR_FILE);
  } catch (e) {
    // 极端情况（跨设备 rename 等）退回直接写，保证功能可用
    console.error('[WORLD] 存档原子写失败，退回直接写：' + e.message);
    fs.writeFileSync(CHAR_FILE, data, 'utf8');
  }
  return chars;
}

let _lastDirectStamp = 0;
function nextDirectSaveStamp() {
  return require('./mysql-store').nextSaveStamp();
}
let _dirtyRetryTimer = null;
// 断库/写失败自动补写：只要仍有未落库脏角色，每 5 秒重试一次直至排空（无脏数据时零开销）
function scheduleDirtyCharsRetry() {
  if (_dirtyRetryTimer || !_dirtyChars.size) return;
  _dirtyRetryTimer = setTimeout(() => {
    _dirtyRetryTimer = null;
    if (!_dirtyChars.size) return;
    try {
      if (_charSaveClient && !_charSaveFatalDisabled && _charSaveClient.retryStalled) _charSaveClient.retryStalled(10000);
      const p = persistCharsToDb();
      if (p && typeof p.then === 'function') p.then(() => scheduleDirtyCharsRetry(), () => scheduleDirtyCharsRetry());
      else scheduleDirtyCharsRetry();
    } catch (_) { scheduleDirtyCharsRetry(); }
  }, 5000);
  if (_dirtyRetryTimer.unref) _dirtyRetryTimer.unref();
}
// DB 权威落库：默认走「业务字段分块序列化（8ms 预算分片让出主线程）+ 版本化快照存档 Worker」。
// 仅当 Worker commit 回执返回对应版本号时才清除 _dirtyChars 中的对应版本；失败自动回退直连或 JSON 文件。
let _charSaveClient = null, _charSaveWorkerErrors = 0, _charSaveFatalDisabled = false;
function getCharSaveClient() {
  if (_charSaveClient || _charSaveFatalDisabled) return _charSaveClient;
  try {
    const mysql = require('./mysql-store');
    const { CharSaveClient } = require('./char-save-client');
    _charSaveClient = new CharSaveClient(mysql.creds(), {
      onSaved: (k, ver) => {
        if (_dirtyChars.get(k) === ver) _dirtyChars.delete(k);
        _charsSaveDirty = _dirtyChars.size > 0;
        _charSaveWorkerErrors = 0;
      },
      onError: (err, count) => {
        _charSaveWorkerErrors = Math.max(_charSaveWorkerErrors, count || 1);
        if (_charSaveWorkerErrors >= 3) {
          _charSaveFatalDisabled = true;
          try { _charSaveClient.terminate(); } catch (_) {}
          _charSaveClient = null;
          console.error('[MYSQL] 存档 Worker 连续异常，回退直连 MySQL/文件兜底：' + (err && err.message));
          if (_dirtyChars.size) persistCharsToDb();
        }
      },
    });
  } catch (e) {
    _charSaveFatalDisabled = true;
    console.error('[MYSQL] 存档 Worker 初始化失败，使用直连 MySQL：' + e.message);
  }
  return _charSaveClient;
}

function persistCharsToDb() {
  if (!chars || typeof chars !== 'object') return Promise.resolve(chars);
  if (!_dirtyChars.size) return _dbSavePromise || Promise.resolve(chars);
  const mysql = require('./mysql-store');
  let mysqlDown = false;
  try { mysqlDown = mysql.isDown(); } catch (_) {}

  // Worker 通道（健康且 MySQL 未进入退避时）
  const client = !mysqlDown && !_charSaveFatalDisabled ? getCharSaveClient() : null;
  if (client && !_charSaveWorkerErrors) {
    const sent = [];
    let count = 0;
    for (const [k, ver] of _dirtyChars) {
      const c = chars[k];
      if (!c) { _dirtyChars.delete(k); continue; }
      try { syncBarracksLv(c); } catch (_) {}
      if (client.requestSave(k, c, ver, Number(k.split(':')[1]) || c.serverId)) sent.push([k, ver]);
      count++;
    }
    _charsSaveDirty = _dirtyChars.size > 0;
    if (!sent.length) return Promise.resolve(chars);
    const keys = sent.map(x => x[0]);
    const vers = new Map(sent);
    const p = new Promise(resolve => {
      const started = Date.now();
      const check = () => {
        let done = true;
        for (const k of keys) {
          const cur = _dirtyChars.get(k);
          if (cur != null && cur <= vers.get(k)) { done = false; break; }
        }
        if (done || Date.now() - started > 600 || client.fatal) resolve(chars);
        else setTimeout(check, 20);
      };
      setTimeout(check, 20);
    });
    return p;
  }

  // 回退直连路径：若存档 Worker 仍存在，先终止并禁用，绝不与 Worker 并发写同一角色造成旧快照回盖。
  if (_charSaveClient) {
    try { _charSaveClient.terminate(); } catch (_) {}
    _charSaveClient = null;
    _charSaveFatalDisabled = true;
  }
  if (_dbSavePromise) { _dbSaveAgain = true; return _dbSavePromise; }
  const batch = [], saveVerMap = new Map();
  for (const [k, ver] of _dirtyChars) {
    const c = chars[k];
    if (!c) continue;
    try { syncBarracksLv(c); } catch (_) {}
    batch.push([k, ver]);
    saveVerMap.set(k, nextDirectSaveStamp());
  }
  if (!batch.length) {
    for (const k of Array.from(_dirtyChars.keys())) if (!chars[k]) _dirtyChars.delete(k);
    _charsSaveDirty = _dirtyChars.size > 0;
    return Promise.resolve(chars);
  }
  _dbSavePromise = mysql.savePlayers(chars, batch.map(x => x[0]), saveVerMap)
    .then(() => {
      for (const [k, ver] of batch) if (_dirtyChars.get(k) === ver) _dirtyChars.delete(k);
      _charsSaveDirty = _dirtyChars.size > 0;
    })
    .catch(err => {
      _charsSaveDirty = _dirtyChars.size > 0;
      console.error('[MYSQL] 存档落库失败，回退 JSON 文件：' + err.message);
      try { writeCharsNow(); } catch (e2) { console.error('[WORLD] 文件回退失败：' + e2.message); }
    })
    .finally(() => {
      _dbSavePromise = null;
      if (_dbSaveAgain) {
        _dbSaveAgain = false;
        persistCharsToDb();
      }
    });
  return _dbSavePromise;
}

// 立即写：交易、建号等调用点。传 char 只标该角色脏；不传则保守地标全部角色脏。
let _settleDeferDepth = 0, _currentSettleKey = '';
function saveChars(char = null) {
  // 结算窗口内的立即落库统一降为延迟合并：保证战报 WAL 先持久化、扣兵后的角色状态后落库
  if (_settleDeferDepth > 0) return saveCharsSoon(1000, char);
  if (_charsSaveTimer) { clearTimeout(_charsSaveTimer); _charsSaveTimer = null; }
  markCharsDirty(char);
  persistCharsToDb();
  scheduleDirtyCharsRetry();
  return chars;
}

// 合并延迟写：同一窗口内多次 save 只落一次库。
// 不是「不保存」：定时器到点会写；进程退出/重启前 flushChars() 兜底。
function saveCharsSoon(delay = 1000, char = null) {
  if (!chars || typeof chars !== 'object') return chars;
  markCharsDirty(char);
  if (_charsSaveTimer) return chars;
  const ms = Math.max(100, Number(delay) || 1000);
  _charsSaveTimer = setTimeout(() => {
    _charsSaveTimer = null;
    if (!_dirtyChars.size) return;
    try { persistCharsToDb(); } catch (e) {
      console.error('[WORLD] 延迟存档失败：' + e.message);
      saveCharsSoon(1000);
    }
    if (_dirtyChars.size) scheduleDirtyCharsRetry();
  }, ms);
  if (_charsSaveTimer.unref) _charsSaveTimer.unref();
  return chars;
}

// 关服落盘：MySQL 正常时只异步落库，不再同步重写 3.6MB characters.json + .prev
// （否则重启后 initFromDb 会误判“文件比 DB 新”并全量回灌 78 个角色）。
// 若 DB 已不可用/落库失败，persistCharsToDb 内部仍会同步写文件兜底。
let _verifyCharsRunning = false;
// 每 60 秒兜底：若当前无待写脏批次，对全量角色做一次快照比对（savePlayers 按 _persistedData 跳过未变角色），
// 复用 persistCharsToDb 单飞队列，保证任何漏标脏的改动最多 60 秒内补落库，且不会并发乱序覆盖。
function verifyCharsPersisted() {
  if (_verifyCharsRunning || _dirtyChars.size || _dbSavePromise) return;
  if (!chars || typeof chars !== 'object') return;
  _verifyCharsRunning = true;
  for (const k of Object.keys(chars)) if (!_dirtyChars.has(k)) _dirtyChars.set(k, ++_charDirtySeq);
  try { persistCharsToDb().catch(() => {}).finally(() => { _verifyCharsRunning = false; }); }
  catch (_) { _verifyCharsRunning = false; }
}

async function flushChars() {
  if (_charsSaveTimer) { clearTimeout(_charsSaveTimer); _charsSaveTimer = null; }
  if (!_dirtyChars.size && !_dbSavePromise && (!(_charSaveClient && _charSaveClient.inflight.size))) return chars;
  try {
    if (require('./mysql-store').isDown() && _dirtyChars.size) writeCharsNow();
  } catch (_) { try { writeCharsNow(); } catch (_) {} }
  let loops = 0;
  while ((_dirtyChars.size || _dbSavePromise) && loops++ < 10) {
    if (_dirtyChars.size) {
      const p = persistCharsToDb();
      if (p) await p.catch(() => {});
    } else if (_dbSavePromise) {
      await _dbSavePromise.catch(() => {});
    }
    try { if (require('./mysql-store').isDown()) break; } catch (_) { break; }
    if (_charSaveClient && !_charSaveFatalDisabled) {
      await _charSaveClient.flush(2500).catch(() => false);
      // Worker 仍健康时绝不绕过它直连写库（避免 Worker 队列内旧版本快照晚到覆盖新数据）；
      // 未完成的脏项保留在 _dirtyChars 中，下一轮循环继续通过 Worker 排空。
      if (!_dirtyChars.size) break;
      // Worker 若已异常 fatal，则下一轮会走 persistCharsToDb 的直连回退（其内部已 terminate Worker）
      if (_charSaveClient && !_charSaveClient.fatal && !_charSaveFatalDisabled) {
        // 给 Worker 最后一次机会排空剩余未发/在途项
        await _charSaveClient.flush(2500).catch(() => false);
      }
    }
    if (_dirtyChars.size === 0) break;
  }
  return chars;
}

// MySQL 权威源启动初始化：读 DB（空则文件导入；文件较新则回灌），失败回退文件。
async function initFromDb() {
  const mysql = require('./mysql-store');
  try {
    if (!(await mysql.healthy())) {
      allChars();
      console.warn('[MYSQL] 不可用，玩家存档沿用 JSON 文件');
      return false;
    }
    const db = await mysql.loadPlayers();
    if (!Object.keys(db || {}).length) {
      allChars();
      await mysql.savePlayers(chars);
      console.log('[MYSQL] DB 为空，已从文件导入 ' + Object.keys(chars).length + ' 个角色');
      return true;
    }
    // MySQL 为运行时权威源：只要 DB 已有角色数据，一律以 DB 为准，禁止按本地文件 mtime 回灌覆盖。
    chars = db;
    rebuildDueIndex();
    console.log('[MYSQL] 已从 MySQL 加载 ' + Object.keys(chars).length + ' 个角色');
    return true;
  } catch (e) {
    console.error('[MYSQL] 启动初始化失败，沿用 JSON 文件：' + e.message);
    try { allChars(); } catch (e2) { console.error('[MYSQL] 文件兜底加载失败：' + e2.message); }
    return false;
  }
}

const key = (userid, serverId) => `${Number(userid)}:${Number(serverId)}`;

/* 地图 1000×1000，wid = x*10000 + y；新号随机落点，避开已有主城 */
const MAP_SIZE = 1000;

/**
 * 主城九格必须全是平地/林地，不能有河流和山地
 * （客户端不会在山地/水面上渲染城池模型）
 */
function isValidCityArea(wid, opts) {
  const subcity = !!(opts && opts.subcity);
  const cx = Math.floor(Number(wid) / 10000);
  const cy = Number(wid) % 10000;
  if (!cx || !cy) return false;
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      const x = cx + dx;
      const y = cy + dy;
      if (x < 1 || y < 1 || x >= mapLayers.W || y >= mapLayers.H) return false;
      const t = mapLayers.terrainId(x, y);
      // 分城按用户口径只看「3×3 九块连地」，允许平原/森林/植被及其散点变体；
      // 旧逻辑写反了：subcity 只放行 [1,19,32,255]（河流/滩涂/山地），反而把平原 4 挡掉，
      // 导致九块自己的平原连地也提示 invalid_city_area。山地/河流/水域仍然不能落城。
      if (subcity) {
        // 分城只看 3×3 九格是否都是自己的可占资源地；山地资源地（255/32 等）也可筑城，
        // 真正不可通行的河流/滩涂由下面的 isWater 拦截，已有城池/建筑由 cityWidSet 拦截。
        if (t === 1 || t === 19) return false;
      } else if (![3, 4, 83].includes(t)) return false;
      const resource = mapLayers.resourceAt(x, y);
      if (!resource) return false;
      // 分城不再限制资源等级：九块地里有 Lv.7/8/9 资源地也应当能建；
      // 主城仍保持原口径，避免把主城落到高级资源地上。
      if (!subcity && resource.raw >= 100) return false;
      if (mapLayers.isWater && mapLayers.isWater(x, y)) return false;  // 河流/水域
      if (mapLayers.isCity(x, y) || (!subcity && mapLayers.cityAreaId(x, y))) return false;
      if (!subcity && mapLayers.roadId(x, y)) return false;
      // 不能有野外要塞 / 军营 / NPC 城池等任何已有建筑
      if (cityWidSet().has(x * 10000 + y) || require('./taishi-camp').at(x * 10000 + y)) return false;
    }
  }
  return true;
}

/**
 * 新号出生落点：主城九格通过后，再校验外围一圈（5×5）。
 * 主城模型外沿会压到九格相邻地块；出生时若贴到山地、战乱之地/NPC 城池/野外要塞，
 * 客户端看起来会像“卡进特殊土地”。仅用于出生/自动纠偏，不改变玩家主动建城口径。
 */
function isSafeSpawnArea(wid) {
  if (!isValidCityArea(wid)) return false;
  const cx = Math.floor(Number(wid) / 10000);
  const cy = Number(wid) % 10000;
  for (let dx = -2; dx <= 2; dx++) {
    for (let dy = -2; dy <= 2; dy++) {
      const x = cx + dx, y = cy + dy;
      if (x < 1 || y < 1 || x >= mapLayers.W || y >= mapLayers.H) return false;
      if (![3, 4, 83].includes(mapLayers.terrainId(x, y))) return false;
      const resource = mapLayers.resourceAt(x, y);
      if (!resource || resource.raw >= 100) return false;
      if (mapLayers.isWater && mapLayers.isWater(x, y)) return false;
      if (mapLayers.isCity(x, y) || mapLayers.cityAreaId(x, y)) return false;
      if (mapLayers.roadId(x, y)) return false;
      if (cityWidSet().has(x * 10000 + y) || require('./taishi-camp').at(x * 10000 + y)) return false;
    }
  }
  return true;
}

/** 地图上已有的城池/要塞/军营 wid 集合（懒加载） */
let _cityWidSet = null;
function cityWidSet() {
  if (!_cityWidSet) {
    _cityWidSet = new Set(mapCities().map((c) => Number(c.wid)));
  }
  return _cityWidSet;
}

/** 从给定坐标向外螺旋找一块合法的九格，找不到返回 0 */
// 玩家主城之间的最小间距（格，切比雪夫距离 max(|dx|,|dy|)）。
// 用户口径：两个玩家主城至少要隔 10 格，不能像以前那样贴脸（旧逻辑只挡 2 格）。
const MIN_CITY_GAP = Math.max(3, Number(process.env.CITY_MIN_GAP) || 10);

/** 把已有城池坐标按 MIN_CITY_GAP 膨胀成「不可落点」集合（|dx|、|dy| 都 < gap 的格子全部占掉） */
function cityGapBlocked(wids) {
  const blocked = new Set();
  const r = MIN_CITY_GAP - 1;
  const W = mapLayers.W, H = mapLayers.H;
  for (const w of wids) {
    const x = widX(w), y = widY(w);
    if (!x || !y) continue;
    for (let dx = -r; dx <= r; dx++) {
      const bx = x + dx;
      if (bx < 1 || bx >= W) continue;
      for (let dy = -r; dy <= r; dy++) {
        const by = y + dy;
        if (by < 1 || by >= H) continue;
        blocked.add(bx * 10000 + by);
      }
    }
  }
  return blocked;
}

function findValidCityWid(cx, cy, exclude = new Set()) {
  const blocked = cityGapBlocked(exclude || new Set());
  for (let r = 0; r <= 120; r++) {
    for (let dx = -r; dx <= r; dx++) {
      for (let dy = -r; dy <= r; dy++) {
        if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
        const wid = (cx + dx) * 10000 + (cy + dy);
        if (!blocked.has(wid) && isSafeSpawnArea(wid)) return wid;
      }
    }
  }
  return 0;
}

const BIRTH_REGION_NAMES = ['凉州', '幽州', '并州', '益州', '荆州', '扬州', '青州', '徐州', '冀州'];
function birthRegions(serverId = landScope.current()) {
  const ids = require('./qunxiong-zhulu').birthRegionIds(serverId);
  if (ids) return ids.map(id => mapRegions().find(r => Number(r.region_id) === id)).filter(Boolean);
  return BIRTH_REGION_NAMES.map(name => mapRegions().find(r => r.name === name)).filter(Boolean);
}

function randomCityWid(exclude, regionId = 0) {
  regionId = Number(regionId) || 0;
  if (regionId && !birthRegions().some(r => Number(r.region_id) === regionId)) throw new Error('invalid_birth_region');
  const used = exclude || new Set();
  const blocked = cityGapBlocked(used);
  const inRegion = wid => {
    if (!regionId) return true;
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (mapLayers.regionId(widX(wid) + dx, widY(wid) + dy) !== regionId) return false;
    }
    return true;
  };
  const available = (wid) => !blocked.has(wid) && inRegion(wid) && isSafeSpawnArea(wid);
  // 优先用地图模板里的真实出生点（135 个）
  // 注意：出生点坐标是 1500×1500 空间，需 ×2/3 换算到 1001 网格
  const born = mapBorn();
  if (born.length) {
    const free = born
      .map((b) => ({ ...b, gridWid: bornToGridWid(b) }))
      .filter((b) => b.gridWid && available(b.gridWid));
    if (free.length) {
      const pick = free[Math.floor(Math.random() * free.length)];
      return pick.gridWid;
    }
    // Birth-point centers can be blocked by terrain or existing cities. Search
    // nearby while keeping the chosen province, rather than moving across it.
    if (regionId) {
      const candidates = born.map(b => bornToGridWid(b)).filter(inRegion);
      const offset = candidates.length ? Math.floor(Math.random() * candidates.length) : 0;
      for (let i = 0; i < candidates.length; i++) {
        const center = candidates[(i + offset) % candidates.length];
        for (let r = 1; r <= 120; r++) {
          for (let dx = -r; dx <= r; dx++) for (let dy = -r; dy <= r; dy++) {
            if (Math.max(Math.abs(dx), Math.abs(dy)) !== r) continue;
            const wid = (widX(center) + dx) * 10000 + widY(center) + dy;
            if (available(wid)) return wid;
          }
        }
      }
    }
  }
  for (let i = 0; i < 500; i++) {
    const x = 1 + Math.floor(Math.random() * (MAP_SIZE - 2));
    const y = 1 + Math.floor(Math.random() * (MAP_SIZE - 2));
    const wid = x * 10000 + y;
    if (available(wid)) return wid;
  }
  // 极端情况（几乎占满）：从左上角顺序找一个空位
  for (let x = 1; x < MAP_SIZE - 1; x++) {
    for (let y = 1; y < MAP_SIZE - 1; y++) {
      const wid = x * 10000 + y;
      if (available(wid)) return wid;
    }
  }
  throw new Error('没有可用的主城九格落点');
}

// 只读展示和名单查询不触发登录时的阵容、体力修复。
function peekCharacter(userid, serverId) {
  return allChars()[key(userid, serverId)] || null;
}
function getCharacter(userid, serverId) {
  return landScope.run(serverId, () => {
  // 读取不能按外观模板重置建筑，否则升级/队列会在下一次读取时丢失。
  const c = allChars()[key(userid, serverId)] || null;
  if (c) {
    const missingReserve = !c.reserve;
    let missingEnergy = false;
    const heroEnergy = require('./hero-energy');
    const heroAttributes = require('./hero-attributes');
    const policyContext = require('./policy-effects').heroEffectContext(c);
    for (const h of c.heroes || []) {
      if(Number(h.level)<HERO_MAX_LEVEL&&Number(h.exp)>=expToNext(h.level)){grantHeroExp(h,0,c);missingEnergy=true;}
      if (heroEnergy.sync(h, c, undefined, policyContext)) missingEnergy = true;
      if (heroAttributes.normalize(h)) missingEnergy = true;
    }
    require('./recruitment').reserve(c);
    const recruitBefore=recruitSignatureSnapshot(c);
    const changed=require('./recruitment').settle(c,heroHpMax);
    if(changed.length){const recruitStruct=recruitStructuralIds(c,recruitBefore,changed);if(recruitStruct.length)c.pendingRecruitHeroRefresh=[...new Set([...(c.pendingRecruitHeroRefresh||[]),...recruitStruct])];}
    const locationChanged=repairStayLocations(c);
    // 老号第一次上线时修一次非法阵容：缺大营、前锋未解锁仍占位等。
    // 之前只有函数没有调用点，老存档会一直把非法阵容发给客户端。
    let formationChanged=false;
    if(!c._legacyArmyRepaired){
      c._legacyArmyRepaired=1;
      formationChanged=repairLegacyArmyFormations(c,{deferSave:true}).length>0;
    }
    if(changed.length||missingReserve||missingEnergy||locationChanged||formationChanged)markCharsDirty();
  }
  return c;

  });
}

function listCharacters(serverId) {
  const list = Object.values(allChars());
  return serverId ? list.filter((c) => Number(c.serverId) === Number(serverId)) : list;
}

/**
 * 取角色；没有就按模板建一个空号（createTime = 0）
 * @returns {{ char: object, isNew: boolean }}
 */
function ensureCharacter(userid, serverId, name) {
  return landScope.run(serverId, () => {
  const k = key(userid, serverId);
  const store = allChars();
  if (store[k]) {
    const c=store[k];
    if(repairStayLocations(c))markCharsDirty();
    return { char: c, isNew: false };
  }

  const t = template();
  // 同一大区里已被占用的主城坐标
  const usedList = Object.values(store)
    .filter((c) => Number(c.serverId) === Number(serverId))
    .map((c) => Number(c.cityWid))
    .filter((w) => w > 0);
  const used = new Set(usedList);
  const blocked = cityGapBlocked(usedList);
  let cityWid = Number(t.defaultCityWid) || 0;
  // 模板没指定（0）或指定位置离已有主城不足 MIN_CITY_GAP 格 → 随机落点
  if (!cityWid || blocked.has(cityWid) || used.has(cityWid)) cityWid = randomCityWid(used);
  // 九格里有山地/河流 → 就近找一块合法的（客户端不会在这些地形上渲染城池）
  if (!isSafeSpawnArea(cityWid)) {
    const cx = Math.floor(cityWid / 10000) || 400;
    const cy = cityWid % 10000 || 400;
    const fixed = findValidCityWid(cx, cy, used);
    if (fixed) {
      console.log(`[WORLD] 主城 ${cityWid} 九格不合法（山地/河流），改到 ${fixed}`);
      cityWid = fixed;
    } else cityWid = randomCityWid(used);
  }

  const char = {
    userid: Number(userid),
    serverId: Number(serverId),
    name: name || t.defaultName,
    createTime: 0, // 0 = 新号，客户端走建角
    cityWid,
    cityType: 1, // 新角色必须是主城，不能继承野外土地模板类型
    durability: Number(t.defaultDurability) || 100,
    durabilityMax: Number(t.defaultDurability) || 100,
    beginnerProfile: true,
    headIcon: 301,
    headIconHero: 0,
    headFrame: '0,0',
    extendedWids: [],
    facade3d: "10,1,13,1,20,1,21,1",
    builds: TPL_DEFAULT.defaultBuilds.map((b, i) => ({
      id: i + 1,
      buildId: Number(b.buildId),
      level: Number(b.level) || 1,
      state: 0,
    })),
    createdAt: Math.floor(Date.now() / 1000),
    heroes: [],
    armies: [{
      armyId: Number(cityWid) * 10 + 1,
      resideWid: Number(cityWid),
      lastResideWid: Number(cityWid),
      front: 0, middle: 0, base: 0, state: 0,
    }],
    // 测试服新角色初始资源。已存在的角色不会重复领取。
    res: newPlayerResources(),
  };
  // 仅在新角色尚未写入存档时补齐外观对应的初始建筑；读取/登录不重置已有建筑。
  syncBuildsFromFacade(char);
  ensureCityBuilds(char);   // 补齐 cityBuildList 全部建筑 + 压制超限等级
  store[k] = char;
  saveChars(char);
  return { char, isNew: true };

  });
}

// 创建角色必须明确提交名字，避免空值被默认名永久写入。
function validRoleName(name) {
  if (typeof name !== 'string') return '';
  const n=name.trim();
  return n && Array.from(n).length<=12 && !/[\x00-\x1f\x7f]/.test(n) ? n : '';
}

/** 建号：把空号变成正式角色（建号时间、名字、出生地） */
function createRole(userid, serverId, name, regionId, options = {}) {
  return landScope.run(serverId, () => {
  const entry = require('./season-entry');
  const existing = allChars()[key(userid, serverId)];
  if (!entry.hasRole(existing) && !entry.canCreate(require('./servers').get(serverId), options.seasonTransfer === true))
    throw new Error('season_create_forbidden');
  if (!birthRegions().some(r => Number(r.region_id) === Number(regionId))) throw new Error('invalid_birth_region');
  const { char } = ensureCharacter(userid, serverId);
  // Retried CREATE_ROLE must not relocate or reset an established character.
  if (char.createTime) return char;
  name=validRoleName(name);
  if (!name) throw new Error('invalid_role_name');
  const used = new Set(Object.values(allChars()).filter(c => c !== char && Number(c.serverId) === Number(serverId)).map(c => Number(c.cityWid)));
  const oldWid = Number(char.cityWid);
  const cityWid = randomCityWid(used, regionId);
  const rollover = require('./season-rules').rulesForId(serverId).carryoverTarget ? require('./season-rollover').store() : null;
  const claim = rollover?.beginClaim(serverId, userid, char, module.exports);
  const previous = claim ? structuredClone(char) : null;
  try {
    const armyIds = new Map();
    for (const a of char.armies || []) {
      const oldId = Number(a.armyId);
      const newId = cityWid * 10 + (oldId - oldWid * 10);
      armyIds.set(oldId, newId);
      a.armyId = newId;
      for (const k of ['resideWid', 'lastResideWid', 'targetWid', 'stayWid']) if (Number(a[k]) === oldWid) a[k] = cityWid;
    }
    for (const h of char.heroes || []) if (armyIds.has(Number(h.armyId))) h.armyId = armyIds.get(Number(h.armyId));
    for (const b of char.builds || []) if (!b.cityWid || Number(b.cityWid) === oldWid) b.cityWid = cityWid;
    char.cityWid = cityWid;
    char.bornWid = cityWid;
    char.name = name;
    char.cityType = 1;
    char.createTime = Math.floor(Date.now() / 1000);
    char.nameConfirmed = true;
    char.regionId = Number(regionId);
    require('./qunxiong-zhulu').initialize(char);
    if (claim) {
      char.heroes = claim.heroes;
      char.heroIdentities = claim.heroIdentities || {};
      char.researchedSkills = claim.researchedSkills;
      char.res.hufu = claim.currency.hufu;
      char.res.yufu = claim.currency.yufu;
      char.seasonCarryoverId = claim.id;
    }
    try { require('./starter-pack').grant(module.exports, char); }
    catch (e) { console.error('[starter-pack] 发放失败：' + e.message); }
    saveChars(char);
  } catch (e) {
    if (previous) {
      for (const k of Object.keys(char)) delete char[k];
      Object.assign(char, previous);
    }
    throw e;
  }
  if (claim) {
    try { rollover.finishClaim(serverId, userid, claim.id); }
    catch (e) { console.error('[S2] 领取确认待核对：' + e.message); }
  }
  return char;

  });
}

function markCreated(userid, serverId, name) {
  return landScope.run(serverId, () => {
  if (!require('./season-entry').isInitialSeason(require('./servers').get(serverId))) return null;
  const c = getCharacter(userid, serverId);
  if (!c) return null;
  if (!c.createTime) c.createTime = Math.floor(Date.now() / 1000);
  if (name) c.name = name;
  c.nameConfirmed = true;
  saveChars(c);
  return c;

  });
}

/* 改名（官方口径）：每个赛季创建角色 3 天内可改 1 次，消耗 500 虎符。 */
const RENAME_COST = 500;
const RENAME_WINDOW_SEC = 3 * 86400;
function renameCharacter(userid, serverId, name) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const nm = String(name || '').trim();
  const len = Array.from(nm).length;
  if (!nm || len < 2 || len > 12) return { ok: false, error: 'bad_name' };
  if (nm === c.name) return { ok: false, error: 'same_name' };
  if (Number(c.renameUsed)) return { ok: false, error: 'rename_used' };
  const created = Number(c.createTime) || 0;
  const nowSec = Math.floor(Date.now() / 1000);
  if (!created || nowSec - created > RENAME_WINDOW_SEC) return { ok: false, error: 'rename_window_closed' };
  const res = ensureRes(c);
  const hufu = Number(res.hufu) || 0;
  if (hufu < RENAME_COST) return { ok: false, error: 'hufu_not_enough', cost: RENAME_COST, hufu };
  res.hufu = hufu - RENAME_COST;
  c.name = nm;
  c.renameUsed = 1;
  c.renameAt = nowSec;
  c.changeNameTime = nowSec;
  saveChars(c);
  return { ok: true, char: c, cost: RENAME_COST, hufu: res.hufu };

  });
}
module.exports.renameCharacter = renameCharacter;
module.exports.RENAME_COST = RENAME_COST;

function upsertCharacter(char) {
  allChars()[key(char.userid, char.serverId)] = char;
  saveChars(char);
  return char;
}

function deleteCharacter(userid, serverId) {
  return landScope.run(serverId, () => {
  delete allChars()[key(userid, serverId)];
  saveChars();
  // 联动清理该角色在全局领地表 data/lands.json 的领地。
  // 否则删号后旧地块残留，同 uid 新建角色会「继承」旧号打下的地，表现为新号在别的大洲有土地。
  // 匹配口径与 occupiedLandProgress 一致：owner=uid，且领地 serverId 缺失或与传入一致。
  try {
    const l = lands();
    const sid = Number(serverId) || 1;
    let changed = false;
    for (const wid of Object.keys(l)) {
      const land = l[wid] || {};
      if (Number(land.owner) !== Number(userid)) continue;
      if (land.serverId && Number(land.serverId) !== sid) continue;
      delete l[wid];
      changed = true;
    }
    if (changed) saveLands();
  } catch (e) { /* 领地清理失败不影响删号主流程 */ }

  });
}

/* ---------------- 坐标 ---------------- */
const widX = (wid) => Math.floor(Number(wid) / 10000);
const widY = (wid) => Number(wid) % 10000;

function inRect(wid, x1, y1, x2, y2) {
  const x = widX(wid);
  const y = widY(wid);
  const lx = Math.min(x1, x2), hx = Math.max(x1, x2);
  const ly = Math.min(y1, y2), hy = Math.max(y1, y2);
  return x >= lx && x <= hx && y >= ly && y <= hy;
}

/* ---------------- 5026 场景 ----------------
 * 顶层固定 30 段（原服实测），客户端按下标取段，少一段就 IndexError
 *   [0] {}  [1] 玩家  [2] {}  [3] 联盟  [4] {}  [5] {}
 *   [6] 主城详情  [7] []  [8] {}  [9] []  [10] {}  [11] []
 *   [12] {}  [13] {}  [14] 地块详情  [15..29] 空容器
 */
/**
 * 回放模式：直接用原服 5026 当模板（data/tpl5026.json）
 * 只替换玩家 ID / 名字 / 城池 wid，其余原样发出。
 * 别人服务器能渲染主城，就是因为它回放了这份数据。
 */
let _tpl5026 = null;
function replay5026(char, serverId) {
  if (!_tpl5026) {
    const p = path.join(__dirname, '..', 'data', 'tpl5026.json');
    _tpl5026 = JSON.parse(fs.readFileSync(p, 'utf8'));
  }
  const tpl = JSON.parse(JSON.stringify(_tpl5026));
  const OLD_UID = 12771;
  const OLD_WID = 3870472;
  const uid = Number(char.userid);
  const wid = Number(char.cityWid);
  const name = char.name || '主公';

  // 段1：玩家条目
  const p1 = tpl[1];
  const entry = p1[String(OLD_UID)];
  if (entry) {
    delete p1[String(OLD_UID)];
    const row = entry.slice();
    row[0] = name;
    row[1] = wid;
    p1[String(uid)] = row;
  }

  // 段1：清掉其他指向同一座城的玩家（避免两个玩家抢一个 wid）
  for (const k of Object.keys(p1)) {
    const row = p1[k];
    if (Array.isArray(row) && Number(row[1]) === wid && Number(k) !== uid) {
      delete p1[k];
    }
  }

  // 段14：把原玩家城池的地块换成我们的
  const lands = tpl[14];
  const oldLand = lands[String(OLD_WID)];
  if (oldLand) {
    delete lands[String(OLD_WID)];
    if (oldLand[0] && Array.isArray(oldLand[0])) {
      oldLand[0][2] = uid;
      oldLand[0][3] = 1005;      // 势力 id
      oldLand[0][6] = name;
    }
    lands[String(wid)] = oldLand;
    // 3×3 邻居也要改名
    const cx = Math.floor(wid / 10000);
    const cy = wid % 10000;
    for (let dx = -1; dx <= 1; dx++) {
      for (let dy = -1; dy <= 1; dy++) {
        if (dx === 0 && dy === 0) continue;
        const nw = (cx + dx) * 10000 + (cy + dy);
        const l = lands[String(nw)];
        if (l && Array.isArray(l[0]) && l[0][7] === OLD_WID) {
          l[0][2] = uid;
          l[0][7] = wid;
        }
      }
    }
  }

  // 段6：原玩家城池条目改 wid
  for (const k of Object.keys(tpl[6] || {})) {
    const v = tpl[6][k];
    if (Array.isArray(v)) {
      for (let i = 0; i < v.length; i++) {
        if (v[i] === OLD_WID) v[i] = wid;
        if (v[i] === OLD_UID) v[i] = uid;
      }
    }
  }
  return tpl;
}

function mapIdentityData(serverId,rect=null,chars=null) {
  const players = {}, unions = {};
  const unionSys = require('./union');
  // 一次读取同盟列表，避免每个角色都同步检查同盟存档文件。
  const unionById = new Map(unionSys.listUnions().map(u => [Number(u.id), u]));
  for (const c of (chars || listCharacters(serverId))) {
    const u = Number(c.unionId) ? unionById.get(Number(c.unionId)) : null;
    const affiliation = require('./city-siege').affiliation(c);
    players[c.userid] = [c.name || '', Number(c.cityWid) || 0,
      u ? Number(u.id) : 0, affiliation.id, 0, 0, 0, 0, 0, 0, 0, 0,
      null, null, null, 0, 0, 0, 0, 0, 0, '', '', 0];
    if (u) unions[u.id] = [Number(u.id), 0, u.name || ''];
  }
  const camp=require('./taishi-camp');
  const ids={players,unions};
  if(camp.enabled(serverId))for(let id=101;id<=109;id++)
    unions[1900000000+id]=[1900000000+id,0,camp.unionName(id)];
  if(rect)for(const c of camp.near(rect,serverId,25))camp.addIdentity(ids,c);
  else if(camp.at(camp.CAMP.wid,serverId))camp.addIdentity(ids,camp.CAMP);
  return { players, unions };
}

function scenePayload(x1, y1, x2, y2, serverId, viewer = null) {
  return landScope.run(serverId, () => {
  const vision = require('./vision');
  // 整包对照：原样回放能正常渲染的服务器的 5026
  if (process.env.REPLAY_GL40 === '1') {
    try {
      const p = path.join(__dirname, '..', 'data', 'tpl_gl40_5026.json');
      return JSON.parse(fs.readFileSync(p, 'utf8'));
    } catch (e) { /* 回落到默认 */ }
  }
  if (process.env.REPLAY_5026 === '1') {
    const ch = Object.values(allChars()).find((x) => Number(x.serverId) === Number(serverId));
    if (ch) return replay5026(ch, serverId);
  }

  // 本视野内多次循环复用同一份角色列表，避免反复 Object.values+filter。
  const chars = listCharacters(serverId);
  const identity = mapIdentityData(serverId,[x1,x2,y1,y2],chars);
  const playersMap = identity.players;
  const citiesMap = {};
  const landsMap = {};
  let npcCount = 0;

  for (const c of chars) {
    if (!c.cityWid) continue;
    if (!inRect(c.cityWid, x1, y1, x2, y2)) continue;
    if (viewer && !vision.mainCityVisible(viewer, c)) continue;

    // [6] 主城详情：key = cityWid*10+1，33 列
    // 城池用纯 wid 做 key（部队才用 wid*10+5）
    // 段6 只放部队/要塞，**主城不放这里**（原服段6 是 type=4 要塞，别人服务器是 type=25）
    // 主城只在段14 里渲染

    // [14] 地块详情：城池画在地块上，没有这条就不会渲染
    // （JSON key 是字符串，客户端热更 _fix_map_keys 会转成 int）
    // 主城地块：格式与 data/tpl5026.json（原服抓包）段14 逐字段一致：
    //   [0]=1 主城 [1]=1 等级 [2]=userid [3]=force(0) [4]=时间 [5]=facade [6]=名字
    //   [7..12]=0 [13]=建筑列表"建筑ID,等级,..." [14..18]=0 [19]=-1 [20]=0
    //   ★ [13] 是建筑列表，不是 facade3d。空掉它客户端会给每个槽位画 city_scaffold（地基），
    //     实机日志里正是只加载 city_scaffold_01.gim、一栋楼都不请求。
    //   4: [槽位布局, '']  —— 20 个槽位 "槽位ID,建筑配置ID;..."
    const tpl = template();
    const facade = c.facade || tpl.cityFacade || '!1Y+E0;,*,Y~Y~Y~Y~Y~Y~Y~Y~';
    const buildList = buildLevelList(c) || c.cityBuildList || tpl.cityBuildList || CITY_BUILD_LIST;
    const layout = c.buildLayout || tpl.cityBuildLayout || DEFAULT_CITY_SCENE_LAYOUT;
    const ct = c.createTime || Math.floor(Date.now() / 1000);
    const nowTs = Math.floor(Date.now() / 1000);
    // 地图行 [3] 为联盟 ID，地图归属和胜负音效依赖它。
    const cityUnion = mapOwnerUnionId(c.userid, serverId);
    landsMap[c.cityWid] = {
      0: [1, 1, c.userid, cityUnion, ct, facade, c.name || '', 0, 0, 0, 0, 0, 0, 0, buildList,
          0, 0, 0, 0, 0, -1, 0],
      2: [0, 0, 0, 0, 0, ''],
      21: [1, c.durability ?? 1600, c.durabilityMax ?? 1600, nowTs],
      4: [layout, ''],
    };

    // 主城是 3×3：周围 8 格必须有地块数据，[7] 指向主城 wid
    //   0: [5, 0, userid, 0, 0, '', '', 主城wid, 0..., -1, 0]
    //   21: [5, 100, 100, 时间]
    {
      const ccx = Math.floor(Number(c.cityWid) / 10000);
      const ccy = Number(c.cityWid) % 10000;
      for (let dx = -1; dx <= 1; dx++) {
        for (let dy = -1; dy <= 1; dy++) {
          if (dx === 0 && dy === 0) continue;
          const nWid = (ccx + dx) * 10000 + (ccy + dy);
          if (landsMap[nWid]) continue;
          landsMap[nWid] = {
            0: [5, 0, c.userid, cityUnion, 0, '', '', c.cityWid, 0, 0, 0, 0, 0, '', 0, 0, 0, 0, 0, -1, 0],
            2: [0, 0, 0, 0, 0, ''],
            21: [5, 100, 100, nowTs],
          };
        }
      }
    }
  }

  // 每格使用独立的实时耐久与归属，包含跨视野边界的城区。
  const cs=require('./city-siege');
  for(const c of chars)for(const site of cs.sites(c))
    for(const w of [site.wid,...cs.siteTiles(site)])
      if(inRect(w,x1,y1,x2,y2)) {
        if(viewer && site.main && !vision.mainCityVisible(viewer,c)) continue;
        const s={...site,district:w!==site.wid};
        if(cs.view(s,w).released){delete landsMap[w];continue;}
        landsMap[w]=viewer&&!site.main&&!vision.subcityVisible(viewer,site)
          ? vision.hiddenSubcityLand(site,w,module.exports) : siegeSceneRow(s,w);
      }

  // 野外要塞由地图辅助配置生成，始终按 NPC 要塞类型绘制。
  const cityCells = mapLayers.cityCellsInRect(x1, y1, x2, y2);
  for (const [x, y] of cityCells) {
    const w=x*10000+y, city=npcCityAt(w);
    if(city?.wildFort&&!landsMap[w])landsMap[w]=npcSceneRow(city,serverId);
  }

  // 已有占领或战斗状态的城池必须随视野恢复，缩放重进后也保留归属。
  for (const st of require('./npc-siege').touched(serverId)) {
    const w = Number(st.wid);
    if (!inRect(w,x1,y1,x2,y2) || landsMap[w]) continue;
    const city = npcCityAt(w);
    if (city) landsMap[w] = npcSceneRow(city,serverId);
  }

  // 洛阳的 S1 太师外观测试独立于全图 NPC 显示开关。
  for (const city of npcPreviewCities(serverId)) {
    const w = Number(city.wid);
    if (inRect(w,x1,y1,x2,y2) && !landsMap[w]) landsMap[w] = npcSceneRow(city,serverId);
  }
  for (const g of require('./qunxiong-map').near([x1,x2,y1,y2],serverId))
    if (!landsMap[g.wid]) landsMap[g.wid]=npcSceneRow(g,serverId);
  const camp=require('./taishi-camp');
  for(const c of camp.near([x1,x2,y1,y2],serverId))
    if(!landsMap[c.wid])landsMap[c.wid]=npcSceneRow(c,serverId);

  // 地图模板里的 NPC 城池（默认关闭，用 MAP_NPC=1 开启）
  if (process.env.MAP_NPC === '1') {
    const state = mapCityState(serverId);
    const visible=new Map(mapCities().map(c=>[Number(c.wid),c]));
    for (const [x, y] of cityCells) {
      const c = npcCityAt(x * 10000 + y);
      if (c) visible.set(c.wid, c);
    }
    for (const city of visible.values()) {
      const wid = Number(city.wid);
      if (!inRect(wid, x1, y1, x2, y2)) continue;
      if (landsMap[wid]) continue;                     // 玩家主城优先
      const st = npcCityState(city, serverId);
      const durMax = Number(city.durability_max) || 600;
      const durCur = Math.floor(st.durability ?? durMax);
      const owner = Number(st.ownerUid) || 0;
      // 0: [state, level, ownerUid, typeId, ...]  —— state=2 表示普通地块上的建筑
      landsMap[wid] = npcSceneRow(city,serverId);
      npcCount += 1;
    }
  }

  // 玩家已占领的普通地块（data/lands.json）：这是归属染色的来源。
  // 原服 type=2 标准行（tpl5026 段14 实测）：
  //   0=[2, 配置id, ownerUid, force, time, '', '', 0×6, '', 0×4, -1, 0]
  //   2=[0,0,0,0,0,'']
  //   8=开发后资源配置编号，仅真实开发地块携带。
  //   21=[2, 100, 100, time]
  // 客户端 ChunkMsgType.DEVELOPED_LAND=8；归属来自第0项中的userid。
  for (const c of chars) {
    for (const f of c.forts || []) {
      if (inRect(Number(f.wid), x1, y1, x2, y2) && (!viewer || vision.fortVisible(viewer,c,f)))
        landsMap[Number(f.wid)] = require('./fort').scene(c, f);
    }
  }
  const landBucket = lands(serverId);
  for (const w of landStore.landsInRect(serverId, [x1,x2,y1,y2])) {
    if (landsMap[w]) continue;                     // 主城/附属格/NPC 城优先
    const land = landBucket[String(w)];
    if (!land) continue;
    landsMap[w] = landMapRow(w,land,serverId);
  }

  // ★ 段6 = 地图上的部队（原服 tpl5026 段6 三条记录：key=armyId，值=部队场景行）。
  //   以前这里恒空，所以「在外面的部队」在地图上一律没有建模 —— 只有行军瞬间
  //   走 5028 推过一次，队伍停下来（停留/驻守）就消失了。
  //   静止部队的写法：lastWid = targetWid = 所在地，begin/end 给过去时间，
  //   这样客户端按任意比例插值位置都不动，正好钉在地块上。
  for (const ch of chars) {
    if (!ch || !Array.isArray(ch.armies) || !ch.armies.length) continue;
    for (const a of ch.armies) {
      if (!a) continue;
      const st = Number(a.state) || 0;
      const wid = Number(a.resideWid) || Number(ch.cityWid) || 0;
      if (!wid) continue;
      // 在家待命不画（原服段6 也没有待命部队）
      if (st === ARMY_STATE.IDLE && wid === Number(ch.cityWid)) continue;
      const moving = (ch.marches || []).find(m => Number(m.armyId) === Number(a.armyId));
      if (viewer && !vision.seesArmy(viewer,ch,a,moving)) continue;
      if (moving ? !vision.routeInViewport(moving,[x1,x2,y1,y2]) : !inRect(wid,x1,y1,x2,y2)) continue;
      citiesMap[Number(a.armyId)] = moving
        ? marchSceneRow(moving, ch, a) : staySceneRow(ch, a, wid);
    }
  }

  for(const s of camp.squads(serverId,Math.floor(Date.now()/1000),module.exports,[x1,x2,y1,y2])){
    if(s.phase==='home')continue;
    const visible=s.phase==='hold'?inRect(s.target,x1,y1,x2,y2):
      vision.routeInViewport(s.march,[x1,x2,y1,y2]);
    if(visible)citiesMap[s.armyId]=camp.sceneRow(s,module.exports);
  }

  // 段3 势力（原服：{1005: [1005, 0, '九亿执山河']}）
  const forceMap = identity.unions;
  // 视野外太师营地占领的地块出现在视野包时，身份表必须补齐该营地：
  // 客户端 receiveNewChunkDataParam 按地块 ownerUid 查 players 表，缺人会 KeyError 中断整包地图装配（主城不渲染）。
  for (const _w of Object.keys(landsMap)) {
    const _r = landsMap[_w] && landsMap[_w][0];
    const _o = _r ? Number(_r[2]) : 0;
    if (_o >= 1900000000 && playersMap[_o] === undefined) {
      const _cc = camp.byUid(_o, serverId);
      if (_cc) camp.addIdentity(identity, _cc);
    }
  }

  let militaryStrategies = {};
  try { militaryStrategies = require('./union-military-strategy').mapData(serverId); } catch (_) {}
  return [
    {}, playersMap, {}, forceMap, militaryStrategies, {},
    citiesMap, [], {}, [], {}, [],
    {}, {}, landsMap,
    [], {}, [], 416101790, {}, [],
    {}, {}, {}, [], [], [], [], [], [],
  ];

  });
}

// 主城视野变化时的单城 5028：按同一视野规则生成该 3×3 的真实行，
// 缺格用普通地块行覆盖；敌方主城进入/离开视野时可即时出现/移除模型与名称红点。
function cityVisibilityScene(c, viewer, serverId) {
  const sid = Number(serverId) || Number(c && c.serverId) || 1;
  const wid = Number(c && c.cityWid) || 0;
  if (!wid) return sceneChange(0, 0, 0, { noLand: true, serverId: sid });
  return landScope.run(sid, () => {
    const x = Math.floor(wid / 10000), y = wid % 10000;
    const sub = scenePayload(x - 1, y - 1, x + 1, y + 1, sid, viewer);
    const scene = sceneChange(wid, 0, 0, { noLand: true, serverId: sid });
    scene[1] = sub[1] || {};
    scene[3] = sub[3] || {};
    scene[14] = {};
    for (const [w, row] of Object.entries(sub[14] || {})) {
      const wx = Math.floor(Number(w) / 10000), wy = Number(w) % 10000;
      if (Math.abs(wx - x) <= 1 && Math.abs(wy - y) <= 1) scene[14][w] = row;
    }
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      const w = (x + dx) * 10000 + (y + dy);
      if (scene[14][w]) continue;
      const land = getLand(w, sid);
      scene[14][w] = landMapRow(w, land && (!land.serverId || Number(land.serverId) === sid) ? land : { level: 1 }, sid);
    }
    return scene;
  });
}

/* ---------------- 建筑升级 ---------------- */
/**
 * 城内建筑升级消耗表。
 * 来源：客户端 assets/script.npk → db_data/cfg/tb_cfg_build_cost.py（赛季 1 无后缀版本），
 * 由 tools/parse_build_cost.py 从 marshal 常量池还原，覆盖 38 个建筑、264 条等级行。
 * 结构：{ "建筑ID": { "等级": { cost: {wood,stone,iron}, time } } }
 * 等级语义：level N = 「升到 N 级」的消耗。
 */
const BUILD_COST_FILE = path.join(DATA_DIR, 'build_cost.json');
let _buildCost = null;

function buildCostTable() {
  if (_buildCost) return _buildCost;
  try {
    _buildCost = JSON.parse(fs.readFileSync(BUILD_COST_FILE, 'utf8'));
  } catch (e) {
    console.log(`[WORLD] 读取 build_cost.json 失败：${e.message}，建筑升级将不扣资源`);
    _buildCost = {};
  }
  return _buildCost;
}

/**
 * 取「升到 targetLevel」的消耗。
 * 配置缺该等级时回退到不超过目标等级的最高已知等级（cfg_build 的 max_level 与
 * cost 表不总是一致，例如 30 号建筑 cap=19 但 cost 只给到 10 级）。
 * 返回 null 表示这个建筑完全没有消耗配置。
 */
function buildUpgradeCost(buildId, targetLevel) {
  const t = buildCostTable()[String(buildId)];
  if (!t) return null;
  const hit = t[String(targetLevel)];
  if (hit && hit.cost) return hit.cost;
  const lower = Object.keys(t)
    .map(Number)
    .filter((l) => Number.isFinite(l) && l <= Number(targetLevel) && t[String(l)] && t[String(l)].cost)
    .sort((a, b) => b - a);
  return lower.length ? t[String(lower[0])].cost : null;
}

/** 建造耗时必须来自精确等级配置，缺失配置拒绝施工。 */
function buildUpgradeSeconds(buildId, targetLevel) {
  const row = (buildCostTable()[String(buildId)] || {})[String(targetLevel)];
  return Number(row && row.time) > 0 ? Math.trunc(Number(row.time)) : 0;
}

/**
 * 把请求里的 cityWid 归一化成「本角色确实有的城」。
 * ★ 客户端的建造报文首元素是城池 wid，但单城角色偶尔会传陌生值/脏值。
 *   若直接采用，会在存档里造出一座幽灵城的同名建筑，之后 ensureCityBuilds
 *   按 buildId 去重只会认其中一行，设施界面数值就会错乱。
 *   未知城一律退回主城（分城建筑一旦存在，就被认作已知城）。
 */
function normalizeBuildCity(c, cityWid) {
  const main = Number(c && c.cityWid) || 0;
  const want = Number(cityWid) || 0;
  if (!want || want === main) return main;
  const known = ((c && c.builds) || []).some((x) => Number(x.cityWid) === want);
  return known ? want : main;
}

/**
 * 在角色建筑里找某个建筑行。
 * ★ 一个角色名下可以有多座城，每座城都有 buildId=30（兵营）；只按 buildId
 *   查找会命中数组里第一个（通常是主城），分城建筑就会改错行。
 * @param {number} [cityWid] 城池 wid；缺省/未知时按主城匹配
 */
function findBuildRow(c, buildId, cityWid) {
  const bid = Number(buildId);
  const cand = ((c && c.builds) || []).filter((x) => Number(x.buildId) === bid);
  if (!cand.length) return null;
  const main = Number(c && c.cityWid) || 0;
  const want = normalizeBuildCity(c, cityWid);
  return cand.find((x) => Number(x.cityWid) === want)
    || cand.find((x) => !Number(x.cityWid) && want === main) || null;
}

function upgradeBuild(userid, serverId, buildId, maxLevel, cityWid, count = 1) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const b = findBuildRow(c, buildId, cityWid);
  if (!b) return { ok: false, error: 'build_not_found' };
  if (Number(b.state)) return { ok: false, error: 'build_busy', build: b, char: c };
  // 上限来自客户端 tb_cfg_build 的 city_type + build_id 配置。
  const cityType = Number(b.cityType)
    || (Number(b.cityWid) === Number(c.cityWid) ? Number(c.cityType) : 0)
    || 1;
  const cap = cityBuildLevelCap(cityType);
  const top = Number(maxLevel) || Number(cap[Number(buildId)]) || 1;
  const lv = Math.max(0, Number(b.level) || 0);
  if (lv >= top) {
    return { ok: false, error: 'max_level', maxLevel: top, build: b, char: c };
  }

  // 连升最多三级，每一级使用自己的配置。达到上限时只安排可升的等级。
  const requested = Math.max(1, Math.min(3, Math.trunc(Number(count)) || 1));
  const steps = [];
  for (let target = lv + 1; target <= Math.min(top, lv + requested); target++) {
    const row = (buildCostTable()[String(buildId)] || {})[String(target)];
    const seconds = buildUpgradeSeconds(buildId, target);
    if (!row || !row.cost || !seconds)
      return { ok: false, error: 'build_cost_missing', build: b, char: c };
    const baseStep = { level: target, seconds, cost: { ...row.cost } };
    steps.push({ ...baseStep, policyBase: true });
  }

  // 官方口径：只预扣当前这一级的资源；后续等级开始施工时才扣，资源不足则计划中止。
  tickRes(c, { persist: false });
  const res = ensureRes(c);
  const resBefore = {
    wood: Number(res.wood) || 0,
    stone: Number(res.stone) || 0,
    iron: Number(res.iron) || 0,
    food: Number(res.food) || 0,
  };
  const first = require('./policy-effects').buildStep(c, {wid:Number(b.cityWid)||Number(c.cityWid), buildId, upgrade:lv>0}, steps[0]);
  const cost = first.cost;
  const lack = {};
  for (const k of ['wood', 'stone', 'iron', 'food']) {
    const need = Number(cost[k]) || 0;
    const have = Number(res[k]) || 0;
    if (need > 0 && have < need) lack[k] = { need, have };
  }
  if (Object.keys(lack).length) {
    return { ok: false, error: 'res_not_enough', cost, lack, build: b, char: c, res };
  }
  for (const k of ['wood', 'stone', 'iron', 'food']) {
    const need = Number(cost[k]) || 0;
    if (need > 0) res[k] = Math.max(0, (Number(res[k]) || 0) - need);
  }

  steps.shift();
  b.previousLevel = lv;
  b.paidCost = { ...first.cost };
  b.level = first.level;
  b.state = 1;
  b.endTime = Math.floor(Date.now() / 1000) + first.seconds;
  if (steps.length) b.upgradeQueue = steps;
  else delete b.upgradeQueue;
  syncCityArmyUnlocks(c);
  saveCharsSoon(100);
  return { ok: true, build: b, char: c, cost, res, resBefore,
    durationSeconds: first.seconds + steps.reduce((sum, step) => sum + require('./policy-effects').buildStep(c, {wid:Number(b.cityWid)||Number(c.cityWid), buildId, upgrade:true}, step).seconds, 0),
    upgradeCount: steps.length + 1, durationInferred: false };

  });
}

/* ---------------- 武将库 ---------------- */
/** 抽到的武将入库，返回武将实例 */
function addHero(userid, serverId, heroId, options = {}) {
  return landScope.run(serverId, () => {
  // 批量发卡时复用已校验的角色，避免每张卡重复扫描整个武将库。
  const supplied = options.character;
  const c = supplied && Number(supplied.userid) === Number(userid) && Number(supplied.serverId) === Number(serverId)
    ? supplied : getCharacter(userid, serverId);
  if (!c) return null;
  c.heroes = c.heroes || [];
  // 实例 id：6 位，避开已有
  const used = options._usedHeroIds instanceof Set
    ? options._usedHeroIds
    : new Set(c.heroes.map((h) => Number(h.id)));
  let id = 0;
  for (let i = 0; i < 200; i++) {
    id = 100000 + Math.floor(Math.random() * 899999);
    if (!used.has(id)) break;
  }
  const initialLevel = Math.max(1, Math.min(50, Math.trunc(Number(options.level) || 1)));
  const hero = {
    id,
    heroId: Number(heroId),
    level: initialLevel,
    energy: require('./hero-energy').MAX,
    energyTime: Math.floor(Date.now() / 1000),
    exp: 0,
    advanceNum: 0,
    armyId: 0,        // 0 = 未上阵
    state: 0,
    // 兵力：新卡带 0 兵，上限按 hero_ref 折算（1 级约 100~300），
    // 与 schema99991 的 hp_max 公式同源，避免入伍时上限被征兵数覆盖成 300。
    hp: 100,
    hpMax: heroHpMax({ heroId: Number(heroId), level: initialLevel }, c),
    skills: heroInitialSkills(heroId),
    awakeState: 0,
    getTime: Math.floor(Date.now() / 1000),
  };
  require('./hero-card-record').remember(c, hero.heroId);
  c.heroes.push(hero);
  used.add(id);
  if (!options.deferSave) saveChars(c);
  return { hero, char: c };

  });
}

/* ---------------- 武将属性点 / 进阶（协议 80 / 85 / 83） ----------------
 *
 * 硬证据（8.3.8 原服会话日志 2026-12-03）：
 *   SEND HERO_CONFIG_POINTS(80) [heroid_u,p1,p2,p3,p4] → RECV None
 *   90005 推 Tb_hero 列 17/18/19/20（攻/防/谋/速）+ 列 15 point_left，
 *   同时 Tb_hero_temp 列 18 = '0,p1,p2,p3,p4;'
 *   同一武将 15:36:37→15:37:01 加 15 点谋略，列 19 从 7700→9200 → 每点 100。
 *
 * 本服自定义部分（原服没抓到，可改 data/hero_advance.json）：
 *   每到10/20/30/40/50级男将+10点、女将+15点；进阶每次+10点，不自动增加百分比属性。
 */
const HERO_ADV_FILE = path.join(DATA_DIR, 'hero_advance.json');
const HERO_ADV_DEFAULT = {
  pointPerLevel: 0,
  pointLevelInterval: 10,
  malePointsPerMilestone: 10,
  femalePointsPerMilestone: 15,
  statPerPoint: 100,
  maxPointLevel: 50,
  pointPlanPrefix: 0,
  pointPerAdvance: 10,   // 每进阶 1 阶额外给 10 个自分配属性点（用户口径 2026-12-09）
  advance: { maxTimes: 5, hufuCost: [100, 300, 700, 1500, 3000], statBonusPerTime: 0 },
};
let heroAdvCache = null;
let heroAdvCheckedAt = 0;

function heroAdvanceCfg() {
  const now = Date.now();
  if (heroAdvCache && now - heroAdvCheckedAt < 1000) return heroAdvCache.cfg;
  heroAdvCheckedAt = now;
  try {
    const st = fs.statSync(HERO_ADV_FILE);
    if (heroAdvCache && heroAdvCache.mtime === st.mtimeMs) return heroAdvCache.cfg;
    const raw = JSON.parse(fs.readFileSync(HERO_ADV_FILE, 'utf8'));
    const cfg = Object.assign({}, HERO_ADV_DEFAULT, raw);
    cfg.advance = Object.assign({}, HERO_ADV_DEFAULT.advance, raw.advance || {});
    heroAdvCache = { mtime: st.mtimeMs, cfg };
    return cfg;
  } catch (e) {
    return HERO_ADV_DEFAULT;
  }
}
function resetHeroAdvanceCfg() { heroAdvCache = null; heroAdvCheckedAt = 0; }

/** 4 项已分配点数（攻/防/谋/速；destroy 不在客户端加点范围） */
function heroPointAttrs(h) {
  const a = Array.isArray(h && h.attrs) ? h.attrs : [0, 0, 0, 0];
  return [0, 1, 2, 3].map((i) => Math.max(0, Math.trunc(Number(a[i]) || 0)));
}

function heroPointTotal(h) {
  return require('./hero-attributes').pointTotal(h || {});
}

function heroPointLeft(h) {
  const a = heroPointAttrs(h);
  return Math.max(0, heroPointTotal(h) - a.reduce((x, y) => x + y, 0));
}

/** 第 i 维的最终加成值 = 本将成长值 × 等级 + 已分配点数 × 100（基础值由客户端配置另加） */
const HERO_STAT_KEYS = ['attack_add', 'defence_add', 'intel_add', 'speed_add', 'destroy_add'];
function heroStatAdd(h, i) {
  return require('./hero-attributes').add(h || {}, i);
}

/** 90005 推送：Tb_hero 五维/剩余点/进阶数 + Tb_hero_temp 加点方案串 */
function heroPointPushes(h) {
  const c = heroAdvanceCfg();
  const a = heroPointAttrs(h);
  const plan = [Number(c.pointPlanPrefix) || 0].concat(a).join(',') + ';';
  return [
    [2, 'Tb_hero', [
      0, h.id,
      3, Number(h.armyId) || 0,
      15, heroPointLeft(h),
      16, Number(h.cleanPointTime) || 0,
      17, heroStatAdd(h, 0),
      18, heroStatAdd(h, 1),
      19, heroStatAdd(h, 2),
      20, heroStatAdd(h, 3),
      21, heroStatAdd(h, 4),
      29, Number(h.advanceNum) || 0,
    ]],
    [2, 'Tb_hero_temp', [0, h.id, 18, plan]],
  ];
}

/** 分配属性点：adds 是本次「新增」的 4 项点数（不是总点数） */
function configHeroPoints(userid, serverId, heroidU, adds) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, reason: '角色不存在' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroidU));
  if (!h) return { ok: false, reason: '武将不存在' };
  const vals = [0, 1, 2, 3].map((i) => Math.max(0, Math.trunc(Number(Array.isArray(adds) ? adds[i] : 0) || 0)));
  const current = heroPointAttrs(h);
  const total = heroPointTotal(h);
  const left = heroPointLeft(h);
  const sum = vals.reduce((x, y) => x + y, 0);
  if (!sum) return { ok: false, reason: '没有可分配的点数', left, hero: h };
  // 实测客户端 80 的 4 项是「本次新增点数」：例如速度已 +80 剩 10 点时，
  // 谋略点「最大」发送的是 [0,0,10,0]，必须在现有分配上累加，不能覆盖已有四项。
  if (sum > left) return { ok: false, reason: `可分配点数不足（剩 ${left}，要 ${sum}）`, left, hero: h };
  h.attrs = current.map((v, i) => v + vals[i]);
  c.taskCounters = c.taskCounters || {};
  c.taskCounters.heroPointAllocations = (Number(c.taskCounters.heroPointAllocations) || 0) + 1;
  // clean_point_time 只记录上次洗点时间，配点不改它（否则客户端会误判洗点在冷却中）。
  saveChars(c);
  return {
    ok: true, hero: h, char: c,
    pushes: heroPointPushes(h),
    left: heroPointLeft(h), attrs: h.attrs,
    note: `分配 ${vals.join('/')} 点，剩 ${heroPointLeft(h)} 点`,
  };

  });
}

/** 洗点：全部点数退回，4096 之外的 attr 不动 */
function resetHeroPoints(userid, serverId, heroidU) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, reason: '角色不存在' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroidU));
  if (!h) return { ok: false, reason: '武将不存在' };
  const before = heroPointAttrs(h).reduce((x, y) => x + y, 0);
  if (!before) return { ok: false, reason: '该武将未分配属性点', hero: h };
  // 洗点前保留旧存档中已有的分配记录。
  c.taskCounters = c.taskCounters || {};
  c.taskCounters.heroPointAllocations = Math.max(1, Number(c.taskCounters.heroPointAllocations) || 0);
  h.attrs = [0, 0, 0, 0];
  h.cleanPointTime = Math.floor(Date.now() / 1000);
  saveChars(c);
  return {
    ok: true, hero: h, char: c,
    pushes: heroPointPushes(h),
    left: heroPointLeft(h), refunded: before,
    note: `洗点退回 ${before} 点`,
  };

  });
}

/**
 * 武将进阶（协议 83 HERO_ADVANCE）。
 * ★ 原服硬证据（8.3.8 log_old_2 08:04:14）：
 *   SEND [1017101, [1298400]]  →  RECV null，同一帧 90005：
 *     [3,'Tb_hero',1298400], [3,'Tb_hero_temp',1298400],   ← 材料卡被吃掉
 *     [2,'Tb_hero',[0,1017101,...,29,4,...,21,4700,...]],   ← 目标卡 advance_num+1、五维提升
 *     [2,'Tb_hero_temp',[0,1017101,18,'0,25,0,0,30;']]
 *   即 p[0] 是**目标卡**、p[1] 是**同名材料卡**。旧实现把 p[1][0] 当目标卡，
 *   进阶加在材料卡上；还推了一条双层包装的 Tb_user 更新，客户端
 *   db_data_change._convertToChangeDictFormat 抛 IndexError 崩掉 → 表现为「进阶没反应」。
 * 本服按原服口径吃同名卡，不再扣虎符。
 * @param {number} heroidU 目标卡 uid（83 的 p[0]）
 * @param {number[]} materialUids 材料卡 uid 列表（83 的 p[1]）
 */
function advanceHero(userid, serverId, heroidU, materialUids) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, reason: '角色不存在' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroidU));
  if (!h) return { ok: false, reason: '武将不存在' };
  const ids = (Array.isArray(materialUids) ? materialUids : [materialUids])
    .map(Number).filter((x) => x > 0);
  if (!ids.length) return { ok: false, reason: '未选择进阶材料卡' };
  const cfg = heroAdvanceCfg().advance || {};
  const adv = Math.max(0, Number(h.advanceNum) || 0);
  const max = Number(cfg.maxTimes) || 5;
  if (adv >= max) return { ok: false, reason: `已达进阶上限 ${max}`, hero: h };

  const materials = [];
  const seen = new Set();
  for (const uid of ids) {
    if (uid === Number(h.id)) return { ok: false, reason: '不能用目标卡自己进阶', hero: h };
    if (seen.has(uid)) continue;
    seen.add(uid);
    const m = (c.heroes || []).find((x) => Number(x.id) === uid);
    if (!m) return { ok: false, reason: `材料卡 ${uid} 不存在`, hero: h };
    if (Number(m.heroId) !== Number(h.heroId)) return { ok: false, reason: '只能用同名武将卡进阶', hero: h };
    if (Number(m.armyId)) return { ok: false, reason: `材料卡 ${uid} 已上阵`, hero: h };
    materials.push(m);
  }
  // ★ 2026-12-24 晚用户口径：一次可放多张同名材料卡，全部消耗，按总卡数折算进阶——
  //   未进阶卡 = 1 张本体；N 红卡整张消耗 = 1+N 张；总和超过目标剩余阶数时，
  //   超额部分退回一张 (leftoverCopies-1) 红同名卡，不凭空吞卡。
  const totalCopies = materials.reduce((n, m) => n + 1 + Math.max(0, Number(m.advanceNum) || 0), 0);
  const steps = Math.min(totalCopies, max - adv);
  const leftoverCopies = Math.max(0, totalCopies - steps);
  const removed = materials.map((m) => Number(m.id));
  const removedSet = new Set(removed);
  c.taskCounters = c.taskCounters || {};
  const priorAdvances = (c.heroes || []).reduce((n, x) => n + Math.max(0, Number(x.advanceNum) || 0), 0);
  c.taskCounters.heroAdvances = Math.max(Number(c.taskCounters.heroAdvances) || 0, priorAdvances) + steps;
  h.advanceNum = adv + steps;
  for (const m of materials) require('./hero-card-record').remember(c, m.heroId);
  c.heroes = (c.heroes || []).filter((x) => !removedSet.has(Number(x.id)));

  // 上限溢出的部分不能凭空消失：退回一张 (leftoverCopies-1) 红的同名卡。
  let refund = null;
  if (leftoverCopies > 0) {
    const added = addHero(c.userid, c.serverId || serverId, h.heroId, { level: 1, deferSave: true });
    if (added && added.hero) {
      added.hero.advanceNum = leftoverCopies - 1;
      added.hero.getTime = Math.floor(Date.now() / 1000);
      refund = added.hero;
    }
  }
  saveChars(c);

  // 推送形状严格对齐原服：先删材料卡两张表，再更新目标卡属性/进阶数。
  const pushes = [];
  for (const uid of removed) {
    pushes.push([3, 'Tb_hero', uid]);
    pushes.push([3, 'Tb_hero_temp', uid]);
  }
  if (refund) {
    try {
      const row = require('./schema99991').heroRows(c, [refund])[0];
      if (row) pushes.push([1, 'Tb_hero', row]);
    } catch (_) { /* 推送失败不影响存档 */ }
  }
  pushes.push(...heroPointPushes(h));
  return {
    ok: true, hero: h, char: c, pushes, removed, steps,
    refund: refund ? { id: refund.id, advanceNum: refund.advanceNum } : null,
    note: `武将 ${h.heroId} 进阶 ${adv}→${h.advanceNum} 阶（消耗 ${removed.length} 张材料卡，折算 ${totalCopies} 张`
      + `${refund ? `，返还 ${refund.advanceNum} 红卡 ${refund.id}` : ''}）`,
  };

  });
}

/* ---------------- 战法经验（武将卡转化，协议 74 SKILL_TRANSFORM） ---------------- */
/**
 * 手动战法转化（74）星级 → 经验。
 * ★ 原服硬证据（8.3.8 日志 13:17:01 SEND/RECV SKILL_TRANSFORM(74)）：
 *   一次转 8 张，其中 100717=4★、100706=5★、其余 6 张 3★；
 *   RECV 每张给 48（唯一一张 96 = 48+48 暴击），**不按星级分档**。
 *   所以 4★/5★ 本来就能转化，不能照猜的 30/100/300。
 * 抽卡结果页（301）重复卡的自动转化另有一套档位：1★12 / 2★24 / 3★24，
 *   见 DRAW_DUP_EXP，4★/5★ 重复原服作为新卡返回，不走转化行。
 * 可用 data/skill_transform.json 覆盖，便于按原服数值校准。
 */
const SKILL_EXP_DEFAULT = { 1: 12, 2: 24, 3: 48, 4: 48, 5: 48 };
const DRAW_DUP_EXP = { 1: 12, 2: 24, 3: 24 };
let skillExpCache = null;

function skillExpTable() {
  if (skillExpCache) return skillExpCache;
  const t = readJson(path.join(DATA_DIR, 'skill_transform.json'), null);
  skillExpCache = Object.assign({}, SKILL_EXP_DEFAULT, (t && typeof t === 'object') ? t : {});
  return skillExpCache;
}

function skillExpOfStar(star) {
  const v = Number(skillExpTable()[String(star)]);
  return Number.isFinite(v) && v > 0 ? v : SKILL_EXP_DEFAULT[3];
}

/** 抽卡重复卡自动转化经验；4★/5★ 返回 0 = 不转（作为新卡入库） */
function drawDupExpOfStar(star) {
  const v = Number(DRAW_DUP_EXP[Number(star)]);
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/**
 * 转化武将卡 → 战法经验（客户端「转化」按钮走的 74 号协议）。
 * 规则：
 *   - 只能转未上阵的武将，上阵中的跳过（客户端本来也不给选）
 *   - 同一批去重、不存在的 uid 忽略 → 重复提交不会二次加经验
 *   - 经验按武将星级换算，累加到 res.skill（对应 Tb_user_res.skill_value_cur）
 * @returns {{ok:boolean, error?:string, removed:Array, exp:number, skill:number, char?:object}}
 */
function transformHeroes(userid, serverId, heroUids) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found', removed: [], exp: 0, skill: 0 };
  const res = ensureRes(c);
  const ids = (Array.isArray(heroUids) ? heroUids : [heroUids])
    .map((x) => Number(x)).filter((x) => x > 0);
  if (!ids.length) {
    return { ok: false, error: 'empty_list', removed: [], exp: 0, skill: Number(res.skill || 0) };
  }
  c.heroes = c.heroes || [];
  const inArmy = new Set();
  for (const a of c.armies || []) {
    for (const k of ['front', 'middle', 'base', 'counsellor']) {
      const v = Number(a[k]);
      if (v) inArmy.add(v);
    }
  }
  const removed = [];
  let exp = 0;
  for (const uid of new Set(ids)) {
    const idx = c.heroes.findIndex((h) => Number(h.id) === uid);
    if (idx < 0) continue;
    if (inArmy.has(uid)) continue;
    const h = c.heroes[idx];
    const star = Number(heroStars()[String(h.heroId)]) || 3;
    const gain = skillExpOfStar(star);
    exp += gain;
    require('./hero-card-record').remember(c, h.heroId);
    c.heroes.splice(idx, 1);
    removed.push({ uid, heroId: Number(h.heroId), star, gain });
  }
  if (!removed.length) {
    return { ok: false, error: 'no_valid_hero', removed, exp: 0, skill: Number(res.skill || 0) };
  }
  res.skill = Number(res.skill || 0) + exp;
  saveChars(c);
  return { ok: true, removed, exp, skill: res.skill, char: c };

  });
}

/* ---------------- 战法研究 / 进阶（协议 75/76）：消耗武将卡换战法研究进度 ----------------
 * 原服 8.3.8 抓包硬证据：
 *   75 SKILL_RESEARCH [heroUid, skillId, false] → recv null + 90005
 *        [1,'Tb_user_skill',[id,skillId,userid,'',0,1,10,1,1,0,0,0,0]] 插新行(researched_num=1,progress=10)
 *        [3,'Tb_hero',heroUid] + [3,'Tb_hero_temp',heroUid] 删贡献的武将卡
 *   76 SKILL_IMPROVE [skillId,[cardUids...]] → recv <progress> + 90005
 *        [2,'Tb_user_skill',[0,skill_id_u,6,<progress>]] 更新列6 research_progress
 *        删掉作为材料的武将卡
 * 研究进度存 char.researchedSkills[skillId]={num,progress}，由 schema99991 合成 Tb_user_skill。
 */
function ensureResearched(c) {
  if (!c.researchedSkills || typeof c.researchedSkills !== 'object') c.researchedSkills = {};
  return c.researchedSkills;
}

/** 研究战法的稳定主键（99991 生成与 75/76 增量推送共用，避免主键漂移） */
function researchedSkillUid(skillId) {
  return 910000000 + (Number(skillId) % 1000000);
}

/**
 * 消耗一张武将卡。官方 2021-12-15 调整：
 *   已进阶的武将卡被当作素材消耗时（觉醒/兵种解锁/战法研究/兵种进阶等），按本次需要数量扣进阶数，
 *   剩余进阶数的卡以「素材卡」形态返还（Lv.1、未觉醒、无战法、未上阵）；进阶数不足需要数量才整卡吞掉。
 *   例：满红（进阶 5）五星卡拆解战法 → 只用掉 1 张的量，返还一张进阶 4 的 Lv.1 同款卡。
 */
function consumeHeroMaterial(c, serverId, heroUid, need = 1) {
  return landScope.run(serverId, () => {
  const idx = (c.heroes || []).findIndex((h) => Number(h.id) === Number(heroUid));
  if (idx < 0) return { consumed: false, refund: null, card: null };
  const card = c.heroes[idx];
  const adv = Math.max(0, Number(card.advanceNum) || 0);
  const needN = Math.max(1, Number(need) || 1);
  require('./hero-card-record').remember(c, card.heroId);
  c.heroes.splice(idx, 1);
  if (adv + 1 <= needN) return { consumed: true, refund: null, card };
  // 总张数 = 进阶数 + 1；消耗 needN 张后剩余的卡里，返还卡的进阶数 = 剩余张数 - 1
  const out = addHero(c.userid, Number(serverId) || Number(c.serverId) || 1, card.heroId,
    { level: 1, deferSave: true });
  const refund = out && out.hero;
  if (refund) {
    refund.advanceNum = adv + 1 - needN - 1;
    refund.getTime = Math.floor(Date.now() / 1000);
  }
  return { consumed: true, refund, card };

  });
}

/** 判断武将是否在部队中（在则不能作为材料消耗） */
function heroInArmy(c, uid) {
  uid = Number(uid);
  for (const a of c.armies || []) {
    for (const k of ['front', 'middle', 'base', 'counsellor']) {
      if (Number(a[k]) === uid) return true;
    }
  }
  return false;
}

/** 75 战法研究：消耗 1 张未上阵武将卡，为该战法新增/推进研究记录 */
function researchSkill(userid, serverId, heroUid, skillId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found', removed: [] };
  heroUid = Number(heroUid); skillId = Number(skillId);
  if (!skillId || !skillTable()[String(skillId)]) return { ok: false, error: 'skill_not_found', removed: [] };
  c.heroes = c.heroes || [];
  const idx = c.heroes.findIndex((h) => Number(h.id) === heroUid);
  if (idx < 0) return { ok: false, error: 'hero_not_found', removed: [] };
  if (heroInArmy(c, heroUid)) return { ok: false, error: 'hero_in_army', removed: [] };
  const h = c.heroes[idx];
  const collection = require('./hero-exchanges').bySkillId(skillId);
  const collectionCard = require('./hero-exchanges').byHeroId(h.heroId);
  if ((collection && Number(h.heroId) !== collection.heroId) ||
      (collectionCard && collectionCard.skillId !== skillId))
    return { ok: false, error: 'skill_material_mismatch', removed: [] };
  const r = ensureResearched(c);
  const cur = r[String(skillId)] || { num: 0, progress: 0 };
  cur.num = Number(cur.num) || 0;
  cur.progress = Number(cur.progress) || 0;
  if (r[String(skillId)] || skillLibrary(c).has(skillId)) {
    return { ok: false, error: 'max_research', removed: [], skillId, progress: cur.progress };
  }
  if (!skillResearchCfg()[String(skillId)]) return { ok: false, error: 'skill_not_researchable', removed: [] };
  cur.num += 1;
  cur.progress = Math.min(100, cur.progress + 10);
  r[String(skillId)] = cur;
  // 已进阶的卡只扣 1 张的量，剩余进阶返还成 Lv.1 素材卡（官方 2021-12-15 规则）
  const take = consumeHeroMaterial(c, serverId, heroUid, 1);
  const refunded = take.refund
    ? [{ uid: Number(take.refund.id), heroId: Number(take.refund.heroId), advanceNum: Number(take.refund.advanceNum) || 0, hero: take.refund }]
    : [];
  saveChars(c);
  return { ok: true, char: c, skillId, num: cur.num, progress: cur.progress,
    removed: [{ uid: heroUid, heroId: Number(h.heroId) }], refunded };

  });
}

// 进阶材料进度。普通四星取战法配置的 normal_exp，五星为 30。
// 指定材料四星的 30% 来自原服 76 回包记录。
let skillResearchCfgCache = null;
function skillResearchCfg() {
  if (!skillResearchCfgCache) {
    skillResearchCfgCache = readJson(path.join(DATA_DIR, 'skill_research.json'), {});
  }
  return skillResearchCfgCache;
}

function skillImproveProgress(skillId, heroId) {
  const cfg = skillResearchCfg()[String(skillId)] || {};
  const star = Number(heroStars()[String(heroId)]);
  if (star === 5) return 30;
  if (star === 4 && Array.isArray(cfg.improve_heroid) &&
      cfg.improve_heroid.some((id) => Number(id) === Number(heroId))) return 30;
  const normal = Number(cfg.normal_exp);
  return Number.isFinite(normal) && normal > 0 ? normal : 5;
}

/** 76 战法进阶：消耗一批未上阵武将卡，推进该战法研究进度到 100 */
function improveSkill(userid, serverId, skillId, cardUids) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found', removed: [], progress: 0 };
  skillId = Number(skillId);
  if (!skillId || !skillTable()[String(skillId)]) return { ok: false, error: 'skill_not_found', removed: [], progress: 0 };
  const ids = (Array.isArray(cardUids) ? cardUids : [cardUids]).map(Number).filter((x) => x > 0);
  const r = ensureResearched(c);
  const cur = r[String(skillId)] || { num: 1, progress: 0 };
  const before = Number(cur.progress) || 0;
  c.heroes = c.heroes || [];
  const removed = [];
  const refunded = [];
  for (const uid of new Set(ids)) {
    if (cur.progress >= 100) break;
    const card = c.heroes.find((h) => Number(h.id) === uid);
    if (!card) continue;
    if (heroInArmy(c, uid)) continue;
    // ★ 2026-12-25 用户核对官方口径：战法研究一次可以放多张 5★ 卡（官方攻略：研究【深谋远虑】可一次
    //   消耗 3 个诸葛亮 / 18 张 4★），按提交顺序逐张消耗，进度到 100 即停，后面排队的卡不消耗。
    //   每张按星级给进度（5★=30%），整张卡按张数消耗：N 红 5★ = N+1 张 → 30%×(N+1)。
    // 整张卡按张数消耗（3★/4★ 进阶过的卡同理：张数 × 每张进度）。
    const copies = 1 + Math.max(0, Number(card.advanceNum) || 0);
    const take = consumeHeroMaterial(c, serverId, uid, copies);
    if (!take.consumed) continue;
    removed.push({ uid, heroId: Number(take.card.heroId) });
    if (take.refund) refunded.push({ uid: Number(take.refund.id), heroId: Number(take.refund.heroId),
      advanceNum: Number(take.refund.advanceNum) || 0, hero: take.refund });
    cur.progress = Math.min(100,
      (Number(cur.progress) || 0) + skillImproveProgress(skillId, take.card.heroId) * copies);
  }
  cur.progress = Math.max(0, Math.min(100, Number(cur.progress) || 0));
  cur.num = skillResearchedNum(skillId, cur.progress);
  r[String(skillId)] = cur;
  if (!removed.length) {
    return { ok: false, error: 'no_valid_hero', removed, refunded, progress: before, skillId, char: c };
  }
  saveChars(c);
  return { ok: true, char: c, skillId, num: cur.num, progress: cur.progress, removed, refunded };

  });
}

/* ---------------- 战法学习 / 强化 / 遗忘 / 觉醒（协议 71/70/72/73） ---------------- */
/**
 * 硬证据（原服 8.3.8 会话日志）：
 *   71 SKILL_LEARN [heroUid, skillId, slot] → 90005 更新 Tb_hero 列22='200020,1;200228,1;'
 *   70 SKILL_REINFORCE [heroUid, skillId] → 列22 该战法等级+1，扣 Tb_user_res 列91 skill_value_cur
 * 战法串格式与 schema99991 的 `skill:` 字段一致：每个战法 `id,level;`，按 slot 顺序拼接。
 * 消耗走 data/skill_protocol.json（经验档位取自原服 tb_cfg_skill_level.json）。
 */
let _skillTableCache = null;
function skillTable() {
  if (_skillTableCache) return _skillTableCache;
  try {
    const raw = readJson(path.join(DATA_DIR, 'skill_table.json'), {});
    _skillTableCache = (raw && typeof raw === 'object') ? raw : {};
  } catch (e) {
    _skillTableCache = {};
  }
  const custom = require('./custom-heroes');
  _skillTableCache[String(custom.skillId)] = custom.skill;
  return _skillTableCache;
}

let skillProtoCfgCache = null;
function skillProtoCfg() {
  if (skillProtoCfgCache) return skillProtoCfgCache;
  const def = {
    maxLevel: 10, learnCostByQuality: {}, reinforceCostByQuality: {},
    forgetRefundRate: 0.5, awakeCost: 3000, awakeMinLevel: 5,
  };
  const t = readJson(path.join(DATA_DIR, 'skill_protocol.json'), null);
  skillProtoCfgCache = Object.assign(def, (t && typeof t === 'object') ? t : {});
  return skillProtoCfgCache;
}
function resetSkillProtoCfg() { skillProtoCfgCache = null; }

/** 战法品质档：从 skill_table 的 quality 字段 '4-紫'/'6-红' 取数字部分 */
function skillQuality(skillId) {
  const t = skillTable()[String(skillId)];
  if (!t) return 0;
  const q = Number(String(t.quality || '').split('-')[0]);
  return Number.isFinite(q) && q > 0 ? q : 0;
}
function skillName(skillId) {
  const t = skillTable()[String(skillId)];
  return t ? t.name : String(skillId);
}
function skillLearnCost(skillId) {
  const q = skillQuality(skillId);
  const m = skillProtoCfg().learnCostByQuality;
  return Math.max(0, Number(m[String(q)] ?? m['4'] ?? 0) || 0);
}
function skillReinforceCost(skillId, curLevel) {
  const q = skillQuality(skillId);
  const m = skillProtoCfg().reinforceCostByQuality;
  const arr = m[String(q)] || m['4'] || [];
  const idx = Math.max(0, (Number(curLevel) || 1) - 1);
  return Number(arr[Math.min(idx, arr.length - 1)]) || 320;
}

/** 把 hero.skills 序列化成 Tb_hero 列22 的战法串 */
function heroSkillString(h) {
  return (h.skills || []).map((x) => Number(x && x.id)
    ? `${x.id},${x.level || 1};` : '0,0;').join('');
}

// 原服 learned_hero 为逗号分隔的武将实例 ID，learned_num 为实际携带人数。
function skillLibrary(c) {
  const entries = new Map();
  for (const [key, r] of Object.entries(c.researchedSkills || {})) {
    const id = Number(key);
    if (id > 0 && r) {
      const progress = Math.max(0, Number(r.progress) || 0);
      entries.set(id, { skillId: id, num: skillResearchedNum(id, progress),
        progress, learnedHero: '', learnedNum: 0, holders: [] });
    }
  }
  for (const h of c.heroes || []) {
    const main = heroMainSkill(h.heroId);
    for (const s of h.skills || []) {
      const id = Number(s && s.id);
      if (!id || id === main) continue;
      let entry = entries.get(id);
      if (!entry) {
        entry = { skillId: id, num: skillResearchedNum(id, 100), progress: 100, learnedHero: '', learnedNum: 0, holders: [] };
        entries.set(id, entry);
      }
      if (!entry.holders.includes(Number(h.id))) entry.holders.push(Number(h.id));
    }
  }
  for (const entry of entries.values()) {
    entry.learnedHero = entry.holders.join(',');
    entry.learnedNum = entry.holders.length;
  }
  return entries;
}

/** Tb_user_skill.researched_num：研究未完成时 1 次，完成后按原服配置开放全部可学习次数。 */
function skillResearchedNum(skillId, progress) {
  const configured = Math.max(1, Math.floor(Number(skillResearchCfg()[String(skillId)]?.research_num) || 1));
  return Number(progress) >= 100 ? configured : 1;
}

/** 研究未完成时可用一次，完成后按原服配置开放全部学习次数。 */
function skillLearnLimit(skillId, progress) {
  return skillResearchedNum(skillId, progress);
}

function preserveSkillLibrary(c, skillId) {
  const entries = ensureResearched(c);
  const previous = entries[String(skillId)] || {};
  const lib = skillLibrary(c).get(Number(skillId));
  // ★ 官方口径（2025-01-15 更新）：拆解后即可学习，研究进度只决定「可强化等级」，
  //   学习/遗忘都不能把进度抹成 100。老存档里「已装配但没有研究记录」的战法仍按 100 补。
  const progress = previous.progress !== undefined
    ? Math.max(0, Math.min(100, Number(previous.progress) || 0))
    : Math.max(0, Math.min(100, Number(lib && lib.progress) || 0));
  entries[String(skillId)] = { ...previous, num: Math.max(1, Number(previous.num) || 1), progress };
}

/** 研究进度 0–100% → 研究等级 1–10（30% = 3 级），即该战法当前允许强化到的上限。 */
function skillResearchLevel(progress) {
  const p = Math.max(0, Math.min(100, Number(progress) || 0));
  return Math.max(1, Math.min(10, Math.ceil(p / 10)));
}

// 觉醒素材已消耗后，第三战法仍需武将等级和主战法等级同时达标。
function mainSkillLevel(h) {
  const id = Number(heroMainSkill(h.heroId)) || 0;
  const skill = id && (h.skills || []).find(s => Number(s?.id) === id);
  return skill ? Number(skill.level) || 1 : 0;
}

function thirdSkillUnlockError(h) {
  if (!Number(h.awakeState) && !Number(h.seasonAwaken)) return 'slot_locked';
  const cfg = skillProtoCfg();
  if ((Number(h.level) || 1) < (Number(cfg.awakeHeroLevel) || 20)) return 'third_hero_level_too_low';
  if (mainSkillLevel(h) < (Number(cfg.awakeSkillLevel) || 10)) return 'third_main_skill_level_too_low';
  return '';
}

/**
 * 战法学习（71）
 * @param skillId 战法 id（skill_table 中存在）
 * @param slot    目标槽位（1-based；原服 send [heroUid, skillId, 2]）
 */
function learnSkill(userid, serverId, heroUid, skillId, slot, sourceHeroUid = 0) {
  return landScope.run(serverId, () => {
  if (Number(skillId) === require('./custom-heroes').skillId)
    return { ok: false, error: 'innate_skill_only' };
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };
  if (!skillTable()[String(skillId)]) return { ok: false, error: 'skill_not_found' };
  h.skills = h.skills || [];
  if (Number(heroMainSkill(h.heroId)) === Number(skillId) ||
      h.skills.some((s) => Number(s && s.id) === Number(skillId))) {
    return { ok: false, error: 'already_learned', hero: h };
  }
  // ★ 官方规则：战法拆解出来就能学（研究进度未满也能装配），研究进度只卡强化上限。
  const entry = skillLibrary(c).get(Number(skillId));
  if (!entry) return { ok: false, error: 'skill_not_unlocked', hero: h };
  const limit = skillLearnLimit(skillId, entry.progress);
  let source = null;
  if (Number(sourceHeroUid)) {
    source = (c.heroes || []).find(x => Number(x.id) === Number(sourceHeroUid));
    if (!source || Number(source.id) === Number(heroUid) ||
        Number(heroMainSkill(source.heroId)) === Number(skillId) ||
        !(source.skills || []).some(s => Number(s?.id) === Number(skillId))) {
      return { ok: false, error: 'skill_not_learned', hero: h };
    }
  } else if (entry.learnedNum >= limit) {
    return { ok: false, error: 'skill_limit_reached', limit, hero: h };
  }
  const maxSkills = 3;
  const requestedSlot = Number(slot) || Math.max(2, h.skills.findIndex((s, i) => i > 0 && !Number(s && s.id)) + 1 || h.skills.length + 1);
  if (!Number.isInteger(requestedSlot) || requestedSlot < 2 || requestedSlot > maxSkills)
    return { ok: false, error: 'slots_full', hero: h };
  const pos = requestedSlot - 1;
  if (pos === 2) {
    const error = thirdSkillUnlockError(h);
    if (error) return { ok: false, error, hero: h };
  }
  // 槽位已有战法时，客户端「更换」仍发 71，语义是替换该槽而不是报槽位已满。
  const replacedSkillId = Number(h.skills[pos] && h.skills[pos].id) || 0;
  if (replacedSkillId && replacedSkillId === Number(heroMainSkill(h.heroId)))
    return { ok: false, error: 'innate_skill_locked', hero: h };
  const res = ensureRes(c);
  const cost = skillLearnCost(skillId);
  const have = Number(res.skill || 0);
  if (have < cost) return { ok: false, error: 'not_enough_exp', cost, have, hero: h };
  // 替换时先把旧战法卸下并返还 80% 强化经验；旧战法保留在战法库，可再次学习。
  let replacedRefund = 0;
  if (replacedSkillId) {
    const forgotten = forgetSkill(userid, serverId, Number(heroUid), replacedSkillId);
    if (!forgotten.ok) return { ok: false, error: forgotten.error, hero: h };
    replacedRefund = Number(forgotten.refund) || 0;
  }
  // 98 明确指定转出武将，只释放该武将的名额。
  const changedHeroes = [];
  if (source) {
    const released = forgetSkill(userid, serverId, Number(source.id), skillId);
    if (!released.ok) return { ok: false, error: released.error, hero: h };
    changedHeroes.push(released.hero);
  }
  res.skill = Number(res.skill || 0) - cost;
  preserveSkillLibrary(c, skillId);
  while (h.skills.length <= pos) h.skills.push({ id: 0, level: 0 });
  h.skills[pos] = { id: Number(skillId), level: 1 };
  saveChars(c);
  const libraries = [];
  if (replacedSkillId) libraries.push(skillLibrary(c).get(replacedSkillId));
  libraries.push(skillLibrary(c).get(Number(skillId)));
  return {
    ok: true, hero: h, char: c, cost, skillExp: res.skill, skillId: Number(skillId),
    skillString: heroSkillString(h), slot: pos + 1, library: skillLibrary(c).get(Number(skillId)),
    libraries: libraries.filter(Boolean), replaced: replacedSkillId || 0, replacedRefund, changedHeroes,
  };

  });
}

/** 98 战法更换/传承，指定来源武将。 */
function transferSkill(userid, serverId, heroUid, skillId, slot, sourceHeroUid) {
  return landScope.run(serverId, () => {
  if (!Number(sourceHeroUid)) return { ok: false, error: 'skill_not_learned' };
  return learnSkill(userid, serverId, heroUid, skillId, slot, sourceHeroUid);

  });
}

/** 战法强化（70）：该战法等级+1，扣战法经验 */
function reinforceSkill(userid, serverId, heroUid, skillId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };
  const s = (h.skills || []).find((x) => Number(x.id) === Number(skillId));
  if (!s) return { ok: false, error: 'skill_not_learned', hero: h };
  const cur = Number(s.level) || 1;
  // 主战法是武将自带战法，官方不走进阶研究，直接允许强化到战法等级上限 10；
  // 只有可转移战法才受研究进度（skillResearchLevel）限制。
  const isMainSkill = Number(skillId) === Number(heroMainSkill(h.heroId));
  const lib = skillLibrary(c).get(Number(skillId));
  const research = isMainSkill ? 100 : (lib ? Math.max(0, Math.min(100, Number(lib.progress) || 0)) : 0);
  const maxLv = isMainSkill ? (Number(skillProtoCfg().maxLevel) || 10)
    : Math.min(Number(skillProtoCfg().maxLevel) || 10, skillResearchLevel(research));
  if (cur >= maxLv)
    return { ok: false, error: 'max_level', hero: h, level: cur, maxLevel: maxLv, research, skillId: Number(skillId) };
  const cost = skillReinforceCost(skillId, cur);
  const res = ensureRes(c);
  const have = Number(res.skill || 0);
  if (have < cost) return { ok: false, error: 'not_enough_exp', cost, have, hero: h, level: cur };
  res.skill = have - cost;
  s.level = cur + 1;
  saveChars(c);
  return {
    ok: true, hero: h, char: c, cost, skillExp: res.skill,
    skillId: Number(skillId), level: s.level, skillString: heroSkillString(h),
  };

  });
}

/** 战法遗忘（72）：移除战法，返还强化经验。 */
function forgetSkill(userid, serverId, heroUid, skillId) {
  return landScope.run(serverId, () => {
  if (Number(skillId) === require('./custom-heroes').skillId)
    return { ok: false, error: 'innate_skill_locked' };
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };
  h.skills = h.skills || [];
  const idx = h.skills.findIndex((x) => Number(x && x.id) === Number(skillId));
  if (idx < 0) return { ok: false, error: 'skill_not_learned', hero: h };
  if (Number(skillId) === heroMainSkill(h.heroId)) return { ok: false, error: 'innate_skill_locked', hero: h };
  const s = h.skills[idx];
  // 学习本身免费，遗忘返还已投入强化经验的 80%。
  let invested = 0;
  for (let lv = 1; lv < (Number(s.level) || 1); lv++) invested += skillReinforceCost(skillId, lv);
  const refund = Math.floor(invested * (Number(skillProtoCfg().forgetRefundRate) || 0));
  preserveSkillLibrary(c, skillId);
  h.skills[idx] = { id: 0, level: 0 };
  while (h.skills.length && !Number(h.skills[h.skills.length - 1]?.id)) h.skills.pop();
  const res = ensureRes(c);
  res.skill = Number(res.skill || 0) + refund;
  saveChars(c);
  return {
    ok: true, hero: h, char: c, refund, skillExp: res.skill,
    skillId: Number(skillId), skillString: heroSkillString(h), library: skillLibrary(c).get(Number(skillId)),
  };

  });
}

/** 战法觉醒（73）：[heroUid, [skillId1, skillId2]]，设 Tb_hero 列24 awake_state */
function awakeSkill(userid, serverId, heroUid, materialUids) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };
  if (Number(h.awakeState) > 0) return { ok: false, error: 'already_awake', hero: h };

  const cfg = skillProtoCfg();
  const heroLvNeed = Number(cfg.awakeHeroLevel) || 20;
  const skillLvNeed = Number(cfg.awakeSkillLevel) || 10;
  const matCount = Number(cfg.awakeMaterialCount) || 2;

  const earlyAwakening = require('./season-rules').rulesForId(serverId).earlyAwakening;
  const mainLv = mainSkillLevel(h);
  // S2 可以提前消耗觉醒材料。第三战法槽仍由 thirdSkillUnlockError 校验。
  if (!earlyAwakening) {
    if ((Number(h.level) || 1) < heroLvNeed)
      return { ok: false, error: 'hero_level_too_low', hero: h, need: heroLvNeed };
    if (mainLv < skillLvNeed)
      return { ok: false, error: 'skill_level_too_low', hero: h, need: skillLvNeed, mainLv };
  }

  // 客户端可能传 [uid,uid] 或 [ [uid,uid] ]，统一摊平
  let flat = Array.isArray(materialUids) ? materialUids : [materialUids];
  if (flat.length === 1 && Array.isArray(flat[0])) flat = flat[0];
  const ids = [];
  const seen = new Set();
  for (const raw of flat) {
    const uid = Number(raw);
    if (!uid || uid <= 0 || seen.has(uid)) continue;
    seen.add(uid);
    ids.push(uid);
  }

  const starMap = heroStars();
  const targetStar = Number(starMap[String(h.heroId)]) || 0;
  const materials = [];
  for (const uid of ids) {
    if (uid === Number(h.id)) return { ok: false, error: 'material_is_target', hero: h };
    const m = (c.heroes || []).find((x) => Number(x.id) === uid);
    if (!m) return { ok: false, error: 'material_not_found', hero: h, materialUid: uid };
    if (Number(m.armyId)) return { ok: false, error: 'material_in_army', hero: h, materialUid: uid };
    const mStar = Number(starMap[String(m.heroId)]) || 0;
    if (targetStar && mStar !== targetStar)
      return { ok: false, error: 'material_star_mismatch', hero: h, materialUid: uid, targetStar, materialStar: mStar };
    materials.push(m);
  }

  // 张数口径：官方客户端 CardOperateHeroAwakeView.ignoreMaterialCardAdvancedNum=False，
  // 进阶卡按「1 + 进阶数」张计入觉醒所需张数（进阶 1 的五星卡单独就满足 2 张），
  // 因此按张数合计校验、按张数扣减；进阶数超过需求的部分由 consumeHeroMaterial 返还成素材卡。
  const materialCards = (m) => 1 + Math.max(0, Number(m.advanceNum) || 0);
  const totalCards = materials.reduce((n, m) => n + materialCards(m), 0);
  if (totalCards < matCount)
    return { ok: false, error: 'not_enough_material', hero: h, need: matCount, got: totalCards };

  const removed = [];
  const refunded = [];
  const used = [];   // 实际消耗到的卡（进阶卡按消耗张数重复记录），重置时按此返还原卡
  let cardsLeft = matCount;
  for (const m of materials) {
    if (cardsLeft <= 0) break;
    const take = consumeHeroMaterial(c, serverId, Number(m.id), cardsLeft);
    if (!take.consumed) continue;
    const took = Math.min(cardsLeft, materialCards(m));
    cardsLeft -= took;
    removed.push(Number(m.id));
    for (let i = 0; i < took; i++) used.push(m);
    if (take.refund) refunded.push({ uid: Number(take.refund.id), heroId: Number(take.refund.heroId),
      advanceNum: Number(take.refund.advanceNum) || 0, hero: take.refund });
  }
  c.taskCounters = c.taskCounters || {};
  const priorAwakenings = (c.heroes || []).filter(x => Number(x.awakeState) > 0).length;
  c.taskCounters.heroAwakenings = Math.max(Number(c.taskCounters.heroAwakenings) || 0, priorAwakenings) + 1;
  require('./hero-reset').remember(h, 'awake', used);
  h.awakeState = 1;
  saveChars(c);
  return {
    ok: true, hero: h, char: c, removed, refunded, materialUids: removed,
    heroLv: Number(h.level) || 1, mainLv, targetStar, awakeState: 1,
  };

  });
}

/* ---------------- 武将传承（协议 4240） ----------------
 * 口径（2025-12-17 全服迭代，与客户端 S1S2 武将传承界面一致）：
 *   - 赛季内前 10 次免费，之后每次 200 虎符（Tb_user_stuff_temp_ex.hero_inherit_count 计数）
 *   - 传承后来源/目标的等级、体力互换；来源 >30 级时只能传承 30 级
 *   - 来源在部队中时把兵力转移给目标（不超过目标传承后兵力上限），来源清零
 *   - 双方部队位置互换（客户端按「来源部队统率 - 来源cost + 目标cost」校验上限）
 *   - S1 来源主战法经验转移给目标主战法；S2 来源战法重置，经验全额返还。
 *   - 来源第二、三战法重置并 100% 返还已投入的战法经验
 *   - 觉醒、深造、兵种解锁状态均不变
 */
const HERO_INHERIT_MAX_LEVEL = 30;
const HERO_INHERIT_FREE_COUNT = 10;
const HERO_INHERIT_HUFU_COST = 200;

/** 战法等级对应的累计强化经验（1 级=0；口径与 reinforceSkill/forgetSkill 相同）。 */
function skillTotalExpAtLevel(skillId, level) {
  const maxLv = Math.max(1, Number(skillProtoCfg().maxLevel) || 10);
  const lv = Math.max(1, Math.min(maxLv, Math.floor(Number(level) || 1)));
  let total = 0;
  for (let i = 1; i < lv; i++) total += skillReinforceCost(skillId, i);
  return total;
}

/** 累计经验 → 战法等级；返回 { level, used }，used = 达到该等级所消耗的经验。 */
function skillLevelByTotalExp(skillId, exp) {
  const maxLv = Math.max(1, Number(skillProtoCfg().maxLevel) || 10);
  const total = Math.max(0, Math.floor(Number(exp) || 0));
  let lv = 1, used = 0;
  for (let i = 1; i < maxLv; i++) {
    const cost = skillReinforceCost(skillId, i);
    if (used + cost <= total) { used += cost; lv = i + 1; } else break;
  }
  return { level: lv, used };
}

function inheritHero(userid, serverId, fromUid, toUid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const from = (c.heroes || []).find((h) => Number(h.id) === Number(fromUid));
  const to = (c.heroes || []).find((h) => Number(h.id) === Number(toUid));
  if (!from || !to) return { ok: false, error: 'hero_not_found' };
  if (Number(from.id) === Number(to.id)) return { ok: false, error: 'same_hero' };
  if (from.recruitment || to.recruitment) return { ok: false, error: 'hero_recruiting' };

  const armies = c.armies || [];
  const fromArmyId = Number(from.armyId) || 0;
  const toArmyId = Number(to.armyId) || 0;
  const fromArmy = fromArmyId ? (armies.find((a) => Number(a.armyId) === fromArmyId) || null) : null;
  const toArmy = toArmyId ? (armies.find((a) => Number(a.armyId) === toArmyId) || null) : null;
  const armyBusy = (a) => {
    if (!a) return false;
    if ((Number(a.state) || 0) !== 0) return true;
    return (c.marches || []).some((m) => Number(m.armyId) === Number(a.armyId));
  };
  if (armyBusy(fromArmy)) return { ok: false, error: 'source_busy' };
  if (armyBusy(toArmy)) return { ok: false, error: 'target_busy' };

  const fromLv = Math.max(1, Number(from.level) || 1);
  const toLv = Math.max(1, Number(to.level) || 1);
  if (toLv >= HERO_INHERIT_MAX_LEVEL) return { ok: false, error: 'target_level_too_high' };
  if (toLv >= fromLv) return { ok: false, error: 'target_level_not_lower' };

  const res = ensureRes(c);
  const usedCount = Math.max(0, Math.floor(Number(c.heroInheritCount) || 0));
  const needHufu = usedCount >= HERO_INHERIT_FREE_COUNT;
  const hufuHave = Number(res.hufu) || 0;
  if (needHufu && hufuHave < HERO_INHERIT_HUFU_COST)
    return { ok: false, error: 'hufu_not_enough', need: HERO_INHERIT_HUFU_COST, have: hufuHave };

  const now = Math.floor(Date.now() / 1000);
  const energyLib = require('./hero-energy');
  const snapFrom = energyLib.snapshot(from, c);
  const snapTo = energyLib.snapshot(to, c);
  const fromExpOld = Math.max(0, Number(from.exp) || 0);
  const toExpOld = Math.max(0, Number(to.exp) || 0);
  const fromHpOld = Math.max(0, Number(from.hp) || 0);
  const toHpOld = Math.max(0, Number(to.hp) || 0);
  const fromInArmy = fromArmyId > 0;

  // S2 传承重置来源武将的战法并全额返还经验，目标战法保持原状。
  // S1 保留原有的主战法经验转移规则。
  const inheritMode = require('./season-rules').rulesForId(serverId).inheritSkillMode;
  from.skills = Array.isArray(from.skills) ? from.skills : [];
  let skillGain = 0;
  const clearedSkillIds = [];
  if (inheritMode === 'reset_source') {
    const main = Number(heroMainSkill(from.heroId)) || 0;
    const mainEntry = from.skills.find(s => Number(s && s.id) === main && main > 0);
    for (let i = 0; i < from.skills.length; i++) {
      const s = from.skills[i], id = Number(s && s.id) || 0;
      if (!id) continue;
      skillGain += skillTotalExpAtLevel(id, Math.max(1, Number(s.level) || 1));
      if (s === mainEntry) s.level = 1;
      else {
        preserveSkillLibrary(c, id);
        if (!clearedSkillIds.includes(id)) clearedSkillIds.push(id);
        from.skills[i] = { id: 0, level: 0 };
      }
    }
    while (from.skills.length && !Number(from.skills[from.skills.length - 1]?.id)) from.skills.pop();
    if (main && !mainEntry) from.skills.unshift({ id: main, level: 1 });
  } else {
    from.skills = Array.isArray(from.skills) ? from.skills : [];
    to.skills = Array.isArray(to.skills) ? to.skills : [];
    const fromMain = Number(heroMainSkill(from.heroId)) || 0;
    const toMain = Number(heroMainSkill(to.heroId)) || 0;
    const mainEntryOf = (h, mainId) => {
      let e = h.skills.find((s) => Number(s && s.id) === mainId);
      if (!e) { e = { id: mainId, level: 1 }; h.skills.unshift(e); }
      return e;
    };
    const fromMainEntry = mainEntryOf(from, fromMain);
    const toMainEntry = mainEntryOf(to, toMain);
    const fromMainLv = Math.max(1, Number(fromMainEntry.level) || 1);
    const toMainLv = Math.max(1, Number(toMainEntry.level) || 1);
    const combinedExp = skillTotalExpAtLevel(fromMain, fromMainLv) + skillTotalExpAtLevel(toMain, toMainLv);
    const toMainNew = skillLevelByTotalExp(toMain, combinedExp);
    skillGain = Math.max(0, combinedExp - toMainNew.used);
    toMainEntry.level = toMainNew.level;
    fromMainEntry.level = 1;
    for (let i = 0; i < from.skills.length; i++) {
      const s = from.skills[i];
      if (!s || !Number(s.id)) continue;
      const sid = Number(s.id);
      if (sid === fromMain) continue;
      skillGain += skillTotalExpAtLevel(sid, Math.max(1, Number(s.level) || 1));
      preserveSkillLibrary(c, sid);
      if (!clearedSkillIds.includes(sid)) clearedSkillIds.push(sid);
      from.skills[i] = { id: 0, level: 0 };
    }
    while (from.skills.length > 1 && !Number(from.skills[from.skills.length - 1]?.id)) from.skills.pop();
  }

  // ---- 等级 / 经验互换（来源 >30 级只能传承 30 级）----
  from.level = toLv;
  from.exp = toExpOld;
  to.level = Math.min(fromLv, HERO_INHERIT_MAX_LEVEL);
  to.exp = fromLv <= HERO_INHERIT_MAX_LEVEL ? fromExpOld : 0;

  // ---- 部队位置互换（含 空闲 ↔ 部队）----
  const touchedArmies = [];
  if (fromArmyId || toArmyId) {
    const slotKeys = ['front', 'middle', 'base'];
    const slotOf = (army, hero, pos) => (army
      ? (slotKeys.find((k) => Number(army[k]) === Number(hero.id)) || SLOT_OF_POS[Number(pos)] || null)
      : null);
    const fromSlot = slotOf(fromArmy, from, from.pos);
    const toSlot = slotOf(toArmy, to, to.pos);
    if (fromArmy && fromSlot) {
      // 目标接管来源在部队里的位置（来源空闲时即「上阵」；客户端统率校验口径同此）
      fromArmy[fromSlot] = Number(to.id);
      touchedArmies.push(fromArmy);
    }
    if (toArmy && toSlot) {
      // 来源顶替目标原来的位置（目标原本空闲则来源变空闲）
      toArmy[toSlot] = Number(from.id);
      if (!touchedArmies.includes(toArmy)) touchedArmies.push(toArmy);
    }
    const fromOldPos = Number(from.pos) || 0;
    const toOldPos = Number(to.pos) || 0;
    from.armyId = toArmyId; from.pos = toArmyId ? toOldPos : 0;
    to.armyId = fromArmyId; to.pos = fromArmyId ? fromOldPos : 0;
  }

  // ---- 等级变化后的兵力上限（位置交换后归属城/兵营才正确）----
  from.hpMax = heroHpMax(from, c);
  to.hpMax = heroHpMax(to, c);
  if (fromInArmy) {
    to.hp = Math.min(fromHpOld, to.hpMax);
    from.hp = Math.min(toHpOld, from.hpMax);
  } else {
    from.hp = Math.min(fromHpOld, from.hpMax);
    to.hp = Math.min(toHpOld, to.hpMax);
  }

  // ---- 体力互换（按各自交换后的上限截断，并同步上限避免下次结算回退）----
  const fromCapAfter = energyLib.maxFor(from, c);
  const toCapAfter = energyLib.maxFor(to, c);
  from.energy = Math.min(snapTo.value, fromCapAfter);
  from.energyTime = now;
  from.energyCap = fromCapAfter;
  to.energy = Math.min(snapFrom.value, toCapAfter);
  to.energyTime = now;
  to.energyCap = toCapAfter;

  // ---- 次数 / 虎符 / 战法经验 ----
  if (needHufu) res.hufu = hufuHave - HERO_INHERIT_HUFU_COST;
  c.heroInheritCount = usedCount + 1;
  res.skill = Math.max(0, Number(res.skill) || 0) + skillGain;
  saveChars(c);

  return {
    ok: true, char: c, from, to, skillGain, skillExp: res.skill,
    usedHufu: needHufu ? HERO_INHERIT_HUFU_COST : 0,
    inheritCount: c.heroInheritCount,
    fromLevel: from.level, toLevel: to.level,
    armies: touchedArmies,
    clearedSkillIds,
  };

  });
}

/** 老存档补战法（早期抽的武将没有 skills 字段） */
function migrateHeroes(char) {
  if (!char || !char.heroes) return char;
  let changed = false;
  for (const h of char.heroes) {
    if (!Array.isArray(h.skills) || h.skills.length === 0) {
      h.skills = heroInitialSkills(h.heroId);
      changed = true;
      continue;
    }
    // 旧版 addHero 把 99991 中的成长快照照搬给新卡；仅在整条数据精确吻合且卡片仍未养成时回退。
    if (normalizeSeededHeroSkills(h)) changed = true;
  }
  if (changed) saveChars(char);
  return char;
}

/** 把武将放进部队 / 换位 */
function assignHero(userid, serverId, heroUid, armyId, pos) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  if (Number(armyId)) {
    const error = armyUnlockError(c, armyId, pos);
    if (error) return { ok: false, error };
  }
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };
  h.armyId = Number(armyId) || 0;
  h.pos = Number(pos) || 0;
  saveChars(c);
  return { ok: true, hero: h, char: c };

  });
}

/* ---------------- 征兵 ---------------- */
/**
 * 征兵消耗配置：data/recruit_cost.json（mtime 热加载）
 *
 * ★ 原服 Tb_hero 列 69 `recurit_unit_res_cost` 是客户端算征兵消耗/可征数量的唯一来源，
 *   格式 '资源id,数量,资源id,数量,...'，三档 = 木(1)/铁(3)/粮(4)，按**每千兵**计。
 *   原服 90005 铁证（log_old_0.txt 12:21:04）：
 *     [2,'Tb_hero',[0,949294,11,8753,12,247,13,1795667708,41,7505,47,9000,
 *                   69,'1,8000,3,11000,4,15000',3,38704723]]
 *   即：hp=8753、正在征 247、上限 9000，同时下发单价列。只下发 hp 不给单价列，
 *   客户端算不出「可征多少 / 要花多少」，征兵界面会变成点不动。所以这一列必须和 hp 一起推。
 */
const RECRUIT_COST_FILE = path.join(DATA_DIR, 'recruit_cost.json');
const RECRUIT_COST_FALLBACK = {
  default: '1,8000,3,11000,4,15000',
  byHeroType: {},
  unit: { wood: 8, iron: 11, food: 15 },
  heroOverride: {},
};
let recruitCostCache = null;
let recruitCostMtime = 0, recruitCostCheckedAt = 0;
function recruitCostCfg() {
  const now = Date.now();
  if (recruitCostCache && now - recruitCostCheckedAt < 1000) return recruitCostCache;
  recruitCostCheckedAt = now;
  try {
    const st = fs.statSync(RECRUIT_COST_FILE);
    if (recruitCostCache && st.mtimeMs === recruitCostMtime) return recruitCostCache;
    recruitCostCache = Object.assign({}, RECRUIT_COST_FALLBACK, JSON.parse(fs.readFileSync(RECRUIT_COST_FILE, 'utf8')));
    recruitCostMtime = st.mtimeMs;
  } catch (e) {
    if (!recruitCostCache) recruitCostCache = RECRUIT_COST_FALLBACK;
  }
  return recruitCostCache;
}
/** 该武将的征兵单价串（原服列 69），优先级：按 heroid_u 覆盖 → 按兵种 → default */
function recruitCostStr(h) {
  const cfg = recruitCostCfg();
  const ov = cfg.heroOverride || {};
  const uid = String((h && h.id) || '');
  if (uid && ov[uid]) return ov[uid];
  const byType = (cfg.byHeroType || {})[String((h && h.heroType) || 1)];
  return byType || cfg.default || RECRUIT_COST_FALLBACK.default;
}
/** 每个兵消耗多少资源（与列 69 同源：单价/1000） */
function recruitUnitCost(h, c) {
  if (!h) return Object.assign({ wood: 8, iron: 11, food: 15 }, recruitCostCfg().unit || {});
  const raw = recruitCostStr(h);
  const text = c ? require('./policy').recruitCostString(c, h, raw) : raw;
  const parts = String(text).split(','), keys = {1:'wood', 2:'stone', 3:'iron', 4:'food', 5:'money'};
  const unit = {wood:0, stone:0, iron:0, food:0, money:0};
  let valid = false;
  for (let i=0; i+1<parts.length; i+=2) {
    const key=keys[Number(parts[i])], value=Number(parts[i+1]);
    if (key && Number.isFinite(value) && value >= 0) { unit[key] += value/1000; valid=true; }
  }
  return valid ? unit : recruitUnitCost();
}

/**
 * 武将的兵力上限 = 等级 × perLevel + 兵营加成。
 *
 * ★ 2026-12-09 用户口径（替代原服 4400+100×等级 的旧推断）：
 *   1) 无兵营时每升 1 级 +100 兵，50 级 = 5000 兵；
 *   2) 兵营 1-10 级每级 +200，11-20 级每级 +300（满 20 级共 +5000）。
 *   例：50 级武将 + 20 级兵营 = 5000 + 5000 = 10000 兵。
 *   数值全部落在 data/hero_hp.json（mtime 热加载），改表不用改代码。
 *
 *   兵营 = 主城 buildId 30 且已建成（state=0）的建筑，等级钳在 [0, 20]。
 *   角色没有兵营时只吃等级部分。
 *
 * ★ schema99991 生成 Tb_hero.hp_max 必须调这个函数（传 char），不能自己再算一遍。
 */
const HERO_HP_FILE = path.join(DATA_DIR, 'hero_hp.json');
const HERO_HP_FALLBACK = {
  base: 0,
  perLevel: 100,
  barracks: { buildId: 30, maxLevel: 20, tiers: [{ from: 1, to: 10, per: 200 }, { from: 11, to: 20, per: 300 }] },
};
// 存档兵力口径版本：1=level×100、2=4400+100×level、3=等级×100+兵营加成
const HERO_HP_VER = 3;
let heroHpCache = null;
let heroHpMtime = 0;
let heroHpCheckedAt = 0;
function heroHpCfg() {
  const now = Date.now();
  if (heroHpCache && now - heroHpCheckedAt < 1000) return heroHpCache;
  heroHpCheckedAt = now;
  try {
    const st = fs.statSync(HERO_HP_FILE);
    if (heroHpCache && st.mtimeMs === heroHpMtime) return heroHpCache;
    heroHpCache = Object.assign({}, HERO_HP_FALLBACK, JSON.parse(fs.readFileSync(HERO_HP_FILE, 'utf8')));
    heroHpMtime = st.mtimeMs;
  } catch (e) {
    if (!heroHpCache) heroHpCache = HERO_HP_FALLBACK;
  }
  return heroHpCache;
}

/** 兵营加成表：给定兵营等级，返回可携带兵力增量 */
function barracksHpAdd(level) {
  const cfg = heroHpCfg();
  const tiers = (cfg.barracks && cfg.barracks.tiers) || [];
  const lv = Math.max(0, Math.floor(Number(level) || 0));
  let add = 0;
  for (const t of tiers) {
    const from = Number(t.from) || 1;
    const to = Number(t.to) || from;
    const per = Number(t.per) || 0;
    if (lv < from) continue;
    add += (Math.min(lv, to) - from + 1) * per;
  }
  return Math.max(0, add);
}

/**
 * 指定城池的兵营等级（buildId=30 且已建成；没有则 0）。
 *
 * ★ 口径（2026-12-09 用户确认）：**兵营只加成同城部队**。
 *   所以必须按城池查，不能直接取 builds 里第一个兵营 —— 开分城后
 *   find 会按数组顺序命中主城那行，分城部队就会借到主城兵营的加成。
 *
 * @param {object} c 角色
 * @param {number} [cityWid] 城池 wid；不传则取角色主城（c.cityWid）
 */
function barracksLevel(c, cityWid) {
  const cfg = heroHpCfg();
  const bcfg = cfg.barracks || {};
  const bid = Number(bcfg.buildId) || 30;
  const top = Number(bcfg.maxLevel) || 20;
  const builds = (c && c.builds) || [];
  const main = Number(c && c.cityWid) || 0;
  const want = Number(cityWid) || main;
  const live = (x) => Number(x.buildId) === bid &&
    (!Number(x.state) || Number(x.previousLevel) > 0);
  // 历史建筑行可能没有 cityWid（旧存档 / facade 补齐）：归属未知时
  //   - 目标城是主城、或角色本身没有主城信息 → 视为主城兵营（兼容旧行为）；
  //   - 目标城是分城 → 不认领，宁可算 0 级也不借主城加成。
  const b = builds.find((x) => {
    if (!live(x)) return false;
    const bw = Number(x.cityWid) || 0;
    if (bw === want) return true;
    return !bw && (!main || want === main);
  });
  const level = b && (Number(b.state) ? b.previousLevel : b.level);
  return Math.max(0, Math.min(top, Math.floor(Number(level) || 0)));
}

/**
 * 武将归属的城池 wid（决定吃哪个兵营的加成）。
 * 依据：armyId = cityWid × 10 + n（n=1..9），整除 10 即所属城。
 *   - armyId=0（未上阵）→ 主城
 *   - 推出来的城在角色建筑表里找不到 → 视为脏数据，回落主城
 */
function heroCityWid(c, h) {
  const main = Number(c && c.cityWid) || 0;
  const aw = Number(h && h.armyId) || 0;
  if (!aw) return main;
  const cw = Math.floor(aw / 10);
  if (!cw || cw === main) return main;
  const owns = ((c && c.builds) || []).some((b) => Number(b.cityWid) === cw);
  return owns ? cw : main;
}

/** 把兵营等级同步到每张武将卡（heroHpMax 在拿不到 char 时用它兜底）；返回主城兵营等级 */
function syncBarracksLv(c) {
  if (!c) return 0;
  const mainLv = barracksLevel(c, Number(c.cityWid) || 0);
  c.barracksLv = mainLv;
  // 城池归属和兵营等级在本次同步期间不变，同城武将复用查询结果。
  const levels = new Map([[Number(c.cityWid) || 0, mainLv]]);
  const cities = new Map();
  for (const h of c.heroes || []) {
    const armyCity = Math.floor((Number(h.armyId) || 0) / 10);
    if (!cities.has(armyCity)) cities.set(armyCity, heroCityWid(c, h));
    const city = cities.get(armyCity);
    if (!levels.has(city)) levels.set(city, barracksLevel(c, city));
    const lv = levels.get(city);
    if (Number(h.barracksLv) !== lv) h.barracksLv = lv;
  }
  return mainLv;
}

/**
 * @param {object} h 武将卡（需要 level；按所属城池吃兵营加成）
 * @param {object|number} [src] 角色对象（推荐传），或直接给兵营等级；
 *        不传时用 h.barracksLv 兜底
 */
function heroHpMax(h, src) {
  const cfg = heroHpCfg();
  const lv = Math.max(1, Math.floor(Number(h && h.level) || 1));
  const base = Number(cfg.base) || 0;
  const per = Number(cfg.perLevel) || 0;
  const bLv = src == null
    ? (Number(h && h.barracksLv) || 0)
    : (typeof src === 'number' ? src : barracksLevel(src, heroCityWid(src, h)));
  return Math.max(1, Math.round(base + lv * per + barracksHpAdd(bLv)));
}

/* ---------------- 武将经验 / 升级 ---------------- */
/** 当前等级到下一级的经验，来自客户端 tb_cfg_hero_level，索引为当前等级。 */
const HERO_EXP_NEED = require('../data/hero_exp_need.json');
const HERO_MAX_LEVEL = 50;   // 2026-12-09 用户口径：武将 50 级 × 100 兵 = 5000（无兵营）

function expToNext(level) {
  const lv = Math.max(1, Math.floor(Number(level) || 1));
  if (lv >= HERO_MAX_LEVEL) return Infinity;
  if (lv < HERO_EXP_NEED.length) return HERO_EXP_NEED[lv];
  throw new Error('Missing native hero experience threshold: '+lv);
}

/**
 * 给武将加经验，达阈值自动升级并结转，同步 hpMax 到新等级。
 * 升级不自动补兵（兵缺由征兵补），避免白送兵力。
 * @returns {{gain:number, levels:number, from:number, to:number, exp:number, hpMax:number}}
 */
function grantHeroExp(h, gain, c) {
  const from = Math.max(1, Math.floor(Number(h && h.level) || 1));
  const add = Math.max(0, Math.floor(Number(gain) || 0));
  if (!h || from >= HERO_MAX_LEVEL) {
    return { gain: 0, levels: 0, from, to: from, exp: Number(h && h.exp) || 0, hpMax: h ? heroHpMax(h, c) : 0 };
  }
  let exp = (Number(h.exp) || 0) + add;
  let lv = from;
  let levels = 0;
  while (lv < HERO_MAX_LEVEL && exp >= expToNext(lv)) {
    exp -= expToNext(lv);
    lv++;
    levels++;
  }
  if (lv >= HERO_MAX_LEVEL) exp = 0;
  h.level = lv;
  h.exp = exp;
  h.hpMax = heroHpMax(h, c);
  return { gain: add, levels, from, to: lv, exp, hpMax: h.hpMax };
}

/**
 * 战斗经验：按「实际杀敌数」结算，每名上阵武将独立获得，不按队伍人数分摊，战败同样按杀敌给。
 * 不受等级差影响，50 级封顶；倍率可配置。
 * @returns [{id, heroId, gain, levelGap}]
 */
function battleExpGain(heroes, enemyLoss, landLevel, policyContext) {
  const list = (heroes || []).filter(Boolean);
  const kills = Math.max(0, Math.floor(Number(enemyLoss) || 0));
  if (!list.length || !kills) return [];
  const lv = Math.max(1, Number(landLevel) || 1);
  const configured=Number(gameConfig.battleCfg().heroExpMultiplier);
  const multiplier=Number.isFinite(configured)&&configured>0?configured:1;
  return list.map((h) => {
    const hl = Math.max(1, Number(h.level) || 1);
    const mod = policyContext ? require('./policy-effects').battleEffect(policyContext.char,2008,h,policyContext.army,policyContext) : {flat:0,ratio:0};
    const gain = Math.max(0,Math.floor((kills * multiplier+mod.flat)*(1+mod.ratio)));
    const gap = Math.abs(hl - lv);
    return { id: h.id, heroId: h.heroId, gain: hl >= HERO_MAX_LEVEL ? 0 : gain, levelGap: gap };
  });
}

/**
 * 普通征兵按城池队列和时间结算，预备兵即时补充。
 * 单价与 Tb_hero 下发的武将征兵费用同源。
 */
function recruit(userid, serverId, list, options = {}) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return {ok:false,error:'character_not_found'};
  if (![0,1].includes(Number(options.type || 0))) return {ok:false,error:'unsupported_recruit_type'};
  tickRes(c);
  const r = require('./recruitment').recruit(c, list, {type:Number(options.type)||0}, {hpMax:heroHpMax,unit:recruitUnitCost,canUseCityReserve,wildFortAt:ownedWildFort});
  saveChars(c); return r;

  });
}
function cancelRecruit(userid, serverId, ids) {
  return landScope.run(serverId, () => {
  const c=getCharacter(userid,serverId);if(!c)return {ok:false,error:'character_not_found'};
  tickRes(c);
  const r=require('./recruitment').cancel(c,ids,{hpMax:heroHpMax});saveChars(c);return r;

  });
}
// 征兵进度由客户端本地插值显示（HeroData.getHeroHp 用 hp/hp_adding/hp_end_time/hp_balance_time 推算），
// 服务端只在“结构性变化”时推 Tb_hero：新增/完成/取消/退款重排队列、重伤恢复。
// ★ 不能每 tick 推 Tb_hero：客户端 ArmyWholeView._onHeroUpdated 只要收到 Tb_hero 更新
//   就会调 hideArmyConscriptingOffice()（missing 属性走 __getattr__ 返回 0，hasattr 恒真），
//   表现为打开征兵面板 1~2 秒后自动退回上一级。
function recruitRowSignature(h) {
  const q = h.recruitment;
  if (q) return 'q:' + (Number(q.count) || 0) + ',' + (Number(q.begin) || 0) + ',' + (Number(q.end) || 0);
  return (Number(h.hp) || 0) <= 0 ? 'z' : '';
}
function recruitSignatureSnapshot(c) {
  const snap = new Map();
  for (const h of c.heroes || []) {
    if (!h.recruitment && !(Number(h.hurtEndTime) > 0) && (Number(h.hp) || 0) > 0) continue;
    snap.set(Number(h.id), recruitRowSignature(h));
  }
  return snap;
}
function recruitStructuralIds(c, before, changed) {
  const ids = [];
  for (const h of changed || []) {
    const id = Number(h.id);
    if (before.has(id) && before.get(id) === recruitRowSignature(h)) continue;
    ids.push(id);
  }
  return ids;
}
function settleRecruitments(onlyChars = null) {
  const result=[];
  const list = onlyChars ? (Array.isArray(onlyChars) ? onlyChars : Array.from(onlyChars)) : listCharacters();
  for(const c of list) {
    if (!c) continue;
    const recruitBefore=recruitSignatureSnapshot(c);
    const changed=require('./recruitment').settle(c,heroHpMax);
    const ids=new Set([...(c.pendingRecruitHeroRefresh||[]),...recruitStructuralIds(c,recruitBefore,changed)]);
    delete c.pendingRecruitHeroRefresh;
    const refresh=(c.heroes||[]).filter(h=>ids.has(h.id));
    if(refresh.length)result.push({char:c,changed:refresh});
  }
  if(result.length)saveCharsSoon(15000, result.map(x => x.char));return result;
}

/* ---------------- 卡包（Tb_cfg_card_extract + Tb_cfg_card_prob） ---------------- */
/**
 * data/card_pack.json 由 tools/parse_card.py 从客户端配置还原：
 *   { "514": { id, name, heroes:[武将id...], raw:[58 列原值] } }
 *
 * 关键列（下标以 raw 为准）：
 *   [7]  单抽消耗  [[货币, 数量]]      例 101 武将 = [[5, 300]]
 *   [9]  连抽次数                       例 101 = 10
 *   [10] 连抽消耗  [[货币, 数量]]      例 101 = [[5, 2850]]
 *   [15] 免费冷却秒数（86400 = 每天一次的名将来投）
 *
 * 注意：281 汉末三国 / 511-516 名将来投 的 [7] 是 [[x, 0]]，即免费包，抽卡不扣虎符。
 */
let cardPackCache = null;
function cardPacks() {
  if (cardPackCache) return cardPackCache;
  try {
    cardPackCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'card_pack.json'), 'utf8'));
  } catch (e) {
    cardPackCache = {};
  }
  return cardPackCache;
}

function activeCardPackIds(c) {
  const seasons = require('./card-pack-seasons');
  const server = require('./servers').get(c?.serverId);
  const season = seasons.seasonFor(server);
  const rewards=require('./season-entitlements');
  const base=require('./config-center').activePackIds(season).filter(id => !rewards.PACKS[id] && cardPack(id));
  return [...new Set([...base,...Object.keys(rewards.store().windows(c)).map(Number).filter(id=>cardPack(id))])];
}

function cardPack(packId) {
  const p = cardPacks()[String(packId)];
  return p || null;
}

/** 虎符在卡包消耗配置里的货币 id（界面核验：101 武将 300、801 名将 200/五连 950） */
const HUFU_COST_ID = 5;

/** 深搜 [[货币, 数量]] 叶子（配置嵌套层数不固定） */
function costLeaves(v, out) {
  if (!Array.isArray(v)) return out;
  if (v.length === 2 && typeof v[0] === 'number' && typeof v[1] === 'number') {
    out.push({ id: v[0], num: v[1] });
    return out;
  }
  for (const x of v) costLeaves(x, out);
  return out;
}

/** 形如 [[其他货币方案], 950] 的尾部单价（801/901-907 的五连就是这种） */
function tailPrice(v) {
  if (!Array.isArray(v) || !v.length) return null;
  if (v.length === 1) return tailPrice(v[0]);
  if (v.length === 2 && Array.isArray(v[0]) && typeof v[1] === 'number') {
    return v[1] > 0 ? v[1] : null;
  }
  return null;
}

/**
 * 特殊卡包档位货币（募将强军/红颜/诸子/庆典 等限定包）。
 * 98 是虎符，96 是四通玉符。普通限定卡包按 98 从虎符扣。
 * 红颜卡包明确映射为 96，从 Tb_user.yuan_bao_cur 对应的四通玉符余额扣。
 */
const SPECIAL_COST_ID = 98;
const FOURTONG_YUFU_COST_ID = 96;
const RED_BEAUTY_PACK_IDS = new Set([518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728]);
function isRedBeautyPack(packId) { return RED_BEAUTY_PACK_IDS.has(Number(packId)); }

/**
 * 从卡包某一列里取单价，返回 {num, cur}（cur 是配置里的货币 id）。
 *
 * 取值优先级（三种形态实测）：
 *   1. 有 [5,n]（n>0）          → 虎符直扣。801 单抽 [[98,398]]+[[5,200]] → 200
 *   2. 形如 [[其他货币方案], 950] 的尾部单价 → 连抽价。801 五连 → 950
 *   3. 只有 [96,398] 或 [98,398] → 特殊档 398
 *   4. [[5,0]]                  → 免费
 * 顺序不能反：601 五连 [[[[98,398]],950]] 里 98 和 950 同时存在，必须先取尾部价。
 */
function packPrice(v) {
  if (!Array.isArray(v) || !v.length) return null;
  const leaves = costLeaves(v, []);
  const hufu = leaves.find((x) => x.id === HUFU_COST_ID && x.num > 0);
  if (hufu) return { num: hufu.num, cur: HUFU_COST_ID };
  const tail = tailPrice(v);
  if (tail) return { num: tail, cur: HUFU_COST_ID };
  const fourTong = leaves.find((x) => x.id === FOURTONG_YUFU_COST_ID && x.num > 0);
  if (fourTong) return { num: fourTong.num, cur: FOURTONG_YUFU_COST_ID };
  const special = leaves.find((x) => x.id === SPECIAL_COST_ID && x.num > 0);
  if (special) return { num: special.num, cur: SPECIAL_COST_ID };
  return null;   // [[5,0]] / [[96,0]] / [[98,0]] / 空 = 免费
}

/**
 * 本次抽卡消耗：连抽数量与配置一致时用连抽价，否则按单价 × 抽数。
 * @returns {{num:number, cur:number}|null}  null = 免费包
 */
function drawCost(pack, n) {
  if (!pack) return null;
  const raw = pack.raw || [];
  const multiN = Number(raw[9]) || 0;
  const resolvePrice = price => {
    if (!price) return null;
    // Red-face packs accept only Fourtong Yufu even if an old table row is cached.
    const cur = isRedBeautyPack(pack.id) ? FOURTONG_YUFU_COST_ID : price.cur;
    const resourceKey = [2, 3, 101].includes(Number(pack.id))
      ? 'money' : (cur === FOURTONG_YUFU_COST_ID ? 'yufu' : 'hufu');
    return { num: price.num, cur, resourceKey };
  };
  const multi = resolvePrice(packPrice(raw[10]));
  if (multiN && n === multiN && multi) return multi;
  const one = resolvePrice(packPrice(raw[7]));
  if (one) return { num: one.num * n, cur: one.cur, resourceKey: one.resourceKey };
  return null;
}

/**
 * 卡包是否可用招募信：raw[25]=1。
 * raw[50]=2 的活动/限定包（红颜、诸子、庆典等）用活动招募信，其余用普通招募信。
 * @returns {'normal'|'activity'|null}
 */
function recruitLetterKind(pack) {
  const raw = pack && Array.isArray(pack.raw) ? pack.raw : [];
  if (Number(raw[25]) !== 1) return null;
  return Number(raw[50]) === 2 ? 'activity' : 'normal';
}

/* ---------------- 主卡池（无绑定武将的包，如 801 名将） ---------------- */
/**
 * data/hero_star.json：{武将id: 星级}，由 tools/parse_card.py 从 tb_cfg_hero 的
 * f4+1 还原。名将包界面写「3-5 星」，但全表里 5 星占 65%，均匀抽等于必出 5 星，
 * 所以这里按星级权重抽，复刻原服「5 星稀有」的手感。
 */
let heroStarCache = null;
let heroStarGroups = null;
let starWeightCache = null;
let starWeightMtime = 0;
// 兜底：原服实测名将系 3★74/4★18/5★8，武将包 1★41/2★58/3★1
const STAR_WEIGHT_FALLBACK = {
  high: { 3: 82, 4: 10, 5: 8 },
  low: { 1: 41, 2: 58, 3: 1 },
  lowPackIds: [101],
};

/** ★ 星级权重可配置：data/star_weight.json，mtime 热加载，改完不用重启 */
let starWeightCheckedAt = 0;
function starWeightCfg() {
  const file = path.join(DATA_DIR, 'star_weight.json');
  const now = Date.now();
  if (starWeightCache && now - starWeightCheckedAt < 1000) return starWeightCache;
  starWeightCheckedAt = now;
  try {
    const st = fs.statSync(file);
    const mt = st.mtimeMs;
    if (starWeightCache && mt === starWeightMtime) return starWeightCache;
    const t = JSON.parse(fs.readFileSync(file, 'utf8'));
    starWeightCache = {
      high: Object.assign({}, STAR_WEIGHT_FALLBACK.high, t.high || {}),
      low: Object.assign({}, STAR_WEIGHT_FALLBACK.low, t.low || {}),
      lowPackIds: Array.isArray(t.lowPackIds) ? t.lowPackIds : STAR_WEIGHT_FALLBACK.lowPackIds,
    };
    starWeightMtime = mt;
    return starWeightCache;
  } catch (e) {
    return starWeightCache || STAR_WEIGHT_FALLBACK;
  }
}

function heroStars() {
  if (heroStarCache) return heroStarCache;
  try {
    heroStarCache = JSON.parse(fs.readFileSync(path.join(DATA_DIR, 'hero_star.json'), 'utf8'));
  } catch (e) {
    heroStarCache = {};
  }
  const custom = require('./custom-heroes');
  heroStarCache[String(custom.heroId)] = custom.definition.stars;
  return heroStarCache;
}

const REAL_HERO_NPC = new Set(['官兵', '军士', '精兵', '禁军', '武官', '西凉军', '西凉铁骑', '亲卫',
  '黄巾军', '黄巾精兵', '山贼', '强盗', '流寇', '守城军士', '守军', '守城精兵', '贼酋', '悍匪', '侍卫',
  '马贼', '官军逃兵']);

/**
 * ★ 2026-12-15：真实武将唯一口径（抽卡池专用）。
 *   100xxx 主段 + 有名字 + 非 NPC 兵种 + f4 1..4（2★~5★）+ 统率 f5 1..55 + 有战斗属性。
 *   排除 101 聊天气泡/头像框/成就卡、102 变体、103 头像框、106 陈寿增益、
 *   110/111/120/121/130/132 皮肤画像等全部非主段条目；
 *   另排除 100 段里混入的兵书（孙子兵法/六韬，f5=200、属性全 0）、兵种卡（白衣死士/
 *   伏龙军/陷阵营等，f5=200 或属性全 0）、NPC 部队（精兵/亲卫/西凉军/贼酋…）。
 */
function isRealHero(id) {
  const key = String(Number(id) || id);
  if (!/^100\d{3}$/.test(key)) return false;
  const v = heroCfgMap()[key];
  if (!v) return false;
  const nm = String(v.name || '').trim();
  if (!nm || REAL_HERO_NPC.has(nm)) return false;
  const f4 = Number(v.f4);
  if (!(f4 >= 1 && f4 <= 4)) return false;
  const f5 = Number(v.f5);
  if (!(f5 >= 1 && f5 <= 55)) return false; // 兵书/兵种/成就卡 f5 为 100/200
  const combat = ['atk', 'def', 'siege', 'spd', 'range']
    .reduce((sum, k) => sum + (Number(v[k]) || 0), 0);
  if (combat <= 0) return false; // 属性全 0 的装饰/兵书/兵种卡
  return true;
}

/** 官方卡池口径：未上线(is_release=0)或未到上线时间的武将不进抽卡池 */
function isDrawableHero(id) {
  if (!isRealHero(id)) return false;
  const v = heroCfgMap()[String(Number(id) || id)];
  const raw = (v && v.raw) || [];
  if (Number(raw[33]) === 0) return false;
  const releaseTime = Number(raw[38]) || 0;
  if (releaseTime > 0 && Date.now() / 1000 < releaseTime) return false;
  return true;
}

function starGroups() {
  if (heroStarGroups) return heroStarGroups;
  const g = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  for (const [id, s] of Object.entries(heroStars())) {
    if (require('./custom-heroes').isCustom(id)) continue; // XP only: explicit GM grant, never global draw
    // 双保险：即使 hero_star.json 以后又被写入非武将/未上线，也绝不进抽卡池
    if (!isDrawableHero(id)) continue;
    if (g[s]) g[s].push(Number(id));
  }
  heroStarGroups = g;
  return g;
}

/** 按权重表从若干星级里摇一个；池里没有的星级自动跳过并重新归一化 */
function rollStar(weight, avail) {
  const usable = avail.filter((s) => Number(weight[s]) > 0);
  if (!usable.length) return avail[avail.length - 1] || 3;
  let total = 0;
  for (const s of usable) total += Number(weight[s]);
  let roll = Math.random() * total;
  for (const s of usable) {
    roll -= Number(weight[s]);
    if (roll < 0) return s;
  }
  return usable[usable.length - 1];
}

function pickByStar(forceStar, forbidStar) {
  const g = starGroups();
  const cfg = starWeightCfg();
  let weight = cfg.high;
  if (forbidStar) {
    weight = Object.assign({}, cfg.high);
    weight[forbidStar] = 0;
  }
  let star = rollStar(weight, [5, 4, 3]);
  if (forceStar && g[forceStar] && g[forceStar].length) star = forceStar;
  const pool = g[star].length ? g[star] : (g[3].length ? g[3] : g[4]);
  if (!pool.length) return 0;
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * 阵营/条件子池：客户端在 301 的 p[5] 里给真正的池子，p[0] 只是招募页的主包。
 * 实测（原服抓包 + 配置对照）：
 *   1902 吴 29 将      → 东吴
 *   1903 魏 21 + 晋 13 → 魏/晋
 *   1904 汉 20 + 蜀 17 → 汉/蜀（界面上是「蜀」）
 *   1905 群 32        → 群
 *   1910 六阵营 77 将  → 名将（全阵营）
 * 这些子池在 tb_cfg_card_extract 里没有价格（raw 全 0），所以
 * **价格永远按主包算（801 = 200/950），池子按子池取**。
 */
const SUBPOOL_NAME = { 1902: '东吴', 1903: '魏晋', 1904: '汉蜀', 1905: '群', 1910: '全阵营' };
// 1902-1905/1910 在客户端配置里是 801 名将的阵营子池；保底口径继承 801。
const SUBPOOL_PARENT = { 1902: 801, 1903: 801, 1904: 801, 1905: 801, 1910: 801 };
// 1910 双身份：既是名将页「全阵营」子池（p0=801, p5=1910），
// 也是招募页独立的【开国之才】主包（p0=p5=1910，extract_id 48102）。
// 后者必须按主包处理：池子取 1910 的 77 将，价格/招募信/30 抽保底继承 801（200/950）。
const PAGE_MAIN_PACKS = new Set([1910]);
const PAGE_MAIN_PACK_NAME = { 1910: '开国之才' };

/** 子池判据：配置里 name 缺失（解析成 null/'?'）且有武将绑定 */
function isSubPool(p) {
  if (!p) return false;
  const nm = p.name;
  return (nm === null || nm === undefined || nm === '?' || nm === '')
    && Array.isArray(p.heroes) && p.heroes.length > 0;
}

/**
 * 池内按星级权重抽（限 3-5 星池）。
 * 东吴池 29 将里 12 个是 5 星（41%），均匀抽就变成「必出 5 星」，
 * 所以名将系子池同样按 STAR_WEIGHT 归一化，池里没有的星级自动跳过。
 */
function pickWeighted(list, packId, forceStar, forbidStar) {
  const stars = heroStars();
  const byStar = { 1: [], 2: [], 3: [], 4: [], 5: [] };
  // 先过真实武将过滤：card_pack.json 里 101 包混有 32 张 NPC 兵种卡也不出
  const realList = (list || []).map(Number).filter((id) => id > 0 && isDrawableHero(id));
  for (const id of realList) {
    const s = stars[String(id)];
    if (byStar[s]) byStar[s].push(id);
  }
  const avail = [5, 4, 3, 2, 1].filter((s) => byStar[s].length);
  if (!avail.length) return 0;
  const cfg = starWeightCfg();
  // 101 武将包过滤后只剩 3★/4★，权重表 low 已改为 {3:74, 4:18}；其余走名将系高星权重
  const isLow = cfg.lowPackIds.map(Number).includes(Number(packId))
    || avail.some((s) => s === 1 || s === 2);
  let weight = isLow ? cfg.low : cfg.high;
  if (forbidStar) {
    weight = Object.assign({}, weight);
    weight[forbidStar] = 0;
  }
  let star = rollStar(weight, avail);
  if (forceStar && byStar[forceStar] && byStar[forceStar].length) star = forceStar;
  const pool = byStar[star].length ? byStar[star] : byStar[avail[avail.length - 1]];
  return pool[Math.floor(Math.random() * pool.length)];
}

/**
 * 抽卡核心（与协议解耦，便于单测）。
 * 对齐原服实测行为：
 *   - 全新武将：回 [0, heroId, 24, 0,0,0]，并入库
 *   - 跨批次已拥有：回 [实例id, heroId, 0, 0,0,0]
 *   - 同一批次内重复：也回 [0, heroId, 24, ...]，但不重复入库
 *     （原服 5 连里 100760 出现两次，两次都是 0）
 *
 * 卡池按 packId 取（Tb_cfg_card_prob 里 卡包→武将 的绑定），不再全服一池：
 * 抽「吴中豪杰」只会出吴将，且该包 13 将全是 4 星，不会蹦出 5 星。
 *
 * @param {number|Array} packId 卡包 id（决定价格）；传数组时兼容旧行为（直接当卡池）
 * @param {number} [poolId]     p[5] 里的子池 id（决定池子），缺省等于 packId
 * @returns {{ ok:boolean, rows:Array, newHeroes:Array, char?:object, error?:string,
 *             cost?:object|null, hufu?:number, packName?:string, poolName?:string }}
 */
function drawHeroes(userid, serverId, count, packId, poolId, options = {}) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found', rows: [], newHeroes: [] };

  const legacyPool = Array.isArray(packId) ? packId : null;
  if (!legacyPool && !activeCardPackIds(c).includes(Number(packId))) {
    return { ok: false, error: 'invalid_pack', rows: [], newHeroes: [] };
  }
  const pack = legacyPool ? null : cardPack(packId);

  // 子池优先：p[5] 与 p[0] 不同且 p[5] 有武将绑定时，用它当池子
  const cand = (!legacyPool && poolId && Number(poolId) !== Number(packId)) ? cardPack(poolId) : null;
  const poolPack = isSubPool(cand) ? cand : null;
  if (!legacyPool && ((isSubPool(pack) && !PAGE_MAIN_PACKS.has(Number(packId))) ||
      (poolPack && SUBPOOL_PARENT[Number(poolId)] !== Number(packId)))) {
    return { ok: false, error: 'invalid_pool', rows: [], newHeroes: [] };
  }
  const srcPack = poolPack || pack;
  const subPool = !!poolPack;
  const gacha = require('./gacha-pity');

  let list = [];
  if (legacyPool) {
    list = legacyPool.map(Number).filter((x) => x > 0);
  } else if (srcPack && Array.isArray(srcPack.heroes)) {
    list = srcPack.heroes.map(Number).filter((x) => x > 0);
  }
  // ★ 2026-12-25 活动父包（如 729 诸子）本身没有武将列表，子包（717/718/727）raw[3] 指回父包。
  //   父包不是 801 名将式主卡池：池子取子包武将并集（29 将 = 16×5★ + 13×4★），
  //   之前掉进主卡池全表，729 抽出 3★ 满宠/廖化 和其它阵营武将。
  //   子包里有走 gacha 的（727）时，概率/保底进度沿用子包口径，与子包抽卡一致。
  let inheritGachaPackId = 0;
  if (!list.length && !legacyPool && pack) {
    const kids = Object.values(cardPacks()).filter((x) => x && Number((x.raw || [])[3]) === Number(packId)
      && Array.isArray(x.heroes) && x.heroes.length);
    if (kids.length) {
      list = [...new Set(kids.flatMap((x) => x.heroes.map(Number)))].filter((x) => x > 0);
      const gachaKid = kids.find((x) => gacha.enabled(x.id));
      if (gachaKid) inheritGachaPackId = Number(gachaKid.id);
    }
  }
  // 卡包没有显式武将列表 = 主卡池（801 名将 / 901-907 赛季包），按星级权重从全表抽；
  // 卡包 id 连配置都对不上时才退回 hero_pool.json，并标 fallback 便于排查。
  let mainPool = false;
  let fallback = false;
  if (!list.length) {
    if (pack) {
      mainPool = Object.keys(heroStars()).length > 0;
    }
    if (!mainPool) {
      const fb = readJson(path.join(DATA_DIR, 'hero_pool.json'), []);
      list = Array.isArray(fb) ? fb.map(Number).filter((x) => x > 0) : [];
      fallback = list.length > 0;
    }
  }
  if (!list.length && !mainPool) return { ok: false, error: 'empty_pool', rows: [], newHeroes: [] };

  const n = Math.max(1, Math.min(10, Math.trunc(Number(count) || 1)));
  const gachaPackId = inheritGachaPackId || Number(packId);
  const useGacha = !legacyPool && gacha.enabled(gachaPackId);
  // 概率参数按卡包取（天下卡包 901-907 单独压低），后续扣费/进度都用同一份。
  const gachaConf = useGacha ? gacha.confFor(gachaPackId) : null;
  const drawKey = String(subPool ? poolId : (useGacha ? gachaPackId : packId));
  let tierPool = null;
  if (useGacha) {
    const candidates = (mainPool ? [3, 4, 5].flatMap(s => starGroups()[s]) : list)
      .filter(id => isDrawableHero(id) && !require('./custom-heroes').isCustom(id));
    tierPool = gacha.splitPool(candidates, heroStars(), gachaPackId);
    // Reject an incomplete configuration before charging or changing progress.
    if (!tierPool.big.length || !tierPool.core.length || !tierPool.material.length) {
      // material 现在只剩 3★/4★：缺 5★ 普通档不算配置错误（pool.fiveOther 可以为空）。
      return { ok: false, error: 'gacha_pool_incomplete', rows: [], newHeroes: [] };
    }
  }

  // ---- 扣费（优先可用招募信，余额按卡包指定货币扣除）----
  // 开国之才(1910) 自身没有价格行，按主包 801 计价：200 单抽 / 950 五连，可用普通招募信。
  const pricePack = (!legacyPool && !poolPack && SUBPOOL_PARENT[Number(packId)])
    ? cardPack(SUBPOOL_PARENT[Number(packId)]) : pack;
  const quota = require('./season-entitlements').store().windows(c)[Number(packId)]?.quota;
  const quotaCtx = {
    now: Math.floor(Date.now() / 1000),
    level: require('./city-buildings').level(c, c.cityWid, 10),
  };
  const limitedFree = require('./season-pack-free').status(packId, pack, c.cardExtractInfo?.[String(packId)], quota, quotaCtx);
  if (limitedFree && n > limitedFree.remaining)
    return {
      ok: false, error: 'pack_limit_reached', rows: [], newHeroes: [],
      remaining: limitedFree.remaining, resetAt: limitedFree.resetAt || 0,
      packName: pack ? (PAGE_MAIN_PACK_NAME[Number(packId)] || pack.name) : '',
    };
  const freeDraws = limitedFree ? Math.min(n, limitedFree.freeRemaining) : 0;
  const baseCost = limitedFree
    ? (n > freeDraws ? drawCost(pricePack, n - freeDraws) : null)
    : drawCost(pricePack, n);
  const res = ensureRes(c);
  const resourceKey = baseCost ? baseCost.resourceKey : 'hufu';
  const balanceBefore = Number(res[resourceKey] || 0);
  let cost = baseCost;
  let paidWith = 'free';
  let _letterUsed = 0;
  let _hufuUsed = 0;
  let _currencyUsed = 0;
  if (baseCost) {
    const letterKind = recruitLetterKind(pricePack);
    const letterField = letterKind === 'activity' ? 'activityRecruitLetters' : 'recruitLetters';
    const haveLetters = letterKind ? (Number(c[letterField]) || 0) : 0;
    // ★ 2026-12-21 招募令（招募信）混合抵扣：
    //   原实现只有 haveLetters >= n 才用信，玩家点「五连」时手里 2 封信永远抵扣不了，
    //   整单回落虎符 → 观感就是「招募令一点都不消耗」（实测 571286 抽了 90 次、信始终 2）。
    //   现在：先用掉 min(有信, n) 封信，剩余抽数按比例收货币（五连 950 → 剩 3 抽收 570）。
    const letterUsed = letterKind ? Math.min(haveLetters, n) : 0;
    const remainN = n - letterUsed;
    const remainCost = remainN > 0 ? Math.round((baseCost.num * remainN) / n) : 0;
    if (balanceBefore < remainCost) {
      return {
        ok: false, error: resourceKey + '_not_enough', rows: [], newHeroes: [],
        cost: baseCost, balance: balanceBefore, hufu: Number(res.hufu) || 0,
        yufu: Number(res.yufu) || 0,
        packName: pack ? (PAGE_MAIN_PACK_NAME[Number(packId)] || pack.name) : '',
        recruitLetters: Number(c.recruitLetters) || 0,
        activityRecruitLetters: Number(c.activityRecruitLetters) || 0,
      };
    }
    if (letterUsed > 0) c[letterField] = haveLetters - letterUsed;
    if (remainCost > 0) res[resourceKey] = balanceBefore - remainCost;
    _currencyUsed = remainCost;
    if (letterUsed > 0 && remainCost > 0) paidWith = 'mixed';
    else if (letterUsed > 0) paidWith = letterKind === 'activity' ? 'activityRecruitLetter' : 'recruitLetter';
    else paidWith = resourceKey;
    if (letterUsed > 0) {
      cost = {
        num: letterUsed,
        cur: letterKind === 'activity' ? 'activityRecruitLetter' : 'recruitLetter',
        resourceKey: null,
        price: { num: baseCost.num, cur: baseCost.cur, resourceKey: baseCost.resourceKey },
        letterUsed, currencyUsed: remainCost,
      };
    } else {
      cost = baseCost;
    }
    _letterUsed = letterUsed;
    _hufuUsed = resourceKey === 'hufu' ? remainCost : 0;
  }

  // ---- 抽取 ----
  // rows 每条的语义（原服实抓 logs/log_old_*.txt CARD_RECRUIT）：
  //   [uid, heroId, 0, 0, 0, 0]   → 新卡，uid = 刚入库的武将实例 id
  //   [0,  heroId, 24, 0, 0, 0]   → 重复卡，24 = 转化出的战法经验
  // 之前把两者写反了：界面会把新卡当重复（灰掉、不给红点），把老卡当新获得。
  const rows = [];
  const newHeroes = [];
  // 同一批抽卡复用角色和实例 ID 索引，避免每张卡都遍历已有武将库。
  let usedHeroIds = null;
  const addDrawnHero = (heroId) => {
    if (!usedHeroIds) usedHeroIds = new Set((c.heroes || []).map((h) => Number(h.id)));
    return addHero(userid, serverId, heroId, {
      character: c, level: 5, deferSave: true, _usedHeroIds: usedHeroIds
    });
  };
  const stars = heroStars();
  // ★ 30 次保底：卡包配置 raw[6]（801/901/907 = 30）是「N 次内必出 5★」，
  //   保底进度按卡包持久化在 cardExtractInfo[packId].pity（自上次 5★ 起已抽次数）。
  //   第 N 抽强制 5★；出 5★（含重复）即清零，否则 +1。
  const rawCfg = pack && Array.isArray(pack.raw) ? pack.raw : [];
  const parentPackId = Number(rawCfg[2]) || SUBPOOL_PARENT[Number(packId)] || 0;
  const parentPack = parentPackId ? cardPack(parentPackId) : null;
  const parentRaw = parentPack && Array.isArray(parentPack.raw) ? parentPack.raw : [];
  const pityMax = Math.max(0, Number(rawCfg[6]) || 0, Number(parentRaw[6]) || 0);
  c.cardExtractInfo = c.cardExtractInfo || {};
  const drawState = c.cardExtractInfo[String(packId)] || { total: 0, pity: 0 };
  let pity = Math.max(0, Number(drawState.pity) || 0);
  let guaranteedCount = 0;
  // 名将爽玩：前十次招募出五星时，附赠同一子池的一张随机五星。
  // 客户端点击按钮只播放已下发奖励的动画，奖励随 301 一并入库。
  const doubleLimit = 10;
  let doubleUsed = Math.max(0, Math.min(doubleLimit, Math.trunc(Number(c.card801DoubleCount) || 0)));
  let paidDrawCount = 0;
  c.gachaPity = c.gachaPity || {};
  let tierProgress = useGacha ? gacha.readProgress(c.gachaPity[drawKey], gachaConf) : null;
  const costs = useGacha ? gacha.drawCosts(n, _letterUsed, _currencyUsed) : [];
  const tiers = [];
  // 2026-12-26：一次五连最多出 2 个 4★（十连按每 5 抽 2 个折算）。
  // 只有池里存在 3★ 的卡包才压 4★；红颜/诸子等仅 4★/5★ 的限定包没有 3★ 可替换，
  // 硬压只能把 4★ 换成 5★（会把 5★ 率顶到 60%），故保持其原池原概率。
  const maxFourStar = n >= 5 ? Math.ceil(n / 5) * 2 : n;
  let fourStarCount = 0;
  const poolHasThree = mainPool
    ? starGroups()[3].length > 0
    : list.some(id => isDrawableHero(id) && Number(stars[String(id)]) === 3);
  // 五连保底：含 3★/4★ 的卡包每满 5 抽至少出 1 张 4★ 及以上，杜绝五连全 3★；
  // 与“五连最多 2 个 4★”上限不冲突（保底只在当前 5 抽组 0 张 4★+ 时触发）。
  const poolHasFour = mainPool
    ? starGroups()[4].length > 0
    : list.some(id => isDrawableHero(id) && Number(stars[String(id)]) === 4);
  let groupHighCount = 0;

  for (let i = 0; i < n; i++) {
    // ★ 所有有武将列表的卡包都按星级权重抽，不再均匀随机：
    //   均匀随机会让「4★占多数的包」（如 281 汉末三国 52/99）几乎必出 4★，
    //   原服实测是 3★74/4★18/5★8。子池用池子 id，普通包用主包 id（101 走低星档）。
    const forceStar = (pityMax > 0 && pity + 1 >= pityMax) ? 5 : 0;
    if (i % 5 === 0) groupHighCount = 0;
    const forbidFour = (poolHasThree && fourStarCount >= maxFourStar) ? 4 : 0;
    const forceFourFloor = poolHasThree && poolHasFour && n >= 5
      && (i % 5 === 4) && groupHighCount === 0 && forceStar !== 5;
    let heroId;
    if (useGacha) {
      // gacha.choose 若本抽出 5★ 直接满足“四星及以上”；落入 material 档时才强制挑 4★
      const result = gacha.choose(tierPool, tierProgress, costs[i],
        ids => pickWeighted(ids, subPool ? poolId : packId, forceFourFloor ? 4 : 0, forbidFour), Math.random, gachaConf);
      heroId = result.id;
      tierProgress = result.progress;
      tiers.push(result.tier);
    } else {
      const pickForceStar = forceStar || (forceFourFloor ? 4 : 0);
      heroId = mainPool
        ? pickByStar(pickForceStar, forbidFour)
        : pickWeighted(list, subPool ? poolId : packId, pickForceStar, forbidFour);
    }
    if (!heroId) continue;
    const star = Number(stars[String(heroId)]) || 3;
    paidDrawCount++;
    if (star === 4) fourStarCount++;
    if (star >= 4) groupHighCount++;
    if (star >= 5) pity = 0; else pity += 1;
    if (forceStar === 5 && star >= 5) guaranteedCount += 1;
    const dupExp = star === 4 && Number(options.convertMaxStar) >= 4
      ? skillExpOfStar(4) : drawDupExpOfStar(star);
    // ★ 原服抽卡结果：只有 1/2/3 星重复卡走 [0,heroId,exp,...] 转化行；
    //   4★/5★ 一律作为新卡 [uid,heroId,0,...] 返回，界面上不显示「转化」。
    //   之前不区分星级，4/5 星重复也写成 24 经验，玩家看到高星被自动转化。
    // 勾选转化经验并选定星级上限后，3★及以下（含首次获得，不限于重复卡）全部自动转化；
    // 四星仅在赛季允许且玩家明确选择时转化，首次获得也按选择处理。
    if (Number(options.convertMaxStar) >= star && dupExp > 0) {
      res.skill = Number(res.skill || 0) + dupExp;
      rows.push([0, heroId, dupExp, 0, 0, 0]);
      continue;
    }
    const r = addDrawnHero(heroId);
    const uid = Number((r && r.hero && r.hero.id) || 0);
    rows.push([uid, heroId, 0, 0, 0, 0]);
    if (r && r.hero) newHeroes.push(r.hero);
    // ★ 2026-12-23 修复：801 已进保底池（data/gacha_pity.json packs 含 801）→ useGacha 恒为 true，
    //   原来的 !useGacha 前置条件把下面整段「名将爽玩」变成死代码，抽到 5★ 再也不附赠同池 5★。
    //   爽玩是名将包自带的「前十次」福利，与分池大小保底互不冲突，这里去掉 !useGacha。
    if (Number(packId) === 801 && star === 5 && doubleUsed < doubleLimit) {
      const bonusPool = (mainPool ? starGroups()[5] : list)
        .filter(id => isDrawableHero(id) && Number(stars[String(id)]) === 5);
      if (bonusPool.length) {
        const bonusId = bonusPool[Math.floor(Math.random() * bonusPool.length)];
        const bonus = addDrawnHero(bonusId);
        if (bonus && bonus.hero) {
          newHeroes.push(bonus.hero);
          // 第六列为 is_double，客户端将该行放入“爽”按钮的展示队列。
          rows.push([Number(bonus.hero.id), bonusId, 0, 0, 0, 1]);
          doubleUsed++;
          c.card801DoubleCount = doubleUsed;
        }
      }
    }
  }
  // 重复卡的自动转化经验也要落库并推 Tb_user_res 列91，否则只是回执里好看

  if (useGacha) {
    c.gachaPity[drawKey] = tierProgress;
    // Keep the native 30-draw counter in sync with the last selected pool.
    pity = tierProgress.small;
  }
  drawState.total = (Number(drawState.total) || 0) + paidDrawCount;
  if (limitedFree) {
    if (limitedFree.halfDay) {
      // 汉末三国：按城主府等级限次，0/12 点窗口；累计 total 仍保留用于统计/保底。
      drawState.windowStart = limitedFree.windowStart;
      drawState.usedWindow = limitedFree.used + Math.min(freeDraws, paidDrawCount);
      drawState.usedFree = drawState.usedWindow;
    } else {
      drawState.usedFree = limitedFree.used + Math.min(freeDraws, paidDrawCount);
    }
    if (freeDraws > 0 && paidDrawCount > 0) drawState.freeTime = Math.floor(Date.now() / 1000);
  }
  drawState.pity = pity;
  drawState.usedTime = Math.floor(Date.now() / 1000);
  c.cardExtractInfo[String(packId)] = drawState;
  // 一次抽卡只落盘一次：先推进抽卡任务（save:false 跳过它内部的 saveChars），最后统一 save
  // skipSync：draw 不改任何原生任务/名望条件值，跳过失效缓存 + 全量重扫（实测每次省 25~70ms）
  try { updateTaskProgress(userid, serverId, 'draw', 1, { save: false, skipSync: true }); } catch (e) { /* 任务配置为空时忽略 */ }
  // 合并连续抽卡的存档，退出与重启时由 flushChars 强制保存。
  saveCharsSoon(100, c);
  return {
    ok: true, rows, newHeroes, char: getCharacter(userid, serverId),
    cost: cost || null, paidWith, hufu: Number(res.hufu || 0),
    currencyKey: resourceKey, currencyUsed: _currencyUsed,
    letterUsed: _letterUsed, hufuUsed: _hufuUsed,
    recruitLetters: Number(c.recruitLetters) || 0,
    activityRecruitLetters: Number(c.activityRecruitLetters) || 0,
    packName: pack ? (PAGE_MAIN_PACK_NAME[Number(packId)] || pack.name) : '', fallback, mainPool,
    poolId: poolPack ? Number(poolId) : null,
    poolName: poolPack ? (SUBPOOL_NAME[Number(poolId)] || `子池${poolId}`) : '',
    pity, pityMax: useGacha ? gachaConf.smallLimit : pityMax, guaranteedCount,
    gachaTiers: tiers, gachaProgress: tierProgress,
    packRemaining: limitedFree ? Math.max(0, limitedFree.remaining - paidDrawCount) : null,
  };

  });
}

// 客户端 ROTATE_CARD_EXTRACT_SWITCH_HUFU_COST 为每轮 200 虎符。
const CARD_ROTATE_COST = 200;
const CARD_ROTATE_DEFAULT = 3;
function cardRotateCount(char) {
  const n = char?.cardExtractInfo?.['801']?.switchCountRotate;
  return Number.isInteger(n) && n >= 0 && n <= 4 ? n : CARD_ROTATE_DEFAULT;
}

/** 300 名将卡包轮换。一次可前进 1～3 个阵营，费用按步数计算。 */
function rotateCardPack(userid, serverId, extractUid, current, steps) {
  return landScope.run(serverId, () => {
  const char = getCharacter(userid, serverId);
  if (!char) return { ok: false, error: 'character_not_found' };
  const count = cardRotateCount(char);
  const res = ensureRes(char);
  const hufu = Number(res.hufu) || 0;
  const fail = error => ({ ok: false, error, char, count, hufu });
  if (Number(extractUid) !== 48100 || !activeCardPackIds(char).includes(801)) return fail('invalid_pack');
  if (!Number.isInteger(current) || current !== count) return fail('stale_count');
  if (!Number.isInteger(steps) || steps < 1 || steps > 3) return fail('invalid_steps');
  const cost = CARD_ROTATE_COST * steps;
  if (hufu < cost) return fail('hufu_not_enough');
  const next = ((count + steps - 1) % 4) + 1;
  char.cardExtractInfo = char.cardExtractInfo || {};
  const state = char.cardExtractInfo['801'] || {};
  state.switchCountRotate = next;
  char.cardExtractInfo['801'] = state;
  res.hufu = hufu - cost;
  saveChars(char);
  return { ok: true, char, count: next, hufu: res.hufu, cost };

  });
}

/** 302 CARD_SET_ALL_NOT_NEW：退出招募页后清掉各卡包 is_new，避免每次登录重复提示「新卡包」 */
function setCardsNotNew(userid, serverId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false };
  c.cardExtractInfo = c.cardExtractInfo || {};
  for (const k of Object.keys(c.cardExtractInfo)) {
    const st = c.cardExtractInfo[k];
    if (st && typeof st === 'object') st.isNew = false;
  }
  c.cardExtractSeen = true;
  saveChars(c);
  return { ok: true };

  });
}

/* ---------------- 资源 ---------------- */
/** 初始资源（可从模板改） */
const RES_DEFAULT = {
  wood: 623646, stone: 368252, iron: 620078, food: 527243,
  money: 114518, wu_zhu: 0, gong_xun: 0,
  // 武勋：势力间战斗消灭敌军获得，对应 Tb_user_res.wu_xun / wu_xun_total。
  wu_xun: 0, wu_xun_total: 0, wu_xun_zero_time: 0,
  // 虎符：抽卡消耗货币，对应 Tb_user.hufu_cur（不是 Tb_user_res.wu_zhu_cur 五铢）
  hufu: 0,
  // 玉符：充值货币（商城 6 元 = 60 玉符，1 元 : 10 玉符），对应 Tb_user.yuan_bao_cur。
  // 和虎符是两个独立字段，别混用：虎符抽卡、玉符充值，客户端顶栏分别显示。
  yufu: 0,
  // 将令：用于购买武将画像等，对应 Tb_user.jiang_ling_cur；可由玉符 1:1 兑换。
  jiangling: 0,
  // 战法经验：武将卡转化所得，对应 Tb_user_res.skill_value_cur
  skill: 0,
  woodMax: 985000, stoneMax: 985000, ironMax: 985000, foodMax: 985000,
  woodAdd: 36700, stoneAdd: 48740, ironAdd: 54700, foodAdd: 42540,
};

// 测试服落地资源及对应仓储上限，避免首次资源结算截断开局补给。
// 2026-12-24 用户口径：落地 20 万虎符 + 木石铁粮各 100 万。
function newPlayerResources() {
  const amount = 1000000;
  return Object.assign({}, RES_DEFAULT, {
    wood: amount, stone: amount, iron: amount, food: amount, hufu: 200000,
    woodMax: Math.max(RES_DEFAULT.woodMax, amount),
    stoneMax: Math.max(RES_DEFAULT.stoneMax, amount),
    ironMax: Math.max(RES_DEFAULT.ironMax, amount),
    foodMax: Math.max(RES_DEFAULT.foodMax, amount),
  });
}

function nextWuxunZero(nowSec) {
  // 下周一 00:00（客户端按东八区计算周武勋清零）
  const now = Number(nowSec) || Math.floor(Date.now() / 1000);
  const cst = new Date((now + 8 * 3600) * 1000);
  const day = cst.getUTCDay();             // 0=周日, 1=周一
  let add = (8 - day) % 7;
  if (add === 0) add = 7;
  return Math.floor((Date.UTC(cst.getUTCFullYear(), cst.getUTCMonth(), cst.getUTCDate() + add, 0, 0, 0)
    - 8 * 3600 * 1000) / 1000);
}

function ensureRes(char) {
  const now = Math.floor(Date.now() / 1000);
  let changed = false;
  if (!char.res) {
    char.res = Object.assign({}, RES_DEFAULT);
    changed = true;
  } else if (char.res.hufu === undefined) {
    // 老存档兼容：补齐虎符字段，避免发虎符时被 addRes 的 `k in r` 过滤掉
    char.res.hufu = RES_DEFAULT.hufu;
    changed = true;
  }
  if (char.res.yufu === undefined) {
    // 老存档兼容：玉符（Tb_user.yuan_bao_cur），缺了顶栏永远是 0
    char.res.yufu = RES_DEFAULT.yufu;
    changed = true;
  }
  if (char.res.jiangling === undefined) {
    // 老存档兼容：将令（Tb_user.jiang_ling_cur），可由玉符兑换、用于购买画像/外观
    char.res.jiangling = 0;
    changed = true;
  }
  if (char.res.skill === undefined) {
    // 老存档兼容：战法经验（Tb_user_res.skill_value_cur），缺了会一直是 0
    char.res.skill = 0;
    changed = true;
  }
  if (char.res.wu_xun === undefined) {
    // 老存档兼容：武勋是 Tb_user_res 的货币列，不是背包道具。
    char.res.wu_xun = 0;
    changed = true;
  }
  if (char.res.wu_xun_total === undefined) {
    char.res.wu_xun_total = 0;
    changed = true;
  }
  if (!Number(char.res.wu_xun_zero_time)) {
    char.res.wu_xun_zero_time = nextWuxunZero(now);
    changed = true;
  } else if (Number(char.res.wu_xun_zero_time) <= now) {
    // 每周一清零本周武勋，累计武勋保留。
    char.res.wu_xun = 0;
    char.res.wu_xun_zero_time = nextWuxunZero(now);
    changed = true;
  }
  if (changed) saveCharsSoon(1000, char);
  return char.res;
}

/**
 * 发虎符（GM）。addRes 直接可用，但 hufu 没有上限字段，
 * 这里单独封装一层，顺便把 Tb_user 行带出来给调用方推 90005。
 */
function giveHufu(userid, serverId, amount) {
  return landScope.run(serverId, () => {
  return giveCurrency(userid, serverId, { hufu: amount });

  });
}

/**
 * 发货币（GM）：虎符 → Tb_user.hufu_cur，玉符 → Tb_user.yuan_bao_cur。
 * 两者都在 Tb_user 上（不是 Tb_user_res），改完必须把 userRow 推 90005，否则客户端顶栏不动。
 * `absolute` 为真时直接置成该值，否则累加。
 */
function giveCurrency(userid, serverId, opt) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return null;
  const r = ensureRes(c);
  const o = opt || {};
  const apply = (key, v) => {
    if (v === undefined || v === null) return;
    const n = Number(v);
    if (!isFinite(n)) return;
    r[key] = o.absolute ? Math.max(0, Math.trunc(n)) : Math.max(0, Number(r[key] || 0) + Math.trunc(n));
  };
  apply('hufu', o.hufu);
  apply('yufu', o.yufu);
  saveChars(c);
  return {
    ok: true,
    hufu: Number(r.hufu || 0),
    yufu: Number(r.yufu || 0),
    char: c,
    userRow: userRow(c),
  };

  });
}

/** 增减资源，返回实际变化 */
/* ---------------- 道具（Tb_user_item） ---------------- */
/**
 * 邮件/活动奖励里的道具入库。
 *
 * 原服 Tb_user_item 8 列（模板首行取值可作参照）：
 *   [1795217004, 2000100014, 12771, 0, 104, 0, 0, 1795325010]
 *    id          item_id      uid   repo  num  valid season get_time
 * repo_type=0 即背包，valid_time=0 永久。
 *
 * 同一 item_id 累加，不重复建行；返回 created 供上层决定推 [1] 插入还是 [2] 更新。
 */
function addItem(userid, serverId, itemId, count) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const iid = Number(itemId);
  const n = Math.floor(Number(count) || 0);
  if (!iid || n <= 0) return { ok: false, error: 'bad_args' };
  c.items = Array.isArray(c.items) ? c.items : [];

  let it = c.items.find((x) => Number(x.itemId) === iid);
  const created = !it;
  if (!it) {
    // 主键用秒级时间戳（原服 id 就是 10 位），撞号则顺延
    let id = Math.floor(Date.now() / 1000);
    while (c.items.some((x) => Number(x.id) === id)) id += 1;
    it = {
      id, itemId: iid, num: 0, repoType: 0,
      validTime: 0, seasonItem: 0,
      getTime: Math.floor(Date.now() / 1000),
    };
    c.items.push(it);
  }
  it.num += n;
  saveChars(c);
  return { ok: true, item: it, created, char: c };

  });
}

/** 取某道具当前数量（没有则 0） */
function itemCount(userid, serverId, itemId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c || !Array.isArray(c.items)) return 0;
  const it = c.items.find((x) => Number(x.itemId) === Number(itemId));
  return it ? Number(it.num) || 0 : 0;

  });
}

/**
 * 消耗背包道具（不存在的道具、数量不足一律拒绝，不扣不删）。
 * 6059 使用道具必须走这里 —— 旧实现不看背包直接发资源，等于无限刷。
 */
function consumeItem(userid, serverId, itemId, count) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const iid = Number(itemId);
  const n = Math.max(1, Math.floor(Number(count) || 1));
  if (!iid) return { ok: false, error: 'bad_args' };
  c.items = Array.isArray(c.items) ? c.items : [];
  const it = c.items.find((x) => Number(x.itemId) === iid);
  if (!it) return { ok: false, error: 'item_not_owned' };
  const have = Number(it.num) || 0;
  if (have < n) return { ok: false, error: 'item_not_enough', left: have };
  it.num = have - n;
  let removed = false;
  if (it.num <= 0) {
    c.items = c.items.filter((x) => x !== it);
    removed = true;
  }
  saveChars(c);
  return { ok: true, left: Math.max(0, it.num), item: it, removed, char: c };

  });
}

/** 6059 体力恢复：[2000100014, [武将uid, 数量, ...]]。先整批校验，再一次落库。 */
function useHeroEnergyItem(userid, serverId, data) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return {ok:false,error:'character_not_found'};
  if (!Array.isArray(data) || !data.length || data.length % 2) return {ok:false,error:'bad_args'};
  const energy = require('./hero-energy'), amount = 200000, seen = new Set(), changes = [];
  let total = 0;
  for (let i=0; i<data.length; i+=2) {
    const id=Number(data[i]), count=Number(data[i+1]);
    if (!Number.isSafeInteger(id) || !Number.isSafeInteger(count) || count<=0 || seen.has(id)) return {ok:false,error:'bad_args'};
    seen.add(id);
    const hero=(c.heroes||[]).find(h=>Number(h.id)===id);
    if (!hero) return {ok:false,error:'hero_not_owned'};
    if (Number(hero.level)>=50) return {ok:false,error:'hero_level_limit'};
    const state=energy.snapshot(hero,c);
    const cap=energy.maxFor(hero,c);
    if (state.value>=cap) return {ok:false,error:'energy_full'};
    if (count>Math.ceil((cap-state.value)/amount)) return {ok:false,error:'too_many_energy_items'};
    changes.push({hero,count,value:Math.min(cap,state.value+count*amount),time:state.time});
    total+=count;
  }
  const item=(c.items||[]).find(it=>Number(it.itemId)===2000100014);
  if (!item || Number(item.num)<total) return {ok:false,error:'item_not_enough'};
  if (Number(item.validTime)>0 && Number(item.validTime)<=Math.floor(Date.now()/1000)) return {ok:false,error:'item_expired'};
  item.num=Number(item.num)-total;
  const removed=item.num===0;
  if (removed) c.items=c.items.filter(it=>it!==item);
  for (const change of changes) {change.hero.energy=change.value;change.hero.energyTime=change.time;}
  saveChars(c);
  return {ok:true,char:c,item,left:item.num,removed,used:total,heroes:changes.map(x=>x.hero),data:data.map(Number)};

  });
}


/* ---------------- 任务 / 进度领奖 ----------------
 * 旧实现里 400/872 是不看任何前置条件直接 addRes 的占位代码（无限刷资源）。
 * 现在一律按配置校验：配置不存在 → 拒绝。配置表见 data/tasks.json：
 *   { "tasks":    [{ "id":101967, "next":230010001, "items":[[1,2000],[5,200]] }],
 *     "progress": [{ "id":92, "need":100, "items":[[98,50]] }] }
 * items 用**资源域/道具域 id**（与邮件附件同一套编码），由 tcp.applyRewards 落地，
 * 那里过白名单、推 90005，避免绕过道具白名单把客户端不认识的 id 写进背包。
 */
const TASK_CFG_FILE = path.join(DATA_DIR, 'tasks.json');
let _taskCfg = null, _taskCfgCheckedAt = 0;
function taskCfg() {
  const now = Date.now();
  if (_taskCfg && now - _taskCfgCheckedAt < 1000) return _taskCfg.cfg;
  _taskCfgCheckedAt = now;
  try {
    const st = fs.statSync(TASK_CFG_FILE);
    if (_taskCfg && _taskCfg.mtime === st.mtimeMs) return _taskCfg.cfg;
    const raw = readJson(TASK_CFG_FILE, {});
    const cfg = {
      tasks: Array.isArray(raw.tasks) ? raw.tasks : [],
      progress: Array.isArray(raw.progress) ? raw.progress : [],
    };
    if (raw.nativeFile) Object.assign(cfg, require('./task-progress').config(readJson(path.join(DATA_DIR, raw.nativeFile), {})));
    _taskCfg = { mtime: st.mtimeMs, cfg };
    return cfg;
  } catch (e) {
    return { tasks: [], progress: [] };
  }
}
function resetTaskCfg() { _taskCfg = null; }

/**
 * 任务进度同步的短窗口缓存。
 * 一次 90005 组装里 userUnionRows / heroRowsWithTemp / taskRows 都会走 prepareIncremental
 * → ensureTasks，每次 sync 都要重扫 1 万地块 + 产量 + 势力值（实测单次 25~70ms），
 * 于是「抽卡/升级建筑/领任务奖励」都被放大成 300ms+ 的主线程停顿。
 * 这里按角色缓存 250ms，任务进度事件（updateTaskProgress / 领奖）主动失效。
 */
const _taskSyncCache = new WeakMap();
const _renownSyncCache = new WeakMap();
function invalidateTaskSync(char) {
  if (!char) return;
  _taskSyncCache.delete(char);
  _renownSyncCache.delete(char);
}

/** 新号激活配置里的第一个任务（否则客户端任务列表空，400 永远没有可领的任务）
 *  api 可选：调用方可传入复用的 lands/ownLands/产量/势力值 采样（领奖前后两次 sync 用）。 */
function ensureTasks(char, api) {
  const cfg = taskCfg();
  if (cfg.native) {
    const hit = _taskSyncCache.get(char), now = Date.now();
    if (hit && now - hit.at < 250) return hit.result;
    const syncNow = () => {
      const before = JSON.stringify(char.tasks || {});
      const r = require('./task-progress').sync(char, cfg, api || {lands, resRate, powerValue, landInfo});
      if (JSON.stringify(char.tasks || {}) !== before) saveCharsSoon(1000);
      _taskSyncCache.set(char, { at: Date.now(), result: r });
      return r;
    };
    if (hit) {
      // ★ 性能：缓存过期但已有结果时先用旧值顶住，后台异步重算（sync 要重扫 1 万地块 +
      //   产量 + 势力值）。凡是不带 invalidate 走到这里的请求（抽卡等），其事件本来就不
      //   改任何原生任务条件值，旧值就是正确值；带 invalidate 的路径（领奖/攻城等）在
      //   invalidate 之后没有 hit，仍走下面的同步计算，保证当帧推送的新任务行是新鲜的。
      if (!hit.refreshing) {
        hit.refreshing = true;
        const sid = char.serverId;
        const timer = setTimeout(() => landScope.run(sid, () => {
          try { syncNow(); }
          catch (e) {
            hit.refreshing = false;
            console.error('[WORLD] 任务后台同步失败：' + (e && e.message));
          }
        }), 30);
        if (timer.unref) timer.unref();
      }
      return hit.result;
    }
    return syncNow();
  }
  if (!cfg.tasks.length) return;
  char.tasks = (char.tasks && typeof char.tasks === 'object' && !Array.isArray(char.tasks)) ? char.tasks : {};
  const first = cfg.tasks[0];
  if (!char.tasks[first.id]) {
    char.tasks[first.id] = { progress: 0, state: 1, gotAward: 0, receiveTime: Math.floor(Date.now() / 1000) };
  }
}

/**
 * 生成 99991 的 Tb_task / Tb_task_completed 行。
 * 原服实抓格式：
 *   Tb_task           [task_id_u, userid, task_id, complete_amounts, complete_amounts_new, is_completed, got_award, receive_time]
 *   Tb_task_completed [task_id_u, userid, task_id, completed_time]
 * 已领奖的任务从 Tb_task 移到 Tb_task_completed（原服 99991 就是这么分表的）。
 */
function taskRows(char) {
  const cfg = taskCfg();
  if (cfg.native) { ensureTasks(char); return require('./task-progress').rows(char, cfg); }
  const states = (char.tasks && typeof char.tasks === 'object' && !Array.isArray(char.tasks)) ? char.tasks : {};
  const rows = [];
  const completed = [];
  for (const t of cfg.tasks) {
    const st = states[t.id];
    if (!st) continue;
    const need = Math.max(1, Number(t.need) || 1);
    const prog = Math.max(0, Number(st.progress) || 0);
    const isDone = Number(st.state) === 2 || prog >= need;
    const recv = Number(st.receiveTime) || Math.floor(Date.now() / 1000);
    if (Number(st.gotAward) === 1) {
      completed.push([t.id, char.userid, Number(t.taskId) || Number(t.id), recv]);
      continue;
    }
    rows.push([
      t.id, char.userid, Number(t.taskId) || Number(t.id),
      (isDone ? '1' : '0') + ';', '{}',
      isDone ? 1 : 0, 0, recv,
    ]);
  }
  return { rows, completed };
}

/** 游戏事件推进任务：event 与 data/tasks.json 的 event 字段匹配
 *  opts.save === false 时不在这里落盘（调用方自己统一 saveChars，避免一次操作写两遍存档） */
function updateTaskProgress(userid, serverId, event, delta = 1, opts = {}) {
  return landScope.run(serverId, () => {
  let c = opts.char || getCharacter(userid, serverId);
  // conquerLand 只拿到 userid，没有 serverId：从存档里反查
  if (!c && serverId == null) {
    for (const x of listCharacters()) {
      if (Number(x.userid) === Number(userid)) { c = x; break; }
    }
  }
  if (!c) return false;
  const persist = () => {
    if (opts.save !== false) {
      if (opts.defer) saveCharsSoon(1000, c);
      else saveChars(c);
    }
  };
  if (taskCfg().native && opts.skipSync) {
    // ★ 性能：抽卡(draw)等事件不改变任何原生任务条件值（原生任务只认领地/建筑/产量/
    //   势力值/武将练度/征募计数等，事件本身不改这些），这里不再失效任务与名望同步
    //   缓存、也不在请求线程重扫 1 万地块 + 产量 + 势力值（实测单次 25~70ms）。
    //   缓存过期后下一次行组装会自然重算；事件带来的存档变化也已落进内存/延迟写。
    persist();
    return true;
  }
  invalidateTaskSync(c);
  if (taskCfg().native) { ensureTasks(c); persist(); return true; }
  c.tasks = (c.tasks && typeof c.tasks === 'object' && !Array.isArray(c.tasks)) ? c.tasks : {};
  let changed = false;
  for (const t of taskCfg().tasks) {
    if (t.event !== event) continue;
    const st = c.tasks[t.id];
    if (!st || Number(st.gotAward) === 1 || Number(st.state) === 2) continue;
    const need = Math.max(1, Number(t.need) || 1);
    st.progress = Math.min(need, (Number(st.progress) || 0) + Math.max(1, Number(delta) || 1));
    if (st.progress >= need) st.state = 2;
    changed = true;
  }
  if (changed) persist();
  return changed;

  });
}

/** 领任务奖励：必须「已完成待领」（state=2 且未领），发完标记已领并返回下一环任务 id */
function awardTask(userid, serverId, taskId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const id = Number(taskId) || 0;
  const cfg = taskCfg().tasks.find((t) => Number(t.id) === id);
  if (!cfg) return { ok: false, error: 'task_not_configured', taskId: id };
  // ★ 领奖前后两次 sync 共用同一份 lands/ownLands/产量/势力值 采样：
  //   任务奖励只会发资源，不改领地/建筑/产量/部队，第二次 sync 重扫 1 万地块纯属浪费
  //   （原实现每领一次奖跑两次完整 sync，每次 25~70ms）。
  let memoApiCache = null;
  const memoApi = () => memoApiCache || (memoApiCache = (() => {
    let landsV, ownLandsV, ratesV, powerV;
    return {
      lands: (sid) => (landsV !== undefined ? landsV : (landsV = lands(sid))),
      ownLands: () => (ownLandsV !== undefined ? ownLandsV : (ownLandsV = Object.values(
        landsV !== undefined ? landsV : (landsV = lands(c.serverId)))
          .filter(l => Number(l.owner) === Number(c.userid) && (!l.serverId || Number(l.serverId) === Number(c.serverId))))),
      resRate: (ch) => (ratesV !== undefined ? ratesV : (ratesV = resRate(ch))),
      powerValue: (uid) => (powerV !== undefined ? powerV : (powerV = powerValue(uid))),
      landInfo,
    };
  })());
  // 校验状态：250ms 内刚同步过就直接复用（客户端看到「可领取」正是那次同步推的），过期才真跑 sync。
  if (taskCfg().native) ensureTasks(c, memoApi());

  c.tasks = (c.tasks && typeof c.tasks === 'object' && !Array.isArray(c.tasks)) ? c.tasks : {};
  const st = c.tasks[id] || { progress: 0, state: 1, gotAward: 0 };
  if (Number(st.gotAward) === 1) return { ok: false, error: 'already_awarded', taskId: id };
  if (Number(st.state) !== 2) return { ok: false, error: 'task_not_completed', taskId: id, state: Number(st.state) };

  // 领奖前的 Tb_task 行快照（此刻缓存里就是刚校验过的同步结果）：领完只推真正变化的行。
  const beforeRows = taskCfg().native ? taskRows(c).rows : null;

  st.state = 3;
  st.gotAward = 1;
  st.receiveTime = Math.floor(Date.now() / 1000);
  c.tasks[id] = st;

  if (taskCfg().native) {
    const itemRewards = [];
    const skillRewards = [];
    const heroRewards = [];
    const res = ensureRes(c);
    for (const [resourceId, amount] of cfg.items) {
      const key = {1:'wood',2:'stone',3:'iron',4:'food',5:'money',98:'hufu'}[resourceId];
      // 官方口径：任务奖励领取不受仓库上限限制——资源超过上限（爆仓）也照发，
      // 所以这里直接累加，绝不能用 Math.min(res[key+'Max'], ...) 截断（玩家会看成「奖励没入账」）。
      if (key) res[key] = (Number(res[key]) || 0) + Number(amount);
      else if (resourceId === 11) require('./renown').addRenown(c, amount);
      else if (resourceId === 77) c.recruitLetters = (Number(c.recruitLetters) || 0) + Number(amount);
      else {
        // 认不出的奖励 id 绝不静默丢弃：能确认是客户端道具才进背包，否则先记进「待补账本」，
        // 等确认真实类型（武将卡/战法/资源包）后再按官方口径补发。
        let known = false;
        try {
          known = !!(gameConfig.mailItemMap() || {})[String(resourceId)];
          if (!known) known = require('./item-whitelist').isKnown(resourceId);
        } catch (_) { known = false; }
        if (known) itemRewards.push([resourceId, amount]);
        else if (require('./task-skill-reward').parseSkillRewardId(resourceId)) {
          // 官方任务直接赠送的战法（itemId = skillId*1000+19，如冲车 200187019）：写入 researchedSkills 入战法库。
          // progress=100 已研究完成可直接学习，num 取 skillResearchCfg.research_num（冲车 5 次、突击/谋攻各 3 次）。
          const srSkillId = Math.floor(resourceId / 1000);
          const srPrev = (c.researchedSkills && c.researchedSkills[String(srSkillId)]) || null;
          const srExisted = Boolean(srPrev && (Number(srPrev.progress) > 0 || Number(srPrev.num) > 0));
          const srNum = skillResearchedNum(srSkillId, 100);
          ensureResearched(c)[String(srSkillId)] = { ...(srPrev || {}), num: srNum, progress: 100 };
          skillRewards.push({ skillId: srSkillId, num: srNum, progress: 100, existed: srExisted });
        } else if (require('./task-hero-reward').parseHeroRewardId(resourceId)) {
          // 官方主线赠送武将卡（精确白名单编码）：用 addHero 标准建 Lv.1 卡入 c.heroes（自带战法、图鉴记录齐全）。
          // 传 _usedHeroIds 与 deferSave:true 避免同批多张 id 冲突与重复落盘，统一由 saveCharsSoon 合并保存。
          const hrHeroId = require('./task-hero-reward').parseHeroRewardId(resourceId);
          const usedHeroIds = new Set((c.heroes || []).map((h) => Number(h.id)));
          const hrCount = Math.max(1, Math.floor(Number(amount) || 1));
          for (let hi = 0; hi < hrCount; hi++) {
            const added = addHero(userid, serverId, hrHeroId, {
              character: c, level: 1, deferSave: true, _usedHeroIds: usedHeroIds,
            });
            if (added && added.hero) heroRewards.push({ heroId: hrHeroId, id: added.hero.id });
          }
        } else {
          c.taskRewardPending = Array.isArray(c.taskRewardPending) ? c.taskRewardPending : [];
          c.taskRewardPending.push({
            itemId: Number(resourceId), num: Number(amount),
            taskId: cfg.taskId, taskUid: id, at: Math.floor(Date.now() / 1000),
          });
        }
      }
    }
    // ★ 领奖后必须重跑一次 sync 才能把 follow_tasks 解锁出来。
    //   本函数开头那句 ensureTasks(c) 刚把结果写进 250ms 缓存，这里若不清缓存会直接命中
    //   「领奖前」的旧快照 → 下一章任务不激活、推送里也没有它们的行 → 客户端任务面板空窗，
    //   要等后面的某条指令过了缓存期再 sync 才补出来（实测 571330 15:00:09 领 230010002，
    //   230010003/230010520 到 15:01:00 才被创建）。
    invalidateTaskSync(c);
    ensureTasks(c, memoApi());
    // 领奖只改内存与推送，落盘交给合并延迟写（进程退出/重启前 flushChars 兜底）。
    saveCharsSoon(300);
    const data = taskRows(c);
    // 只推变化行：新激活的下一章任务用 op=1 插入；其余只在内容真的变了才发 op=2 稀疏更新。
    // 原实现把全部 Tb_task 行（几十~上百行）全量塞进 90005，客户端要逐行解析落表，白耗延迟。
    const prevRows = new Map((beforeRows || []).map(row => [Number(row[0]), JSON.stringify(row)]));
    const rowPushes = [];
    for (const row of data.rows) {
      const prevRow = prevRows.get(Number(row[0]));
      if (prevRow === undefined) rowPushes.push([1, 'Tb_task', row]);
      else if (prevRow !== JSON.stringify(row)) rowPushes.push([2, 'Tb_task', row.flatMap((v, i) => [i, v])]);
    }
    return {ok:true,taskId:cfg.taskId,taskUid:id,nativeRewards:true,items:itemRewards,skillRewards,heroRewards,char:c,
      pushes:[[3,'Tb_task',id],[1,'Tb_task_completed',[id,c.userid,cfg.taskId,st.receiveTime]], ...rowPushes]};
  }

  // 解锁下一环
  const nextId = Number(cfg.next) || 0;
  if (nextId) {
    const nx = c.tasks[nextId] || { progress: 0, state: 1, gotAward: 0 };
    c.tasks[nextId] = nx;
  }
  const awardTaskId = Number(cfg.taskId) || id; // 400 原服回的是 task_id，不是 task_id_u
  saveChars(c);
  // 增量推送：删掉已领的 Tb_task 行、插 Tb_task_completed、插入解锁的下一环
  const pushes = [
    [3, 'Tb_task', id],
    [1, 'Tb_task_completed', [id, c.userid, awardTaskId, st.receiveTime]],
  ];
  if (nextId) {
    const nx = taskCfg().tasks.find((t) => Number(t.id) === nextId);
    const nxTaskId = nx ? (Number(nx.taskId) || nextId) : nextId;
    pushes.push([1, 'Tb_task', [nextId, c.userid, nxTaskId, '0;', '{}', 0, 0, Math.floor(Date.now() / 1000)]]);
  }
  return {
    ok: true, taskId: awardTaskId, taskUid: id, nextTaskId: nextId,
    items: Array.isArray(cfg.items) ? cfg.items : [], char: c, pushes,
  };

  });
}

/** 天下进度开服完成，配置的个人奖励每个角色仅可领取一次。 */
function claimProgress(userid, serverId, id) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const pid = Number(id) || 0;
  const openTime = require('./servers').get(serverId)?.openTime;
  const progressRows = require('./b-class').seasonProgress(openTime, serverId);
  const progressConfig = require('./tianxia-config');
  // 客户端版本有时提交 871 行号，有时提交基础进度号或配置号。
  // 统一映射到 871 行号存档，领奖仍以服务端完成状态为准。
  const milestone = progressRows.find(row => {
    if (Number(row.state) !== 1) return false;
    const cfg = progressConfig.byProgressId(row.progress_id, openTime);
    return [row.id, row.progress_id, cfg?.cfgId]
      .some(value => Number(value) === pid);
  });
  if (!milestone) return { ok: false, error: 'progress_not_reached', progressId: pid };
  const awardId = Number(milestone.id);
  const cfg = progressConfig.byProgressId(milestone.progress_id, openTime);
  if (!cfg) return { ok: false, error: 'progress_not_configured', progressId: pid };

  c.progress = (c.progress && typeof c.progress === 'object' && !Array.isArray(c.progress)) ? c.progress : {};
  const st = c.progress[awardId] || { value: 0, gotAward: 0 };
  if (Number(st.gotAward) === 1) return { ok: false, error: 'already_awarded', progressId: awardId };
  const items = cfg.reward.map(([item, count]) => [Number(item) === 98 ? 2000000098 : Number(item), Number(count)]);
  const value = items.reduce((sum, item) => sum + item[1], 0);
  st.value = value;
  st.gotAward = 1;
  st.receiveTime = Math.floor(Date.now() / 1000);
  c.progress[awardId] = st;
  saveChars(c);
  return { ok: true, progressId: awardId, requestProgressId: pid, value, items, char: c };

  });
}

function addRes(userid, serverId, delta) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return null;
  tickRes(c);                    // 先把这段时间的产出结算掉
  const r = ensureRes(c);
  const got = {};
  for (const [k, v] of Object.entries(delta || {})) {
    if (!(k in r)) continue;
    const maxKey = `${k}Max`;
    const cap = r[maxKey] || Number.MAX_SAFE_INTEGER;
    const before = r[k];
    r[k] = Math.max(0, Math.min(cap, before + Number(v)));
    got[k] = r[k] - before;
  }
  saveChars(c);
  return { res: r, got, char: c };

  });
}

/* ---------------- 出生点坐标换算 ---------------- */
/**
 * 出生点坐标是 1500×1500 空间，地图网格是 1001×1001
 * 实测比例 ≈ 2/3（105 个同名点拟合 0.6686 / 0.6635）
 */
const BORN_SCALE = 2 / 3;

function bornToGrid(x, y) {
  return {
    x: Math.max(1, Math.min(1000, Math.round(Number(x) * BORN_SCALE))),
    y: Math.max(1, Math.min(1000, Math.round(Number(y) * BORN_SCALE))),
  };
}

/** 出生点 → 网格内的 wid */
function bornToGridWid(b) {
  const c = b.center || [Math.floor(b.wid / 10000), b.wid % 10000];
  const g = bornToGrid(c[0], c[1]);
  return g.x * 10000 + g.y;
}

/* ---------------- 资源地生成 ---------------- */
/**
 * 资源地规则：等级分布由所在「州」决定
 *   司隶（priority 3，洛阳所在）→ 高级地最多
 *   雍州/兖州/豫州（priority 2）→ 次之
 *   其余九州（priority 1）      → 最少
 *
 * 资源类型：木/铁/石/粮 按 wid 稳定散列
 * 地形：平地/森林/山地/水域（水域不可占领）
 */
const RES_TYPES = ['木', '铁', '石', '粮'];
const TERRAINS = ['平地', '森林', '山地', '水域'];

/** 各优先级的等级权重（下标 0 = Lv.1） */
const LEVEL_WEIGHTS = {
  // 下标 0 = Lv.1 … 下标 8 = Lv.9（官道固定 1 级，不参与这里的权重）
  3: [0, 0, 0, 0, 10, 0, 25, 25, 40],    // 司隶：Lv9 40% + Lv7-8 50% + Lv5 10%
  2: [0, 0, 0, 10, 20, 25, 20, 15, 10],  // 雍/兖/豫：Lv7-9 45%
  1: [10, 10, 10, 15, 20, 15, 10, 7, 3], // 其余：Lv7-9 20%
};

function hash32(n) {
  let x = Math.abs(Number(n) || 0) + 0x9e3779b9;
  x = (x ^ (x >>> 16)) * 0x85ebca6b;
  x = (x ^ (x >>> 13)) * 0xc2b2ae35;
  x = (x ^ (x >>> 16)) >>> 0;
  return x;
}

/** 官道格子集合（把 1018 条线段栅格化），官道上的地块固定 1 级 */
let _roadCells = null;
function roadCells() {
  if (_roadCells) return _roadCells;
  _roadCells = new Set();
  let roads = [];
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(MAP_TPL, 'road.json'), 'utf8'));
    roads = Object.values(raw);
  } catch (e) { roads = []; }

  for (const r of roads) {
    const a = r.from || [];
    const b = r.to || [];
    if (a.length < 2 || b.length < 2) continue;
    let x0 = Number(a[0]), y0 = Number(a[1]);
    const x1 = Number(b[0]), y1 = Number(b[1]);
    const dx = Math.abs(x1 - x0), dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let guard = 0;
    while (guard++ < 2000) {
      _roadCells.add(x0 * 10000 + y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x0 += sx; }
      if (e2 < dx) { err += dx; y0 += sy; }
    }
  }
  return _roadCells;
}

/** 郡县矩形索引（用于坐标 → 州） */
let _jxIndex = null;
function junxianIndex() {
  if (_jxIndex) return _jxIndex;
  _jxIndex = mapJunxian()
    .filter((j) => j && Array.isArray(j.rect))
    .map((j) => ({
      id: Number(j.junxian_id),
      rect: j.rect.map(Number),
      region: Math.floor(Number(j.junxian_id) / 100),
    }));
  return _jxIndex;
}

/** 坐标 → 州 {id, priority}；不在矩形内则取最近的郡县（保证全图都有归属） */
function regionAt(x, y) {
  const regions = mapRegions();
  const toRegion = (regionId) => {
    const r = regions.find((q) => Number(q.region_id) === regionId);
    return { id: regionId, priority: r ? Number(r.priority) || 1 : 1, name: r ? r.name : '' };
  };

  if (mapLayers.hasLayers() && x >= 1 && x <= 1000 && y >= 1 && y <= 1000) {
    const regionId = mapLayers.regionId(x, y);
    if (regionId) return toRegion(regionId);
  }
  let nearest = null;
  let bestD = Infinity;
  for (const j of junxianIndex()) {
    const [x1, y1, x2, y2] = j.rect;
    if (x >= x1 && x <= x2 && y >= y1 && y <= y2) return toRegion(j.region);
    // 到矩形中心的距离，用于兜底
    const cx = (x1 + x2) / 2;
    const cy = (y1 + y2) / 2;
    const d = Math.abs(x - cx) + Math.abs(y - cy);
    if (d < bestD) { bestD = d; nearest = j; }
  }
  return nearest ? toRegion(nearest.region) : { id: 0, priority: 1, name: '' };
}

const _landCache = new Map();
let _landCacheVersion = -1;

/** 配置变了就清地块缓存（后台改数值立即生效） */
function ensureLandCacheFresh() {
  const v = gameConfig.configVersion();
  if (v !== _landCacheVersion) {
    _landCache.clear();
    _landCacheVersion = v;
  }
}

/** 地块信息：等级 / 资源类型 / 地形 */
function landInfo(wid) {
  ensureLandCacheFresh();
  const w = Number(wid) || 0;
  if (require('./qunxiong-map').at(w,landScope.current()))
    return {wid:w,level:0,resType:'无',terrain:'城池',city:true,layer:true};
  if (_landCache.has(w)) return _landCache.get(w);

  const x = Math.floor(w / 10000);
  const y = w % 10000;

  // 优先用客户端真实图层（data/map/layers）
  if (mapLayers.hasLayers()) {
    const terrain = mapLayers.terrainName(x, y) || '平地';
    const water = mapLayers.isWater(x, y);
    const road = mapLayers.roadId(x, y);
    const realRegion = mapLayers.regionId(x, y);

    // 城池格优先：城池不是资源地，不能被官道覆盖
    // iscity 包含无独立城池配置的地形格。只有绑定到城池的格子才使用城池逻辑。
    if (mapLayers.isCity(x, y) && npcCityAt(w) && !npcCityAt(w).wildFort) {
      const info = { wid: w, level: 0, resType: '无', terrain: '城池', city: true, layer: true };
      _landCache.set(w, info);
      return info;
    }

    // 官道：道路层有值就是官道，固定 1 级
    if (road) {
      const info = { wid: w, level: 1, resType: '无', terrain: '官道', road: true, layer: true };
      _landCache.set(w, info);
      return info;
    }

    // 真实资源层：值 = 等级×10 + 类型
    const res = mapLayers.resourceAt(x, y);
    if (res) {
      const level = res.level > 0 ? res.level : 1;     // 无资源 = 空地，按 1 级处理
      const info = {
        wid: w,
        level,
        resType: res.level > 0 ? res.type : '无',
        terrain: water ? '水域' : terrain,
        empty: res.level === 0,
        rawRes: res.raw,
        layer: true,
      };
      _landCache.set(w, info);
      return info;
    }

    const regions = mapRegions();
    const reg = regions.find((q) => Number(q.region_id) === realRegion);
    const priority = reg ? Number(reg.priority) || 1 : 1;
    const weights = gameConfig.weightsOf(priority);
    const total = weights.reduce((a, b) => a + b, 0);
    let pick = hash32(w) % total;
    let level = 1;
    for (let i = 0; i < weights.length; i++) {
      if (pick < weights[i]) { level = i + 1; break; }
      pick -= weights[i];
    }

    const h = hash32(w * 31 + 7);
    const resType = water ? '无' : RES_TYPES[h % 4];
    const info = {
      wid: w, level, resType,
      terrain: water ? '水域' : terrain,
      regionId: realRegion, regionName: reg ? reg.name : '', priority,
      layer: true,
    };
    _landCache.set(w, info);
    return info;
  }

  // 没有图层：按规则生成（兜底）
  const region = regionAt(x, y);
  const weights = gameConfig.weightsOf(region.priority);

  const total = weights.reduce((a, b) => a + b, 0);
  let pick = hash32(w) % total;
  let level = 1;
  for (let i = 0; i < weights.length; i++) {
    if (pick < weights[i]) { level = i + 1; break; }
    pick -= weights[i];
  }

  const h = hash32(w * 31 + 7);
  const resType = RES_TYPES[h % 4];
  const terrain = (h >>> 8) % 100 < 8 ? '水域' : TERRAINS[(h >>> 4) % 3];

  const info = { wid: w, level, resType, terrain, regionId: region.id, regionName: region.name, priority: region.priority };
  _landCache.set(w, info);
  return info;
}

/* ---------------- 补给范围 ---------------- */
/**
 * 各类建筑的补给范围（格）
 *   主城 5 / 分城 4 / 要塞 2 / 斥候营地 3 / 大型要塞 2 / 临时营地 4 / 戍城 4 / 预备兵营 2
 */
const SUPPLY_BY_TYPE = {
  主城: 5,
  分城: 4,
  要塞: 2,
  斥候营地: 3,
  大型要塞: 2,
  临时营地: 4,
  戍城: 4,
  预备兵营: 2,
};
const SUPPLY_CITY = SUPPLY_BY_TYPE['主城'];
const SUPPLY_FORT = SUPPLY_BY_TYPE['要塞'];

/** 角色拥有的据点：[{wid, type}]，默认只有主城 */
function structuresOf(char) {
  const list = [];
  if (char.cityWid) list.push({ wid: Number(char.cityWid), type: '主城' });
  for (const s of char.subcities || []) {
    const wid = Number(s.wid);
    const hall = (char.builds || []).find(b => Number(b.cityWid) === wid && Number(b.buildId) === (s.garrisonConfigId ? 100 : 12));
    if (wid && (!hall || Number(Number(hall.state) ? hall.previousLevel : hall.level) > 0))
      list.push({ wid, type: s.garrisonConfigId ? '戍城' : '分城' });
  }
  for (const f of char.forts || []) {
    if (Number(f.endTime) > 0 || require('./fort').camp(f)) continue;
    const w = Number(f.wid || f.city_wid || f.cityWid) || 0;
    if (w) list.push({ wid: w, type: f.type || '要塞' });
  }
  return list;
}

/** 补给判定：落在任一据点的补给范围内 */
function supplyInfo(char, wid) {
  const p = widXY(wid);
  const details = [];
  let hit = null;
  for (const st of structuresOf(char)) {
    const sp = widXY(st.wid);
    const dist = Math.abs(p.x - sp.x) + Math.abs(p.y - sp.y);
    const range = require('./policy-effects').supplyRange(char, st.wid, st.type, SUPPLY_BY_TYPE[st.type] || 0);
    const ok = dist <= range;
    details.push({ wid: st.wid, type: st.type, dist, range, ok });
    if (ok && !hit) hit = details[details.length - 1];
  }
  return {
    inSupply: !!hit,
    by: hit,
    details,
    cityRange: SUPPLY_CITY,
    fortRange: SUPPLY_FORT,
  };
}

function inSupply(char, wid) {
  return supplyInfo(char, wid).inSupply;
}

// 行军与战斗使用同一份补给和战后士气记录。
function armyMoraleAt(c, army, wid, time = Math.floor(Date.now()/1000), returning = false) {
  if (returning && (ownCityWid(c,wid) || ownedWildFort(c,wid))) return moraleRules.RULES.initial;
  return moraleRules.at(supplyInfo(c,wid), Number(army?.moraleBonus)||0, time);
}

// 停留部队可使用所属角色的预备兵，补给范围包含主城、分城和已完成的要塞。
function canUseCityReserve(c, army) {
  if (!c || !army) return false;
  if (require('./siege-camp').at(Number(army.resideWid))) return false;
  if (Number(army.state) === ARMY_STATE.IDLE && require('./policy-effects').facilityReserveAllowed(c, army)) return true;
  if (Number(army.state) !== ARMY_STATE.STAY) return false;
  const wid = Number(army.stayWid || army.resideWid || army.targetWid) || 0;
  if (!wid) return false;
  const p = widXY(wid);
  return structuresOf(c).some(st => {
    const q = widXY(st.wid);
    const range = require('./policy-effects').supplyRange(c, st.wid, st.type, SUPPLY_BY_TYPE[st.type] || 0);
    return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) <= range;
  });
}

/* ---------------- 战斗结算 ---------------- */
/** 地块守军：等级越高兵越多（3 个武将，每将 300×等级 兵） */
/**
 * 地块守军（真实数值）
 *   Lv.1 100 / Lv.2 700 / Lv.3 2100 / Lv.4 6000 / Lv.5 10800
 *   Lv.6 19800×2 队 / Lv.7 25200×2 队
 */
const LAND_DEFENDER = {
  1: [100],
  2: [700],
  3: [2100],
  4: [6000],
  5: [10800],
  6: [19800, 19800],
  7: [25200, 25200],
  8: [36000, 36000],      // 待校准
  9: [54000, 54000],      // 待校准
};

/** 官方 2024-09-04【全赛季土地守军规则调整】：
 *  部队与土地守军发生战斗后 10 分钟内，守军不恢复伤兵、保留战斗结果（剩余兵力），
 *  期间所有玩家可继续与守军残兵作战；倒计时结束仍未攻下则恢复满兵力，部队配置维持不变。
 *  与系统守军战平后，若战平休整期间守军恢复时间结束，该部队不与恢复后的守军再战，自动撤退。 */
const LAND_DEFENDER_RECOVER_SECONDS = 600;

function defenderOf(wid, level, serverId) {
  return landScope.run(serverId, () => {
  // NPC城中心、城皮、营垒：按官方param读取队数、阵容、兵力。
  const city = npcCityAt(wid);
  if (city) return city.taishiCamp ? require('./taishi-camp').defense(serverId,city) : require('./city-defenders').defender(city);
  const camp=require('./taishi-camp'), landOwner=Number(getLand(wid,serverId)?.owner)||0;
  const home=camp.byUid(landOwner,serverId);
  if(home)return home===camp.CAMP?require('./taishi-runtime').defenseAt(wid,serverId,level):
    require('./taishi-multi-runtime').defenseAt(wid,serverId,level,home);
  if(landInfo(wid).city)throw new Error('NPC footprint configuration missing: '+wid);
  const lv = Math.max(1, Math.min(9, Number(level) || 1));
  const wavesFull = require('./season-map-rules').landWaves(lv, serverId) || gameConfig.defenderOf(lv);
  const lineupsFull=wavesFull.map((hp,i)=>require('./land-defenders').lineup(wid,lv,i,hp));
  // 守军恢复倒计时内的残兵/伤兵快照（存在地块行上，随 lands.json 持久化；所有人共享）。
  const land = getLand(wid);
  const nowSec = Math.floor(Date.now() / 1000);
  let defenderStates = null, recoverAt = 0;
  if (land) {
    const at = Number(land.npcDefenderRecoverAt) || 0;
    if (at > nowSec && Array.isArray(land.npcDefenderStates) && land.npcDefenderStates.length) {
      recoverAt = at; defenderStates = land.npcDefenderStates.slice();
    }
  }
  if (defenderStates && defenderStates.length) {
    // 残兵快照只含「尚未清完的波次」，阵容按配置切片保持 wave 对齐（Lv.6/7 有 2 队守军）。
    const k = Math.min(defenderStates.length, wavesFull.length);
    const states = defenderStates.slice(defenderStates.length - k);
    const from = wavesFull.length - k;
    const lineups = lineupsFull.slice(from);
    const waves = states.map(side => Number(side && side.troops) || 0);
    return {level:lv,waves,soldiers:waves.reduce((a,b)=>a+b,0),maxWave:Math.max(...waves),
      lineups,heroes:lineups.map(x=>x.heroes.map(h=>h.heroId)),armyIds:lineups.map(x=>x.armyId),
      defenderStates:states, recoverAt};
  }
  return {level:lv,waves:wavesFull,soldiers:wavesFull.reduce((a,b)=>a+b,0),maxWave:Math.max(...wavesFull),
    lineups:lineupsFull,heroes:lineupsFull.map(x=>x.heroes.map(h=>h.heroId)),armyIds:lineupsFull.map(x=>x.armyId),
    defenderStates:null, recoverAt:0};
  });
}

/** 土地守军恢复扫描（每秒由 tick 调用）：
 *  倒计时到点 → 丢弃残兵快照、守军恢复满兵力（阵容配置不变）；
 *  正处在平局休整等待、将在守军恢复后再次接战的部队立即结束等待，由 arriveMarch 自动撤退。 */
function settleLandDefenderRecovery(nowTs) {
  const now = nowTs || Math.floor(Date.now() / 1000);
  const sid = landScope.current();
  if (now < (nextRecoveryScans.get(sid) || 0)) return [];
  let next = now + 5;
  const expired = [];
  for (const [widStr, land] of Object.entries(lands())) {
    if (!land) continue;
    const at = Number(land.npcDefenderRecoverAt) || 0;
    if (!at || land.npcDefenderRecoveryDone) continue;
    if (at > now) { next = Math.min(next, at); continue; }
    delete land.npcDefenderStates;
    land.npcDefenderRecoveryDone = 1;
    expired.push({ wid: Number(widStr), serverId: Number(land.serverId) || 1, level: Number(land.level) || 1 });
  }
  if (!expired.length) { nextRecoveryScans.set(sid, next); return expired; }
  saveLands();
  nextRecoveryScans.set(sid, next);
  const ids = new Set(expired.map(e => e.wid));
  const touchedChars = [];
  for (const c of Object.values(allChars())) {
    if (Number(c.serverId) !== sid) continue;
    let touched = false;
    for (const m of c.marches || []) {
      if (Number(m.marchType) !== 3 || m.playerGarrison || m.develop) continue;
      if (!ids.has(Number(m.targetWid))) continue;
      if (Number(m.endTime) > now) { m.endTime = now; touched = true; }
    }
    if (touched) touchedChars.push(c);
  }
  if (touchedChars.length) saveCharsSoon(1000, touchedChars);
  return expired;
}

/** 地块等级：已占领的取存档，否则按 wid 推算 1~7 */
function landLevel(wid, serverId) {
  const l = getLand(wid, serverId);
  if (l && l.level) return Math.max(1, Math.min(9, Number(l.level)));
  // landInfo 在缺少地图层数据时会返回 0；等级 0 会让 5028/5026 的地块行 [1]=0，
  // 客户端据此取不到地块配置，地就不渲染。兜底成 1 级。
  const lv = Number(landInfo(wid).level) || 0;
  return lv > 0 ? Math.min(9, lv) : 1;
}

/** 我方部队战力：兵力 ×（1 + 武将等级加成） */
function armyPower(char, army) {
  let power = 0;
  let soldiers = 0;
  const heroes = [];
  for (const slot of ['front', 'middle', 'base']) {
    const uid = Number(army[slot]) || 0;
    if (!uid) continue;
    const h = (char.heroes || []).find((x) => Number(x.id) === uid);
    if (!h) continue;
    const hp = Number(h.hp) || 0;
    soldiers += hp;
    power += hp * (1 + (Number(h.level) || 1) * 0.05);
    heroes.push(h);
  }
  return { power, soldiers, heroes };
}

/**
 * 打地结算
 * 返回 { win, myPower, enemyPower, myLoss, enemyLoss, report }
 */
/** 守军一侧的部队（NPC 武将，按地块等级给等级和兵） */
function defenderSide(wave, level, wid, waveIndex=0, preset) {
  const team=preset || require('./land-defenders').lineup(wid,level,waveIndex,wave);
  return battle.sideStats(team.heroes,0,moraleRules.RULES.initial);
}

// 城池中心和八块城区分别处理归属、耐久与驻军。
function playerCityAt(wid, serverId) {
  return require('./city-siege').at(wid,serverId)?.char || null;
}
function playerGarrisons(wid, serverId, attackerUid) {
  return landScope.run(serverId, () => {
  const cs=require('./city-siege'), site=cs.at(wid,serverId), land=getLand(wid);
  const ownerUid=site ? cs.view(site,wid).ownerUid : Number(land?.owner)||0;
  // ★ 2026-12-21：无主地 / 第三方领地同样会被「驻守」保护。
  //   旧逻辑 ownerUid=0 直接 return []，结果别人在无主地上驻守时，
  //   进攻方只打系统守军就把地占了（表现：进攻别人驻守的地 → 没发生战斗 → 还占领了）。
  if (ownerUid===Number(attackerUid) || (!site && land?.serverId && Number(land.serverId)!==Number(serverId))) return [];
  const owner=ownerUid?cs.findChar(ownerUid,serverId):null, attacker=cs.findChar(attackerUid,serverId);
  if(!attacker)return [];
  if(owner&&cs.sameSide(owner,attacker))return [];
  const out=[];
  for(const c of Object.values(allChars())) {
    // 只排除进攻方自己和同盟；敌方、第三方、守方的驻守部队都要参战。
    if(Number(c.serverId)!==Number(serverId)||cs.sameSide(c,attacker))continue;
    // 离线防守方不走 getCharacter，老存档的非法阵容（缺大营/前锋未解锁）也要修一次，
    // 否则进攻方遇到这些部队会直接结算失败或少算守军。
    if(!c._legacyArmyRepaired){ c._legacyArmyRepaired=1; repairLegacyArmyFormations(c); }
    for(const army of c.armies||[]) {
      const state=Number(army.state), at=Number(army.resideWid);
      // 守方停在目标地块/要塞/城中心的闲置部队也算守军。
      // 旧逻辑只认 site 且 !district 的主城中心，导致「部队停在要塞里」时攻打要塞
      // 只掉耐久、不触发玩家战斗，自然也没有武勋。
      const homeGuard=Number(c.userid)===ownerUid&&(state===ARMY_STATE.IDLE||state===ARMY_STATE.STAY)&&at===Number(wid);
      // 驻守覆盖中心周围九宫格内仍属己方或同盟的地块。
      const aPos=widXY(at), targetPos=widXY(Number(wid));
      const fieldGuard=state===ARMY_STATE.GARRISON && at>0 &&
        Math.max(Math.abs(aPos.x-targetPos.x),Math.abs(aPos.y-targetPos.y))<=1;
      if(!homeGuard&&!fieldGuard)continue;
      const heroes=['front','middle','base'].map(pos=>{
        const h=(c.heroes||[]).find(x=>Number(x.id)===Number(army[pos]));
        return h&&Number(h.hp)>0?{...h,pos}:null;
      }).filter(Boolean);
      if(heroes.some(h=>h.pos==='base'&&Number(h.hp)>0))out.push({char:c,army,heroes});
    }
  }
  // 警戒所(66)：城池拥有城墙常驻守军（每名守军武将兵力 150×等级，满 10 级 1500；分城 300×等级）
  // 守将府(67)：提高守军统率上限（6+等级 → 最高 9C）
  const gb=require('./city-buildings');
  if(site&&owner){
    const guardHp=gb.guardHp(owner,site.wid);
    if(guardHp>0){
      const guardLv=Math.max(1,Math.min(9,gb.level(owner,site.wid,66)));
      const team=require('./land-defenders').lineup(wid,guardLv,0,guardHp*3);
      const gh=team.heroes.map(h=>({...h,hp:Math.min(Number(h.hp)||0,guardHp)}));
      out.push({
        char:{userid:ownerUid,name:'常驻守军',serverId}, army:{armyId:0},
        heroes:gh, npcGuard:true, guardLevel:guardLv, guardCostCap:gb.guardCostCap(owner,site.wid),
      });
    }
  }
  return out.sort((a,b)=>(Number(b.army.garrisonTime||b.army.resideTime)||0)
    -(Number(a.army.garrisonTime||a.army.resideTime)||0)
    ||Number(a.char.userid)-Number(b.char.userid)||Number(a.army.armyId)-Number(b.army.armyId))
    .map((g,i)=>{
      const combatHeroes=g.heroes.map((h,j)=>({...h,id:-10000000-i*10-j}));
      // 城建筑：四大营/点将台按守军所属城；武神巨像/沙盘阵图/满级激活按被攻击的城池（含城区）所属城
      const defenderChar=allChars()[String(g.char.userid)+':'+String(g.char.serverId||serverId)]||null;
      let bonus=null;
      if(defenderChar&&!g.npcGuard){
        const armyCity=gb.armyCityWid(defenderChar,g.army);
        bonus=gb.battleBonus(defenderChar,armyCity,{camp:gb.teamCamp(g.heroes),defending:true,defenseWid:site?site.wid:wid});
      }
      const morale=defenderChar&&!g.npcGuard
        ? require('./policy-effects').combatMorale(defenderChar,g.army,wid,armyMoraleAt(defenderChar,g.army,wid))
        : moraleRules.RULES.initial;
      return {...g,combatHeroes,buildingBonus:bonus,
        side:battle.sideStats(combatHeroes,g.army.formation||0,morale,bonus)};
    });

  });
}

function alliedLand(wid, userid, serverId) {
  return landScope.run(serverId, () => {
  const land = getLand(wid);
  if (!land || !Number(land.owner) || Number(land.owner) === Number(userid)
      || (land.serverId && Number(land.serverId) !== Number(serverId))) return false;
  const a = allChars()[key(userid, serverId)];
  const b = allChars()[key(land.owner, serverId)];
  const union = require('./union');
  const id = Number(union.unionOfChar(a)?.id) || 0;
  return !!id && Number(union.unionOfChar(b)?.id) === id;

  });
}

/** 系统守军（与同级无主地同口径）：城池/要塞地块没有「土地守军」，退回单波配置。 */
function safeLandDefender(wid, level) {
  try {
    if (!(landInfo(wid) || {}).city) return defenderOf(wid, level);
  } catch (_) {}
  const team = require('./land-defenders').lineup(wid, level, 0, 0);
  const side = battle.sideStats(team.heroes, 0, moraleRules.RULES.initial);
  return { level, waves: [Number(side.troops) || 0],
    lineups: [{ armyId: team.armyId, heroes: team.heroes }], defenderStates: [side] };
}

function garrisonBattleOptions(guards, level, extra = {}) {
  const lineups = guards.map(g => ({ armyId: g.army.armyId, heroes: g.combatHeroes || g.heroes }));
  const waves = guards.map(g => g.side.troops);
  const heroes = guards.map(g => g.heroes.map(h => h.heroId));
  const armies = guards.map(g => Number(g.army.armyId) || 0);
  const defenderStates = guards.map(g => g.side);
  // ★ 官方口径（官网新手答疑）：攻打玩家领地三步走 —— 先破驻守部队（无驻守省略），
  //   再破「系统守军」（兵力与同级无主地相同），最后把领地耐久拆到 0。
  //   以前漏了系统守军，导致无驻守的敌方领地「无战斗、无战报、一次拆迁直接占领」。
  if (extra.landGuard) {
    // ★ 2026-12-21：系统守军与「同级无主地」完全同口径 —— 走 defenderOf：
    //   Lv.6/7 的两队守军、10 分钟恢复期内的残兵快照都要生效；
    //   旧实现只塞第 0 波满兵，高等级地少打一队、残兵也被刷回满兵。
    const sys = safeLandDefender(extra.wid, level);
    for (let i = 0; i < sys.waves.length; i++) {
      const lineup = sys.lineups[i] || { armyId: 0, heroes: [] };
      const saved = Array.isArray(sys.defenderStates) ? sys.defenderStates[i] : null;
      const side = saved || battle.sideStats(lineup.heroes, 0, moraleRules.RULES.initial);
      lineups.push({ armyId: lineup.armyId, heroes: lineup.heroes });
      waves.push(Number(sys.waves[i]) || Number(side.troops) || 0);
      heroes.push(lineup.heroes.map(h => Number(h.heroId)));
      armies.push(Number(lineup.armyId) || 0);
      defenderStates.push(side);
    }
  }
  return { enemy: { level, waves, lineups, armyIds: armies, heroes,
    soldiers: waves.reduce((a,b)=>a+b,0) }, defenderStates };
}

function wuxunForKills(kills) {
  // 旧战报缺少结算值时使用的基础换算，无法恢复当时的实力修正。
  return Math.max(0, Math.floor((Number(kills) || 0) / 5));
}

function heroDamageMap(rounds, side) {
  const map = {};
  for (const round of rounds || []) {
    const hits = round && (side === 'B' ? round.hitsB : round.hitsA);
    for (const hit of hits || []) {
      const id = Number(hit && hit.attacker);
      if (!id) continue;
      map[id] = (map[id] || 0) + Math.max(0, Number(hit.dmg) || 0);
    }
  }
  return map;
}

/**
 * 发放一次势力间战斗武勋。
 * - 当前周武勋 wu_xun 与累计 wu_xun_total 同时增加；
 * - 按每个武将实际打出的伤害分摊 Tb_hero.wu_xun；
 * - Tb_army.wuxun_get / kill_count / wu_xun_list 同步，战报和部队页才能显示。
 */
function addPvpMerit(char, army, heroes, kills, damageByHero, calculatedMerit = wuxunForKills(kills)) {
  const amount = Math.max(0, Math.floor(Number(calculatedMerit) || 0));
  if (!char || amount <= 0) return 0;
  const res = ensureRes(char);
  res.wu_xun = Math.max(0, Number(res.wu_xun) || 0) + amount;
  res.wu_xun_total = Math.max(0, Number(res.wu_xun_total) || 0) + amount;
  require('./renown').record(char, { wuXun: amount });
  require('./leaderboard').record(char, 'merit', amount);
  if (!Number(res.wu_xun_zero_time)) res.wu_xun_zero_time = nextWuxunZero();

  const list = Array.isArray(heroes) ? heroes.filter(Boolean) : [];
  const weights = list.map(h => Math.max(0, Number(damageByHero && damageByHero[h.id]) || 0));
  const totalWeight = weights.reduce((a, b) => a + b, 0);
  let left = amount;
  list.forEach((h, i) => {
    const share = totalWeight > 0
      ? (i === list.length - 1 ? left : Math.floor(amount * weights[i] / totalWeight))
      : (i === list.length - 1 ? left : Math.floor(amount / list.length));
    left -= share;
    h.wuXun = Math.max(0, Number(h.wuXun) || 0) + share;
    const orig = (char.heroes || []).find(x => Number(x.id) === Number(h.id));
    if (orig) orig.wuXun = Math.max(0, Number(orig.wuXun) || 0) + share;
  });

  if (army) {
    army.wuxunGet = Math.max(0, Number(army.wuxunGet) || 0) + amount;
    army.killCount = Math.max(0, Number(army.killCount) || 0) + Math.max(0, Math.floor(Number(kills) || 0));
    army.wuXunList = list.map(h => `${h.id},${Number(h.wuXun) || 0};`).join('');
  }
  char.killRefreshTime = Math.floor(Date.now() / 1000);
  return amount;
}

function settlePlayerGarrisons(guards, result) {
  const updates = [];
  for (let i=0; i<result.defenderSnapshot.length; i++) {
    const g = guards[i];
    if (!g) continue;
    // 警戒所常驻守军是系统 NPC：不写玩家武将存档、不撤回任何部队（留在 updates 里只为了对齐战报序号）
    if (g.npcGuard) { updates.push({ char: g.char, army: g.army, heroes: [], retreat: null, npcGuard: true }); continue; }
    const attackerWon = !!result.waves[i]?.win;
    const changed = [];
    for (const snap of result.defenderSnapshot[i]) {
      const original = g.heroes.find(x => x.pos === snap.pos);
      const h = original && (g.char.heroes || []).find(x => Number(x.id) === Number(original.id));
      if (!h) continue;
      h.hp = Number(snap.after) || 0;
      h.wounded = Number(snap.wounded) || 0;
      h.dead = (Number(h.dead) || 0) + (Number(snap.dead) || 0);
      if (!h.hp) {
        const mod=require('./policy-effects').battleEffect(g.char,2019,h,g.army,{win:!attackerWon,wid:g.army.resideWid});
        h.hurtEndTime=Math.floor(Date.now()/1000)+Math.max(1,Math.ceil(HURT_SECONDS+mod.flat));
      }
      changed.push(h);
    }
    const waveOutcome=result.waves[i]?.result;
    const defenseOutcome=waveOutcome ? (waveOutcome==='win'?'lose':waveOutcome==='lose'?'win':'draw') : (attackerWon?'lose':'draw');
    if (changed.length) applyWoundedRecovery(g.char, g.army, changed, {
      wid: Number(g.army.resideWid)||0, defending: true, result: defenseOutcome, firstBattle: false,
    });
    if (waveOutcome) {
      g.army.moraleBonus=moraleRules.afterBattle(g.army.moraleBonus,defenseOutcome,
        g.heroes.reduce((n,h)=>n+(Number(h.hp)||0),0), Number(result.soldiersBefore)||0);
    }
    let retreat = null;
    if (attackerWon || !g.heroes.some(h => Number((g.char.heroes || []).find(x => Number(x.id) === Number(h.id))?.hp) > 0)) {
      retreat = callBackArmy(g.char.userid, g.char.serverId, g.army.armyId, { defeat: true });
    }
    const wave=result.waves[i];
    for (const gain of battleExpGain(changed,wave?.aLoss,result.enemy?.level,{char:g.char,army:g.army,pve:false,win:!attackerWon,wid:g.army.resideWid})) {
      const h=changed.find(x=>Number(x.id)===Number(gain.id));
      if(h) grantHeroExp(h,gain.gain,g.char);
    }
    g.char.killCount=(Number(g.char.killCount)||0)+Math.max(0,Math.floor(Number(wave?.aLoss)||0));
    g.char.loseCount=(Number(g.char.loseCount)||0)+result.defenderSnapshot[i].reduce((n,h)=>n+Math.max(0,Number(h.dead)||0),0);
    g.char.killRefreshTime=Math.floor(Date.now()/1000);
    const waveLogs=(result.roundsLog||[]).filter(l=>Number(l.wave)===i+1);
    // 守军战斗用的是 combatHeroes（id 被改成负数避免和攻方撞号），
    // 伤害统计要按 pos 映射回真实武将 id，否则所有武将权重都是 0，只能平均分。
    const rawDamage=heroDamageMap(waveLogs,'B');
    const damageByHero={};
    (g.combatHeroes||[]).forEach((ch,j)=>{
      const orig=g.heroes[j];
      if(!orig)return;
      damageByHero[orig.id]=(damageByHero[orig.id]||0)+(Number(rawDamage[ch.id])||0)+(Number(rawDamage[orig.id])||0);
    });
    const merit=addPvpMerit(g.char,g.army,g.heroes,wave?.aLoss,damageByHero,wave?.defenderMerit || 0);
    try { require('./policy-effects').grantMoraleBuff(g.char, g.army, merit); } catch (_e) {}
    updates.push({ char: g.char, army: g.army, heroes: changed, retreat, merit });
  }
  if (updates.length) saveCharsSoon(1000, updates.map(x => x.char));
  return updates;
}

// 战斗时读取目标格的实际建筑和地形，供兵种特性判断。
function troopBattleContext(wid, serverId) {
  const info=landInfo(wid),land=getLand(wid);
  const building=!!(info.city || npcCityAt(wid) ||
    require('./city-siege').at(wid,serverId) || require('./fort').at(wid,serverId) ||
    (land && (!land.serverId || Number(land.serverId)===Number(serverId)) && (land.city || land.developed)));
  return {building,terrain:info.terrain};
}

// Build the same inputs for authoritative settlement and isolated computation.
function battleCalculationOptions(wid, serverId) {
  // Workers have separate module caches. Always send the current authoritative settings.
  return { maxRounds: 8, battleContext: troopBattleContext(wid, serverId), damageK: gameConfig.battleCfg().damageK };
}

function battleAttacker(char, army, wid) {
  const casualties = require('./battle-casualties');
  const slots = ['front', 'middle', 'base'];
  const heroes = slots
    .map((k) => {
      const h = (char.heroes || []).find((x) => Number(x.id) === Number(army[k]));
      return h ? Object.assign({}, h, { pos: k }) : null;
    })
    .filter(Boolean);
  for (const h of heroes) casualties.resetCasualties(h);

  // 城建筑加成（四大营 / 点将台 / 四大营满级特效）：按部队所属城池取
  const _gbA = require('./city-buildings');
  const _moreA = _gbA.battleBonus(char, _gbA.armyCityWid(char, army), { camp: _gbA.teamCamp(heroes), defending: false });
  const morale=require('./policy-effects').combatMorale(char,army,wid,army.shiqi ?? army.morale ?? moraleRules.RULES.initial,true);
  const A = battle.sideStats(heroes, army.formation || 0, morale, _moreA);
  return { heroes, A };
}

function battleDefender(enemy, options, i, wid) {
  return require('./battle-compute').battleDefender(enemy, options, i, wid);
}

/** 2014 政策：战斗后按比例把伤兵立刻转回兵力（同步角色本体）。返回 {heroId: recovered} */
function applyWoundedRecovery(char, army, heroes, context = {}) {
  const out = {};
  const pe = require('./policy-effects');
  for (const h of heroes || []) {
    const hp = Number(h.hp) || 0, w = Number(h.wounded) || 0;
    if (hp <= 0 || w <= 0) continue;
    const ratio = pe.woundedRecoveryRatio(char, h, army, context);
    if (!(ratio > 0)) continue;
    const cap = Math.max(0, heroHpMax(h, char) - hp);
    const add = Math.min(w, Math.floor(w * ratio), cap);
    if (add <= 0) continue;
    h.hp = hp + add;
    h.wounded = w - add;
    const orig = (char.heroes || []).find(x => Number(x.id) === Number(h.id));
    if (orig) { orig.hp = h.hp; orig.wounded = h.wounded; }
    out[Number(h.id)] = add;
  }
  return out;
}

function resolveBattle(char, army, wid, level, options = {}) {
  return landScope.run(char?.serverId, () => {
  const casualties = require('./battle-casualties');
  const { heroes, A } = battleAttacker(char, army, wid);
  const recoveredByHero = {};
  const enemy = options.enemy || defenderOf(wid, level);
  const defenderStates = [];
  const defenderSnapshot = [];

  // 战报要的是「开打前」的兵力/兵种。战斗过程中 h.hp 会被逐队扣掉，
  // 不先拍快照的话战报里会显示成「出战 0 兵」（之前战报显示我方 0 就是这个）。
  const heroSnapshot = heroes.map((h) => ({
    id: Number(h.id),
    heroId: Number(h.heroId) || 0,
    level: Number(h.level) || 1,
    hp: Number(h.hp) || 0,
    hpMax: heroHpMax(h, char),
    pos: h.pos,
    type: Number(h.heroType) || heroTypeOfId(h.heroId),
    dynamicIcon: isDynamicSkinBlockedId(h.dynamicIcon) ? 0 : (Number(h.dynamicIcon) || 0),
    ...reportHeroProgress(h),
    skills: JSON.parse(JSON.stringify(h.skills || heroInitialSkills(h.heroId))),
  }));
  const hpBefore = new Map(heroSnapshot.map((h) => [h.id, h.hp]));

  // 逐队打，每队都是一场完整战斗
  const waveResults = [];
  const waveReports = [];
  let totalALoss = 0;
  let totalBLoss = 0;
  // ★ 损失口径（2026-12-09 用户确认）：伤兵不计入损失，损失 = 彻底死亡（dead）。
  //   totalALoss 仍按兵力实际消耗累计（守军剩余 bRemain、兵力结算都要它），
  //   另计 totalADead 专供战报/面板/武勋的「损失」显示。
  let totalADead = 0;
  let totalBDead = 0;
  let pvpLoss = 0;
  let pvpMeritRaw = 0;
  let pvpMeritShown = 0;
  let lastResult = enemy.waves.length ? 'draw' : 'win';
  const allLogs = [];
  const preBattle = {a:[],b:[]};
  let preBattleInfo = null;

  for (let i = 0; i < enemy.waves.length; i++) {
    const B = battleDefender(enemy, options, i, wid);
    const defenderBase = JSON.parse(JSON.stringify(B));
    const beforeGuards=B.heroes.map(h=>({id:h.id,heroId:h.heroId,level:h.level,pos:h.pos,hp:h.troops,
      type:heroTypeOfId(h.heroId),...reportHeroProgress(h),gearInfo:h.gearInfo||[0,0,0],skills:reportHeroSkills(h)}));
    const waveHeroSnapshot = heroes.map(h => ({
      id: Number(h.id), heroId: Number(h.heroId), level: Number(h.level) || 1,
      hp: Number(h.hp) || 0, hpMax: heroHpMax(h, char), pos: h.pos,
      type: Number(h.heroType) || heroTypeOfId(h.heroId),
      ...reportHeroProgress(h),
      gearInfo: Array.isArray(h.gearInfo) ? h.gearInfo.slice() : [0,0,0],
      skills: JSON.parse(JSON.stringify(h.skills || heroInitialSkills(h.heroId))),
    }));
    const meritRules = require('./pvp-merit');
    const realPvp = !!options.pvp && (Array.isArray(options.pvpWaves) ? options.pvpWaves.includes(i) : true);
    // 开战前固定双方兵力、等级和已携带战法数量，避免战后兵力改变实力基准。
    const meritA = realPvp ? A.heroes.map(h => ({...h})) : [];
    const meritB = realPvp ? B.heroes.map(h => ({...h})) : [];
    const battleOpts = battleCalculationOptions(wid, char.serverId);
    const cw = options.computedWaves;
    const computed = Array.isArray(cw) ? cw[i] : cw && Array.isArray(cw.waves) ? cw.waves[i] : null;
    let r, useComputed = false;
    if (computed && computed.result) {
      const bcMod = require('./battle-compute');
      const curRev = options.siegeCityWid != null
        ? require('./npc-siege').revisionOf(Number(options.siegeCityWid), char.serverId) : -1;
      if (computed.expectedRev != null && Number(computed.expectedRev) === curRev &&
          Array.isArray(computed.sigA) && Array.isArray(computed.sigB) &&
          bcMod.sameWaveSig(computed.sigA, bcMod.waveSig(A)) &&
          bcMod.sameWaveSig(computed.sigB, bcMod.waveSig(B))) {
        useComputed = true;
      }
    }
    if (useComputed) {
      require('./battle-worker-pool').recordUse(true);
      r = computed.result;
      // The synchronous simulator mutates both sides. Preserve that contract.
      for (const [dst, src] of [[A, r.aStats], [B, r.bStats]]) {
        for (const k of Object.keys(dst)) if (!(k in src)) delete dst[k];
        Object.assign(dst, src);
      }
      r.aStats = A;
      r.bStats = B;
    } else {
      if (computed) require('./battle-worker-pool').recordUse(false);
      const profile = require('./battle-profile'), at = profile.start();
      try { r = battle.simulate(A, B, battleOpts); }
      finally { profile.end('main_battle_compute', at); }
    }
    if(require('./hero-achievements').recordBattle(char,heroes,r))saveCharsSoon(1000, char);
    let waveMerit = 0, defenderMerit = 0;
    if (realPvp) {
      pvpLoss += Math.max(0, Number(r.bLoss) || 0);
      pvpMeritRaw += meritRules.rawMerit(r.bLoss, meritA, meritB);
      const shown = meritRules.wholeMerit(pvpMeritRaw);
      waveMerit = shown - pvpMeritShown;
      pvpMeritShown = shown;
      defenderMerit = meritRules.wholeMerit(meritRules.rawMerit(r.aLoss, meritB, meritA));
    }
    if (!preBattleInfo) preBattleInfo = r.preBattleInfo;
    defenderSnapshot.push(beforeGuards.map(h=>{const after=r.bStats.heroes.find(x=>x.id===h.id);return {...h,after:after?after.troops:0,wounded:after?after.wounded:0,...Object.fromEntries(casualties.FIELDS.map(k=>[k,Number(after?.[k])||0]))};}));
    const waveReport = require('./battle-wave-reports').capture({
      r, heroSnapshot: waveHeroSnapshot, defenderSnapshot: defenderSnapshot[i],
      defenderBase, level: enemy.level, intermediate: i < enemy.waves.length - 1,
      expGains: battleExpGain(waveHeroSnapshot, r.bLoss, enemy.level,{char,army,pve:!(options.pvpWaves||[]).includes(i),win:r.win,wid,action:options.policyAction}),
    });
    waveReport.pvpMerit = waveMerit;
    waveReport.pvpMeritVersion = 1;
    waveReports.push(waveReport);
    lastResult = r.result;
    waveResults.push({
      wave: i + 1,
      soldiers: enemy.waves[i],
      win: r.win,
      result: r.result,
      aLoss: r.aLoss,
      bLoss: r.bLoss,
      defenderMerit,
      rounds: r.rounds,
    });
    allLogs.push(...r.roundsLog.map((x) => ({ ...x, wave: i + 1, unsupportedEffects:r.unsupportedEffects || [] })));
    for(const side of ['a','b'])preBattle[side].push(...(r.preBattle?.[side]||[]).filter(e=>e&&e.kind).map(e=>({...e,wave:i+1})));
    totalALoss += r.aLoss;
    totalBLoss += r.bLoss;
    totalADead += Number(r.deadA) || 0;
    totalBDead += Number(r.deadB) || 0;
    if (r.result !== 'win') {
      // Keep base attributes, not the already amplified battle attributes: the
      // next battle applies command/formation effects once again.
      defenderBase.troops = r.hpB;
      for (const h of defenderBase.heroes) {
        const st = r.bStats.heroes.find(x => Number(x.id) === Number(h.id));
        h.troops = Number(st && st.troops) || 0;
        h.wounded = Number(st && st.wounded) || 0;
      }
      defenderStates.push(defenderBase);
      for (let j = i + 1; j < enemy.waves.length; j++) {
        defenderStates.push(options.defenderStates && options.defenderStates[j]
          ? JSON.parse(JSON.stringify(options.defenderStates[j]))
          : defenderSide(enemy.waves[j], enemy.level, wid, j, enemy.lineups && enemy.lineups[j]));
      }
    }

    // 把这一队的战损（兵力/伤兵/阵亡）同步回副本 + 角色本体
    for (const h of heroes) {
      const st = r.aStats.heroes.find((x) => Number(x.id) === Number(h.id));
      const orig = (char.heroes || []).find((x) => Number(x.id) === Number(h.id));
      if (!st) { h.hp = 0; if (orig) orig.hp = 0; continue; }
      h.hp = st.troops;
      h.wounded = st.wounded || 0;
      casualties.accumulateCasualties(h, st);
      if (orig) {
        orig.hp = h.hp;
        orig.wounded = h.wounded;
        orig.dead = (Number(orig.dead) || 0) + (Number(st.dead) || 0);
      }
    }

    if (army && heroes.length) {
      const recovered = applyWoundedRecovery(char, army, heroes, {
        wid: Number(wid), defending: false, result: r.result,
        firstBattle: i === 0 && Number(army.policySortieFirst) === 1,
      });
      for (const [id, n] of Object.entries(recovered)) recoveredByHero[id] = (recoveredByHero[id] || 0) + n;
      if (i === 0) army.policySortieFirst = 0;
    }

    // 下一队的初始状态
    A.troops = heroes.reduce((a, h) => a + (Number(h.hp) || 0), 0);
    A.heroes = A.heroes.map((h) => {
      const cur = heroes.find((x) => Number(x.id) === Number(h.id));
      return { ...h, troops: cur ? Number(cur.hp) || 0 : 0,
               wounded: cur ? Number(cur.wounded) || 0 : 0,
               dead: 0 };
    });

    if (r.result !== 'win') break;
  }

  const win = lastResult === 'win';

  // 战斗结束保留逐回合结算的伤兵。只有实际抵达城池或要塞时才转回兵力。
  // 出征部队的 resideWid 在战斗结算时可能仍指向出发地，不能据此判定已回城。
  const allDead = heroes.length > 0 && heroes.every(h => (Number(h.hp) || 0) <= 0);
  const homeWid = Number(army.resideWid) || Number(char.cityWid);
  const isCity = homeWid === Number(char.cityWid);
  const isFort = (char.forts || []).some(f => !require('./fort').camp(f) && !Number(f.endTime) && Number(f.wid || f.city_wid || f.cityWid) === homeWid);
  const atHome = isCity || isFort;
  const recoverLog = heroes.filter(h => Number(h.wounded) > 0 || Number(recoveredByHero[Number(h.id)]) > 0).map(h => ({
    id: h.id, recovered: Number(recoveredByHero[Number(h.id)]) || 0, lost: 0, left: Number(h.wounded) || 0,
  }));

  // 重伤：兵力归零的武将进入冷却（HURT_SECONDS，当前 10 秒）
  const woundedHeroes = [];
  for (const h of heroes) {
    if ((Number(h.hp) || 0) > 0) continue;
    const orig = (char.heroes || []).find((x) => Number(x.id) === Number(h.id));
    if (!orig) continue;
    const now = Math.floor(Date.now() / 1000);
    const mod=require('./policy-effects').battleEffect(char,2019,orig,army,{win,wid});
    orig.hurtEndTime = now + Math.max(1,Math.ceil(HURT_SECONDS+mod.flat));
    woundedHeroes.push(h.id);
  }

  // 战斗经验：按实际杀敌数分别给每名上阵武将，战败也按杀敌给。
  // heroes 是 char.heroes 的副本，升级后必须同步回存档本体，否则下次登录经验丢失。
  const pvpCount=(options.pvpWaves||[]).length;
  const expGains = battleExpGain(heroes, totalBLoss, level,{char,army,pve:pvpCount?undefined:true,win,wid,action:options.policyAction});
  for (const g of expGains) {
    const h = heroes.find((x) => Number(x.id) === Number(g.id));
    const orig = (char.heroes || []).find((x) => Number(x.id) === Number(g.id));
    const r = grantHeroExp(h, g.gain, char);
    g.levelFrom = r.from;
    g.levelTo = r.to;
    g.levels = r.levels;
    g.expAfter = r.exp;
    if (orig && orig !== h) {
      orig.level = h.level;
      orig.exp = h.exp;
      orig.hpMax = h.hpMax;
    }
  }

  // 武勋统计（排行榜 700 的数据源）：杀敌 = 打掉的守军兵力，损失 = 自己掉的兵力。
  // 原服武勋榜（rank_type 51）按 kill_count 排，lose_count 只作参考列。
  char.killCount = (Number(char.killCount) || 0) + Math.max(0, Math.floor(totalBLoss || 0));
  // 当前服的野地守军作为中立贼兵来源。玩家部队、太师领地和城池守军不计入。
  if (totalBLoss > 0 && !options.pvp && !enemy.isCity && !getLand(wid)?.owner &&
      !playerCityAt(wid, char.serverId) && options.policyAction !== 'sweep') {
    require('./tianxia-progress').record(char.serverId, 'thief', totalBLoss);
  }
  // 武勋「损失」也按彻底死亡口径（伤兵不计入）
  char.loseCount = (Number(char.loseCount) || 0) + Math.max(0, Math.floor(totalADead || 0));
  char.killRefreshTime = Math.floor(Date.now() / 1000);
  let pvpMerit = 0;
  if (options.pvp) {
    const pvpLogs = Array.isArray(options.pvpWaves)
      ? allLogs.filter(log => options.pvpWaves.includes(Number(log.wave) - 1)) : allLogs;
    pvpMerit = addPvpMerit(char, army, heroes, pvpLoss, heroDamageMap(pvpLogs, 'A'), pvpMeritShown);
    try { require('./policy-effects').grantMoraleBuff(char, army, pvpMerit); } catch (_e) {}
  }

  saveCharsSoon(1000, char);

  const perHero = heroes.map((h) => ({
    id: h.id,
    heroId: h.heroId,
    before: hpBefore.get(Number(h.id)) || 0,
    after: Number(h.hp) || 0,
    cut: 0,
    wounded: Number(h.wounded) || 0,       // 战后剩余伤兵（带回/保留的）
    ...Object.fromEntries(casualties.FIELDS.map(k=>[k,Number(h[k])||0])),
  }));

  try { updateTaskProgress(char.userid, char.serverId, 'battle', 1, {char, defer:true}); } catch (e) { /* 任务配置为空时忽略 */ }

  return {
    win,
    result: lastResult,
    aRemain: A.troops,
    bRemain: Math.max(0, enemy.soldiers - totalBLoss),
    myPower: Math.round(A.troops),
    enemyPower: enemy.soldiers,
    // 战报/面板「损失」= 彻底死亡（dead），伤兵不计入（2026-12-09 用户口径）
    myLoss: totalADead,
    deadLoss: totalADead,
    soldierLoss: totalALoss,   // 保留总兵力消耗，供兵力结算/经验等内部逻辑使用
    enemyLoss: totalBLoss,
    enemyDead: totalBDead,
    perHero,
    heroSnapshot,
    defenderStates,
    defenderSnapshot,
    remainingEnemy: { ...enemy,
      lineups: (enemy.lineups || []).slice(waveResults.length - (lastResult === 'win' ? 0 : 1)),
      armyIds: (enemy.armyIds || []).slice(waveResults.length - (lastResult === 'win' ? 0 : 1)),
      heroes: (enemy.heroes || []).slice(waveResults.length - (lastResult === 'win' ? 0 : 1)),
      soldiers: defenderStates.reduce((sum, side) => sum + Number(side.troops || 0), 0),
      waves: defenderStates.map(side => Number(side.troops) || 0) },
    enemy,
    pvpMerit, pvpMeritVersion: 1,
    waves: waveResults,
    waveReports,
    roundsLog: allLogs,
    preBattle,
    preBattleInfo,
    soldiersBefore: heroSnapshot.reduce((sum, h) => sum + h.hp, 0),
    soldiersAfter: A.troops,
    atHome,
    allDead,
    woundedHeroes,
    expGains,
    supplyInfo: supplyInfo(char, wid),
    recover: recoverLog,
    wounded: heroes.reduce((a, h) => a + (Number(h.wounded) || 0), 0),
    dead: heroes.reduce((a, h) => a + (Number(h.dead) || 0), 0),
    // 伤兵单列展示，不计入战报「损失」（损失 = deadLoss = 彻底死亡）
    lossWounded: heroes.reduce((a, h) => a + (Number(h.lostWounded) || 0), 0),
    detail: {
      my: { atk: Math.round(A.atk), def: Math.round(A.def), formation: A.formation, morale: A.morale, heroes: A.heroes,
            dmgAmp: A.dmgAmp || 1, dmgRed: A.dmgRed || 1, preApplied: A.preApplied || [] },
      enemy: { waves: enemy.waves, level: enemy.level },
    },
  };

  });
}

/* ---------------- 平局续战（5 分钟后继续） ---------------- */
const PENDING_FILE = path.join(DATA_DIR, 'pending_battles.json');
let pendingCache = null;
const RESUME_DELAY = 300;   // 秒

function pending() {
  if (pendingCache) return pendingCache;
  try {
    pendingCache = JSON.parse(fs.readFileSync(PENDING_FILE, 'utf8'));
  } catch (e) {
    pendingCache = [];
  }
  return pendingCache;
}

function savePending() {
  try {
    fs.writeFileSync(PENDING_FILE, JSON.stringify(pendingCache, null, 2));
  } catch (e) { /* 忽略 */ }
}

/** 平局：登记一场待续战 */
function addPendingBattle(info) {
  const list = pending();
  const item = {
    id: `${info.userid}_${info.wid}_${Date.now()}`,
    userid: Number(info.userid),
    serverId: Number(info.serverId),
    wid: Number(info.wid),
    level: Number(info.level) || 1,
    armyId: Number(info.armyId) || 0,
    aRemain: Number(info.aRemain) || 0,
    bRemain: Number(info.bRemain) || 0,
    round: (Number(info.round) || 1),
    resumeAt: Math.floor(Date.now() / 1000) + RESUME_DELAY,
  };
  list.push(item);
  savePending();
  return item;
}

function listPending() { return pending().slice(); }

function removePending(id) {
  const list = pending();
  const i = list.findIndex((x) => x.id === id);
  if (i >= 0) { list.splice(i, 1); savePending(); }
}

/** 到点续战：返回处理结果（供推送用） */
function resumeDueBattles(nowTs) {
  const now = nowTs || Math.floor(Date.now() / 1000);
  const due = pending().filter((x) => x.resumeAt <= now);
  const done = [];
  for (const p of due) {
    removePending(p.id);
    const char = getCharacter(p.userid, p.serverId);
    if (!char) continue;

    // 用剩余兵力重建双方
    const army = (char.armies || []).find((a) => Number(a.armyId) === Number(p.armyId)) || ensureArmy(char);
    const slots = ['front', 'middle', 'base'];
    const heroes = slots
      .map((k) => (char.heroes || []).find((h) => Number(h.id) === Number(army[k])))
      .filter(Boolean);
    const total = heroes.reduce((a, h) => a + (Number(h.hp) || 0), 0) || 1;
    const scale = p.aRemain / total;
    for (const h of heroes) h.hp = Math.max(0, Math.round((Number(h.hp) || 0) * scale));

    const _gbB = require('./city-buildings');
    const _moreB = _gbB.battleBonus(char, _gbB.armyCityWid(char, army), { camp: _gbB.teamCamp(heroes), defending: false });
    const morale=require('./policy-effects').combatMorale(char,army,p.wid,army.shiqi ?? army.morale ?? moraleRules.RULES.initial,true);
    const A = battle.sideStats(heroes, army.formation || 0, morale, _moreB);
    const B = defenderSide(p.bRemain, p.level, p.wid);
    const r = battle.simulate(A, B, { maxRounds: 8, battleContext:troopBattleContext(p.wid,p.serverId) });
    if(require('./hero-achievements').recordBattle(char,heroes,r))saveCharsSoon(1000, char);

    // 战斗经验：续战与首轮同口径（按杀敌独立发给每名武将，战败也给）。
    // heroes 直接引用存档本体，grantHeroExp 改完即落存档。
    const expGains = battleExpGain(heroes, r.bLoss, p.level,{char,army,pve:true,win:r.win,wid:p.wid});
    for (const g of expGains) {
      const h = heroes.find((x) => Number(x.id) === Number(g.id));
      const rr = grantHeroExp(h, g.gain, char);
      g.levelFrom = rr.from; g.levelTo = rr.to; g.levels = rr.levels; g.expAfter = rr.exp;
    }

    for (const h of heroes) {
      const after=r.aStats.heroes.find(x=>Number(x.id)===Number(h.id));
      h.hp=Number(after?.troops)||0;
      h.wounded=Number(after?.wounded)||0;
    }
    saveChars(char);

    const left = heroes.reduce((a, h) => a + (Number(h.hp) || 0), 0);
    const enemyLeft = Math.max(0, p.bRemain - r.bLoss);

    if (r.win) {
      conquerLand(p.wid, p.userid, p.level, p.serverId);
    } else if (r.result==='draw' && left > 0 && enemyLeft > 0) {
      // 还是平局，再等 5 分钟
      addPendingBattle({ ...p, aRemain: left, bRemain: enemyLeft, round: (p.round || 1) + 1 });
    }

    done.push({
      userid: p.userid, serverId: p.serverId, wid: p.wid, level: p.level,
      result: r.result==='invalid'?'lose':r.result,
      round: p.round, aRemain: left, bRemain: enemyLeft, rounds: r.rounds,
      bLoss: r.bLoss, expGains, heroIds: heroes.map((h) => Number(h.id)),
    });
  }
  return done;
}

/* ---------------- 战报存档（MySQL 权威源，单条写入/分页列表/正文按需读取） ---------------- */
const battleStore = require('./battle-store');
// 2026-12-21：同一次接触多个波次必须整组保留，避免客户端折叠组缺角。
const BATTLE_RETENTION_PER_USER = 300;
const BATTLE_RETENTION_TOTAL = 5000;
const BATTLE_MIN_GROUPS_PER_USER = 40;
let battleDisplayJoins = null;
let battleCount = 0, battleUserCounts = new Map();
function battleOwnerKey(b) {
  return (Number(b.userid) || 0) + ':' + (Number(b.serverId || b.pvp?.serverId) || 0);
}
// 内部摘要视图：id -> meta（不含 rounds/detail/waves 等大正文）。
function battles() {
  return battleStore.allMetas();
}
function rebuildBattleCounts() {
  battleCount = 0; battleUserCounts = new Map();
  for (const b of battleStore.allMetas().values()) {
    if (!b || !b.id) continue;
    const key = battleOwnerKey(b);
    battleCount++; battleUserCounts.set(key, (battleUserCounts.get(key) || 0) + 1);
  }
}
function trackBattle(b) {
  const key = battleOwnerKey(b), count = (battleUserCounts.get(key) || 0) + 1;
  battleCount++; battleUserCounts.set(key, count);
  if (count > BATTLE_RETENTION_PER_USER || battleCount > BATTLE_RETENTION_TOTAL) {
    pruneBattleCache(); rebuildBattleCounts();
  }
}
function battleDisplayJoinIds(records) {
  const groups = new Map(), result = new Map();
  for (const b of records) {
    if (!b || !Number(b.id)) continue;
    const key = [Number(b.userid) || 0, Number(b.serverId || b.pvp?.serverId) || 0,
      Number(b.joinId) || Number(b.id), !!b.defenderView].join(':');
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(b);
  }
  for (const group of groups.values()) {
    const requested = Number(group[0].joinId) || Number(group[0].id);
    const root = group.some(b => Number(b.id) === requested)
      ? requested : Math.min(...group.map(b => Number(b.id)));
    for (const b of group) result.set(Number(b.id), root);
  }
  return result;
}
function battleDisplayJoinId(b) {
  if (!b) return 0;
  const requested = Number(b.joinId) || Number(b.id) || 0;
  const root = battleStore.getMeta(requested);
  if (root && battleOwnerKey(root) === battleOwnerKey(b) &&
      !!root.defenderView === !!b.defenderView && (Number(root.joinId) || Number(root.id)) === requested)
    return requested;
  if (!battleDisplayJoins) battleDisplayJoins = battleDisplayJoinIds(Array.from(battleStore.allMetas().values()));
  return battleDisplayJoins.get(Number(b.id)) || requested;
}
function pruneBattleCache() {
  const metas = battleStore.allMetas();
  if (!metas.size) return 0;
  const groups = new Map();
  for (const x of metas.values()) {
    if (!x || !x.id) continue;
    const k = `${Number(x.userid) || 0}:${Number(x.serverId || x.pvp?.serverId) || 0}`;
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k).push(x);
  }
  const delIds = [], delSet = new Set();
  const markDel = (x) => { const id = Number(x.id); if (!delSet.has(id)) { delSet.add(id); delIds.push(id); } };
  for (const list of groups.values()) {
    const byJoin = new Map();
    for (const x of list) {
      const gk = String(Number(x.joinId) || Number(x.id));
      if (!byJoin.has(gk)) byJoin.set(gk, []);
      byJoin.get(gk).push(x);
    }
    const packs = [...byJoin.values()].map(items => ({
      items,
      time: items.reduce((m, x) => Math.max(m, Number(x.time) || 0), 0),
      id: items.reduce((m, x) => Math.max(m, Number(x.id) || 0), 0),
    })).sort((a, b) => b.time - a.time || b.id - a.id);
    let kept = 0, packsKept = 0;
    for (const p of packs) {
      const overflow = kept >= BATTLE_RETENTION_PER_USER && packsKept >= BATTLE_MIN_GROUPS_PER_USER;
      if (overflow) { for (const x of p.items) markDel(x); continue; }
      kept += p.items.length; packsKept++;
    }
  }
  const remaining = Array.from(metas.values()).filter(x => x && x.id && !delSet.has(Number(x.id)));
  if (remaining.length > BATTLE_RETENTION_TOTAL) {
    remaining.sort((a, b) => Number(b.time) - Number(a.time) || Number(b.id) - Number(a.id));
    for (const x of remaining.slice(BATTLE_RETENTION_TOTAL)) markDel(x);
  }
  if (delIds.length) {
    battleStore.deleteIds(delIds);
    battleDisplayJoins = null;
  }
  return delIds.length;
}
/** 就地补写一条已落库的战报（拆迁结算晚于分波入库，需要回填地块结果） */
function patchBattle(id, fields) {
  const x = battleStore.getBody(id);
  if (!x) return false;
  Object.assign(x, fields);
  battleStore.put(x);
  return true;
}
/** 存一场战斗，返回 battleId */
function storeBattle(userid, wid, result, extra = {}) {
  const metas = battleStore.allMetas();
  const sec = Math.floor(Date.now() / 1000);
  let id = Math.max(sec, battleStore.getLastId() + 1);
  while (metas.has(id)) id++;
  battleStore.setLastId(id);
  const b = {
    id,
    userid: Number(userid),
    serverId: Number(extra.serverId) || Number(extra.pvp?.serverId) || 0,
    ...(_currentSettleKey ? { marchKey: _currentSettleKey } : {}),
    wid: Number(wid),
    armyId: Number((extra && extra.armyId) || result.armyId) || 0,
    time: sec,
    joinId: Number(extra.joinId) || id,
    intermediate: !!result.intermediate,
    ...(typeof extra?.sweep === 'boolean' ? { sweep: extra.sweep } : {}),
    ...(extra && extra.develop ? { develop: true } : {}),
    win: !!result.win,
    outcome: result.result || (result.win ? 'win' : 'lose'),
    myPower: result.soldiersBefore || result.myPower,
    enemyPower: result.enemyPower,
    myLoss: result.myLoss,
    enemyLoss: result.enemyDead ?? result.enemyLoss,
    mySoldierLoss: result.soldierLoss,
    enemySoldierLoss: result.enemyLoss,
    heroes: result.perHero,
    heroSnapshot: result.heroSnapshot,
    defenderSnapshot: result.defenderSnapshot,
    ...(extra.defenderView ? { attackerSnapshot: result.heroSnapshot } : {}),
    defenderStates: result.defenderStates,
    remainingEnemy: result.remainingEnemy,
    expGains: result.expGains,
    npcSiege: result.npcSiege,
    landNotCaptured: !!result.landNotCaptured, landCaptured: !!result.landCaptured, siegeValue: Number(result.siegeValue) || 0,
    pvp: extra.pvp || null, pvpCombat: extra.pvpCombat === true, defenderView: !!extra.defenderView, playerSiege:result.playerSiege, fortSiege:result.fortSiege, landSiege:result.landSiege||null, pvpMerit:Number(result.pvpMerit)||0, pvpMeritVersion:Number(result.pvpMeritVersion)||0,
    read: 0, red_dot_read: 0,
    level: (result.enemy && result.enemy.level) || 1,
    enemy: result.enemy ? {
      level: result.enemy.level,
      soldiers: result.enemy.soldiers,
      waves: result.enemy.waves,
      heroes: result.enemy.heroes,
      lineups: result.enemy.lineups,
      armyIds: result.enemy.armyIds,
    } : null,
    waves: result.waves,
    rounds: result.roundsLog,
    preBattle: result.preBattle,
    preBattleInfo: result.preBattleInfo,
    wounded: result.wounded,
    dead: result.dead,
    lossWounded: result.lossWounded,
    supply: result.supply,
    recover: result.recover,
    detail: result.detail,
  };
  battleDisplayJoins = null;
  // 单条写入 MySQL + WAL（不再重写整份 battles.json）。
  battleStore.put(b);
  trackBattle(b);
  return id;
}
/** 土地每支守军单独生成战报，共用 join_id 供客户端折叠。 */
function saveBattle(userid, wid, result, extra = {}) {
  const waves = extra.splitWaves && Array.isArray(result.waveReports) ? result.waveReports : [];
  if (!waves.length) {
    const a=extra.pvpAttacker;
    const target=extra.pvpCityOwner || extra.pvpDefender;
    const pvp=a ? {attackerUid:a.uid,attackerName:a.name,serverId:a.serverId,
      defenderUid:target?.userid||0,defenderName:target?.name||'',city:!!extra.pvpCity,
      fort:!!extra.pvpFort,fortName:String(extra.pvpFort?.name||''),
      cityName:String(extra.pvpCityName||'')} : null;
    const id = storeBattle(userid, wid, result, {...extra,pvp,
      pvpCombat: (extra.pvpGuards || []).some(g => g && !g.npcGuard)});
    result.battleIds = [id];
    result.battleJoinId = Number(extra.joinId) || id;
    return id;
  }
  const ids = [];
  let joinId = Number(extra.joinId) || 0;
  for (const wave of waves) {
    const guard=extra.pvpGuards?.[ids.length], a=extra.pvpAttacker;
    const realGuard = !!(guard && !guard.npcGuard);
    const target=guard?.char || extra.pvpDefender || extra.pvpCityOwner;
    const pvp=a && (realGuard || extra.pvpCity || extra.pvpFort) ? {attackerUid:a.uid,attackerName:a.name,serverId:a.serverId,
      defenderUid:target?.userid||0,defenderName:target?.name||'',city:!!extra.pvpCity,
      fort:!!extra.pvpFort,fortName:String(extra.pvpFort?.name||''),
      cityName:String(extra.pvpCityName||'')} : null;
    if (!realGuard) wave.pvpMerit = 0;
    const id = storeBattle(userid, wid, wave, { ...extra, pvp, pvpCombat: realGuard, joinId, deferSave: true });
    if (!joinId) joinId = id;
    ids.push(id);
  }
  result.battleIds = ids;
  result.battleJoinId = joinId;
  return ids[ids.length - 1];
}
function markBattlesRead(userid, serverId) {
  return battleStore.markAllRead(userid, serverId);
}
/** 某角色的战报摘要列表（新到旧，MySQL 索引分页查询；正文用 getBattle 按需读取） */
function recentMapBattles(serverId, now = Math.floor(Date.now() / 1000)) {
  return Array.from(battleStore.allMetas().values())
    .filter(b => !b.defenderView && !b.npcSiege && !b.pvp?.city && !b.pvp?.fort &&
      Number(b.serverId || b.pvp?.serverId) === Number(serverId) &&
      Number(b.time) >= now - 86400 && Number(b.time) <= now)
    .map(b => ({ id: b.id, joinId: b.joinId, userid: b.userid, serverId,
      wid: b.wid, time: b.time, myPower: b.myPower, enemyPower: b.enemyPower,
      pvpCombat: !!b.pvpCombat, intermediate: b.intermediate, sweep: b.sweep, develop: b.develop }));
}
/** 3807 公共战役列表用的原始战报摘要；包含守方视角与城池/要塞战斗。 */
function mapBattleFeed(serverId, now = Math.floor(Date.now() / 1000), windowSec = 86400) {
  return Array.from(battleStore.allMetas().values())
    .filter(b => !b.npcSiege &&
      Number(b.serverId || b.pvp?.serverId) === Number(serverId) &&
      Number(b.time) >= now - windowSec && Number(b.time) <= now + 60)
    .map(b => ({
      id: b.id, joinId: b.joinId, userid: b.userid, serverId, wid: b.wid, time: b.time,
      myPower: b.myPower, enemyPower: b.enemyPower,
      myLoss: b.myLoss, enemyLoss: b.enemyLoss,
      mySoldierLoss: b.mySoldierLoss, enemySoldierLoss: b.enemySoldierLoss,
      intermediate: !!b.intermediate, sweep: !!b.sweep, develop: !!b.develop,
      defenderView: !!b.defenderView, pvp: b.pvp || null,
      pvpMerit: b.pvpMerit || 0, siegeValue: b.siegeValue || 0,
    }));
}
function listBattles(userid, limit = 20, serverId, offset = 0) {
  return battleStore.list(userid, limit, serverId, offset);
}
function getBattle(id) {
  return battleStore.getBody(id);
}
function getBattleMeta(id) {
  return battleStore.getMeta(id);
}
function getBattles(ids) {
  return battleStore.getBodies(ids);
}
function flushBattles() {
  return battleStore.flush();
}


/* ---------------- 战报展示（111 字段） ----------------
 * 客户端 GET_ALL_BATTLE_REPORT_PROFILE(10) 的回包是
 *   [serverId, [ {111 个字段的字典}, ... ]]
 * 之前我们回 [条数, [{id,wid,win...}]]，结构完全不同，战报界面一开就取不到字段。
 * 字段清单来自原服实抓（logs/log_old_0.txt 12:01:18），缺一个 key 客户端就 KeyError。
 */
const REPORT_SKELETON_FILE = path.join(DATA_DIR, 'battle_report_skeleton.json');
let _reportSkeleton = null;
function reportSkeleton() {
  if (_reportSkeleton) return _reportSkeleton;
  _reportSkeleton = readJson(REPORT_SKELETON_FILE, {});
  return _reportSkeleton;
}

/** 地块/城池显示名：{ long: 土地Lv.6 / 濮阳, defend: 土地lv6 / 濮阳 Lv.9 } */
function landTitle(wid) {
  const w = Number(wid);
  const lv = landLevel(w);
  const city = npcCityAt(w);
  if(city){const parent=city.belong_city?npcCityAt(city.belong_city):null;const name=city.name||(parent?.name?parent.name+'城区':'城区');const level=Number(city.param)%100;return {long:name,defend:`${name} Lv.${level}`};}
  const info = landInfo(w);
  const terrain = info && info.terrain && info.terrain !== '平原' ? info.terrain : '土地';
  return { long: `${terrain}Lv.${lv}`, defend: `${terrain}lv${lv}` };
}

/** 战报里「heroid,level,初始,剩余,伤兵;」×3 + 补一行全 0
 *  第 5 位必须是真实伤兵，之前写的「初始-剩余」把死兵也算成伤兵了。 */
// 战报记录交战时的进阶与觉醒状态，避免后续进阶改变新战报。
function reportHeroProgress(h) {
  return {advanceNum:Number(h?.advanceNum)||0,awakeState:Number(h?.awakeState)||0,
    heroTypeAdvance:Number(h?.heroTypeAdvance)||0};
}
// 战报固定记录三项携带战法，兵种特性不占战法槽位。
// 旧战报优先从当时保存的参战阵容恢复，缺失时仅能恢复武将自带战法。
function reportHeroSkills(h, lineup = []) {
  if (!h || !Number(h.heroId)) return [];
  let skills = h.skills;
  if (!Array.isArray(skills) && Array.isArray(lineup)) {
    const match = lineup.find(x => x && Number(x.id) === Number(h.id) && Number(x.heroId) === Number(h.heroId))
      || lineup.find(x => x && x.pos && x.pos === h.pos && Number(x.heroId) === Number(h.heroId));
    skills = match?.skills;
  }
  if (!Array.isArray(skills)) skills = heroInitialSkills(h.heroId);
  const slots = Array.from({length:3}, () => ({id:0, level:0}));
  skills.forEach((skill, index) => {
    const slot = skill?.slot == null ? index : Number(skill.slot);
    const id = Number(skill?.id) || 0;
    if (Number.isInteger(slot) && slot >= 0 && slot < 3 && id > 0)
      slots[slot] = {id, level:Math.max(1, Math.min(10, Math.trunc(Number(skill.level) || 1)))};
  });
  return slots;
}

function reportSkillInfo(myRows, enemyRows, enemyLineup) {
  const rows = [...Array.from({length:3}, (_, i) => myRows[i] || null),
    ...Array.from({length:3}, (_, i) => enemyRows[2-i] || null)];
  return rows.map((h, index) => {
    const skills = reportHeroSkills(h, index >= 3 ? enemyLineup : []);
    const pairs = Array.from({length:3}, (_, i) => `${Number(skills[i]?.id)||0},${Number(skills[i]?.level)||0}`);
    return `${index+1},${pairs.join(',')};`;
  }).join('');
}

function heroInfoString(list, padFinal = true) {
  const rows = [];
  for (let i = 0; i < 3; i++) {
    const h = list[i];
    if (!h) { rows.push('0,0,0,0,0;'); continue; }
    const before = Number(h.hp) || Number(h.before) || 0;
    const after = h.after != null && Number.isFinite(Number(h.after)) ? Number(h.after) : before;
    rows.push(`${Number(h.heroId) || 0},${Number(h.level) || 1},${before},${after},${Math.floor(Number(h.wounded) || 0)};`);
  }
  if (padFinal) rows.push('0,0,0,0,0;');
  return rows.join('');
}

// Client ReportResult: PersonalOccupied=2, Draw=6, Defeated=0, Develop=12.
/** 目标在到达时已归本人所有（扫荡）；旧战报无标记时按领地占领时间推断。 */
function isSweepBattle(b) {
  if (!b || b.npcSiege) return false;
  if (b.landCaptured === true) return false;
  if (b.sweep === true) return true;
  if (b.sweep === false) return false;
  const land = getLand(Number(b.wid), Number(b.serverId) || undefined);
  return !!(land && Number(land.owner) === Number(b.userid) &&
    Number(land.time) > 0 && Number(land.time) < Number(b.time));
}
function battleResultCode(b) {
  // 防守战报的 result 与攻方结果同口径（0=攻方败=守方胜，1=攻方胜=守方败）；
  // 客户端在 Tb_battle_report_defend 中用 defender 图标/文案自动按守方视角显示。
  if (b.defenderView) return b.outcome === 'draw' ? 6 : (b.win ? 1 : 0);
  // 土地开发战报：成功用客户端 ReportResult.Develop(12)，平局 6，失败 0。
  if (b.develop) return b.outcome === 'draw' ? 6 : (b.win ? 12 : 0);
  if (b.pvp?.fort) return b.outcome==='draw' ? 6 : b.win ? (b.fortSiege?.destroyed ? 2 : 1) : 0;
  if (b.pvp?.city) return b.outcome==='draw' ? 6 : b.win ? (b.playerSiege?.district && b.playerSiege.captured ? 2 : 1) : 0;
  // 攻城战报：未占领不能显示“成功占领”。原服城池样本 result 只有 0/1/6，
  // 拆耐久/击败守军但未占领的一轮为 1(Victory)，平局为 6(Draw)，失败为 0。
  if (b.npcSiege) {
    if (b.npcSiege.captured) return Number(b.npcSiege.ownerUid) ? 2 : (Number(b.npcSiege.unionId) ? 3 : 2);
    if (b.win) return 1;
    return b.outcome === 'draw' ? 6 : 0;
  }
  // 领地耐久没拆完（拆迁值不足）只能是「胜利」，不能显示「成功占领」。
  if (b.win) {
    let notCaptured = b.landNotCaptured === true || (b.landSiege && b.landSiege.captured === false);
    // 旧战报（本次修复前落库）没有 landSiege/landCaptured 字段：按当前地块状态兜底判断，
    // 地块仍不归我、耐久不满 → 当时只是打赢守军，没占领。
    if (!notCaptured && b.landCaptured === undefined && !b.landSiege && !b.intermediate && !b.pvp?.city && !b.pvp?.fort) {
      const l = getLand(b.wid) || {};
      const dur = Number(l.durability), max = Number(l.durabilityMax || LAND_DURABILITY_MAX);
      if (Number(l.owner) !== Number(b.userid) && dur > 0 && dur < max) notCaptured = true;
    }
    return (b.intermediate || isSweepBattle(b) || notCaptured) ? 1 : 2;
  }
  return b.outcome === 'draw' ? 6 : 0;
}

/** 本轮攻城/拆迁对目标耐久造成的伤害（用于战报 extra_result 显示「耐久-XX」） */
function landDurabilityDamage(b) {
  if (!b) return 0;
  const fromSiege = (o) => (o && Number(o.damage) > 0 ? Math.floor(Number(o.damage)) : 0);
  const direct = fromSiege(b.landSiege) || fromSiege(b.npcSiege) || fromSiege(b.playerSiege) || fromSiege(b.fortSiege);
  if (direct) return direct;
  if (b.landCaptured === true || b.pvp?.city || b.pvp?.fort) return 0;
  // 「耐久-XX」只挂在真正结算拆迁的那一条（非中间波次、且打赢）上，避免组内每条都重复显示。
  if (b.intermediate || !b.win) return 0;
  // 旧战报没有拆迁快照：目标仍不归我、耐久不满，就按「上限-当前」作为累计拆迁量兜底。
  const land = getLand(b.wid) || {};
  const owner = Number(land.owner);
  if (!owner || owner === Number(b.userid)) return 0;
  const max = Number(land.durabilityMax) || LAND_DURABILITY_MAX;
  const cur = land.durability != null ? Number(land.durability) : max;
  return Math.max(0, max - cur);
}

/** 战报立绘（皮肤）字段。客户端 ReportProfileData / ReportProfileItem 解析
 *  attacker_surface / defender_surface 的每一项为 [heroId, dynamic_icon, active_feature_id]，
 *  列表和详情顶部武将卡都按这里的 dynamic_icon 取画像立绘。
 *  新战报快照自带 dynamicIcon；旧战报缺少该字段时按英雄 UID 从角色当前队伍兜底。
 *  客户端下标：攻方 pos1/2/3 取 attacker_surface[1/2/3]，第 0 组为占位；
 *  守方会先 reverse 再按 [1/2/3] 取，因此原串按 [前锋,中军,大营,占位] 下发。 */
function reportSurfaceStrings(myRows, enemyRows, char) {
  let dynByUid = null;
  const heroDyn = (h) => {
    if (!h) return 0;
    // 2026-12-21 动态皮肤关闭：动态 id 按默认立绘（0）下发；静态画像照常带出，否则战报立绘永远是原画
    let v = Number(h.dynamicIcon != null ? h.dynamicIcon : h.dynamic_icon) || 0;
    if (!v) {
      if (!dynByUid) {
        dynByUid = new Map();
        for (const x of (char && char.heroes ? char.heroes : [])) {
          const uid = Number(x.id);
          if (uid > 0) dynByUid.set(uid, Number(x.dynamicIcon != null ? x.dynamicIcon : x.dynamic_icon) || 0);
        }
      }
      v = dynByUid.get(Number(h.id)) || 0;
    }
    return isDynamicSkinBlockedId(v) ? 0 : v;
  };
  const slots = (rows) => [null, ...Array.from({ length: 3 }, (_, i) => rows[i] || null)];
  const triple = (h) => h ? `${Number(h.heroId) || 0},${heroDyn(h)},0` : '0,0,0';
  // 原服 attack_all_surface / defend_all_surface 是每个武将一段共 3 段（无 0,0 占位）
  const allSurface = (rows) => Array.from({ length: 3 }, (_, i) => rows[i] || null)
    .map(h => `${Number(h && h.heroId) || 0},${heroDyn(h)};`).join('');
  return {
    attackerSurface: slots(myRows).map(triple).join(';') + ';',
    defenderSurface: [triple(enemyRows[2]), triple(enemyRows[1]), triple(enemyRows[0]), '0,0,0'].join(';') + ';',
    attackAllSurface: allSurface(myRows),
    defendAllSurface: allSurface(enemyRows),
  };
}

/** 连胜播报使用同一次连续交战的实际对阵队数。客户端以 count >= 2 展示。 */
function streakWavePvp(b) {
  if (!b) return false;
  if (b.pvpCombat === true) return true;
  if (b.pvpCombat === false) return false;
  return require('./battle-report-pvp').isPvpReport(b);
}

function streakWaveView(m) {
  if (!m || !m.defenderView) return m;
  return { ...m, enemyLoss: m.myLoss, myLoss: m.enemyLoss, enemySoldierLoss: m.mySoldierLoss, mySoldierLoss: m.enemySoldierLoss };
}

// 平局休整后的第一封战报仍是上一队的续战，不重复计队。
function summarizeStreakMembers(members) {
  const ordered = members.slice().sort((a, b) =>
    (Number(a.time) || 0) - (Number(b.time) || 0) || Number(a.id) - Number(b.id));
  let count = 0, total = 0, previous = null;
  for (const m of ordered) {
    if (!previous || previous.outcome !== 'draw') count++;
    const view = streakWaveView(m);
    let merit = Math.max(0, Math.floor(Number(m.pvpMerit) || 0));
    if (!m.pvpMeritVersion && !(merit > 0) && streakWavePvp(m)) merit = wuxunForKills(view.enemySoldierLoss ?? view.enemyLoss);
    total += merit;
    previous = m;
  }
  return count >= 2 ? { count, xwc: total * 100 } : null;
}

function battleStreakBanner(b) {
  if (!b || !b.id) return null;
  const ownerId = Number(b.userid) || 0;
  const serverId = Number(b.serverId || b.pvp?.serverId) || 0;
  const join = Number(b.joinId) || Number(b.id);
  const isDef = !!b.defenderView;
  const members = [];
  for (const m of Object.values(battles())) {
    if (!m || !m.id) continue;
    if ((Number(m.userid) || 0) !== ownerId) continue;
    if ((Number(m.armyId) || 0) !== (Number(b.armyId) || 0)) continue;
    if (!!m.defenderView !== isDef) continue;
    if ((Number(m.serverId || m.pvp?.serverId) || 0) !== serverId) continue;
    if ((Number(m.joinId) || Number(m.id)) !== join) continue;
    members.push(m);
  }
  return summarizeStreakMembers(members);
}

/** 把一场存档战报展开成客户端要的字典 */
function battleReportOf(b, char) {
  return landScope.run(char?.serverId, () => {
  // 库内战报始终保存真实攻守（attack=攻击者、defend=防守者）；客户端在
  // Tb_battle_report_defend 中按 m_isAttack=false 自动把守方(玩家)放左、攻方放右，
  // 字典字段保持原始攻守即可，不能再交换，否则玩家会跑到右侧变成敌方视角。
  b = battleReportView(b);
  const out = Object.assign({}, reportSkeleton());
  const wid = Number(b.wid);
  const lv = Number(b.level) || landLevel(wid);
  const title = landTitle(wid);
  // 老战报（本次改动之前存的）没有 heroSnapshot，从 detail.my.heroes 回退，
  // 否则列表能开、点进去详情里一个武将都没有。
  const fallback = (((b.detail || {}).my || {}).heroes || []).map((h) => ({
    id: h.id,
    heroId: h.heroId,
    level: h.level,
    hp: Number(h.troops) || 0,
    type: Number(h.type) || 1,
  }));
  const snapshot = Array.isArray(b.heroSnapshot) && b.heroSnapshot.length ? b.heroSnapshot : fallback;
  const my = snapshot.some(h => h.pos)
    ? ['base', 'middle', 'front'].map(pos => snapshot.find(h => h.pos === pos) || null)
    : snapshot.slice(0, 3);
  // 战报武将行的「剩余兵力」和「伤兵」都取战后实测值（perHero），
  // 不能拿「初始-剩余」当伤兵 —— 那里面混着永久死兵。
  const statIdx = new Map((b.heroes || []).map((h) => [Number(h.id), h]));
  const myRows = my.map((h) => {
    if (!h) return null;
    const st = statIdx.get(Number(h.id));
    return {
      ...h,
      after: st ? Number(st.after) || 0 : Number(h.hp) || 0,
      wounded: st ? Number(st.wounded) || 0 : 0,
    };
  });

  const enemy = b.enemy || {};
  const ds = b.defenderSnapshot;
  const defenderRows = Array.isArray(ds) ? (Array.isArray(ds[0]) ? ds[0] : ds) : [];
  const eWaves = Array.isArray(enemy.waves) && enemy.waves.length ? enemy.waves : [Number(b.enemyPower) || 0];
  const eSoldiers = Number(enemy.soldiers) || eWaves.reduce((a, x) => a + (Number(x) || 0), 0);
  const eIds = Array.isArray(enemy.heroes) && enemy.heroes.length
    ? enemy.heroes[0]
    : b.pvp ? [] : [100750, 100053, 100759];
  const perWave = Math.max(1, Math.floor((Number(eWaves[0]) || eSoldiers) / 3));
  let enemyLossForProfile=Number(b.enemySoldierLoss ?? b.enemyLoss)||0;
  const eRows = defenderRows.length
    ? ['base','middle','front'].map(pos=>defenderRows.find(h=>h.pos===pos)||null)
    : enemy.lineups && enemy.lineups[0]
    ? ['base','middle','front'].map(pos=>{
      const h=enemy.lineups[0].heroes.find(x=>x.pos===pos);if(!h)return null;
      const loss=Math.min(h.hp,enemyLossForProfile);enemyLossForProfile-=loss;
      return {...h,type:h.heroType,after:h.hp-loss};
    })
    : b.pvp ? [] : [0,1,2].map(i=>({heroId:Number(eIds[i])||0,level:lv,hp:perWave,after:i===0?Math.max(0,perWave-(Number(b.enemySoldierLoss ?? b.enemyLoss)||0)):perWave}));

  // The client reads all four positions even when front/support slots are empty.
  const reportSlots = rows => [null, ...Array.from({ length: 3 }, (_, i) => rows[i] || null)];
  const typeString = rows => reportSlots(rows).map(h => h ? Number(h.type) || heroTypeOfId(h.heroId) : 0).join(',') + ',';
  // 原服每个位置六项，首项为进阶数，第二项为觉醒状态。
  const progressString = rows => rows.map(h => [
    Math.max(0,Math.trunc(Number(h?.advanceNum)||0)),Number(h?.awakeState)||0,
    Number(h?.seasonAwaken)||0,Number(h?.showMatchSigin)||0,Number(h?.policyAwaken)||0,Number(h?.seasonPolicyAwaken)||0
  ].join(',')+';').join('');
  const progressHeroes = b.defenderView ? [] : (char?.heroes || []);
  const myProgress = [null,...myRows.map(h => h && h.advanceNum == null
    ? {...progressHeroes.find(x=>Number(x.id)===Number(h.id)&&Number(x.heroId)===Number(h.heroId)),...h} : h)];
  const enemyLine = enemy.lineups?.[0]?.heroes || [];
  const enemyProgress = eRows.map(h => h && h.advanceNum == null
    ? {...enemyLine.find(x=>Number(x.id)===Number(h.id)&&Number(x.heroId)===Number(h.heroId)),...h} : h);
  // 空要塞/无守军城池的防守战报里 eRows=[]，enemyProgress 为空；客户端 _organizeArmyInfo
  // 固定按 4 个槽位取 defend_advance[1..3] / defend_hero_type_advance[1..3]，
  // 只有 1 段会抛 IndexError，把整张战报列表的 updateTableView 打断（折叠组点不开）。
  const enemyProgress4 = Array.from({ length: 3 }, (_, i) => enemyProgress[i] || null);
  const typeAdvance = rows => rows.map(h=>Number(h?.heroTypeAdvance)||0).join(',')+',';

  const { attackerSurface, defenderSurface, attackAllSurface, defendAllSurface } =
    reportSurfaceStrings(myRows, eRows, char);
  const baseMy = myRows[0] || { heroId: 0, level: 1 };
  const baseEnemy = eRows[0] || { heroId: 0 };

  Object.assign(out, {
    battle_id: Number(b.id),
    // 战报「耐久-XX」：本轮拆迁值。客户端列表/详情用它显示耐久降低量（原服默认 0）。
    extra_result: landDurabilityDamage(b),
    // 客户端 ReportProfileData.processReportProfile 会对可选字段做 hasattr(v,'turn')，
    // 其 AttrDict 缺键时抛 KeyError 而不是 AttributeError，导致整批战报缓存与回调中断，
    // 列表下滑后出现空白/丢行。官方缺省值为 None，这里显式下发 null。
    turn: null,
    time: Number(b.time),
    join_id: battleDisplayJoinId(b),
    wid,
    wid_name: ((b.pvp?.fort ? (b.pvp.fortName || '要塞')
      : (b.pvp?.city && b.pvp.cityName ? b.pvp.cityName : title.long)) || '') +
      // 用户需求：胜利但未占领时也要能看出拆了多少耐久
      (landDurabilityDamage(b) > 0 ? ` 耐久-${landDurabilityDamage(b)}` : ''),
    block_id: 0,
    result: battleResultCode(b),
    npc: require('./battle-report-pvp').isPvpReport(b) ? 0 : 1,
    is_ai: 0,
    city_type: b.pvp?.fort ? 4 : 2,
    res_type: 12,
    // 天气（展示级）：战报详情按目标地块所属郡县显示当时的天气，之前恒为 0 晴。
    weather: (() => { try { return require('./weather').weatherAtWid(Number(wid), Number(b.time) * 1000 || undefined); } catch (_e) { return 0; } })(),
    attack_name: b.pvp ? b.pvp.attackerName || '' : (char && char.name) || '',
    attack_role_id: String(b.pvp?.attackerUid || (char && char.userid) || b.userid || 0),
    armyid: Number(b.armyId) || 0,
    attack_hp: myRows.reduce((sum, h) => sum + (Number(h && h.after) || 0), 0),
    attack_base_heroid: Number(baseMy.heroId) || 0,
    attack_base_level: Number(baseMy.level) || 1,
    all_skill_info: reportSkillInfo(myRows, eRows, enemy.lineups?.[0]?.heroes),
    attack_all_hero_info: heroInfoString(myRows),
    attack_hero_type: typeString(myRows),
    attack_advance: progressString(myProgress),
    attack_hero_type_advance: typeAdvance(myProgress),
    attacker_surface: attackerSurface,
    attack_all_surface: attackAllSurface,
    defend_name: b.pvp?.defenderName || title.defend,
    defend_role_id: String(b.pvp?.defenderUid || 0),
    defend_hp: eRows.reduce((sum, h) => sum + (h ? Number(h.after ?? h.hp) || 0 : 0), 0),
    defend_base_heroid: Number(baseEnemy.heroId) || 0,
    defend_base_level: Number(baseEnemy.level) || lv,
    // 无守军时客户端会读取额外的空位兜底，避免列表渲染越界。
    defend_all_hero_info: heroInfoString(eRows, !eRows.some(h => Number(h?.heroId) > 0)),
    defend_hero_type: typeString(eRows),
    defend_advance: progressString([...enemyProgress4].reverse().concat(null)),
    defend_hero_type_advance: typeAdvance([...enemyProgress4].reverse().concat(null)),
    defender_surface: defenderSurface,
    defend_all_surface: defendAllSurface,
  });
  // ★ 折叠组（角标 N）点开时客户端不再发 6231，直接用这份字典渲染简版详情；
  //   原服这些格式化串字段缺省是 0 占位串，留空会让解析抛错→整页空白。
  const ZERO3 = '0,0,0,0,0;0,0,0,0,0;0,0,0,0,0;';
  const GEAR = '0,0,0;0,0,0;0,0,0;0,0,0;';
  function gearString(rows) {return Array.from({length:4},(_,i)=>{const g=rows[i]?.gearInfo;return (Array.isArray(g)&&g.length===3?g:[0,0,0]).map(x=>Number(x)||0).join(',')+';';}).join('');}
  const SKILL6 = '1,0,0,0,0,0,0;2,0,0,0,0,0,0;3,0,0,0,0,0,0;4,0,0,0,0,0,0;5,0,0,0,0,0,0;6,0,0,0,0,0,0;';
  const FORMAT_DEFAULTS = {
    aiid: '0,0,',
    all_exp: '0,0;0,0;0,0;0,0;0,0;0,0;',
    all_skill_info: SKILL6,
    attack_all_sub_hero_info: ZERO3,
    defend_all_sub_hero_info: ZERO3,
    attack_hero_special_achieve_title: '0;0;0;',
    defend_hero_special_achieve_title: '0;0;0;',
    attacker_gear_info: gearString([null,...myRows]),
    defender_gear_info: gearString([null,...eRows]).split(';').slice(0,4).reverse().join(';')+';',
    attack_idu: '0,0,0,0,0',
    world_npc_army: '0,0,0,0',
    nation_member_union_info: '0,0,0,0,0,0,0,0',
    mvp_svp_pos: '1,6',
    attack_fight_event_count: 1,
    defend_fight_event_count: 1,
  };
  for (const k of Object.keys(FORMAT_DEFAULTS)) {
    const v = out[k];
    if (v === undefined || v === null || v === '' || v === 0) out[k] = FORMAT_DEFAULTS[k];
  }
  // 连胜播报：折叠组（同 userid+serverId+joinId+defenderView）连续交战至少两队时下发队数与总武勋。
  const streak = battleStreakBanner(b);
  if (streak) {
    if (b.defenderView) {
      out.defend_fight_event_count = streak.count;
      out.defender_xwc = streak.xwc;
    } else {
      out.attack_fight_event_count = streak.count;
      out.attacker_xwc = streak.xwc;
    }
  }
  // 连胜播报外观（播报特效）：客户端 ReportProfileItemBase._setBannerHero 调
  // ReportProfileHelper.getBattleFacade(battleId, m_isAttack, profileData)：
  // Tb_battle_report_attack（m_isAttack=true）读 attack_fight_event_facade，
  // Tb_battle_report_defend（m_isAttack=false）读 defend_fight_event_facade，
  // 再交给 ReportBannerFacadeUtil.createReportBannerBackgroundNode(panel_fx_bottom, facadeId)。
  // 取值与 Tb_user_stuff_one.winning_streak_facade 一致（外观 itemId，如 101535/101636）；0 = 默认播报样式。
  const winningFacade = Number(char && require('./appearance-skin').winningValue(char)) || 0;
  if (streak && winningFacade > 0) {
    if (b.defenderView) out.defend_fight_event_facade = winningFacade;
    else out.attack_fight_event_facade = winningFacade;
  }
  return out;

  });
}

/**
 * 6231 详情串：按真实参战阵容、战后兵力和事件统计生成。
 * 原服串里包含回合日志（091~096 / hy / hu / 3b / 5x / 3d）、武将统计
 * （6tN / 4bN）、战法统计（0l / 0v / 8c / gg / 1s / 1n）、战果统计（i0），
 * 之前自拼的 15 段只有武将和 5p 队，详情里自然没有任何统计信息。
 */
function battleReportView(b) {
  // 修复旧版把领地所属玩家误当成参战队伍的战报展示。
  if (b && b.pvp && !b.pvp.city && !b.pvp.fort && !require('./battle-report-pvp').isPvpReport(b)) {
    b = {...b, pvp:null, pvpMerit:0};
  }
  if (!b || !b.defenderView) return b;
  // 早期防守战报缺少攻方快照或守方阵容时回退到攻方表，至少不丢自家阵容。
  const defense = (Array.isArray(b.defenderSnapshot)
    ? (Array.isArray(b.defenderSnapshot[0]) ? b.defenderSnapshot[0] : b.defenderSnapshot) : []);
  if (!Array.isArray(b.attackerSnapshot) || !defense.length) return {...b, defenderView:false};
  // 库内战报就是真实攻守视角（heroSnapshot=攻方、defenderSnapshot=守方）；
  // 客户端防守战报按 m_isAttack=false 自动把守方(玩家)放左、攻方放右，不能再交换。
  return b;
}

function battleReportString(b) {
  if (!b) return '';
  const view = battleReportView(b);
  const snapshot = Array.isArray(view.heroSnapshot) && view.heroSnapshot.length
    ? view.heroSnapshot : (((view.detail || {}).my || {}).heroes || []).map(h => ({
      id: h.id, heroId: h.heroId, level: h.level, hp: Number(h.troops) || 0,
    }));
  const stats = new Map((view.heroes || []).map(h => [Number(h.id), h]));
  // ★ 段序严格照原服战报串（data/battle_report_template.txt / cmd_samples 6231 原件）：
  //   3r0 → 头部 0e/3r/3s/69（攻 1-3，守 4-6 只有 0e/3r） → 3r7 → i6|ht|0f
  //   → 攻方 5p1/2/3 → 441<士气> → 0g → 守方 5p6/5/4 → 451<士气>
  //   → 02|5z|i1|i2 事件模块 → 0d/胜负/i0 → 68/6p/6t/4b（1..6） → 7s1|g71|g41
  //   段序不对客户端整页不渲染（点开没反应），所以这里不再按槽位穿插。
  const heads = [], five = new Map(), tail68 = new Map(), tail6p = new Map();
  const slotHero = new Map();
  const positions = ['base', 'middle', 'front'];
  const skillPairs = (skills) => Array.from({ length: 7 }, (_, i) => {
    const sk = (skills || [])[i];
    return `${Number(sk && sk.id) || 0},${Number(sk && sk.level) || 0}`;
  }).join(',');
  const put = (slot, h, st, isDefender) => {
    const heroId = Number(h && h.heroId) || 0;
    const before = Math.max(0, Math.trunc(Number(h && h.hp) || 0));
    if (!(heroId > 0) || before === 0) { pad(slot, isDefender); return false; }
    const level = Number(h.level) || 1;
    const hpMax = Number(h.hpMax) || before;
    const after = Math.max(0, Math.trunc(Number(st ? st.after : (h.after ?? h.hp)) || 0));
    const wounded = Math.max(0, Math.trunc(Number(st ? st.wounded : (h.wounded || 0)) || 0));
    heads.push(`0e${slot},${heroId}`, `3r${slot},${isDefender ? 0 : (Number(h.id) || 0)}`);
    if (!isDefender) heads.push(`3s${slot},${hpMax}`, `69${slot},${level}`);
    const skills = reportHeroSkills(h, isDefender ? view.enemy?.lineups?.[0]?.heroes : []);
    five.set(slot, `5p${slot},${level},${before},${skillPairs(skills)},`);
    tail68.set(slot, `68${slot},${after},${wounded}`);
    tail6p.set(slot, `6p${slot},${wounded}`);
    slotHero.set(slot, h);
    return true;
  };
  const pad = (slot, isDefender) => {
    heads.push(`0e${slot},0`, `3r${slot},0`);
    if (!isDefender) heads.push(`3s${slot},0`, `69${slot},1`);
    five.set(slot, `5p${slot},1,0,${skillPairs([])},`);
    tail68.set(slot, `68${slot},0,0`);
    tail6p.set(slot, `6p${slot},0`);
  };
  // 攻方：槽位 1/2/3 = 大营/中军/前锋
  positions.forEach((pos, i) => {
    const h = snapshot.find(x => x.pos === pos) || (!snapshot.some(x => x.pos) ? snapshot[i] : null);
    put(i + 1, h, h ? stats.get(Number(h.id)) : null, false);
  });
  // 守方：槽位 6/5/4 对应 大营/中军/前锋（头部按 4,5,6 升序写）
  const ds = view.defenderSnapshot;
  const guards = Array.isArray(ds) ? (Array.isArray(ds[0]) ? ds[0] : ds) : [];
  const defTeams = new Map();
  if (guards.length) {
    positions.forEach((pos, i) => {
      const h = guards.find(x => x.pos === pos);
      defTeams.set(6 - i, h || null);
    });
  } else {
    const ids = (view.enemy?.heroes || [])[0] || [];
    const soldiers = Number((view.enemy?.waves || [])[0]) || Number(view.enemy?.soldiers) || Number(view.enemyPower) || 0;
    const used = ids.slice(0, 3);
    let lost = Math.min(soldiers, Math.max(0, Number(view.enemySoldierLoss ?? view.enemyLoss) || 0));
    used.forEach((id, i) => {
      const before = Math.floor(soldiers / used.length) + (i < soldiers % used.length ? 1 : 0);
      const loss = Math.min(before, lost); lost -= loss;
      defTeams.set(6 - i, { heroId: id, id: 0, level: view.level || 1, hp: before, after: before - loss, wounded: 0, hpMax: before, skills: [] });
    });
  }
  for (const slot of [4, 5, 6]) put(slot, defTeams.get(slot) || null, null, true);

  const segments = ['3r0,0', ...heads, '3r7,0', 'i6', 'ht', '0f'];
  for (const slot of [1, 2, 3]) segments.push(five.get(slot));
  const morale = (side, tag) => {
    const m = view.preBattleInfo?.[side]?.morale;
    const val = m != null && Number.isFinite(Number(m)) ? Number(m) : moraleRules.RULES.initial;
    const delta = moraleRules.reportModifier(val);
    segments.push(`${tag}${val},${delta}`);
  };
  morale('a', '44');
  segments.push('0g');
  for (const slot of [6, 5, 4]) segments.push(five.get(slot));
  morale('b', '45');
  // 事件模块里自带的 441/451 士气行丢弃，避免出现两次（上面已按原服位置写过）。
  const reportMeta = { roundFrames: [] };
  const ev = require('./battle-report-events').segments(view, reportMeta).filter(x => !/^45\d+,/.test(x) && !/^44\d+,/.test(x));
  segments.push(...ev);
  const _perspWin = view.defenderView ? !b.win : !!b.win;
  const _draw = (b.outcome || view.outcome) === 'draw';
  const _marker = _draw ? '5q0' : (_perspWin ? '3j' : '5r');
  // i0 与原服格式一致：按回合分组的行动顺序快照。
  // 每回合的列表为 [槽位, 回合开始兵力, 速度, 是否首动] 四元组，按速度降序排列。
  const roundData = {};
  for (const rf of reportMeta.roundFrames) {
    const rows = (rf.frames || []).map(([slot, hp]) => {
      const h = slotHero.get(slot) || {};
      let speed = 0;
      try { speed = Number(battle.heroStats({ ...h, heroType: h.type || h.heroType }).spd) || 0; } catch (_e) {}
      return { slot, hp: Math.max(0, Math.trunc(Number(hp) || 0)), speed: Math.round(speed) };
    }).sort((a, b) => b.speed - a.speed || a.slot - b.slot);
    const flat = [];
    for (const row of rows) flat.push(row.slot, row.hp, row.speed, false);
    roundData[Number(rf.r) || 1] = flat;
  }
  segments.push('0d', _marker, '3v', 'i0' + JSON.stringify(roundData).replace(/"(\d+)":/g, '$1:'));
  // 尾部：每个槽位 68/6p（战后兵力/伤兵）+ 6t/4b（伤害统计），原服六个槽位齐全。
  const statRows = new Map();
  for (const seg of require('./battle-report-statistics').segments(view)) {
    const m = /^(6t|4b)(\d),/.exec(seg);
    if (m) statRows.set(`${m[2]}:${m[1]}`, seg);
  }
  for (let slot = 1; slot <= 6; slot++) {
    segments.push(tail68.get(slot) || `68${slot},0,0`, tail6p.get(slot) || `6p${slot},0`,
      statRows.get(`${slot}:6t`) || `6t${slot},0,0,0,0`, statRows.get(`${slot}:4b`) || `4b${slot},[[0,0]]`);
  }
  // 领地归属本身不产生武勋，只展示实际玩家交战结算。
  // 守方战报取歼敌数时按守方视角：玩家歼敌 = 攻方战损（mySoldierLoss/myLoss）。
  const meritBase = b.defenderView && require('./battle-report-pvp').isPvpReport(b)
    ? Object.assign({}, view, { pvpCombat: true,
        enemySoldierLoss: view.mySoldierLoss ?? view.myLoss,
        enemyLoss: view.myLoss }) : view;
  const meritShown = require('./battle-report-pvp').shownMerit(meritBase, wuxunForKills);
  segments.push('7s1,' + meritShown, 'g71', 'g41');
  return segments.join('#');
}

/* ---------------- 建筑产出 ---------------- */
/**
 * 建筑 id → 产出的资源。**依据客户端 tb_cfg_build.bin 常量池实解**（2026-12-04）：
 *   21 伐木场「额外获得木材产量」、22 采石场「额外获得石料产量」
 *   23 炼铁场「额外获得铁矿产量」、24 磨坊「额外获得粮草产量」
 * 旧表 {10:food, 13:wood, 20:stone, 21:iron} 四个全错：
 *   10=城主府（不产出）、13=民居（税收，不是挂机产出）、20=仓库（上限）、21=伐木场（是木材不是铁）。
 * 映射写在 data/build_res.json，后续拿到 82 技工所百分比加成/20 仓库上限的具体数值可直接扩。
 */
const BUILD_RES_FILE = path.join(DATA_DIR, 'build_res.json');
const BUILD_RES_FALLBACK = { 21: 'wood', 22: 'stone', 23: 'iron', 24: 'food' };
let _buildRes = null;
function buildResCfg() {
  if (_buildRes) return _buildRes;
  const raw = readJson(BUILD_RES_FILE, {});
  _buildRes = {
    producers: raw.producers && typeof raw.producers === 'object' ? raw.producers : BUILD_RES_FALLBACK,
    names: raw.names && typeof raw.names === 'object' ? raw.names : {},
    perLevel: Math.max(0, Number(raw.perLevel) || 500),
  };
  return _buildRes;
}
function resetBuildResCfg() { _buildRes = null; }

/** 建筑名（无配置时返回空串，避免编造名字） */
function buildName(buildId) {
  return buildResCfg().names[String(Number(buildId))] || '';
}

const RES_PER_LEVEL = 500;   // 每级每小时产量（data/build_res.json 的 perLevel 优先）
const BASE_RES = { wood: 1000, stone: 1000, iron: 1000, food: 1000 };

// This table is editable in the config center. Reuse parsed data until the
// file changes, including atomic replacements and removal.
const LAND_PRODUCTION_FILE = path.join(DATA_DIR, 'land_production.json');
let landProductionCache = null, landProductionStamp = '', landProductionCheckedAt = 0;
function landProductionCfg() {
  const now = Date.now();
  if (landProductionCache && now - landProductionCheckedAt < 1000) return landProductionCache;
  landProductionCheckedAt = now;
  try {
    const st = fs.statSync(LAND_PRODUCTION_FILE);
    const stamp = [st.dev, st.ino, st.size, st.mtimeMs, st.ctimeMs].join(':');
    if (landProductionCache && stamp === landProductionStamp) return landProductionCache;
    const parsed = JSON.parse(fs.readFileSync(LAND_PRODUCTION_FILE, 'utf8'));
    landProductionCache = parsed && typeof parsed === 'object' ? parsed : { outputs: {}, multiplier: 1 };
    landProductionStamp = stamp;
    return landProductionCache;
  } catch (_) {
    landProductionCache = null;
    landProductionStamp = '';
    return { outputs: {}, multiplier: 1 };
  }
}

/** 计算当前角色的每小时产量 */
function resRate(char) {
  return landScope.run(char?.serverId, () => {
  const cfg = buildResCfg();
  const per = cfg.perLevel || RES_PER_LEVEL;
  const rate = Object.assign({}, BASE_RES);
  const cityBase = {};
  for (const b of char.builds || []) {
    const key = cfg.producers[String(Number(b.buildId))];
    if (!key) continue;
    const level = Number(b.state) ? Number(b.previousLevel) || 0 : Number(b.level) || 0;
    rate[key] = (rate[key] || 0) + per * level;
    const wid = Number(b.cityWid) || Number(char.cityWid);
    if (!cityBase[wid]) cityBase[wid] = { wood: 0, stone: 0, iron: 0, food: 0 };
    cityBase[wid][key] += per * level;
  }
  const production = landProductionCfg();
  const policyEffects = require('./policy-effects');
  const landPolicies = policyEffects.entries(char, [1006]);
  for (const [wid, land] of Object.entries(lands())) {
    if (Number(land.owner) !== Number(char.userid)) continue;
    if (land.serverId && Number(land.serverId) !== Number(char.serverId)) continue;
    // 官方口径：建造要塞（含施工中），该地块失去产量；采垦场保留原土地产量。
    const f = require('./fort').get(char, wid);
    if (f && !require('./fort').camp(f)) continue;
    let output = production.outputs[String(landConfigId(wid, land.level))] || {};
    if (landPolicies.length) output = policyEffects.landProduction(char, Number(wid), land, output, landPolicies);
    output = require('./qunxiong-zhulu').landProduction(char, Number(wid), output);
    for (const k of ['wood', 'stone', 'iron', 'food']) rate[k] += (Number(output[k]) || 0) * (Number(production.multiplier) || 1);
  }
  // 采垦场完工后，对应资源地每小时增加 1200。
  const campKeys={1:'wood',2:'stone',3:'iron',4:'food'};
  for (const f of char.forts || []) {
    const k=campKeys[require('./fort').camp(f)], land=getLand(f.wid);
    if (k && !Number(f.endTime) && land && Number(land.owner)===Number(char.userid)
        && (!land.serverId || Number(land.serverId)===Number(char.serverId))) rate[k]+=policyEffects.campProduction(char,f.wid,1200);
  }
  const allianceBonus=require('./alliance-city-production').forUnion(module.exports,char.serverId,char.unionId);
  for(const k of ['wood','stone','iron','food'])rate[k]+=allianceBonus[k];
  // 技工所(82，分城专属)：本城资源产量 +10%/级（满 5 级 +50%），基数取该城建筑产出 cityBase[wid]
  const _gb=require('./city-buildings');
  for(const [wid,base] of Object.entries(cityBase)){
    const pct=_gb.techWorkshopPct(char,Number(wid));
    if(!pct)continue;
    for(const k of ['wood','stone','iron','food'])rate[k]+=(base[k]||0)*pct;
  }
  return require('./policy').production(char, rate, cityBase);

  });
}

/**
 * 按经过的时间结算资源（登录、领奖、征兵前调用）
 * 资源上限受 *Max 限制，不会无限涨
 */
function tickRes(char, { persist = true } = {}) {
  return landScope.run(char?.serverId, () => {
  const res = ensureRes(char);
  const now = Math.floor(Date.now() / 1000);
  const last = Number(char.resTime) || Number(char.createTime) || now;
  const dt = Math.max(0, now - last);
  const baseRate = resRate(char);
  const provisions = require('./internal-provisions');
  const rate = provisions.effectiveRate(char, baseRate, now);
  const bonuses = require('./policy').capBonuses(char);
  const oldBonuses = char.policyCapBonus || {};
  // 仓库(20)：四种资源上限加成（2025-11 新表，满 20 级 +800000；分城仓库也叠加）
  // 与政策上限同口径做增量：只把「本次仓库加成 - 上次仓库加成」加到已有上限上，不砍玩家已有上限。
  const whNow = require('./city-buildings').warehouseCapTotal(char);
  const whOld = Number(char.warehouseCapBonus) || 0;
  for (const k of ['wood', 'stone', 'iron', 'food']) {
    const capKey = k + 'Max';
    if (Number(res[capKey])) res[capKey] = Math.max(1, Number(res[capKey]) - (Number(oldBonuses[k]) || 0) + bonuses[k] - whOld + whNow);
  }
  char.policyCapBonus = bonuses;
  char.warehouseCapBonus = whNow;
  res.woodAdd = rate.wood;
  res.stoneAdd = rate.stone;
  res.ironAdd = rate.iron;
  res.foodAdd = rate.food;

  for (const k of ['wood', 'stone', 'iron', 'food']) {
    const cap = res[`${k}Max`] || Number.MAX_SAFE_INTEGER;
    char.resRemainder = char.resRemainder || {};
    const total = Math.max(0, baseRate[k] * dt - provisions.deduction(char, k, last, now, baseRate[k])) + (Number(char.resRemainder[k]) || 0);
    const gain = Math.floor(total / 3600);
    const before = Number(res[k]) || 0;
    const capN = Number(cap) || Number.MAX_SAFE_INTEGER;
    // 仓库满了只停止自然产出；已因任务奖励爆仓（>上限）的资源保持原值，绝不砍回上限。
    res[k] = before >= capN ? before : Math.min(capN, before + gain);
    char.resRemainder[k] = res[k] >= capN ? 0 : total % 3600;
  }
  char.resTime = now;
  // 部队维持消耗（每 100 兵力每小时按兵种扣 木/铁/粮，含 2013 政策修正），整分钟懒结算
  require('./army-upkeep').settleArmyUpkeep(char, now);
  if (persist) saveCharsSoon(1000, char);
  return res;

  });
}

/* ---------------- 地块（打地结果） ---------------- */
/** lands: { wid: { owner, level, time } }，存 data/lands.json */
const landStore = require('./land-store');
const lands = landStore.lands;
const nextAbandonScans = new Map();
const nextRecoveryScans = new Map();
function saveLands() {
  nextAbandonScans.clear();
  nextRecoveryScans.clear();
  // 地块归属变了：地块计数缓存必须立即失效，否则领地上限判定会用到旧值。
  invalidateLandCounts();
  landStore.save();
}

function saveLandsSoon(opts){
  // light：仅耐久变化（没有归属/增删变化）时不需要清空全地图放弃/回收扫描缓存与区块索引。
  const light = !!(opts && opts.light);
  if (!light) {
    nextAbandonScans.clear();
    nextRecoveryScans.clear();
  }
  landStore.saveSoon(light);
}

/** Map params contain the native resource config ID, not just its level. */
function landConfigId(wid, level) {
  const info = landInfo(Number(wid));
  // 客户端 LAND_DEVELOP_TYPE_CONFIG 使用原资源配置编号映射开发结果。
  const developed = {22:51,23:52,24:53,25:54,31:61,32:62,33:63,34:64,41:71,42:72,43:73,44:74};
  if (Number(level) > 0 && Number(level) !== Number(info.level)) {
    const target = developed[Number(info.rawRes)];
    if (target && Math.floor(target / 10) === Number(level)) return target;
    if (['木','石','铁','粮'].includes(info.resType))
      return Number(level) * 10 + ({木:1,石:2,铁:3,粮:4}[info.resType]);
  }
  if (Number(info.rawRes) > 0) return Number(info.rawRes);
  if (info.empty || info.road || info.resType === '无') return 12;
  const type = { '木': 1, '石': 2, '铁': 3, '粮': 4 }[info.resType] || 1;
  return Math.max(1, Number(level) || Number(info.level) || 1) * 10 + type;
}

function getLand(wid, serverId) {
  return lands(serverId)[String(wid)] || null;
}

function developmentError(c, wid) {
  return landScope.run(c?.serverId, () => {
  const land = getLand(wid), info = landInfo(wid);
  if (!land || Number(land.owner) !== Number(c.userid)
      || (land.serverId && Number(land.serverId) !== Number(c.serverId))
      || info.city || info.road || info.empty || info.terrain === '水域') return 'develop_not_owned';
  if (land.developed) return 'already_developed';
  if (Number(land.level) < 2 || Number(land.level) > 4) return 'develop_level';
  if (![22,23,24,25,31,32,33,34,41,42,43,44].includes(Number(info.rawRes))) return 'develop_level';
  return null;

  });
}

/** Historical occupancy unlocks survive abandoning a tile. */
function occupiedLandProgress(c) {
  return landScope.run(c?.serverId, () => {
  const seen = new Set((c.occupiedLevels || []).map(Number));
  for (const land of Object.values(lands())) {
    if (Number(land.owner) === Number(c.userid) && (!land.serverId || Number(land.serverId) === Number(c.serverId))) seen.add(Number(land.level));
  }
  const levels = [...seen].filter(n => n >= 1 && n <= 9);
  return { levels, max: Math.max(0, Number(c.conqueredLevel) || 0, ...levels),
    flags: Array.from({length: 9}, (_, i) => seen.has(i + 1) ? 1 : 0).join(',') };

  });
}

/** 打地成功：地块归玩家 */
/** 战乱地（客户端资源层特殊编号 132~147）：不可建造、不受 1 小时占领免战保护。 */
function isWarLand(wid) {
  const raw = Number((landInfo(Number(wid)) || {}).rawRes);
  return raw >= 132 && raw <= 147;
}

function conquerLand(wid, userid, level = 1, serverId = 1, options = {}) {
  return landScope.run(serverId, () => {
  const l = lands();
  const cs=require('./city-siege'), raw=cs.at(wid,serverId,true);
  const previousOwner = Number((l[String(wid)] || {}).owner) || 0;
  // 玩家首次达到该土地等级（5~9级）时发全服跑马灯；必须在写入新归属前取旧等级集合。
  const _beforeLevels = (() => { const cc = getCharacter(userid, serverId); return cc ? occupiedLandProgress(cc).levels : []; })();
  if(raw?.district && cs.view(raw,wid).released && Number(raw.char.userid)===Number(userid)) {
    if(previousOwner){const old=getCharacter(previousOwner,serverId);if(old)tickRes(old);}
    const owner=getCharacter(userid,serverId);if(owner)tickRes(owner);
    delete l[String(wid)];saveLands();
    cs.reclaimDistrict(raw,wid);
    return {owner:Number(userid),level:1,reclaimedDistrict:true};
  }
  const c = getCharacter(userid, serverId);
  // Sweeping one's own land must not renew protection or erase an abandonment queue.
  if(previousOwner===Number(userid))return l[String(wid)];
  // ★ 领地上限兜底：出征入口 startMarch 已拦，这里再兜一次（在途行军、连续出征尾段、
  //   GM/脚本直调 conquerLand 都不能把领地数顶过名望换算的上限）。
  if (!options.npcFort && c && landTotal(userid, serverId) >= landLimit(c)) {
    try { require('./logger').system(`占领被拒 land_limit：uid ${userid} 领地 ${landTotal(userid)}/${landLimit(c)} wid ${wid}`); } catch (e) { /* 日志失败不影响 */ }
    return { refused: 'land_limit', owner: previousOwner, level: Number(level) || 1 };
  }
  if (c) tickRes(c); // Settle the old production rate before acquiring the tile.
  if (previousOwner && previousOwner !== Number(userid)) {
    const old = getCharacter(previousOwner, Number((l[String(wid)] || {}).serverId) || serverId);
    if (old) tickRes(old);
  }
  // 官方口径：新占领的土地有 1 小时免战（官道同样按土地处理）；S1 初出茅庐阶段（创角 48 小时内）缩短为 30 分钟。
  const _conquerAt = Math.floor(Date.now() / 1000);
  const protectEndTime = isWarLand(wid) ? 0 : _conquerAt + landProtectionSecondsFor(userid, serverId, _conquerAt);
  l[String(wid)] = { owner: Number(userid), level: Number(level) || 1, time: _conquerAt, protectEndTime, serverId: Number(serverId) || 1, durability: LAND_DURABILITY_MAX, durabilityMax: LAND_DURABILITY_MAX };
  if(options.deferSave)saveLandsSoon();else saveLands();
  if (c) require('./leaderboard').powerChanged(c);
  if (previousOwner && previousOwner !== Number(userid)) {
    const old = getCharacter(previousOwner, serverId);
    if (old) require('./leaderboard').powerChanged(old);
  }
  if (c) {
    const progress = occupiedLandProgress(c);
    c.occupiedLevels = progress.levels;
    c.conqueredLevel = progress.max;
    if (previousOwner !== Number(userid)) c.conquerCount = (Number(c.conquerCount) || 0) + 1;
    if (previousOwner && previousOwner !== Number(userid)) {
      require('./renown').record(c, {enemyLandCaptures: 1});
      require('./leaderboard').record(c, 'land');
    }
    tickRes(c); // Refresh hourly rates immediately, with no retroactive credit.
    try {
      const _newLevels = progress.levels.filter(lv => !_beforeLevels.includes(lv));
      for (const lv of _newLevels) {
        if (lv === 5) require('./rolling-notice').send(Number(serverId) || 1, [0, String(c.name || '')], '首次占领Lv5土地跑马灯');
        else if (lv > 5 && lv <= 9) require('./rolling-notice').send(Number(serverId) || 1, [1, String(c.name || ''), lv], '首次占领高级地跑马灯');
      }
    } catch (_) {}
  }
  try { updateTaskProgress(userid, serverId, 'land', 1); } catch (e) { /* 任务配置为空时忽略 */ }
  // 2026-12-25 用户口径：全服首开 5~9 级地，按「等级×1000」发虎符。
  try {
    const first=require('./land-first-rewards').award(module.exports, Number(serverId)||1, wid, Number(level)||1, userid);
    if(first && first.mail) {
      const mr=require('./mail-rows');
      require('./tcp').pushFramesTo(first.uid, first.serverId, [
        [90005,[[1,'Tb_mail_send',mr.sendRow(first.mail)],[1,'Tb_mail_receive',mr.recvRow(first.mail,first.uid)]],'首开高级地奖励邮件'],
        [3758,[[first.mail.id,first.mail.from,first.mail.title,first.mail.time]],'首开高级地奖励通知']
      ]);
    }
  } catch(e) { console.error('[land-first] 发奖失败：'+e.message); }
  return l[String(wid)];

  });
}

const LAND_PROTECTION_SECONDS = 60 * 60;
// 初出茅庐（创角后 48 小时内）：官方 2025-12-17 更新，S1 土地免战缩短到 30 分钟，创角 48 小时后恢复 1 小时；
// 放弃领地冷却：官方 2024-01-31 更新，初出茅庐 10 分钟；正常状态 30 分钟。
const ABANDON_NEWBIE_SECONDS = 48 * 60 * 60;
const LAND_NEWBIE_PROTECTION_SECONDS = 30 * 60;
const ABANDON_NEWBIE_DURATION = 10 * 60;
const ABANDON_NORMAL_DURATION = 30 * 60;
function landProtectionSecondsFor(ownerUid, serverId, at) {
  const owner = Number(ownerUid) ? getCharacter(Number(ownerUid), Number(serverId) || 1) : null;
  const createTime = Number(owner && owner.createTime) || 0;
  return createTime > 0 && Number(at) < createTime + ABANDON_NEWBIE_SECONDS
    ? LAND_NEWBIE_PROTECTION_SECONDS : LAND_PROTECTION_SECONDS;
}
function landProtectionEnd(land) {
  if (!land || !Number(land.owner)) return 0;
  if (land.protectEndTime != null) return Math.max(0, Number(land.protectEndTime)||0);
  const t = Number(land.time) || 0;
  return t > 0 ? t + landProtectionSecondsFor(land.owner, Number(land.serverId) || 1, t) : 0;
}
function protectedEnemyLand(wid,userid,serverId,now=Math.floor(Date.now()/1000)) {
  return landScope.run(serverId, () => {
  const land=getLand(wid);
  return !!(land&&Number(land.owner)&&Number(land.owner)!==Number(userid)&&(!land.serverId||Number(land.serverId)===Number(serverId))&&landProtectionEnd(land)>now);

  });
}
/** Native map WORLD_CITY: protect[4], removing state[8], begin[10], end[11]. */
function mapOwnerUnionId(uid, serverId) {
  if (!Number(uid)) return 0;
  const camp=require('./taishi-camp');
  const home=camp.byUid(uid,serverId);if(home)return home.unionId;
  const c = allChars()[key(uid, serverId || 1)];
  return Number(c && c.unionId) || 0;
}
function landMapRow(wid,land,serverId) {
  const t=Number(land.time)||Math.floor(Date.now()/1000),owner=Number(land.owner)||0;
  const _dur=landDurabilityOf(land,wid);
  const row={0:[2,landConfigId(Number(wid),land.baseLevel||land.level||1),owner,mapOwnerUnionId(owner,serverId||land.serverId),landProtectionEnd(land),'','',0,owner&&land.abandonEndTime?2:0,0,owner?Number(land.abandonBeginTime)||0:0,owner?Number(land.abandonEndTime)||0:0,0,'',0,0,0,0,0,-1,0],2:[0,0,0,0,0,''],21:[2,Math.round(_dur.cur),Math.round(_dur.max),Number(land.durabilityTime)||t]};
  if(owner&&land.developed===true)row[8]=landConfigId(Number(wid),land.level||1);
  return row;
}

// 成功发起放弃时记录一次，取消后重新发起才会产生新的操作。
function recordLandAbandonTask(c, land) {
  if (land.abandonTaskCounted) return false;
  const level = Math.max(1, Number(land.level) || 1);
  c.taskCounters = c.taskCounters || {};
  const counts = c.taskCounters.abandonedLandLevels || (c.taskCounters.abandonedLandLevels = {});
  counts[level] = (Number(counts[level]) || 0) + 1;
  land.abandonTaskCounted = true;
  return true;
}

/** 放弃仅限本人普通野外领地；主城九格和有驻军地块不允许删除。 */
function abandonLand(userid, serverId, wid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  const w = Number(wid);
  const l = getLand(w);
  if (!c || !l || Number(l.owner) !== Number(userid) ||
      (l.serverId && Number(l.serverId) !== Number(serverId))) return { ok: false, error: 'not_owner' };
  if (require('./city-siege').at(w,serverId)) return { ok: false, error: 'main_city' };
  if ((c.armies || []).some(a => Number(a.resideWid) === w))
    return { ok: false, error: 'army_present' };
  // 官方口径：土地处于占领免战期时不可放弃（过免后才能放弃/被攻占）。
  const _protectEnd = landProtectionEnd(l);
  if (_protectEnd > Math.floor(Date.now() / 1000)) return { ok: false, error: 'land_protected', endTime: _protectEnd };
  // 客户端选择放弃建筑及土地时发送 56，选择仅拆除建筑时发送 53。
  const fortModule = require('./fort'), f = fortModule.get(c, w);
  let removedFort = null;
  if (f) {
    const removal = fortModule.remove(userid, serverId, w, !!Number(f.endTime));
    if (!removal.ok) return removal;
    removedFort = removal;
  }
  const now = Math.floor(Date.now() / 1000);
  // 官方口径：初出茅庐（创角 48 小时内）放弃领地 10 分钟；正常状态 30 分钟；
  // 战乱之地始终 10 分钟。免战期内不可发起放弃（上面已拦截），过免后倒计时从首次发起时刻起算；
  // 重复点击幂等，不会越点越长。旧队列再次发起时也会按当前口径重算。
  const createTime = Number(c.createTime) || 0;
  const newbie = createTime > 0 && now < createTime + ABANDON_NEWBIE_SECONDS;
  const warLand = isWarLand(w);
  const duration = newbie || warLand ? ABANDON_NEWBIE_DURATION : ABANDON_NORMAL_DURATION;
  const protectEnd = warLand ? 0 : landProtectionEnd(l);
  const begin = Number(l.abandonBeginTime) || now;
  const requiredEnd = begin + duration;
  if (!l.abandonEndTime) {
    l.abandonBeginTime = begin;
    l.abandonEndTime = requiredEnd;
    l.serverId = Number(serverId);
  } else {
    // 旧口径队列按新口径折算：免战地补齐到「免战结束+时长」，战乱地 30 分钟收回成 10 分钟。
    l.abandonBeginTime = begin;
    if (Number(l.abandonEndTime) !== requiredEnd) l.abandonEndTime = requiredEnd;
  }
  if (recordLandAbandonTask(c, l)) {
    saveLands();
    updateTaskProgress(userid, serverId, 'abandon');
  }
  return { ok: true, char: c, level: Number(l.level) || 1, wid: w, endTime: l.abandonEndTime,
    beginTime: Number(l.abandonBeginTime) || 0, protectEnd: Number(protectEnd) || 0, warLand, newbie, duration, removedFort };

  });
}

/** 取消尚未到期的放弃，保留领地归属、产量与免战时间。 */
function cancelAbandonLand(userid, serverId, wid, now = Math.floor(Date.now() / 1000)) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  const w = Number(wid), l = getLand(w);
  if (!c || !l || Number(l.owner) !== Number(userid) ||
      (l.serverId && Number(l.serverId) !== Number(serverId)))
    return { ok: false, error: 'not_owner' };
  if (!Number(l.abandonEndTime)) return { ok: true, char: c, wid: w, level: Number(l.level) || 1 };
  if (Number(l.abandonEndTime) <= now) return { ok: false, error: 'already_expired' };
  delete l.abandonBeginTime;
  delete l.abandonEndTime;
  delete l.abandonTaskCounted;
  saveLands();
  return { ok: true, char: c, wid: w, level: Number(l.level) || 1 };

  });
}

/** 倒计时持久化在领地记录中，重启后按原截止时间继续结算。 */
function settleAbandonedLands(now = Math.floor(Date.now() / 1000)) {
  const sid = landScope.current();
  if (now < (nextAbandonScans.get(sid) || 0)) return [];
  let next = now + 5;
  const completed = [];
  for (const [wid, land] of Object.entries(lands())) {
    const end = Number(land.abandonEndTime) || 0;
    if (!end) continue;
    if (end > now) { next = Math.min(next, end); continue; }
    // Retry unresolved entries on the next tick.
    next = Math.min(next, now + 1);
    const c = getCharacter(Number(land.owner), Number(land.serverId) || 1);
    if (!c) continue;
    if (require('./city-siege').at(wid,Number(land.serverId)||1)) continue;
    tickRes(c);
    recordLandAbandonTask(c, land);
    ensureTasks(c);
    c.occupiedLevels = occupiedLandProgress(c).levels;
    c.conqueredLevel = occupiedLandProgress(c).max;
    completed.push({ char: c, wid: Number(wid), level: Number(land.level) || 1 });
    delete lands()[wid];
    require('./leaderboard').powerChanged(c);
    tickRes(c);
  }
  if (completed.length) {saveLands();saveChars(completed.map(x => x.char));}
  nextAbandonScans.set(sid, next);
  return completed;
}

/**
 * 当前玩家的领地数。
 *
 * ★ Tb_user.land_count 以前写死 9，头像旁一直是「9/200」，与实际占领数不符。
 *   主城九格是建筑、不计入领地（原服势力值也不含），所以只数 lands.json 里
 *   owner == userid 的野外格。
 *   注意 2 服可能有多角色：按 (userid) 统计即可，不会跨服串（lands 按服务器分文件？否）。
 */
/**
 * 领地数量上限（官方口径：名望每 100 点 +1 格，封顶 450 格）。
 * renown_cur 内部以「名望×100」存（1200000 = 12000 名望），所以 ÷10000 即格数：
 *   初始 2000 名望 → 20 格；7772 名望 → 77 格；满 12000 名望 → 120 格。
 * 客户端头像旁的「x/上限」用同一口径换算，服务端必须按这份表卡死，否则可以无限占地。
 */
/** 领地总数（与客户端 Tb_user.land_count 同口径）：主城九格 9 + 野外占领格。 */
function landTotal(userid, serverId) { return 9 + landCount(userid, serverId); }

function landLimit(char) {
  if (!char) return 0;
  const renown = require('./renown').current(char);
  return Math.min(450, Math.max(0, Math.floor(renown / 10000))) + require('./qunxiong-zhulu').landLimit(char);
}

// ★ 性能：tile 归属统计原来每次调用都遍历 1 万地块，而 Tb_user 行（conquer_count /
//   land_count）每次 90005 组装都要算两遍 —— 单次 6ms，抽一次卡要算十几次。
//   这里按大区缓存 250ms 的 owner 计数表，一次扫描服务所有角色。
const _landCountCache = new Map();
function landOwnerCounts(serverId) {
  const sid = Number(serverId) || 0, now = Date.now();
  const hit = _landCountCache.get(sid);
  if (hit && now - hit.at < 250) return hit.map;
  const map = new Map();
  for (const [, v] of Object.entries(lands(serverId))) {
    const owner = Number(v && v.owner) || 0;
    if (owner) map.set(owner, (map.get(owner) || 0) + 1);
  }
  _landCountCache.set(sid, { at: now, map });
  return map;
}
function invalidateLandCounts() { _landCountCache.clear(); _powerValueCache.clear(); }
function landCount(userid, serverId) {
  const uid = Number(userid) || 0;
  if (!uid) return 0;
  return landOwnerCounts(serverId).get(uid) || 0;
}

/**
 * 势力值分值表（data/power_value.json，按游戏内「势力值说明」面板抄录）
 * 土地 Lv1..9 = 3/9/19/37/158/197/237/280/325
 * 守军城区、个人建筑、守军建筑、名胜古迹的值也在表里，等有对应数据再接入。
 */
const POWER_FILE = path.join(DATA_DIR, 'power_value.json');
let powerCache = null;
let powerMtime = 0, powerCheckedAt = 0;

function powerTable() {
  const now = Date.now();
  if (powerCache && now - powerCheckedAt < 1000) return powerCache;
  powerCheckedAt = now;
  try {
    const st = fs.statSync(POWER_FILE);
    if (powerCache && st.mtimeMs === powerMtime) return powerCache;
    powerCache = JSON.parse(fs.readFileSync(POWER_FILE, 'utf8'));
    powerMtime = st.mtimeMs;
  } catch (e) {
    powerCache = powerCache || { land: {} };
  }
  return powerCache;
}

/**
 * 玩家势力值 = 名下所有野外地块的等级分值之和。
 *
 * ★ 原服校验（log_old_0 的 99991）：玩家 12771 有 109 块地、Tb_user.power=17882，
 *   平均 164/块，正好落在 Lv5=158 / Lv6=197 之间 —— 说明客户端顶栏那个数字
 *   就是 Tb_user.power，且服务端按地块等级累加。
 *   我们以前 power 恒 0（顶栏势力值永远 0，截图里正常玩家是 21341）。
 *
 * 主城九格是建筑，不计入领地，也不计入势力值（与原服口径一致）。
 *
 * ★ 2026-12-19 补全官方「势力值说明」其余分组：
 *   守军城区：打城占领的城区（city_type 7）按归属城池等级给分（Lv4=230 / Lv6=340 …）。
 *   个人建筑：自建要塞 +25、采垦场 +10、分城/戍城 +300，施工中不计。
 */
// Batch power calculation for the leaderboard, scanning land and city ownership once.
function powerValues(serverId) {
  return landScope.run(serverId, () => {
  const pow = powerTable(), result = new Map();
  const add = (uid, amount) => {
    uid = Number(uid);
    if (uid) result.set(uid, (result.get(uid) || 0) + (Number(amount) || 0));
  };
  for (const land of Object.values(lands())) {
    if (!land || !Number(land.owner) || (land.serverId && Number(land.serverId) !== Number(serverId))) continue;
    const lv = Math.min(9, Math.max(1, Number(land.level) || 1));
    add(land.owner, pow.land?.[String(lv)]);
  }
  for (const state of require('./npc-siege').owned(Number(serverId) || 1)) {
    if (!Number(state.ownerUid)) continue;
    const city = npcCityAt(Number(state.wid));
    if (!city || Number(city.city_type) !== 7) continue;
    const parent = npcCityAt(Number(city.belong_city)) || city;
    add(state.ownerUid, pow.guardCity?.[String(cityLevelByDurability(parent, pow))]);
  }
  for (const c of listCharacters(serverId)) add(c.userid, personalBuildPower(Number(c.userid), serverId, pow));
  return result;

  });
}

// ★ 性能：势力值要遍历 1 万地块 + 守军城区 + 个人建筑，单次约 12ms；
//   任务同步（条件 53）每次都会问它。这里按角色缓存 500ms，地块/建筑变化时失效。
const _powerValueCache = new Map();
function powerValue(userid, serverId) {
  const uid = Number(userid) || 0;
  if (!uid) return 0;
  const cacheKey = uid + ':' + (Number(serverId) || 0);
  const hit = _powerValueCache.get(cacheKey), now = Date.now();
  if (hit && now - hit.at < 500) return hit.v;
  const v = powerValueCompute(uid, serverId);
  _powerValueCache.set(cacheKey, { at: now, v });
  if (_powerValueCache.size > 2000) _powerValueCache.clear();
  return v;
}

function powerValueCompute(userid, serverId) {
  return landScope.run(serverId, () => {
  const uid = Number(userid) || 0;
  if (!uid) return 0;
  const pow = powerTable();
  const table = pow.land || {};
  let sum = 0;
  for (const [, v] of Object.entries(lands())) {
    if (Number(v && v.owner) !== uid) continue;
    if (serverId && v.serverId && Number(v.serverId) !== Number(serverId)) continue;
    const lv = Math.min(9, Math.max(1, Number(v.level) || 1));
    sum += Number(table[String(lv)]) || 0;
  }
  sum += cityDistrictPower(uid, serverId, pow);
  sum += personalBuildPower(uid, serverId, pow);
  return sum;

  });
}

/** 城池耐久 → 城池等级（data/power_value.json 的 cityLevel）。
 *  口径校验：守军队伍数 4/8/12/16/18/20/45/60 对应官方三~十级城，
 *  与耐久 2500/5000/20000/30000/45000/60000/120000/200000 一一吻合。 */
function cityLevelByDurability(city, pow) {
  const map = (pow || powerTable()).cityLevel || {};
  const d = Number(city && city.durability_max) || 0;
  const lv = Number(map[String(d)]) || 0;
  if (lv) return lv;
  // 兜底：按城防守军队伍数反推等级（city_defenders.params[param].count）
  try {
    const defs = require('../data/city_defenders.json');
    const n = Number(defs.params?.[String(city.param)]?.count) || 0;
    const byCount = {4:3, 8:4, 12:5, 16:6, 18:7, 20:8, 45:9, 60:10};
    if (byCount[n]) return byCount[n];
  } catch (_) {}
  return 0;
}

/** 守军城区势力值：本人占领的城区（city_type 7）按归属城池等级计分。 */
function cityDistrictPower(uid, serverId, pow) {
  const table = pow.guardCity || {};
  let sum = 0;
  let states = [];
  try { states = require('./npc-siege').owned(Number(serverId) || 1); } catch (_) { return 0; }
  for (const s of states) {
    if (Number(s.ownerUid) !== uid) continue;
    const city = npcCityAt(Number(s.wid));
    if (!city || Number(city.city_type) !== 7) continue; // 只有城区给势力值，城池中心是同盟的
    const parent = npcCityAt(Number(city.belong_city)) || city;
    const lv = cityLevelByDurability(parent, pow);
    sum += Number(table[String(lv)]) || 0;
  }
  return sum;
}

/** 个人建筑势力值：完工的要塞/采垦场/分城，施工中不计。 */
function personalBuildPower(uid, serverId, pow) {
  return landScope.run(serverId, () => {
  const table = pow.personalBuild || {};
  const c = getCharacter(uid, serverId);
  if (!c) return 0;
  let sum = 0;
  for (const f of c.forts || []) {
    if (Number(f.endTime) > 0) continue;
    const key = require('./fort').camp(f) ? '采垦场' : '要塞';
    sum += Number(table[key]) || 0;
  }
  for (const s of c.subcities || []) {
    const hall=(c.builds||[]).find(b=>Number(b.cityWid)===Number(s.wid)&&Number(b.buildId)===(s.garrisonConfigId?100:12));
    if(!hall||Number(hall.state?hall.previousLevel:hall.level)>0)sum+=Number(table[s.garrisonConfigId?'戍城':'分城'])||0;
  }
  return sum;

  });
}

/* ---------------- 5028 场景变化（打地后用） ---------------- */
function sceneChange(wid, ownerUid, level, extras) {
  return landScope.run(extras?.serverId || extras?.char?.serverId, () => {
  const now = Math.floor(Date.now() / 1000);
  const w = Number(wid);
  // ★ 5028 是 31 段定长结构，原服 6 份日志（log_old_0/1/2/3/5/6）逐段一致：
  //   0-5 {}, 6 行军, 7 [], 8 {}, 9 [], 10 {}, 11 [], 12-16 {}, 17 null,
  //   18 数字(版本), 19 {}, 20 [], 21-24 {}, 25-28 [], 29 {}, 30 null。
  // 旧实现交替 {}/[] 初始化 30 段 → 段17=[]、段18={}（客户端转 AttrDict），
  // MapDataCommon.receivePostMapData 比较 msg[18] <= int 时抛 TypeError，
  // 整帧处理中断，段6 的部队建模永远画不出来（客户端 log 16:46:38 实证）。
  const seg = [
    {}, {}, {}, {}, {}, {}, {},          // 0-6
    [], {}, [], {}, [], {}, {},          // 7-13
    {}, {}, {}, null, now - 240000000, {}, [], // 14-20
    {}, {}, {}, {}, [], [], [], [],      // 21-28
    {}, null,                             // 29-30
  ];
  // 原生地图短消息 6 驱动占领与胜利提示。
  if (extras?.landBattleNotice) seg[13] = extras.landBattleNotice;
  // 5028 增量包同样可携带顶层索引 4 的军略范围字典（官服格式见 mapData）。
  if (extras?.militaryStrategies && typeof extras.militaryStrategies === 'object') seg[4] = extras.militaryStrategies;
  // 擦除行军队列：{ 部队id: 全 0 行 }
  if (extras && Array.isArray(extras.marchCleared) && extras.marchCleared.length) {
    const q = {};
    for (const id of extras.marchCleared) q[Number(id)] = marchClearRow();
    seg[6] = q;
  }
  // 重连时同时清除旧模型并补发行军，新的行军必须覆盖同一部队的清除标记。
  if (extras && Array.isArray(extras.marches) && extras.marches.length) {
    const q = Object.assign({}, seg[6] || {});
    for (const item of extras.marches) {
      const m = item.march || item;
      const army = item.army || null;
      q[Number(m.armyId)] = marchSceneRow(m, extras.char || { heroes: [] }, army);
    }
    seg[6] = q;
  }
  // 停留/驻守：队伍停在地块上，要把它「画出来」（覆盖上面的擦除标记）
  if (extras && Array.isArray(extras.stayArmies) && extras.stayArmies.length) {
    const q = Object.assign({}, seg[6] || {});
    for (const item of extras.stayArmies) {
      const a = item.army || item;
      const wid = Number(a.resideWid) || 0;
      if (!wid) continue;
      q[Number(a.armyId)] = staySceneRow(item.char || extras.char || { heroes: [] }, a, wid);
    }
    seg[6] = q;
  }
  // force=[3] 固定 0（玩家自己势力）：与 scenePayload 初始包、热更归一化保持一致。
  // 此前填 1004，而 5028 只走 NetObserver.post 的数字键转换、不经过 CZ13 归一化，
  // 1004 会原样漏到客户端 → 地块势力 != 玩家势力 → 不涂绿。
  //
  // 第8项是 DEVELOPED_LAND，不能根据是否有主生成；普通占领只更新第0项userid。
  //   另外 0 行要与 5026 的标准行逐字段一致（之前 8 填 2、10/11 填了时间，
  //   会让地块被当成"保护中/NPC 建筑"）。
  // ★ 返程落城（63 撤回）只擦队列、不动地块：
  //   主城地块不在 lands.json 里，按「无主地块」行刷下去会让客户端把主城画丢。
  if (extras && extras.noLand) {
    if (seg.length < 31) seg.push(null);
    return seg;
  }
  const sid = extras?.char?.serverId || extras?.serverId || landScope.current();
  const candidates = sid ? listCharacters(sid).filter(c => Number(c.userid) === Number(ownerUid))
    : listCharacters().filter(c => Number(c.userid) === Number(ownerUid));
  const owner = sid ? candidates.find(c => Number(c.serverId) === Number(sid)) : (candidates.length === 1 ? candidates[0] : null);
  const camp=require('./taishi-camp');
  const home=camp.byUid(ownerUid,sid||1);
  if (owner || home) {
    const identity = mapIdentityData(owner?.serverId||sid||1);
    if(home)camp.addIdentity(identity,home);
    seg[1] = identity.players;seg[3] = identity.unions;
  }
  const site=require('./city-siege').at(w,sid||1);
  if(site) {
    const identity=mapIdentityData(site.char.serverId);
    try{
      const ownerUid=Number(require('./city-siege').view(site,w).ownerUid)||0;
      const th=ownerUid&&camp.byUid(ownerUid,site.char.serverId);
      if(th)camp.addIdentity(identity,th);
    }catch(_){}
    seg[1]=identity.players;seg[3]=identity.unions;
    seg[14]={[w]:siegeSceneRow(site,w)};
    return seg;
  }
  const npc=npcCityAt(w);
  if(npc){const identity=mapIdentityData(sid||1);if(npc.taishiCamp)camp.addIdentity(identity,npc);seg[1]=identity.players;seg[3]=identity.unions;}
  const fort = require('./fort').at(w, sid);
  const landRow = fort ? require('./fort').scene(fort.char, fort.fort)
    : npc ? npcSceneRow(npc,sid||1) : landMapRow(w,{...(getLand(w)||{}),owner:Number(ownerUid),level},sid);
  seg[14] = { [w]: landRow };
  // 原服 5028 是 31 段（0–30），我们补齐长度，避免客户端按固定段数遍历时越界
  if (seg.length < 31) seg.push(null);
  return seg;

  });
}

/* ---------------- 行军（出征） ----------------
 * 官方结构（对照 logs/log_old_0.txt 12:06:56 的原始抓包）：
 *   出征瞬间：Tb_army 变行军态（state=1 / target_wid=目标 / begin_time / end_time / speed），
 *            城内那行删掉再按行军态重插；同时插 Tb_real_march + Tb_real_march_path。
 *   到达时刻：删 march，Tb_army 回城（打下来就驻守），结算战斗。
 *
 * 时间公式（原服实证反推，与用户给的官服口径一致）：
 *   距离 D = sqrt((x1-x2)^2 + (y1-y2)^2)        3870472 → 3890474 = sqrt(4+4) = 2.8
 *   单位耗时 unit = floor(3600 / 速度)           3600/252 = 14
 *   行军秒数 = ceil(D * unit)                    2.8*14 = 39.2 → 40s（原服就是 40s）
 * 速度取「全队最慢武将」——行军速度不是战斗速度，两者不能混用。
 */
const MAX_MARCH_DISTANCE = 500;   // S1 出征最远 500 格

let _heroCfgCache = null;
function heroCfgMap() {
  if (_heroCfgCache) return _heroCfgCache;
  _heroCfgCache = readJson(path.join(__dirname, '..', 'data', 'hero_cfg.json'), {});
  const custom = require('./custom-heroes');
  _heroCfgCache[String(custom.heroId)] = custom.heroConfig();
  return _heroCfgCache;
}

/** wid → 地图坐标（wid = x*10000 + y） */
function widXY(wid) {
  const w = Number(wid) || 0;
  return { x: Math.floor(w / 10000), y: w % 10000 };
}

/** 武将兵种（hero_cfg.f6：1步 2弓 3骑），战报里写 attack_hero_type 用 */
function heroTypeOfId(heroId) {
  const c = heroCfgMap()[String(heroId)] || {};
  return Number(c.f6) || 1;
}

/** 两点地块距离：横竖 1、斜对角 1.414 */
function widDistance(a, b) {
  const A = widXY(a);
  const B = widXY(b);
  return Math.hypot(A.x - B.x, A.y - B.y);
}

/** 兵种对行军速度的加成（骑 3 / 弓 2 / 步 1，与 hero_cfg.f6 一致） */
const SPEED_BY_TYPE = { 1: 0, 2: 10, 3: 30 };

/** 单个武将的行军速度面板（取不到配置时按兵种给保底） */
function heroMarchSpeed(h) {
  if (!h) return 0;
  const fixed = require('./hero-attributes').fixedStat(h, 'spd');
  if (fixed != null) return fixed;
  const cfg = heroCfgMap()[String(h.heroId)] || {};
  const raw = Number(cfg.spd);
  const type = Number(cfg.f6) || 1;
  // hero_cfg.spd 里 0 / 9 是占位（未配置），20~400 才是真实速度
  if (raw >= 20 && raw <= 400) return raw + (SPEED_BY_TYPE[type] || 0);
  const lv = Number(h.level) || 1;
  const base = 80 + Math.min(lv, 50) * 2;
  return base + (SPEED_BY_TYPE[type] || 0);
}

// 普通速度保留原有整数秒/格规则。超过 3600 时按实际比例计算总耗时。
function marchUnitTime(speed) {
  return Math.max(1, Math.floor(3600 / Math.max(1, speed)));
}
function marchSeconds(distance, speed) {
  const rate = speed > 3600 ? 3600 / speed : marchUnitTime(speed);
  return Math.max(1, Math.ceil(distance * rate));
}

/** 部队行军速度 = 全队最慢的那个武将（官方口径，不是平均、不是最快） */
function armyMarchSpeed(char, army) {
  const speeds = ['front', 'middle', 'base']
    .map((k) => (char.heroes || []).find((h) => Number(h.id) === Number(army[k])))
    .filter(Boolean)
    .map(h=>require('./policy-effects').heroMarchBonus(char,army,h,heroMarchSpeed(h)));
  const configured=Number(gameConfig.battleCfg().marchSpeedMultiplier);
  const multiplier=Number.isFinite(configured)&&configured>0?configured:1;
  const base = require('./policy-effects').marchBase(char,speeds);
  return require('./policy-effects').marchSpeed(char,army,base)*multiplier*
    require('./qunxiong-zhulu').march(char,army);
}

/** 行军队列在 5028 里的一条（原服 12:06:56 第二帧，32 个元素） */
function marchSceneRow(m, char, army, armyState) {
  const refs = heroRef();
  const typeStr = ['front', 'middle', 'base']
    .map((k) => {
      const h = (char.heroes || []).find((x) => Number(x.id) === Number(army && army[k]));
      const t = h ? (Number(h.heroType) || Number((heroCfgMap()[String(h.heroId)] || {}).f6)
        || Number((refs[String(h.heroId)] || {}).hero_type) || 1) : 0;
      return t ? `${t},${t};` : '0,0;';
    })
    .join('');
  const t = Math.floor(Date.now() / 1000);
  // 第 19 项是单个外观对，第 20 项是其余外观对的字典。
  const facades = require('./march-appearance').mapFacades(char, army || {});
  const primaryFacade = facades[0] || [];
  const extraFacades = Object.fromEntries(facades.slice(1).map((pair, i) => [i + 1, pair]));
  // 客户端每秒按场景行的 end_time 自行移除到期模型。结算由服务端异步完成，
  // 给出征场景留出短暂显示窗口，直到到达帧覆盖模型。仅影响地图行，
  // 行军表、实际到达时间及战斗结算均使用原始 endTime。
  const outbound = armyState == null && !m.transfer && Number(m.marchType) === 1 &&
    Number(m.endTime) > Number(m.beginTime);
  const sceneEndTime = Number(m.endTime) + (outbound ? 5 : 0);
  return [
    // 客户端 ArmyState：行军1 / 停留25 / 驻守6 / 平局休整7。内部存档停留仍为5。
    // 不可把内部停留5直接下发：客户端5是RESIDE，MapStay只接受STAY=25；24 为溃堤，26 为集结停留。
    Number(armyState == null ? (m.transfer ? 2 : Number(m.marchType) === 2 ? 4 : Number(m.marchType) === 3 ? 7 : 1) : (Number(armyState) === ARMY_STATE.STAY ? 25 : armyState)),
    Number(m.userid), Number(m.lastWid), Number(m.targetWid), Number(m.beginTime), sceneEndTime,
    0, 0, 0, 0, Number(m.lastWid), Number(armyState) === ARMY_STATE.STAY ? Number(m.targetWid) : 0, 0, 0, 0,
    `0,${m.beginTime};0,${m.beginTime};0,${m.beginTime};`,
    typeStr, '', '', primaryFacade, extraFacades,
    0, 0, t, 0, 0, 0, Number(m.shiqi ?? moraleRules.RULES.initial), Number(m.id) || 0, '', 0, null, null,
  ];
}

/** 测试/正式两用：造一条带 battle_effect 的部队行（index 可指定，默认 29） */
function buildTestArmyRow(opts) {
  const o = opts || {};
  const wid = Number(o.wid) || 0;
  const armyId = Number(o.armyId) || 0;
  const shiqi = Number(o.shiqi) || 110;
  const row = marchSceneRow({
    userid: Number(o.uid) || 0, lastWid: wid, targetWid: wid,
    beginTime: 0, endTime: 0, shiqi,
  }, { heroes: [], userid: Number(o.uid) || 0 }, { id: armyId, state: 5, shiqi }, 25);
  row[28] = armyId;
  const idx = Number(o.index);
  const at = Number.isFinite(idx) ? idx : 29;
  while (row.length <= at) row.push(null);
  row[at] = o.battleEffect == null ? '' : String(o.battleEffect);
  return row;
}

/** 行军清除标记（原服先推一条全 0 行，把旧队列擦掉） */
function marchClearRow() {
  return [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, '', '', '', '', [], {}, 0, 0, 0, 0, 0, 0, 0, 0, '', 0, null, null];
}

/**
 * 静止部队的场景行（5026 段6 / 5028 停留、驻守）。
 *
 * ★ 位置技巧：lastWid = targetWid = 所在地 —— 客户端按行军进度插值时
 *   起点终点同一块地，位置永远不动；begin/end=0、行首=25/6 与原服停留/驻守帧一致，
 *   不再被当成「刚过期的行军」。
 */
function armyAtFort(c, a) {
  if (!c || !a || Number(a.state) !== ARMY_STATE.IDLE) return false;
  const wid = Number(a.resideWid) || 0;
  if (!wid || wid === Number(c.cityWid) ||
      (c.marches || []).some(m => Number(m.armyId) === Number(a.armyId))) return false;
  const f = require('./fort').get(c, wid);
  return !!((f && !Number(f.endTime) && !require('./fort').camp(f)) || require('./shared-fort').sharedFor(c,wid) || ownedWildFort(c, wid) || require('./siege-camp').ownedFor(c,wid));
}

function staySceneRow(c, army, wid) {
  if (army && [8, 9].includes(Number(army.state))) {
    return marchSceneRow({ userid: Number(c.userid), lastWid: Number(wid), targetWid: Number(wid),
      beginTime: Number(army.beginTime) || 0, endTime: Number(army.endTime) || 0, shiqi: army.shiqi ?? moraleRules.RULES.initial }, c, army, Number(army.state));
  }
  // 静止停留/驻守不计时，平局休整通过带300秒倒计时的marchSceneRow发送。
  const state = Number(army && army.state) === ARMY_STATE.GARRISON ? ARMY_STATE.GARRISON : 5;
  const row = marchSceneRow({
    userid: Number(c && c.userid),
    lastWid: Number(wid),
    targetWid: Number(wid),
    beginTime: 0,
    endTime: 0,
    shiqi: army?.shiqi ?? moraleRules.RULES.initial,
  }, c || { heroes: [] }, army, state);
  // RESIDE=5 是据点驻扎，内部 STAY=5 则是野外停留，客户端值为 25。
  if (armyAtFort(c, army) && Number(army.resideWid) === Number(wid)) row[0] = 5;
  return row;
}

/**
 * 发起行军（协议 6 的真实逻辑）。
 * 不做战斗结算——结算要等 endTime 到了由 dueMarches() 触发。
 */
/** 出征面板【停】：5058 [armyId, PLAN_STAY=2, enabled]，独立于出征6发送。 */
function repairStayLocations(c) {
  return landScope.run(c?.serverId, () => {
  let dirty=false;
  const marches=c.marches||[];
  for(const army of c.armies||[]){
    const armyId=Number(army.armyId);
    const hasMarch=marches.some(m=>Number(m.armyId)===armyId);
    // 旧版本战斗结算异常会把部队留在敌方/中立地块上且 state=0、没有行军。
    // 这类部队不会自动回城，征兵会报 not_in_city，客户端表现为「部队触敌后消失」。
    // 只修复闲置部队，正在行军/驻守/调动的一律不动。
    if(Number(army.state)===0 && !hasMarch){
      const reside=Number(army.resideWid)||0;
      // 旧调动记录可能只更新所在地。驻在已建成的要塞时归属也应指向该要塞。
      if(reside && Number(army.lastResideWid)!==reside && isArmyFort(c,reside)){
        army.lastResideWid=reside;
        dirty=true;
      }
      if(reside && !ownCityWid(c,reside) && !require('./shared-fort').sharedFor(c,reside) && !ownedWildFort(c,reside) && !(require('./siege-camp').at(reside) && Number(army.siegeCamp?.wid)===reside)){
        const land=(lands()||{})[String(reside)];
        const landOwner=Number(land&&land.owner)||0;
        // 自己的资源地也不能驻军；地块已丢失/被敌人占领更要拉回主城。
        if(landOwner!==Number(c.userid) || !land || !land.city){
          army.lastResideWid=reside;
          army.resideWid=Number(c.cityWid)||reside;
          army.state=0;
          dirty=true;
          try{require('./logger').system(`部队 ${armyId} 停留在非己方地块 ${reside}，已拉回主城 ${c.cityWid}`);}catch(e){}
        }
      }
    }
    if(Number(army.state)!==ARMY_STATE.STAY || hasMarch)continue;
    const wid=Number(army.stayWid)||Number(army.targetWid)||Number(army.resideWid);
    if(!wid)continue;
    // 部队已经回到自己的主城/分城，却还保留 STAY(5)：客户端会把它当成「在外停留」，
    // 出征按钮灰掉、点不动。城内的部队必须是待命 0。
    if(ownCityWid(c,wid)){
      army.state=ARMY_STATE.IDLE;
      army.stayWid=0;army.targetWid=0;army.beginTime=0;army.endTime=0;
      army.lastResideWid=wid;
      dirty=true;
      continue;
    }
    // 旧扫荡结算可能把野地写入归属城，客户端会因此无法定位预备兵来源。
    if(!validArmyHome(c,army.lastResideWid)){
      army.lastResideWid=require('./city-buildings').armyCityWid(c,army)||Number(c.cityWid);
      dirty=true;
    }
    for(const key of ['resideWid','targetWid','stayWid'])if(Number(army[key])!==wid){army[key]=wid;dirty=true;}
    for(const key of ['beginTime','endTime'])if(Number(army[key])!==0){army[key]=0;dirty=true;}
  }
  return dirty;

  });
}

function setArmyPlan(userid, serverId, armyId, type, enabled) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const army = (c.armies || []).find(a => Number(a.armyId) === Number(armyId));
  if (!army) return { ok: false, error: 'army_not_found' };
  const plans = require('./army-return-plan');
  if (!plans.set(army, Number(type), enabled)) return { ok: false, error: 'bad_plan' };
  // 停留计划对应 Tb_army.reside_when_finish（原服 5058 推送第 55 列），客户端计划面板据此回显「停」。
  army.resideWhenFinish = army.stayAfterBattle === true ? 1 : 0;
  for (const march of c.marches || []) {
    if (Number(march.armyId) === Number(armyId) && [1, 3].includes(Number(march.marchType))) {
      march.stayAfterBattle = army.stayAfterBattle === true;
      march.backAfterBattle = army.backAfterBattle === true;
      march.recruitAfterReturn = army.recruitAfterReturn === true;
      march.buildAfterConquer = army.buildAfterConquer === true;
    }
  }
  saveChars(c);
  return { ok: true, char: c, army };

  });
}
function setArmyStayPlan(userid, serverId, armyId, enabled) {
  return landScope.run(serverId, () => {
  return setArmyPlan(userid, serverId, armyId, 2, enabled);

  });
}

// 6 号协议的第九项是完整的连续出征目标列表，首项与本次目标相同。
// 每个新目标须与已选择的目标相邻。分支选地仍按选择顺序行军。
// 行军序号按角色持久单调递增（存于角色存档 marchIdSeq），绝不能只取 c.marches 内 max(id)+1：
// 单队出征结算后 c.marches 清空会让 m.id 又回到 1，导致 marchKey 幂等把后续新行军误判为重投而静默丢弃。
function nextMarchSeqId(c, fallbackBase = 0) {
  c.marches = Array.isArray(c.marches) ? c.marches : [];
  const curMax = c.marches.reduce((mx, x) => Math.max(mx, Number(x.id) || 0), 0);
  const seq = Math.max(Number(c.marchIdSeq) || 0, curMax, Number(fallbackBase) || 0) + 1;
  c.marchIdSeq = seq;
  return seq;
}

function continuousRoute(targetWid, value) {
  if (value == null || (Array.isArray(value) && !value.length)) return { ok: true, route: [] };
  if (!Array.isArray(value)) return { ok: false, error: 'bad_continuous_route' };
  const limit = Math.max(2, Math.min(5, Number(marchRulesCfg().continuousMaxLands) || 5));
  const route = value.map(Number);
  if (route.length > limit || route[0] !== Number(targetWid) ||
      route.some(w => !Number.isSafeInteger(w) || widXY(w).x < 1 || widXY(w).x >= MAP_SIZE
        || widXY(w).y < 1 || widXY(w).y >= MAP_SIZE) || new Set(route).size !== route.length)
    return { ok: false, error: 'bad_continuous_route' };
  for (let i = 1; i < route.length; i++) {
    const p = widXY(route[i]);
    if (!route.slice(0, i).some(w => {
      const q = widXY(w);
      return Math.max(Math.abs(p.x - q.x), Math.abs(p.y - q.y)) === 1;
    })) return { ok: false, error: 'bad_continuous_route' };
  }
  return { ok: true, route };
}

function startMarch(userid, serverId, armyId, targetWid, options = {}) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  if (require('./city-siege').holdoutBlocksArmyAction(c)) return { ok: false, error: 'holdout_active' };
  const plan = continuousRoute(targetWid, options.continuousWids);
  if (!plan.ok) return plan;
  if (plan.route.length > 1 && !require('./policy').systemPolicies(c)[100388])
    return { ok: false, error: 'continuous_policy_required' };
  const unlockError = armyUnlockError(c, armyId);
  if (unlockError) return { ok: false, error: unlockError };
  const army = (c.armies || []).find((a) => Number(a.armyId) === Number(armyId)) || ensureArmy(c);
  if (!Number(army.base) || !(c.heroes||[]).some(h=>Number(h.id)===Number(army.base)))return {ok:false,error:'army_base_empty'};
  if(Number(army.front)){const error=armyUnlockError(c,armyId,3);if(error)return {ok:false,error};}
  const assigned=['front','middle','base'].map(k=>Number(army[k])||0).filter(Boolean);
  if(new Set(assigned).size!==assigned.length)return {ok:false,error:'duplicate_army_hero'};
  const commandError = armyCommandCheck(c, assigned);
  if (commandError) return { ok: false, error: commandError };
  if ([ARMY_STATE.MARCH, ARMY_STATE.RETURN, ARMY_STATE.DRAW, 8, 9].includes(Number(army.state))) return { ok: false, error: 'army_busy' };
  // 驻守中的部队只能撤回出征地；要塞驻守需先经调动进入要塞转为待命，再从要塞出征。
  if (Number(army.state) === ARMY_STATE.GARRISON) return { ok: false, error: 'garrison_need_recall' };

  const heroes = ['front', 'middle', 'base']
    .map((k) => (c.heroes || []).find((h) => Number(h.id) === Number(army[k])))
    .filter(Boolean);
  if (!heroes.length) return { ok: false, error: 'army_empty' };
  if (heroes.some(h => h.recruitment)) return { ok: false, error: 'army_recruiting' };

  // ★ 出征前不再补兵（2026-12-08）：兵要靠征兵，出征时有多少打多少。
  //   以前这里无条件 refillHero，等于每次出征白送满兵，征兵模块彻底没用。
  //   只把上限口径校正一下（老存档 hpMax 可能是旧公式），并裁剪超过上限的兵。
  const refilled = [];
  for (const h of heroes) {
    const max = heroHpMax(h, c);
    if (Number(h.hpMax) !== max) { h.hpMax = max; refilled.push(`${h.id}:hpMax→${max}`); }
    if ((Number(h.hp) || 0) > max) { h.hp = max; refilled.push(`${h.id}:hp→${max}`); }
  }

  const baseHero=heroes.find(h=>Number(h.id)===Number(army.base));
  if(!baseHero || !(Number(baseHero.hp)>0))return {ok:false,error:'no_soldier'};
  const soldiers = heroes.reduce((a, h) => a + (Number(h.hp) || 0), 0);
  if (soldiers <= 0) return { ok: false, error: 'no_soldier' };

  const from = Number(army.resideWid || army.lastResideWid || c.cityWid);
  let to = Number(targetWid) || 0;
  if (!to) return { ok: false, error: 'bad_wid' };
  if (options.develop) {
    const error = developmentError(c, to);
    if (error) return {ok:false,error};
  }
  const cityTarget=require('./city-siege').at(to,serverId);
  if(cityTarget) {
    const check=require('./city-siege').allowed(cityTarget,to,c);
    if(!check.ok)return check;
  }
  const npcTarget=cityTarget ? null : npcCityAt(to);
  const gateCheck=require('./qunxiong-map').crossing(c,from,to);
  if (!gateCheck.ok) return gateCheck;
  // 玩家自建要塞/采垦场：不是城池，但也不是普通野地。要按建筑耐久打，
  // 不能走“无守军就直接占领地块”的野地分支，否则会出现“要塞还在、地已经易主”。
  const targetFort=!cityTarget&&!npcTarget?require('./fort').at(to,serverId):null;
  if (!options.develop && !npcTarget && !cityTarget && alliedLand(to, userid, serverId)) return {ok:false,error:'friendly_land'};
  const targetInfo = !cityTarget && !npcTarget ? landInfo(to) : null;
  if (targetInfo && targetInfo.terrain === '水域') return { ok: false, error: 'water_land' };
  const targetIsCity = !!targetInfo?.city;
  if (options.nationAssault) {
    const rules = require('./nation-strategies');
    const owner = Number(getLand(to)?.owner) || 0;
    if (npcTarget || cityTarget || targetIsCity || !owner || owner === Number(userid) ||
        !rules.assaultAllowed(c, from, to)) return { ok: false, error: 'invalid_assault' };
  }
  // 停留在自有土地上时，客户端「扫荡」发的目标就是当前所在地块（from===to）：
  // 这不是原地出征，而是原地扫荡，应放行并走 1 秒到达结算；其余同格仍按 same_wid 拒绝。
  const sameTileSweep = to === from && !npcTarget && !targetIsCity && Number((getLand(to) || {}).owner) === Number(userid);
  if (to === from && !sameTileSweep) return { ok: false, error: 'same_wid' };
  if(targetIsCity)return {ok:false,error:'npc_config_missing'};
  if(npcTarget){const check=require('./npc-siege').allowed(npcTarget,serverId,userid,Number(require('./union').unionOfChar(c)?.id)||0);if(!check.ok)return check;}
  // 国家保护/压制：保护郡内沦陷势力领地默认不可连地，只有本国成员或压制发动国可走。
  const nationProtection = require('./nation-protection');
  const protectionRule = targetFort ? {ok:true} : nationProtection.landRule(c, to);
  if (options.suppress) {
    const suppressCheck = nationProtection.canSuppress(c, to);
    if (!suppressCheck.ok) return suppressCheck;
  } else if (!protectionRule.ok) {
    return { ok: false, error: protectionRule.error, needSuppress: !!protectionRule.needSuppress };
  }
  if(!options.suppress&&!npcTarget&&!cityTarget&&!targetFort&&protectedEnemyLand(to,userid,serverId))return {ok:false,error:'land_protected',endTime:landProtectionEnd(getLand(to))};

  // ★ 领地上限（官方口径：名望每 100 点 +1 格）：占无主地/敌方地会 +1 领地，
  //   出征前就要卡死，否则玩家只是白跑一趟再被吞体力。
  //   扫荡自有地、攻打城池/城区/山寨（不新增领地）不受限；连续出征按路线上要占的格数一次算。
  if (!options.suppress && !options.develop && !npcTarget && !cityTarget && !targetFort && !targetIsCity) {
    const routeWids = plan.route.length ? plan.route : [to];
    const acquiring = routeWids.filter((w) => {
      const lw = getLand(Number(w));
      return Number((lw && lw.owner) || 0) !== Number(userid);
    }).length;
    if (acquiring > 0) {
      const limit = landLimit(c);
      const have = landTotal(userid);
      if (have + acquiring > limit) return { ok: false, error: 'land_limit', count: have, limit, acquiring };
    }
  }

  const dist = widDistance(from, to);
  if (dist > MAX_MARCH_DISTANCE) return { ok: false, error: 'too_far' };

  const speed = require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c, army),options.policyAction || '',to) *
    (1 + (!options.policyAction && !options.suppress && !options.develop && Number(getLand(to)?.owner) !== Number(userid) ? require('./union-military-strategy').effect(c, to, 'attackSpeed') : 0));
  const unit = marchUnitTime(speed);
  let secs = marchSeconds(dist, speed);
  const now = Math.floor(Date.now() / 1000);

  const he = require('./hero-energy');
  const energyAction=options.policyAction || (targetInfo && !targetFort && Number(getLand(to)?.owner)===Number(userid) ? 'sweep' : '');
  const energyResult = he.spend(heroes, c, {army,action:energyAction});
  if (!energyResult.ok) return energyResult;

  // ★ 计划任务【行】行军加速（官方 2025-03 更新）：本次行军时间减少 30%，
  //   额外消耗 3 政令 + 每名出征武将 10 点体力。政令/体力不足时降级为普通行军（不扣费、不阻塞出征）。
  const mr = marchRulesCfg();
  const wantAccel = options.marchAccel == null ? army.marchAccel === true : options.marchAccel === true;
  let marchAccel = false, accelSkipped = '';
  if (wantAccel) {
    const extraEnergy = Math.max(0, Number(mr.marchAccelEnergy) || 100000); // 10 点（1点=10000）
    const decreeCost = Math.max(0, Number(mr.marchAccelDecree) || 3);
    const snaps = heroes.map((h) => ({ h, snap: he.snapshot(h, c) }));
    const farmMod = require('./farm'), f = farmMod.ensureFarm(c);
    if (snaps.some((x) => x.snap.value < extraEnergy)) accelSkipped = 'energy_not_enough';
    else if (Number(f.cur) < decreeCost) accelSkipped = 'decree_not_enough';
    else {
      for (const x of snaps) { x.h.energy = x.snap.value - extraEnergy; x.h.energyTime = x.snap.time; }
      farmMod.spendDecree(c, decreeCost);
      marchAccel = true;
      secs = Math.max(1, Math.ceil(secs * 0.7));
    }
  }

  c.marches = Array.isArray(c.marches) ? c.marches : [];
  const id = nextMarchSeqId(c, options.previousMarchId);
  // 出征计划三选一：停留 / 返回（虎符秒回）/ 返回后征兵，彼此互斥。
  // 原地在自家地块扫荡必须「停留」，此时压掉「回」；其余按部队/本次出征设置。
  const wantStay = options.stayAfterBattle == null ? army.stayAfterBattle === true : options.stayAfterBattle === true;
  const wantBack = options.backAfterBattle == null ? army.backAfterBattle === true : options.backAfterBattle === true;
  const noStay = options.suppress === true || options.nationAssault === true || protectionRule.noStay === true;
  const backAfterBattle = sameTileSweep ? false : wantBack;
  const stayAfterBattle = sameTileSweep ? !noStay : (backAfterBattle ? false : (noStay ? false : wantStay));
  const march = {
    id,
    policyRetreatRefund: require('./policy-effects').retreatEnergyRefund(c,army,energyResult.energyCost),
    originWid: from,
    stayAfterBattle,
    backAfterBattle,
    recruitAfterReturn: !options.siegeDelegated && army.recruitAfterReturn === true,
    buildAfterConquer: !options.siegeDelegated && army.buildAfterConquer === true,
    marchAccel,
    originArmy: { state: Number(army.state) || 0, lastResideWid: Number(army.lastResideWid) || c.cityWid,
      stayWid: Number(army.stayWid) || 0, isStay: Number(army.isStay) || 0 },
    marchType: 1,
    // 出发时目标地块已归自己 = 客户端「扫荡」指令（原地扫荡/扫自家地）。
    // 到点结算只对扫荡单才允许把自己地当守军再打一遍。
    sweepTarget: energyAction === 'sweep' && options.develop !== true,
    develop: options.develop === true,
    nationAssault: options.nationAssault === true,
    suppress: options.suppress === true,
    suppressNation: options.suppress ? Number((require('./nation').ofChar(c) || {}).unionId) || 0 : 0,
    armyId: Number(army.armyId),
    userid: Number(userid),
    targetWid: to,
    lastWid: from,
    curWid: from,
    beginTime: now,
    endTime: now + secs,
    pathId: id,
    distance: Math.round(dist * 10) / 10,
    speed,
    unitTime: unit,
    shiqi: armyMoraleAt(c,army,to,now+secs),
  };
  if (plan.route.length > 1) march.continuousWids = plan.route.slice(1);
  require('./march-appearance').depart(c, army, from);
  c.marches.push(march);
  c.taskCounters = c.taskCounters || {};
  c.taskCounters.expedition = (Number(c.taskCounters.expedition) || 0) + 1;

  army.shiqi = march.shiqi;
  army.state = ARMY_STATE.MARCH;
  army.policySortieFirst = 1;
  army.targetWid = to;
  army.beginTime = now;
  army.endTime = now + secs;
  army.speed = speed * 100;      // Tb_army.speed 存 ×100（原服 252 → 25200）
  // last_reside_wid 是部队归属地（主城/要塞），不能随出发地（野地）漂移，
  // 否则回城/返程判定会跟着错。
  if (!Number(army.lastResideWid)) army.lastResideWid = Number(from) || Number(c.cityWid);
  // 出征时清掉驻守/停留痕迹：stay_wid/is_stay 留着会让客户端把行军队列
  // 同时画成「驻守中」。
  army.stayWid = 0;
  army.isStay = 0;
  army.resideWhenFinish = 0;
  army.behavior = options.develop === true ? 3 : 0;
  army.armyEvent = '';
  saveChars(c);

  return { ok: true, char: c, army, march, distance: march.distance, speed, seconds: secs, refilled,
    marchAccel, accelSkipped };

  });
}

/** 一条 Tb_real_march 行（28 列，字段含义见 schema 列名） */
function marchRowOf(m) {
  return [
    Number(m.id), 1, Number(m.armyId), Number(m.userid),
    Number(m.targetWid), Number(m.lastWid), Number(m.curWid), 0, Number(m.beginTime),
    Number(m.targetWid), 1, String(m.distance), Number(m.endTime) - Number(m.beginTime), 0,
    Number(m.beginTime), Number(m.endTime), Number(m.pathId),
    '0', String(m.distance), String(m.shiqi ?? moraleRules.RULES.initial), Number(m.beginTime),
    '0', 0, '0', 0, '0', Number(m.unitTime) || 14, 0,
  ];
}

/** 一条 Tb_real_march_path 行（9 列） */
function marchPathRowOf(m) {
  return [
    Number(m.pathId) || Number(m.id), Number(m.userid), 1, Number(m.armyId),
    Number(m.lastWid), Number(m.targetWid), Number(m.beginTime),
    `[[${m.lastWid},${m.targetWid}]]`, 0,
  ];
}

/**
 * 把武将兵力补满，并把 hpMax 一并校正到 Tb_hero 下发的口径。
 *
 * ★ 2026-12-03：兵力上限按等级算（1级=100，每级+100），补兵必须同步改 hpMax。
 *   之前写死 1000 保底，1 级武将显示 1000 兵，等级与兵力对不上。
 */
function refillHero(h, c) {
  if (!h) return;
  const max = heroHpMax(h, c);
  h.hpMax = max;
  h.hp = max;
  h.wounded = 0;
  h.dead = 0;
  h.hurtEndTime = 0;
}

/**
 * 战后处理：只校正上限，**不再免费补兵**。
 *
 * ★ 2026-12-08 用户确认：战损要靠征兵补（花木/铁/粮），否则征兵永远是摆设。
 *   只有「伤兵」会随部队回城自动转回兵力（resolveBattle / callBackArmy 里处理），
 *   那是原服的伤兵机制，不属于免费补兵。
 *   2026-12-03 曾在这里无条件补满，导致玩家兵力永远满、征兵点了没反应。
 */
function refreshArmyTroops(c, army) {
  if (!c || !army) return;
  for (const k of ['front', 'middle', 'base']) {
    const h = (c.heroes || []).find((x) => Number(x.id) === Number(army[k]));
    if (!h) continue;
    const max = heroHpMax(h, c);
    h.hpMax = max;
    if ((Number(h.hp) || 0) > max) h.hp = max;
  }
}

/** 运维/GM 专用：把部队补满到上限（游戏内逻辑不再自动调用，避免绕过征兵） */
function refillArmyFull(c, army) {
  if (!c || !army) return [];
  const out = [];
  for (const k of ['front', 'middle', 'base']) {
    const h = (c.heroes || []).find((x) => Number(x.id) === Number(army[k]));
    if (h) { refillHero(h, c); out.push(h); }
  }
  return out;
}

function isArmyFort(c,wid) {
  const f=require('./fort').get(c,wid);
  return !!((f && !Number(f.endTime) && !require('./fort').camp(f)) || require('./shared-fort').sharedFor(c,wid) || ownedWildFort(c,wid));
}

function validArmyHome(c,wid) {
  const id=Number(wid)||0;
  if(!id)return false;
  if(id===Number(c.cityWid))return true;
  if((c.subcities||[]).some(s=>Number(s.wid||s.cityWid)===id&&!Number(s.endTime)))return true;
  if(require('./siege-camp').at(id))return require('./siege-camp').ownedFor(c,id);
  return isArmyFort(c,id);
}

// 出发时若就在有效据点，以实际出发据点为归属；野外出发则沿用记录的归属。
function armyMarchHome(c, army, march) {
  const candidates = [march && march.originWid, march && march.originArmy && march.originArmy.lastResideWid,
    army && army.lastResideWid, c.cityWid];
  return candidates.map(Number).find(w => validArmyHome(c,w)) || Number(c.cityWid);
}

function beginOriginReturn(c,army,m,wid) {
    // 战后不选择「停」时返回归属地（主城/要塞），不是出发的野地：
    // 从主城→地1→地2停留→打地3关停，打完要回主城，而不是回地2。
    const origin = armyMarchHome(c, army, m);
    const autoRecruit = require('./army-return-plan').city(c,origin) &&
      (m.recruitAfterReturn === true || army.autoRecruitFull === true);
    const distance = widDistance(wid, origin);
    const speed = require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c, army),'retreat');
    const unitTime = marchUnitTime(speed);
    const now = Math.floor(Date.now() / 1000);
    c.marches = c.marches || [];
    const id = nextMarchSeqId(c, m.id);
    const returnMarch = { id, pathId: id, marchType: 2, autoReturn: true, autoRecruit,
      armyId: army.armyId, userid: c.userid, lastWid: wid, curWid: wid,
      targetWid: origin, originWid: origin, originArmy: m.originArmy,
      beginTime: now, endTime: now + marchSeconds(distance, speed),
      distance: Math.round(distance * 10) / 10, speed, unitTime, shiqi: armyMoraleAt(c,army,origin,now,true) };
    c.marches.push(returnMarch);
    army.state = ARMY_STATE.RETURN;
    army.resideWid = wid;
    army.lastResideWid = origin;
    army.targetWid = origin;
    army.beginTime = returnMarch.beginTime; army.endTime = returnMarch.endTime;
    army.stayWid = 0; army.isStay = 0; army.resideWhenFinish = 0;
    return returnMarch;
}

/** 计划【回】虎符秒回的单次费用（march_rules.instantReturnHufu，默认 20）。 */
function instantReturnCost() {
  return Math.max(0, Number(marchRulesCfg().instantReturnHufu) || 20);
}
// 普通返程和虎符秒回共用落城征兵处理，征兵仍进入正常队列。
function recruitAfterArrival(c, army, destination, enabled, changed) {
  const plans = require('./army-return-plan');
  if (!army || !enabled || !plans.city(c, destination) || require('./siege-camp').at(destination)) return null;
  tickRes(c, {persist:false});
  const settled = require('./recruitment').settle(c, heroHpMax);
  const r = plans.recruitOnArrival(c, army, heroHpMax, recruitUnitCost, canUseCityReserve);
  for (const h of [...settled, ...r.changed]) if (!changed.includes(h)) changed.push(h);
  return {total:r.total, reasons:r.reasons};
}
/**
 * 计划【回】撤退立即返回：部队结束当前行为、进入返回状态时，扣 20 虎符直接落回
 * 所属建筑（主城/要塞），不再走返程行军。虎符不足时返回 null（调用方降级普通返程）。
 */
function tryInstantReturn(c, army, m) {
  if (!c || !army) return null;
  const cost = instantReturnCost();
  const res = ensureRes(c);
  if (Number(res.hufu || 0) < cost) return null;
  res.hufu = Number(res.hufu || 0) - cost;
  const destination = armyMarchHome(c, army, m);
  const camps=require('./siege-camp');
  const changed=camps.ownedFor(c,destination)?(camps.settle(c,army,destination),[]):settleHome(c,army,destination);
  const autoRecruit = recruitAfterArrival(c, army, destination,
    m?.recruitAfterReturn === true || army.recruitAfterReturn === true || army.autoRecruitFull === true, changed);
  if (army.recruitAfterReturn) army.recruitAfterReturn = false;
  return { cost, origin: destination, to: destination, hufu: Number(res.hufu || 0), changed, autoRecruit };
}

/** 行军到达：结算战斗 + 部队落位 */
// ★ 玩家领地耐久（拆迁机制）：攻打敌方领地先打赢守军，再按存活武将的攻城值(拆迁值)扣领地耐久；
//   耐久降到 0 才易主，否则土地仍归原主、部队返程。无主地/自己地维持原来的直接占领逻辑。
const LAND_DURABILITY_MAX = 100;
function landDurabilityOf(land,wid=0){
  const owner=land&&Number(land.owner), sid=Number(land?.serverId)||1;
  const c=owner&&wid ? allChars()[key(owner,sid)] : null;
  const bonus=c ? require('./policy-effects').landDurabilityBonus(c,Number(wid)) +
    (require('./nation-strategies').fortification(c, Number(wid)) ? 100 : 0) : 0;
  const oldBonus=Number(land?.policyDurabilityBonus)||0;
  const max=Math.max(1,(Number(land?.durabilityMax)||LAND_DURABILITY_MAX)-oldBonus+bonus);
  const cur=land&&land.durability!=null?Number(land.durability)-oldBonus+bonus:max;
  return {cur:Math.max(0,Math.min(max,cur)),max,bonus};
}
function armySiegeValue(char, army, result, target=0){
  const liveOf=id=>(char.heroes||[]).find(x=>Number(x.id)===Number(id));
  const siegeEffects=result?[...(result.preBattle?.a||[]),...(result.roundsLog||[]).flatMap(r=>r.events||[])].filter(e=>e.attr==='siege'):[];
  const list=result&&Array.isArray(result.heroSnapshot)&&result.heroSnapshot.length
    ? result.heroSnapshot.map(h=>({id:h.id,level:h.level}))
    : ['front','middle','base'].map(k=>army&&army[k]).filter(Boolean).map(id=>{const h=liveOf(id);return h?{id:h.id,level:h.level}:null;}).filter(Boolean);
  let total=0;
  const titleTb=require('./hero-titles').bonus(list.map(it=>liveOf(it.id)).filter(Boolean));
  const titleSiege=Number(titleTb&&titleTb.bonus&&titleTb.bonus.siege)||0;
  for(const it of list){
    const live=liveOf(it.id); if(!live||Number(live.hp)<=0) continue;
    const base=(Number((require('./hero-attributes').stats({...live,level:it.level})||{}).siege)||0)+titleSiege;
    const val=Math.max(base,...siegeEffects.filter(e=>Number(e.target)===Number(it.id)).map(e=>Number(e.value)||0));
    total+=Math.max(0,Number(val)||0);
  }
  return require('./policy-effects').siegeValue(char,army,total,target) +
    require('./union-military-strategy').effect(char, target, 'siege');
}
/** 我方占领某块地后，把仍停留/驻守在该格上的其他玩家部队遣返（避免敌方部队留在已易主的土地上） */
function evictArmiesFromLand(wid, newOwnerUid, serverId){
  return landScope.run(serverId, () => {
  const out=[];
  for(const [,ch] of Object.entries(allChars())){
    if(Number(ch.serverId)!==Number(serverId)||Number(ch.userid)===Number(newOwnerUid)) continue;
    for(const army of ch.armies||[]){
      const st=Number(army.state), at=Number(army.resideWid);
      if(at!==Number(wid)) continue;
      if(![ARMY_STATE.IDLE,ARMY_STATE.STAY,ARMY_STATE.GARRISON].includes(st)) continue;
      const retreat=callBackArmy(ch.userid,ch.serverId,army.armyId,{ defeat: true });
      out.push({char:ch,army,retreat});
    }
  }
  return out;

  });
}
function arriveMarch(c, army, m, computedWaves) {
  return landScope.run(c?.serverId, () => {
  const now=Math.floor(Date.now()/1000), returning=Number(m.marchType)===2;
  if (army && !returning) army.shiqi=armyMoraleAt(c,army,Number(m.targetWid),now);
  const result=arriveMarchInternal(c,army,m,computedWaves);
  if (army && !returning && (result.battleIds?.length || result.battleId)) {
    army.moraleBonus=Number(army.state)===ARMY_STATE.IDLE ? 0 :
      moraleRules.afterBattle(army.moraleBonus,result.result,result.power,result.enemyPower);
    for(const next of [result.returnMarch,result.nextBattleMarch,result.nextMarch]) {
      if(next) next.shiqi=armyMoraleAt(c,army,Number(next.targetWid),Number(next.endTime)||now,Number(next.marchType)===2);
    }
    if (Number(army.state)!==ARMY_STATE.IDLE)
      army.shiqi=armyMoraleAt(c,army,Number(army.resideWid)||Number(m.targetWid),now);
  } else if (army && returning && result.outside) {
    army.shiqi=armyMoraleAt(c,army,Number(m.targetWid),now);
  }
  return result;

  });
}
function arriveMarchInternal(c, army, m, computedWaves) {
  return landScope.run(c?.serverId, () => {
  const wid = Number(m.targetWid);
  if (m.garrison) {
    if (!army) return {ok:true,skipped:true,reason:'army_not_found',wid};
    const error=garrisonTargetError(c,wid);
    if(error) return {ok:true,skipped:true,reason:error,wid,level:landLevel(wid),
      returnMarch:beginOriginReturn(c,army,m,wid)};
    completeGarrison(c,army,wid);
    return {ok:true,garrison:true,outside:true,win:false,skipped:true,wid,level:landLevel(wid)};
  }

  if (m.farmAction) return require('./farm').onArrival(c, army, m);
  if (m.develop || Number(m.marchType) === 79) {
    const error = developmentError(c, wid), land = getLand(wid);
    if (error) {
      const returnMarch = army ? beginOriginReturn(c, army, m, wid) : null;
      return {ok:true,win:false,skipped:true,reason:error,developed:false,
        previousOwner:0,level:land&&land.level||1,wid,returnMarch,perHero:[]};
    }
    // ★ 开发要走战斗（官方口径：开发2/3/4级地分别打5/6/7级守军）：
    //   战胜守军后土地等级永久+3；失败维持原等级；战平则原地休整后继续打残余守军。
    const baseLevel = Number(land.level) || 1;
    const targetLevel = ({ 2: 5, 3: 6, 4: 7 })[baseLevel] || Math.min(7, baseLevel + 3);
    let result;
    try {
      result = resolveBattle(c, army, wid, targetLevel, m.battleContinuation || {});
    } catch (err) {
      console.error('[WORLD] 开发战斗计算异常：' + (err && err.stack || err));
      const rm = army ? beginOriginReturn(c, army, m, wid) : null;
      return { ok:false, error:'battle_failed', returnMarch:rm, wid, level:baseLevel, armyId: army ? army.armyId : 0 };
    }
    const developed = result.win === true;
    if (developed) {
      tickRes(c);
      land.baseLevel = baseLevel;
      land.level = targetLevel;
      land.developed = true;
      land.developedTime = Math.floor(Date.now()/1000);
      delete land.npcDefenderStates;
      delete land.npcDefenderRecoverAt;
      saveLands();
      tickRes(c);
    }
    const battleId = saveBattle(Number(c.userid), wid, result, {
      serverId: c.serverId, armyId: army ? army.armyId : 0,
      splitWaves: true, joinId: m.battleJoinId || 0, sweep: true, develop: true,
    });
    refreshArmyTroops(c, army);
    let returnMarch = null, nextBattleMarch = null;
    if (army && result.result === 'draw') {
      const now = Math.floor(Date.now()/1000);
      const id = nextMarchSeqId(c, m.id);
      nextBattleMarch = { ...m, id, pathId: id, marchType: 3, lastWid: wid, curWid: wid, targetWid: wid,
        beginTime: now, endTime: now + RESUME_DELAY, distance: 0,
        battleJoinId: result.battleJoinId,
        battleContinuation: { enemy: result.remainingEnemy, defenderStates: result.defenderStates },
        battleRound: (Number(m.battleRound)||0) + 1, develop: true };
      c.marches.push(nextBattleMarch);
      army.state = ARMY_STATE.DRAW;
      army.resideWid = wid; army.targetWid = wid;
      army.lastResideWid = Number(m.originArmy?.lastResideWid) || Number(army.lastResideWid) || c.cityWid;
      army.beginTime = now; army.endTime = now + RESUME_DELAY;
      army.fightCount = (Number(army.fightCount)||0) + 1;
    } else if (army) {
      // ★ 计划【停】完成后停留对开发同样生效：以前这里无条件 beginOriginReturn，
      //   开发打赢后部队马上往回走，客户端画不出停留的部队，玩家以为「停留没生效」。
      if (developed && m.stayAfterBattle === true) {
        army.state = ARMY_STATE.STAY;
        army.resideWid = wid; army.targetWid = wid; army.stayWid = wid;
        army.isStay = 0; army.resideWhenFinish = 0;
      } else {
        returnMarch = beginOriginReturn(c, army, m, wid);
      }
    }
    return { ok:true, win:!!result.win, result:result.result, skipped:false, reason:null,
      developed, previousOwner:Number(c.userid), level:Number(land.level)||1, wid,
      returnMarch, nextBattleMarch,
      battleId: Number(result.battleIds && result.battleIds.length ? result.battleIds[result.battleIds.length-1] : 0) || 0,
      battleIds: result.battleIds || [],
      power: result.soldiersBefore, remain: result.soldiersAfter,
      enemyPower: result.enemyPower, loss: result.myLoss, perHero: result.perHero,
      pvpMerit: Number(result.pvpMerit) || 0 };
  }

  // ★ 63 撤回的返程（marchType=2），或目标就是自家主城：落城，不战斗、不出战报。
  //   没有这个分支，返程队列到点会被当成「攻打主城」，对自己主城发起一场战斗。
  if (Number(m.marchType) === 2 || Number(m.targetWid) === Number(c.cityWid)) {
    let changed = [];
    const plans = require('./army-return-plan');
    const outside = !validArmyHome(c, wid);
    const siegeCamp=require('./siege-camp');
    if(army && m.transfer && outside && !siegeCamp.at(wid)){
      const next=beginOriginReturn(c,army,{...m,autoRecruit:false,
        originArmy:{lastResideWid:army.lastResideWid}},wid);
      return {ok:true,home:false,outside:true,win:false,skipped:true,reason:'home_lost',wid,returnMarch:next,perHero:[]};
    }
    if(army && m.autoReturn && !m.transfer && !m.cancel && !validArmyHome(c,wid)){
      const next=beginOriginReturn(c,army,{...m,autoRecruit:false,recruitAfterReturn:false,
        originArmy:{lastResideWid:c.cityWid}},wid);
      return {ok:true,home:false,outside:true,win:false,skipped:true,reason:'home_lost',wid,returnMarch:next,perHero:[]};
    }
    // 外出时归属地可能已被其他队伍占满，返程到达前再次校验容量。
    if (army && (m.transfer || m.autoReturn) && !siegeCamp.at(wid) && Number(wid)!==Number(c.cityWid)) {
      const shared=require('./shared-fort'), own=require('./fort').get(c,wid), ally=shared.sharedFor(c,wid), wild=ownedWildFort(c,wid);
      const full=wild ? wildFortRemaining(c,wild,army.armyId)<=0 :
        (own && !shared.canEnter(c,c,own,army.armyId)) || (ally && !shared.canEnter(c,ally.char,ally.fort,army.armyId));
      if (full) {
        const next=beginOriginReturn(c,army,{...m,autoRecruit:false,recruitAfterReturn:false,
          originWid:m.transfer?m.originWid:c.cityWid,originArmy:{lastResideWid:c.cityWid}},wid);
        return {ok:true,home:false,outside:true,win:false,skipped:true,reason:'fort_full',wid,returnMarch:next,perHero:[]};
      }
    }
    if(army && siegeCamp.at(wid) && (m.transfer || m.autoReturn)) {
      if(siegeCamp.ownedFor(c,wid)) siegeCamp.settle(c,army,wid);
      else {
        delete army.siegeCamp;
        const next=beginOriginReturn(c,army,{...m,autoRecruit:false,originArmy:{lastResideWid:c.cityWid}},wid);
        return {ok:true,home:true,outside:true,win:false,skipped:true,reason:'camp_lost',wid,returnMarch:next,perHero:[]};
      }
    } else if (army && (m.transfer || (require('./fort').get(c, wid) && !Number(require('./fort').get(c, wid).endTime)))) {
      changed = settleHome(c, army, wid);
    } else if (army && outside) {
      const origin = m.originArmy || {};
      army.state = Number(origin.state) === ARMY_STATE.GARRISON ? ARMY_STATE.GARRISON : ARMY_STATE.STAY;
      army.resideWid = wid;
      army.lastResideWid = Number(origin.lastResideWid) || c.cityWid;
      army.targetWid = wid;
      army.stayWid = wid;
      army.isStay = army.state === ARMY_STATE.GARRISON ? 1 : 0;
      army.resideWhenFinish = army.isStay;
      army.beginTime = 0; army.endTime = 0;
    } else if (army) changed = settleHome(c, army, wid);
    let autoRecruit = null;
    if (army && plans.city(c,wid) && !siegeCamp.at(wid) && !outside && Number(m.marchType) === 2 && (m.autoRecruit || army.autoRecruitFull === true)) {
      autoRecruit = recruitAfterArrival(c, army, wid, true, changed);
    }
    if (army && Number(m.marchType) === 2 && army.recruitAfterReturn) army.recruitAfterReturn = false;
    return {
      ok: true, home: true, outside, win: false, skipped: true, reason: 'return',
      level: 0, wid, power: 0, enemyPower: 0, loss: 0, autoRecruit,
      perHero: changed.map((h) => ({ id: h.id })),
    };
  }

  const level = landLevel(wid);
  const info = landInfo(wid);
  const citySiege=require('./city-siege'), site=citySiege.at(wid,c.serverId);
  const playerCity=site?.char || null;
  const npcCity=playerCity?null:npcCityAt(wid);
  const fortTarget=!site&&!npcCity?require('./fort').at(wid,c.serverId):null;
  const enemyFort=fortTarget&&Number(fortTarget.char.userid)!==Number(c.userid)?fortTarget:null;
  const siege=require('./npc-siege');
  const unionId=Number(require('./union').unionOfChar(c)?.id)||0;
  if(npcCity){const check=siege.allowed(npcCity,c.serverId,c.userid,unionId);if(!check.ok)return {ok:true,skipped:true,win:false,reason:check.error,level,wid,returnMarch:army?beginOriginReturn(c,army,m,wid):null};}
  if(npcCity&&m.siegeRepeat){const heroes=['front','middle','base'].map(k=>(c.heroes||[]).find(h=>Number(h.id)===Number(army[k]))).filter(Boolean);const energy=require('./hero-energy').spend(heroes,c);if(!energy.ok)return {ok:true,skipped:true,win:false,reason:energy.error,level,wid,returnMarch:beginOriginReturn(c,army,m,wid)};}
  if(site) {
    const check=citySiege.allowed(site,wid,c);
    if(!check.ok)return {ok:true,skipped:true,win:false,reason:check.error,level,wid,returnMarch:army?beginOriginReturn(c,army,m,wid):null};
  }
  // Another player may capture the target during this march; recheck before combat.
  if(!m.suppress&&!npcCity&&!site&&!enemyFort&&protectedEnemyLand(wid,c.userid,c.serverId))return {ok:true,skipped:true,win:false,reason:'land_protected',level,wid,returnMarch:army?beginOriginReturn(c,army,m,wid):null};
  if(!npcCity&&!site&&alliedLand(wid,c.userid,c.serverId))return {ok:true,skipped:true,win:false,reason:'friendly_land',level,wid,returnMarch:army?beginOriginReturn(c,army,m,wid):null};

  if (army) {
    // 结算尚未完成时保持出征状态，避免嵌套读取角色将野外位置误修为回城。
    army.state = ARMY_STATE.MARCH;
    army.beginTime = 0;
    army.endTime = 0;
    army.stayWid = 0;
    army.isStay = 0;
    army.resideWhenFinish = 0;
    army.resideWid = wid;
    army.targetWid = wid;
    army.behavior = 0;
    army.armyEvent = '';
  }

  if (info && info.terrain === '水域') {
    if (army) {
      army.resideWid = army.lastResideWid || c.cityWid;
      army.targetWid = 0;
      army.state = ARMY_STATE.IDLE;
    }
    return { ok: true, skipped: true, win: false, reason: '水域', level, wid, power: 0, enemyPower: 0, loss: 0 };
  }

  const defCityOwner=site?citySiege.findChar(citySiege.view(site,wid).ownerUid,c.serverId):null;
  const previousOwner = Number((getLand(wid) || {}).owner) || 0;
  // NPC续战永远读取公共残兵，忽略私人march上的旧副本。
  const prepared=npcCity?siege.prepare(npcCity,c.serverId):null;
  const guards = npcCity ? [] : playerGarrisons(wid, c.serverId, c.userid);
  const enemyOwned = !npcCity && previousOwner && previousOwner !== Number(c.userid)
    && (!getLand(wid).serverId || Number(getLand(wid).serverId) === Number(c.serverId));
  const camp=require('./taishi-camp');
  const taishiHome=!npcCity&&camp.byUid(previousOwner,c.serverId);
  const taishiOwnedLand=!!taishiHome;
  // 官方 2024-09-04：与系统守军战平后，若战平休整倒计时期间守军恢复时间结束，
  // 该部队不会与刚刚恢复满兵力的守军再战，而是自动撤退。
  if (!npcCity && !site && !enemyFort && !guards.length && !m.suppress
      && Number(m.marchType) === 3 && !m.playerGarrison) {
    const lr = getLand(wid) || {};
    const recAt = Number(lr.npcDefenderRecoverAt) || 0;
    if (recAt && recAt <= Math.floor(Date.now() / 1000)) {
      if (lr.npcDefenderStates) { delete lr.npcDefenderStates; saveLands(); }
      const rm = army ? beginOriginReturn(c, army, m, wid) : null;
      return { ok:true, skipped:true, win:false, result:'draw', reason:'land_defender_recovered',
        level, wid, returnMarch: rm, landDefenderChanged: true, landDefenderRecoverAt: 0 };
    }
  }
  // 敌方领地（不是城池/要塞）：即使没有驻守部队，也必须打系统守军。
  // 系统守军：敌方领地必打；无主地 / 第三方领地只要有人在上面驻守，
  // 也要按「先驻守、再系统守军、最后拆耐久」的顺序打，不能只打系统守军就占领。
  const landGuard = !m.suppress && (enemyOwned
    || (guards.length > 0 && Number(previousOwner) !== Number(c.userid)));
  // ★ 2026-12-21：平局休整 300 秒后的续战，必须沿用上一轮剩余的守军（含系统守军残兵）。
  //   旧逻辑只要有驻守/系统守军就整队重建，第 2 轮把守军刷回满兵，弱队永远打不完这块地。
  const cont = (Number(m.marchType) === 3 && m.battleContinuation && m.battleContinuation.enemy
    && Array.isArray(m.battleContinuation.enemy.waves) && m.battleContinuation.enemy.waves.length)
    ? m.battleContinuation : null;
  const battleOptions = prepared || ((guards.length || landGuard)
    ? ((cont && !guards.length) ? cont : garrisonBattleOptions(guards, level, { landGuard, wid }))
    : (enemyOwned || playerCity) ? garrisonBattleOptions([], level)
    : (Number(m.marchType) === 3 && !m.playerGarrison ? (cont || {}) : {}));
  // 只有真实玩家守军才产生武勋；城池警戒所/常驻守军是 NPC，必须排除。
  battleOptions.pvpWaves = guards.map((g, i) => g.npcGuard ? -1 : i).filter(i => i >= 0);
  battleOptions.pvp = battleOptions.pvpWaves.length > 0;
  battleOptions.pvpFort = !!enemyFort;
  // 普通土地：把上次战斗留下的守军残兵带进本场战斗（10 分钟恢复倒计时内所有人共享同一份剩余守军）。
  if (!npcCity && !site && !enemyFort && !guards.length && !taishiOwnedLand) {
    const savedEnemy = defenderOf(wid, level);
    if (Array.isArray(savedEnemy.defenderStates) && savedEnemy.defenderStates.length) {
      battleOptions.enemy = savedEnemy;
      battleOptions.defenderStates = savedEnemy.defenderStates;
    }
  }
  // ★ 敌方领地且没有驻守部队：没有战斗也不出战报，直接按拆迁值拆领地耐久；耐久拆完才占领。
  // 压制（沦陷势力领地）仍是纯拆迁，不触发战斗；普通敌方领地一律走系统守军战斗。
  const emptyEnemyLand = !npcCity && !site && !enemyFort && enemyOwned && !guards.length && m.suppress
    && !(battleOptions.defenderStates && battleOptions.defenderStates.length);
  if (emptyEnemyLand) {
    const land0 = getLand(wid) || {};
    const ds0 = landDurabilityOf(land0,wid);
    const sie0 = armySiegeValue(c, army, null, wid);
    const next0 = Math.max(0, ds0.cur - sie0);
    if (next0 <= 0) {
      const acquired0 = conquerLand(wid, Number(c.userid), level, c.serverId);
      if (acquired0?.refused) {
        const rmRef = army ? beginOriginReturn(c, army, m, wid) : null;
        return { ok:true, win:true, result:'win', level, wid, battleId:0, battleIds:[], previousOwner,
          defenseUpdates:[], landNotCaptured:true, landRefused:acquired0.refused, returnMarch:rmRef, noBattle:true,
          power:armyPower(c,army)||0, remain:armyPower(c,army)||0, enemyPower:0, loss:0, perHero:[] };
      }
      const evicted0 = evictArmiesFromLand(wid, Number(c.userid), c.serverId);
      if (army) {
        army.state = ARMY_STATE.STAY; army.resideWid = wid; army.targetWid = wid; army.stayWid = wid;
        army.isStay = 0; army.resideWhenFinish = 0;
      }
      refreshArmyTroops(c, army);
      return { ok:true, win:true, result:'win', level, wid, battleId:0, battleIds:[], previousOwner,
        defenseUpdates:[], landCaptured:true, evictedArmies:evicted0, noBattle:true,
        landSiege:{ok:true,wid,damage:sie0,durability:ds0.max,max:ds0.max,ownerUid:previousOwner,newOwnerUid:Number(c.userid),captured:true},
        reclaimedDistrict:!!acquired0?.reclaimedDistrict, power:armyPower(c,army)||0, remain:armyPower(c,army)||0, enemyPower:0, loss:0, perHero:[] };
    }
    land0.durabilityTime = Math.floor(Date.now()/1000); land0.durability = next0; land0.durabilityMax = ds0.max; land0.policyDurabilityBonus=ds0.bonus; saveLands();
    const rm0 = army ? beginOriginReturn(c, army, m, wid) : null;
    return { ok:true, win:false, result:'win', level, wid, battleId:0, battleIds:[], previousOwner,
      defenseUpdates:[], landNotCaptured:true, returnMarch:rm0, noBattle:true,
      landSiege:{ok:true,wid,damage:sie0,durability:next0,max:ds0.max,ownerUid:previousOwner,newOwnerUid:previousOwner,captured:false},
      power:0, remain:0, enemyPower:0, loss:0, perHero:[] };
  }
  // ★ 普通出征（非扫荡）到点时目标地块已经归自己：行军途中被己方其他部队先占下，
  //   或服务端重启重放了已结算过的旧行军。这不是扫荡，不能再拿满血守军打一遍并生成重复战报，
  //   按到达自有地直接返程。
  if (!npcCity && !site && !fortTarget && !guards.length && !taishiOwnedLand &&
      !m.suppress && !m.nationAssault && !m.develop && !m.transfer && !m.autoReturn &&
      previousOwner === Number(c.userid) && m.sweepTarget !== true) {
    const rm = army ? beginOriginReturn(c, army, m, wid) : null;
    return { ok: true, skipped: true, win: false, result: 'skipped', reason: 'own_land_after_order',
      level, wid, previousOwner, returnMarch: rm, perHero: [] };
  }
  battleOptions.policyAction = !npcCity && previousOwner === Number(c.userid) ? 'sweep' : '';
  if (npcCity) battleOptions.siegeCityWid = wid;
  if (npcCity && computedWaves) battleOptions.computedWaves = computedWaves;
  let result;
  try {
    result = resolveBattle(c, army, wid, level, battleOptions);
  } catch (err) {
    // 战斗计算异常时不能把部队留在「已触敌、无行军、无战斗」的中间态，
    // 客户端会把它当成模型丢失，表现就是触敌瞬间整队消失。
    console.error('[WORLD] 战斗计算异常：' + (err && err.stack || err));
    const rm = army ? beginOriginReturn(c, army, m, wid) : null;
    return { ok: false, error: 'battle_failed', returnMarch: rm, wid, level, armyId: army ? army.armyId : 0 };
  }
  if(taishiOwnedLand){
    // ★ 2026-12-24 修复：这里原来直接写 serverId（未定义变量），每次打太师营地到 recordDefense 就抛
    //   ReferenceError → 行军结算整单失败每 5 秒重试一次，部队永远卡在行军里，日志刷「行军结算失败」。
    if(taishiHome===camp.CAMP)require('./taishi-runtime').recordDefense(wid,result,c.serverId);
    else require('./taishi-multi-runtime').recordDefense(wid,result,taishiHome,c.serverId);
  }
  // 普通土地战斗后保存守军残兵/伤兵（2026-12-20 官方土地守军恢复规则）：
  //   与守军发生战斗即开始 10 分钟恢复倒计时，期间再战不顺延倒计时；倒计时内所有玩家共享剩余守兵；
  //   倒计时结束仍未被攻下则守军恢复满兵力（阵容配置不变，见 defenderOf / settleLandDefenderRecovery）。
  if (!npcCity && !site && !enemyFort && !guards.length && !taishiOwnedLand) {
    let land = getLand(wid);
    const nowSec = Math.floor(Date.now() / 1000);
    if (result.result !== 'win' && Array.isArray(result.defenderStates) && result.defenderStates.length
        && Number((getLand(wid) || {}).owner || 0) !== Number(c.userid)) {
      if (!land) {
        land = { owner: 0, level: Number(level) || 1, time: nowSec, serverId: Number(c.serverId) || 1 };
        lands()[String(wid)] = land;
      }
      if (Number(land.owner) !== Number(c.userid)) {
        land.npcDefenderStates = result.defenderStates;
        if (!(Number(land.npcDefenderRecoverAt) > nowSec)) land.npcDefenderRecoverAt = nowSec + LAND_DEFENDER_RECOVER_SECONDS;
        delete land.npcDefenderRecoveryDone;
        saveLands();
        result.landDefenderChanged = true;
        result.landDefenderRecoverAt = Number(land.npcDefenderRecoverAt) || 0;
      }
    } else if (result.win && land && !Number(land.owner)) {
      if (land.npcDefenderStates || land.npcDefenderRecoverAt) {
        delete land.npcDefenderStates;
        delete land.npcDefenderRecoverAt;
        delete land.npcDefenderRecoveryDone;
        saveLands();
        result.landDefenderChanged = true;
        result.landDefenderRecoverAt = 0;
      }
    }
  }
  const defenseUpdates = guards.length ? settlePlayerGarrisons(guards, result) : [];
  let fortSiege=null;
  if(enemyFort&&result.win){
    const fort=require('./fort');
    const siegeEffects=[...(result.preBattle?.a||[]),...(result.roundsLog||[]).flatMap(r=>r.events||[])].filter(e=>e.attr==='siege');
    const titleTb=require('./hero-titles').bonus((result.heroSnapshot||[]).map(h=>(c.heroes||[]).find(x=>Number(x.id)===Number(h.id))).filter(Boolean));
    const titleSiege=Number(titleTb&&titleTb.bonus&&titleTb.bonus.siege)||0;
    const value=(result.heroSnapshot||[]).reduce((sum,h)=>{
      const live=(c.heroes||[]).find(x=>Number(x.id)===Number(h.id));
      if(!live||Number(live.hp)<=0)return sum;
      const base=require('./hero-attributes').stats({...live,level:h.level}).siege+titleSiege;
      return sum+Math.max(base,...siegeEffects.filter(e=>Number(e.target)===Number(h.id)).map(e=>Number(e.value)||0));
    },0);
    const effects=require('./policy-effects');
    const hit=fort.damage(enemyFort.char,enemyFort.fort,
      effects.siegeValue(c,army,value,wid)*effects.facilityDamageMultiplier(enemyFort.char,wid));
    fortSiege={...hit,ownerUid:Number(enemyFort.char.userid)||0,ownerName:enemyFort.char.name||'',
      name:enemyFort.fort.name||'要塞',wid,fort:true};
    if(hit.destroyed){
      const gone=fort.destroy(enemyFort.char,enemyFort.fort);
      fortSiege.removedBuildIds=(gone.removedBuilds||[]).map(b=>Number(b.id)).filter(Boolean);
      fortSiege.releasedWid=wid;
    }
    saveChars(c);
    result.fortSiege=fortSiege;
    if(result.waveReports?.length)result.waveReports[result.waveReports.length-1].fortSiege=fortSiege;
  }
  let npcResult=null;
  if(npcCity){
    const siegeEffects=[...(result.preBattle?.a||[]),...(result.roundsLog||[]).flatMap(r=>r.events||[])].filter(e=>e.attr==='siege');
    const titleTb=require('./hero-titles').bonus((result.heroSnapshot||[]).map(s=>(c.heroes||[]).find(h=>Number(h.id)===Number(s.id))).filter(Boolean));
    const titleSiege=Number(titleTb&&titleTb.bonus&&titleTb.bonus.siege)||0;
    const siegeValue=(result.heroSnapshot||[]).reduce((n,snapshot)=>{
      const h=(c.heroes||[]).find(h=>Number(h.id)===Number(snapshot.id));if(!h||Number(h.hp)<=0)return n;
      const base=require('./hero-attributes').stats({...h,level:snapshot.level}).siege+titleSiege;
      const value=Math.max(base,...siegeEffects.filter(e=>Number(e.target)===Number(h.id)).map(e=>Number(e.value)||0));
      return n+value;
    },0);
    // Only a possible ownership change requires settling every member's old
    // production. Most hits only reduce durability or leave defenders alive.
    const possibleCapture=siege.allianceOwned(npcCity)&&result.win
      && Number(prepared.state.durability)<=Math.max(0,Math.floor(require('./policy-effects').siegeValue(c,army,siegeValue,wid)));
    const productionUnions=possibleCapture
      ? [...new Set([Number(prepared.state.unionId)||0,Number(unionId)||0].filter(Boolean))] : [];
    const productionMembers=productionUnions.flatMap(id=>{
      const u=require('./union').getUnion(id);
      return u&&Number(u.serverId)===Number(c.serverId)?require('./union').membersOf(id):[];
    });
    for(const member of productionMembers)tickRes(member,{persist:false});
    npcResult=siege.apply(npcCity,c.serverId,c.userid,unionId,prepared,result,require('./policy-effects').siegeValue(c,army,siegeValue,wid));
    if(npcResult.captured&&productionMembers.length){
      for(const member of productionMembers)tickRes(member,{persist:false});
      saveCharsSoon(100);
      npcResult.productionUids=productionMembers.map(member=>member.userid);
    }
    // 野外要塞的资源与历史占领记录使用同一份归属数据。
    if(npcCity.wildFort&&npcResult.captured){
      conquerLand(wid,c.userid,level,c.serverId,{npcFort:true});
      if(Number(prepared.state.ownerUid)&&Number(prepared.state.ownerUid)!==Number(c.userid))
        result.evictedArmies=evictArmiesFromLand(wid,c.userid,c.serverId);
    }
    if(npcResult.captured) {
      require('./leaderboard').powerChanged(c);
      const oldUid = Number(prepared.state.ownerUid) || 0;
      if(oldUid && oldUid !== Number(c.userid)) require('./leaderboard').powerChanged(getCharacter(oldUid,c.serverId));
    }
    if(npcResult.captured && !npcCity.wildFort && Number(npcCity.city_type)===8 && Number(npcCity.param)<70000)
      require('./leaderboard').record(c, 'siege');
    if (npcResult) require('./renown').record(c, {cityDamage:npcResult.damage, siegeDamage:npcResult.damage, cityKills:result.enemyLoss});
    result.npcSiege=npcResult;
    // 拆迁与占领结果只附在最后一场，前面的守军战报显示胜利并共用 join_id。
    if (result.waveReports?.length) result.waveReports[result.waveReports.length - 1].npcSiege = npcResult;
  }
  let playerSiege=null, cityChanged=[];
  if(site && result.win) {
    const siegeEffects=[...(result.preBattle?.a||[]),...(result.roundsLog||[]).flatMap(r=>r.events||[])].filter(e=>e.attr==='siege');
    const titleTb=require('./hero-titles').bonus((result.heroSnapshot||[]).map(h=>(c.heroes||[]).find(x=>Number(x.id)===Number(h.id))).filter(Boolean));
    const titleSiege=Number(titleTb&&titleTb.bonus&&titleTb.bonus.siege)||0;
    const value=(result.heroSnapshot||[]).reduce((sum,h)=>{
      const live=(c.heroes||[]).find(x=>Number(x.id)===Number(h.id));
      if(!live||Number(live.hp)<=0)return sum;
      const base=require('./hero-attributes').stats({...live,level:h.level}).siege+titleSiege;
      return sum+Math.max(base,...siegeEffects.filter(e=>Number(e.target)===Number(h.id)).map(e=>Number(e.value)||0));
    },0);
    const applied=citySiege.apply(site,wid,c,value,m.beginTime);
    if(applied.captured && !applied.district && (applied.fallen || applied.destroyed))
      require('./leaderboard').record(c, 'siege');
    cityChanged=applied.changed||[];
    const {changed,...summary}=applied;
    playerSiege=summary;result.playerSiege=summary;
    if(result.waveReports?.length)result.waveReports[result.waveReports.length-1].playerSiege=summary;
  }
  const battleId = saveBattle(Number(c.userid), wid, result, { pvpAttacker:guards.length||playerCity||enemyFort||enemyOwned ? {uid:c.userid,name:c.name,serverId:c.serverId} : null,
    serverId:c.serverId, pvpGuards:guards, pvpCity:!!playerCity, pvpCityOwner:defCityOwner||playerCity, armyId: army ? army.armyId : 0,
    pvpCityName:playerCity?(site.main?(playerCity.name||''):(site.site?.name||'')):'',
    pvpFort:enemyFort?enemyFort.fort:null,
    pvpDefender:defCityOwner||playerCity||enemyFort?.char||(previousOwner&&previousOwner!==Number(c.userid)?getCharacter(previousOwner,c.serverId):null)||null,
    splitWaves: true, joinId: m.battleJoinId || 0,
    sweep: !npcCity && previousOwner === Number(c.userid) });
  for (let i=0;i<defenseUpdates.length;i++) {
    const d=defenseUpdates[i], wave=result.waveReports?.[i];
    if (!wave || d.npcGuard) continue;
    wave.pvpMerit = Number(d.merit) || 0;
    // saveBattle 已经先把攻方战报写入 journal；这里只把后补的武勋增量也写 journal，
    // 不再为此触发整份 146MB 战报文件重写。
    if (result.battleIds?.[i]) patchBattle(result.battleIds[i], { pvpMerit: wave.pvpMerit });
    const meta={attackerUid:c.userid,attackerName:c.name,defenderUid:d.char.userid,defenderName:d.char.name,serverId:c.serverId,city:!!playerCity,
      cityName:playerCity?(site.main?(playerCity.name||''):(site.site?.name||'')):'',fort:!!enemyFort,fortName:enemyFort?.fort?.name||''};
    const id=storeBattle(d.char.userid,wid,wave,{armyId:d.army.armyId,joinId:result.battleJoinId,pvp:meta,pvpCombat:true,serverId:d.char.serverId,defenderView:true,deferSave:true});
    d.battleIds=[id];
  }
  let cityDefenseReportId=0;
  if (playerCity && !guards.length) {
    cityDefenseReportId=storeBattle((defCityOwner||playerCity).userid,wid,result,{armyId:0,joinId:result.battleJoinId,
      pvp:{attackerUid:c.userid,attackerName:c.name,defenderUid:(defCityOwner||playerCity).userid,defenderName:(defCityOwner||playerCity).name,serverId:c.serverId,city:true},
      defenderView:true,deferSave:true});
  } else if (enemyFort && !guards.length) {
    cityDefenseReportId=storeBattle(enemyFort.char.userid,wid,result,{armyId:0,joinId:result.battleJoinId,
      pvp:{attackerUid:c.userid,attackerName:c.name,defenderUid:enemyFort.char.userid,defenderName:enemyFort.char.name,
        serverId:c.serverId,city:false,fort:true,fortName:enemyFort.fort.name||'要塞'},
      defenderView:true,deferSave:true});
  }
  result.cityDefenseUid=defCityOwner?.userid||enemyFort?.char.userid||0;
  // 防守方战报和上述武勋 patch 都已逐条追加 journal，不再排 146MB 全量写。
  if (result.win) {
    if(!npcCity && !playerCity && !enemyFort) {
      if (m.nationAssault) {
        result.nationAssault = true;
        result.landNotCaptured = true;
      } else if (m.suppress) {
        // 压制只把沦陷势力领地变成“可连地”，不改变归属，不触发占领。
        result.suppressed = require('./nation-protection').markSuppressed(c.userid, c.serverId, wid) === true;
      } else {
        const landNow0 = getLand(wid) || {};
        const prevNum = Number(landNow0.owner) || 0;
        const isEnemyLand = prevNum && prevNum !== Number(c.userid) && (!landNow0.serverId || Number(landNow0.serverId) === Number(c.serverId));
        if (isEnemyLand) {
          // 敌方领地：先扣领地耐久（拆迁值），耐久归零才易主
          const durState = landDurabilityOf(landNow0,wid);
          const siegeVal = armySiegeValue(c, army, result, wid);
          const nextDur = Math.max(0, durState.cur - siegeVal);
          result.siegeValue = siegeVal;
          if (nextDur > 0) {
            landNow0.durabilityTime = Math.floor(Date.now()/1000); landNow0.durability = nextDur; landNow0.durabilityMax = durState.max; landNow0.policyDurabilityBonus=durState.bonus; saveLands();
            result.landNotCaptured = true;
            result.landSiege = {ok:true,wid,damage:siegeVal,durability:nextDur,max:durState.max,ownerUid:prevNum,newOwnerUid:prevNum,captured:false};
          } else {
            const acquired=conquerLand(wid, Number(c.userid), level, c.serverId);
            if(acquired?.refused){
              result.landCaptured = false;
              result.landNotCaptured = true;
              result.landRefused = acquired.refused;
              result.landSiege = null;
            }else{
              if(acquired?.reclaimedDistrict)result.reclaimedDistrict=true;
              result.landCaptured = true;
              result.landSiege = {ok:true,wid,damage:siegeVal,durability:durState.max,max:durState.max,ownerUid:prevNum,newOwnerUid:Number(c.userid),captured:true};
              result.evictedArmies = evictArmiesFromLand(wid, Number(c.userid), c.serverId);
            }
          }
          // 分波战报在拆迁结算之前就已落库，这里把地块结算结果回写到最后一条战报，
          // 否则「打赢守军但耐久没拆完」也会显示「成功占领」。
          if (result.battleIds && result.battleIds.length) {
            patchBattle(result.battleIds[result.battleIds.length - 1], {
              landSiege: result.landSiege || null,
              landNotCaptured: !!result.landNotCaptured,
              landCaptured: !!result.landCaptured,
              siegeValue: Number(result.siegeValue) || 0,
            });
          }
        } else {
          const acquired=conquerLand(wid, Number(c.userid), level, c.serverId);
          if(acquired?.reclaimedDistrict)result.reclaimedDistrict=true;
          // 普通无主地的战报在占领前已写入，回填实际归属结果。
          // 扫荡不算新占领；到达时领地已满则不能显示占领成功。
          if (acquired?.refused) {
            result.landNotCaptured = true;
            result.landRefused = acquired.refused;
          } else if (previousOwner !== Number(c.userid) && Number(acquired?.owner) === Number(c.userid)) {
            result.landCaptured = true;
          }
          if (result.battleIds?.length && (result.landCaptured || result.landNotCaptured)) {
            patchBattle(result.battleIds[result.battleIds.length - 1], {
              landCaptured: !!result.landCaptured, landNotCaptured: !!result.landNotCaptured,
            });
          }
        }
      }
    }
    // ★ 计划任务【筑】出征并筑城：占领成功后自动在该地块开工建造要塞
    //   （扣资源/建筑点，走与协议 52 完全相同的 fort.build）。失败只记原因，不影响行军结算。
    if (m.buildAfterConquer === true && !result.landNotCaptured && !result.suppressed &&
        !npcCity && !playerCity && !enemyFort && previousOwner !== Number(c.userid)) {
      try {
        const fortMod = require('./fort');
        const fortCfgId = Number(require('../data/fort_native.json').fort?.id) || 1;
        const fb = fortMod.build(Number(c.userid), Number(c.serverId), wid, fortCfgId, '要塞');
        if (fb.ok) result.autoFort = { fort: fb.fort, wid };
        else result.autoFortError = fb.error || 'build_failed';
      } catch (e) {
        result.autoFortError = 'build_failed';
        try { require('./logger').system('出征并筑城失败：' + (e && e.message), { level: 'error' }); } catch (_) {}
      }
    }
    if (army && !playerCity && !enemyFort && !result.landNotCaptured) {
      // ★ 占领后是「停留」不是「待命」：部队人还在地块上。
      //   原服 state=5 的部队就是这种形态（reside_wid=目标地、last_reside_wid=主城、
      //   target_wid 保留、begin/end=0、is_stay=0），客户端显示「停留」。
      army.state = ARMY_STATE.STAY;
      army.resideWid = wid;
      army.targetWid = wid;
      army.stayWid = wid;
      army.isStay = 0;
      army.resideWhenFinish = 0;
    }
  }
  refreshArmyTroops(c, army);
  let returnMarch = null;
  let nextBattleMarch = null;
  let nextMarch = null;
  let continuousStopped = '';
  // 出征计划【回】：胜利后用虎符立即落城（不再走返程行军）。
  // 只有胜利且无下一段连续出征时才触发；虎符不足则降级为普通返程。
  let instantReturn = null;
  // 计划【回】：结束当前行为进入返回状态时，扣 20 虎符直接落回所属建筑；虎符不足降级普通返程。
  const finishWithReturn = () => {
    if (army && m.backAfterBattle === true) {
      const inst = tryInstantReturn(c, army, m);
      if (inst) { instantReturn = inst; return; }
    }
    returnMarch = beginOriginReturn(c, army, m, wid);
  };
  const remainingRoute = Array.isArray(m.continuousWids) ? m.continuousWids : [];
  if (army && result.win && !m.nationAssault && !playerCity && !enemyFort && (!npcResult || npcResult.captured) && remainingRoute.length) {
    const nextWid = Number(remainingRoute[0]);
    const nextLand = getLand(nextWid);
    const alreadyOwned = nextLand && Number(nextLand.owner) === Number(c.userid)
      && (!nextLand.serverId || Number(nextLand.serverId) === Number(c.serverId));
    const step = alreadyOwned ? { ok: false, error: 'friendly_land' } : startMarch(
      c.userid, c.serverId, army.armyId, nextWid, {
        stayAfterBattle: m.stayAfterBattle, backAfterBattle: m.backAfterBattle,
        develop: m.develop, previousMarchId: m.id
      });
    if (step.ok) {
      nextMarch = step.march;
      // 返程仍回到整条路线的出发点。
      nextMarch.originWid = Number(m.originWid) || wid;
      nextMarch.originArmy = m.originArmy;
      if (remainingRoute.length > 1) nextMarch.continuousWids = remainingRoute.slice(1);
    } else continuousStopped = step.error || 'invalid_target';
  }
  if (army && result.result === 'draw') {
    const now = Math.floor(Date.now() / 1000);
    const id = nextMarchSeqId(c, m.id);
    nextBattleMarch = { ...m, id, pathId: id, marchType: 3, siegeRepeat:false,
      lastWid: wid, curWid: wid, targetWid: wid,
      beginTime: now, endTime: now + RESUME_DELAY, distance: 0,
      battleJoinId: result.battleJoinId, playerGarrison: !!(enemyOwned || playerCity || guards.length),
      battleContinuation: { enemy: result.remainingEnemy, defenderStates: result.defenderStates },
      battleRound: (Number(m.battleRound) || 0) + 1 };
    c.marches.push(nextBattleMarch);
    army.state = ARMY_STATE.DRAW;
    army.resideWid = wid; army.targetWid = wid;
    army.lastResideWid = Number(m.originArmy?.lastResideWid) || Number(army.lastResideWid) || c.cityWid;
    army.beginTime = now; army.endTime = now + RESUME_DELAY;
    army.fightCount = (Number(army.fightCount) || 0) + 1;
  } else if (nextMarch) {
    // 下一段已创建，保留出征状态。
  } else if (army && result.autoFort) {
    // 计划【筑】筑城成功：部队留在刚开工的要塞地块上当守卫，不返程、不触发秒回。
  } else if (army && result.win && m.backAfterBattle === true) {
    // ★ 出征计划【回】：胜利后扣虎符即时落城，不再慢走返程、也不停留（虎符不足自动降级普通返程）。
    finishWithReturn();
  } else if (continuousStopped) {
    finishWithReturn();
  } else if (army && playerCity && result.win) {
    finishWithReturn();
  } else if (army && enemyFort) {
    // 要塞不是可占领地块：打完一轮拆耐久后原路返回，不能停在敌方要塞上。
    finishWithReturn();
  } else if (army && npcResult && result.win && !npcResult.captured) {
    // 完成一轮拆耐久后原路返回，不在城下挂机连续攻城。
    finishWithReturn();
  } else if (army && result.landNotCaptured) {
    // 打赢守军但拆迁值不足以拆完领地耐久：不占领，部队返回出发地。
    finishWithReturn();
  } else if (army && (!result.win || m.stayAfterBattle !== true)) {
    // Unsuccessful battles follow the same actual return path as victories;
    // setting IDLE at the origin here teleported the army out of the map.
    finishWithReturn();
  }
  // 计划【回】/【筑】结算把伤兵转成兵力后，把有变化的武将并入 perHero 供 tcp 推 Tb_hero。
  if (instantReturn && Array.isArray(instantReturn.changed)) {
    result.perHero = result.perHero || [];
    for (const h of instantReturn.changed) {
      if (!result.perHero.some((x) => Number(x.id) === Number(h.id))) result.perHero.push({ id: h.id });
    }
    // 秒回落城后部队不在目标地块上，不能再按「停留」画在原地。
    delete instantReturn.changed;
  }
  return {
    returnMarch, instantReturn, autoRecruit: instantReturn?.autoRecruit || null, nextBattleMarch, nextMarch, continuousStopped, previousOwner, reclaimedDistrict:!!result.reclaimedDistrict, npcSiege:npcResult, playerSiege, fortSiege, cityChanged, cityDefenseReportId, cityDefenseUid:result.cityDefenseUid, defenseUpdates,
    autoFort: result.autoFort || null, autoFortError: result.autoFortError || '',
    landSiege: result.landSiege || null, landNotCaptured: !!result.landNotCaptured, landCaptured: !!result.landCaptured, landRefused: result.landRefused || null, evictedArmies: result.evictedArmies || [],
    ok: true, win: !!result.win, result: result.result, level, wid,
    pvpMerit: Number(result.pvpMerit) || 0,
    battleId, battleIds: result.battleIds,
    // 战报要显示「出发时兵力」，不能拿战后剩余充数（A.troops 打完全程会被扣到 0）
    power: result.soldiersBefore, remain: result.soldiersAfter,
    enemyPower: result.enemyPower,
    loss: result.myLoss, perHero: result.perHero, aRemain: result.aRemain, bRemain: result.bRemain,
  };

  });
}

/**
 * 部队落城：伤兵按「活着回城」全转兵力、校正上限、清掉行军/驻守痕迹。
 * 返回兵力有变化的武将（handler 要推 Tb_hero）。
 */
function settleHome(c, army, destination = c.cityWid) {
  const changed = [];
  const home = Number(destination) || 0;
  if(!require('./siege-camp').at(home)) delete army.siegeCamp;
  for (const k of ['front', 'middle', 'base']) {
    const h = (c.heroes || []).find((x) => Number(x.id) === Number(army[k]));
    if (!h) continue;
    const w = Number(h.wounded) || 0;
    if (w > 0 && Number(h.hp) > 0) {
      h.hp = Math.min(heroHpMax(h, c), Number(h.hp || 0) + w);
      h.wounded = 0;
      changed.push(h);
    }
    // ★ 只校正上限，不补兵：缺的兵要自己征兵（2026-12-08 口径）
    const max = heroHpMax(h, c);
    if (Number(h.hpMax) !== max) { h.hpMax = max; if (changed.indexOf(h) < 0) changed.push(h); }
    if ((Number(h.hp) || 0) > max) { h.hp = max; if (changed.indexOf(h) < 0) changed.push(h); }
  }
  delete army.marchPlateId;
  army.resideWid = home;
  army.lastResideWid = home;
  army.moraleBonus = 0;
  army.shiqi = moraleRules.RULES.initial;
  army.state = ARMY_STATE.IDLE;
  army.targetWid = 0;
  army.stayWid = 0;
  army.isStay = 0;
  army.resideWhenFinish = 0;
  army.beginTime = 0;
  army.endTime = 0;
  return changed;
}

/**
 * 行军中的部队「现在走到哪块地」——按 begin/end 线性插值。
 * 撤退要从当前位置折返，不能从出发地或目标地算，
 * 否则在途部队一召回就瞬移，返程距离也不算对。
 */
function currentMarchWid(c, army) {
  const m = ((c && c.marches) || []).find(
    (x) => Number(x.armyId) === Number(army && army.armyId),
  );
  if (!m) return 0;
  const t0 = Number(m.beginTime) || 0;
  const t1 = Number(m.endTime) || 0;
  if (!t1 || t1 <= t0) return Number(m.targetWid) || 0;
  const now = Math.floor(Date.now() / 1000);
  const p = Math.max(0, Math.min(1, (now - t0) / (t1 - t0)));
  const a = widXY(Number(m.lastWid) || 0);
  const b = widXY(Number(m.targetWid) || 0);
  return Math.round(a.x + (b.x - a.x) * p) * 10000 + Math.round(a.y + (b.y - a.y) * p);
}

/**
 * 取消行军（原服协议 62 ARMY_MOVE_CANCEL，send=[armyId] → recv=null）。
 * 行军中/平局续战途中取消：撤掉当前行军，从当前位置返回出发地（originWid）。
 * 出发地是野地/停留地时，到点后恢复为停留；是主城/要塞时落城。
 */
function cancelMarchArmy(userid, serverId, armyId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const army = (c.armies || []).find((a) => Number(a.armyId) === Number(armyId));
  if (!army) return { ok: false, error: 'army_not_found' };
  c.marches = c.marches || [];
  const m = c.marches.find((x) => Number(x.armyId) === Number(armyId) && Number(x.marchType) !== 2 && !x.transfer);
  if (!m) return { ok: false, error: 'not_marching' };
  // 先按当前队列算当前位置，再撤队列。
  const from = currentMarchWid(c, army) || Number(m.curWid) || Number(m.lastWid) || Number(army.resideWid) || Number(c.cityWid);
  const cleared = c.marches.filter((x) => Number(x.armyId) === Number(armyId))
    .map((x) => ({ id: Number(x.id), pathId: Number(x.pathId) || Number(x.id) }));
  c.marches = c.marches.filter((x) => Number(x.armyId) !== Number(armyId));
  const origin = Number(m.originWid) || Number(m.lastWid) || Number(c.cityWid);
  const homeBase = armyMarchHome(c, army, m);
  const now = Math.floor(Date.now() / 1000);
  if (Number(from) === Number(origin)) {
    const oa = m.originArmy || {};
    const inCity = validArmyHome(c,origin);
    army.state = Number(oa.state) === ARMY_STATE.GARRISON ? ARMY_STATE.GARRISON : (inCity ? ARMY_STATE.IDLE : ARMY_STATE.STAY);
    army.resideWid = origin;
    army.targetWid = inCity ? 0 : origin;
    army.stayWid = inCity ? 0 : origin;
    army.lastResideWid = inCity ? origin : homeBase;
    army.isStay = army.state === ARMY_STATE.GARRISON ? 1 : 0;
    army.resideWhenFinish = 0;
    army.beginTime = 0; army.endTime = 0;
    saveChars(c);
    return { ok: true, army, char: c, cleared, seconds: 0, distance: 0, home: true };
  }
  // 计划【回】撤退立即返回：撤军同样扣 20 虎符直接落回所属建筑，不再走返程行军。
  if ((m.backAfterBattle === true || army.backAfterBattle === true) && Number(from) !== Number(homeBase)) {
    const inst = tryInstantReturn(c, army, m);
    if (inst) {
      saveChars(c);
      return { ok: true, army, char: c, cleared, seconds: 0, distance: 0, home: true,
        instantReturn: { ...inst, from, targetWid: Number(m.targetWid) || 0 } };
    }
  }
  const distance = widDistance(from, origin);
  const speed = require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c, army),'retreat');
  const unitTime = marchUnitTime(speed);
  const secs = marchSeconds(distance, speed);
  const id = nextMarchSeqId(c, m.id);
  const march = { id, pathId: id, marchType: 2, autoReturn: true, cancel: true,
    armyId: Number(army.armyId), userid: Number(userid),
    lastWid: from, curWid: from, targetWid: origin, originWid: origin, originArmy: m.originArmy,
    beginTime: now, endTime: now + secs, distance: Math.round(distance * 10) / 10,
    speed, unitTime, shiqi: armyMoraleAt(c,army,origin,now,true) };
  c.marches.push(march);
  army.state = ARMY_STATE.RETURN;
  army.resideWid = from;
  army.targetWid = origin;
  army.lastResideWid = homeBase;
  army.beginTime = march.beginTime;
  army.endTime = march.endTime;
  army.speed = speed * 100;
  army.stayWid = 0; army.isStay = 0; army.resideWhenFinish = 0;
  saveChars(c);
  return { ok: true, army, char: c, march, cleared, seconds: secs, distance: march.distance, home: false };

  });
}

/**
 * 部队回城（原服协议 63 ARMY_CALL_BACK，send=[armyId] → recv=null）。
 *
 * ★ 2026-12-09 修两个真问题（客户端 log.txt 实证）：
 *   1. 以前 `state===MARCH` 直接返回 army_busy、reply null —— 行军中点「撤退」毫无反应。
 *      log 14:48:28/33/36 三次 `send:63,[38704723]` 只回了 63、没有 90005。
 *   2. 以前回城是瞬移（reside=主城、begin/end=0），所以「撤退没有时间」。
 *   现在：撤回 = 从**当前位置**发一条返程行军（marchType=2），有距离/耗时/倒计时，
 *   到点由 dueMarches → arriveMarch 落城（不战斗、不出战报）。
 *
 * 返回 { ok, army, char, changed, march?, seconds, home, cleared[] }
 *   - home=true：本来就在主城，直接落城，没有 march
 *   - cleared：被撤掉的原行军记录 id（handler 要推删除，否则旧目标到点还会结算）
 */
function callBackArmy(userid, serverId, armyId, options = {}) {
  return landScope.run(serverId, () => {
  // 强制撤回可能发生在共享权限已经撤销之后，读取原位置供返程结算。
  const c = options.forced && options.homeWid ? allChars()[key(userid,serverId)] : getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const army = (c.armies || []).find((a) => Number(a.armyId) === Number(armyId));
  if (!army) return { ok: false, error: 'army_not_found' };

  const state = Number(army.state) || 0;
  if(state===ARMY_STATE.IDLE && require('./siege-camp').at(army.resideWid)) delete army.siegeCamp;
  const camps=require('./siege-camp');
  const active = (c.marches || []).find(m => Number(m.armyId) === Number(armyId));
  const assignedCamp=state!==ARMY_STATE.IDLE && camps.ownedFor(c,army.lastResideWid) ? Number(army.lastResideWid) : 0;
  // 已在要塞待命时主动撤退(63)返回主城；野外撤退仍返回原要塞。
  // 战败/遣返撤退（options.defeat）回到原归属据点：从要塞调兵/驻守的回要塞，主城的回主城。
  const leavingFort = !options.defeat && state === ARMY_STATE.IDLE && !active && isArmyFort(c, army.resideWid);
  const returningHome = active && Number(active.marchType) === 2 && !active.transfer &&
    validArmyHome(c, active.targetWid) ? Number(active.targetWid) : 0;
  const atHome = state === ARMY_STATE.IDLE && validArmyHome(c, army.resideWid) ? Number(army.resideWid) : 0;
  const home = options.forced && Number(options.homeWid) === Number(c.cityWid) ? Number(c.cityWid) :
    leavingFort ? Number(c.cityWid) :
    (assignedCamp || returningHome || atHome || armyMarchHome(c, army, active && !active.transfer ? active : null));
  if (!home) return { ok: false, error: 'no_city' };
  // 撤回时停止屯田/练兵，避免原计时器在返程期间继续发奖。
  if (army.farmAction || [8,9].includes(state)) {
    delete army.farmAction; army.trainingCount=0; army.trainingCompleted=0;
    army.behavior=0; army.armyEvent='';
  }
  const from = [ARMY_STATE.MARCH, ARMY_STATE.RETURN].includes(state)
    ? (currentMarchWid(c, army) || Number(army.lastResideWid) || home)
    : (Number(army.resideWid) || home);

  // Only an actively recalled outbound march can return its recorded energy.
  const outbound = state === ARMY_STATE.MARCH && (c.marches || []).find(x =>
    Number(x.armyId) === Number(army.armyId) && Number(x.marchType) === 1);
  const refundHeroes = [];
  const elapsed = outbound ? Math.floor(Date.now() / 1000) - Number(outbound.beginTime) : Infinity;
  if (outbound && elapsed >= 0 && elapsed <= 180 && Number(outbound.policyRetreatRefund) > 0) {
    const energy = require('./hero-energy');
    for (const h of c.heroes || []) {
      if (!['front','middle','base'].some(k => Number(army[k]) && Number(army[k]) === Number(h.id))) continue;
      const snap = energy.snapshot(h,c);
      h.energy = Math.min(snap.cap, snap.value + Number(outbound.policyRetreatRefund));
      h.energyTime = snap.time;
      refundHeroes.push(h);
    }
  }

  // 撤掉原行军（不论是去打谁），否则旧目标到点仍会触发战斗结算
  const cleared = [];
  c.marches = (c.marches || []).filter((x) => {
    if (Number(x.armyId) !== Number(army.armyId)) return true;
    cleared.push({ id: Number(x.id), pathId: Number(x.pathId) || Number(x.id),
      transfer: !!x.transfer, originWid: Number(x.originWid || x.lastWid), targetWid: Number(x.targetWid),
      backAfterBattle: x.backAfterBattle === true });
    return false;
  });

  // 已在归属据点时保留该据点，并清除尚未离开的调动队列。
  if (from === home) {
    const changed = camps.ownedFor(c,home) ? (camps.settle(c,army,home),[]) : settleHome(c, army, home);
    saveChars(c);
    return { ok: true, army, char: c, changed: [...changed,...refundHeroes], home: true, seconds: 0, cleared };
  }

  // 计划【回】撤退立即返回：点击撤退(63)同样扣 20 虎符直接落回所属建筑，不再走返程行军。
  if (!options.forced && (army.backAfterBattle === true || cleared.some((x) => x.backAfterBattle === true))) {
    const inst = tryInstantReturn(c, army, { originArmy: { lastResideWid: home } });
    if (inst) {
      saveChars(c);
      return { ok: true, army, char: c, changed: [...(inst.changed || []),...refundHeroes], home: true, seconds: 0, cleared,
        instantReturn: { ...inst, from, targetWid: cleared.length ? Number(cleared[0].targetWid) || 0 : 0 } };
    }
  }

  const dist = widDistance(from, home);
  const speed = require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c, army),'retreat');
  const unit = marchUnitTime(speed);
  const secs = marchSeconds(dist, speed);
  const now = Math.floor(Date.now() / 1000);
  const id = nextMarchSeqId(c);
  const march = {
    id,
    autoReturn:true, autoRecruit: !assignedCamp && !options.forced && (army.recruitAfterReturn === true || army.autoRecruitFull === true),
    marchType: 2,          // 2 = 返回行军（原服行军表有 1/2 两种）
    armyId: Number(army.armyId),
    userid: Number(userid),
    targetWid: home,
    lastWid: from,
    curWid: from,
    beginTime: now,
    endTime: now + secs,
    pathId: id,
    distance: Math.round(dist * 10) / 10,
    speed,
    unitTime: unit,
    shiqi: armyMoraleAt(c,army,home,now,true),
  };
  c.marches.push(march);

  army.state = ARMY_STATE.RETURN;
  army.targetWid = home;
  army.resideWid = from;           // 当前位置：地图上队列从这里往回走
  army.lastResideWid = home;
  army.beginTime = now;
  army.endTime = now + secs;
  army.speed = speed * 100;
  army.stayWid = 0;
  army.isStay = 0;
  army.resideWhenFinish = 0;
  saveChars(c);
  return {
    ok: true, army, char: c, march, cleared,
    seconds: secs, distance: march.distance, changed: refundHeroes, home: false,
  };

  });
}

// Validate again on arrival because ownership can change while the army travels.
function garrisonTargetError(c,target) {
  return landScope.run(c?.serverId, () => {
  if (!target) return 'bad_wid';
  const cs=require('./city-siege'), site=cs.at(target,c.serverId), land=getLand(target);
  const ownerUid=site ? Number(cs.view(site,target).ownerUid)
    : (land && (!land.serverId || Number(land.serverId)===Number(c.serverId)) ? Number(land.owner) : 0);
  const owner=ownerUid ? cs.findChar(ownerUid,c.serverId) : null;
  if(!owner || !cs.sameSide(c,owner)) return 'not_friendly_land';
  const rule=require('./nation-protection').landRule(c,target);
  if(!rule.ok) return rule.error;
  if(rule.noStay) return 'nation_protected_no_stay';
  return '';

  });
}
// 6219 供客户端检查已驻守的个人部队，键为部队 ID。
function reinforceStayCache(c) {
  const rows={};
  for(const a of c?.armies||[])
    if(Number(a.state)===ARMY_STATE.GARRISON && Number(a.armyId)>0) rows[Number(a.armyId)]=1;
  return rows;
}
function completeGarrison(c,army,target) {
  Object.assign(army,{resideWid:target,state:ARMY_STATE.GARRISON,targetWid:target,stayWid:target,
    isStay:1,resideWhenFinish:1,beginTime:0,endTime:0,garrisonTime:Math.floor(Date.now()/1000)});
  army.stayCount=(Number(army.stayCount)||0)+1;
  army.shiqi=armyMoraleAt(c,army,target);
  if(!army.lastResideWid) army.lastResideWid=Number(c.cityWid)||0;
}
/** 60 驻守：行军到达后进入驻守，目标失效时返回归属地。 */
function stayArmy(userid, serverId, armyId, wid) {
  return landScope.run(serverId, () => {
  const c=getCharacter(userid,serverId);
  if(!c) return {ok:false,error:'character_not_found'};
  if(require('./city-siege').holdoutBlocksArmyAction(c)) return {ok:false,error:'holdout_active'};
  const army=(c.armies||[]).find(a=>Number(a.armyId)===Number(armyId));
  if(!army) return {ok:false,error:'army_not_found'};
  if([ARMY_STATE.MARCH,ARMY_STATE.RETURN,ARMY_STATE.DRAW,8,9].includes(Number(army.state)))
    return {ok:false,error:'army_busy'};
  const target=Number(wid)||0, error=garrisonTargetError(c,target);
  if(error) return {ok:false,error};
  if(!(Number(army.base) && (c.heroes||[]).some(h=>Number(h.id)===Number(army.base) && Number(h.hp)>0)))
    return {ok:false,error:'army_empty'};
  const from=Number(army.resideWid)||Number(c.cityWid)||0;
  if(Number(army.state)===ARMY_STATE.GARRISON && from!==target)
    return {ok:false,error:'garrison_need_recall'};
  if(from===target) {
    completeGarrison(c,army,target); saveChars(c);
    return {ok:true,army,char:c,from,to:target};
  }
  const distance=widDistance(from,target);
  if(distance>MAX_MARCH_DISTANCE) return {ok:false,error:'too_far'};
  const speed=require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c,army),'garrison',target) *
    (1 + require('./union-military-strategy').effect(c, target, 'garrisonSpeed')), beginTime=Math.floor(Date.now()/1000);
  const id=nextMarchSeqId(c);
  const seconds=marchSeconds(distance,speed);
  const march={id,pathId:id,marchType:1,garrison:true,armyId:Number(army.armyId),userid:Number(c.userid),
    lastWid:from,curWid:from,targetWid:target,originWid:from,beginTime,
    endTime:beginTime+seconds,distance:Math.round(distance*10)/10,
    speed,unitTime:marchUnitTime(speed),shiqi:armyMoraleAt(c,army,target,beginTime+seconds),
    originArmy:{state:Number(army.state)||0,lastResideWid:Number(army.lastResideWid)||Number(c.cityWid),
      stayWid:Number(army.stayWid)||0,isStay:Number(army.isStay)||0}};
  require('./march-appearance').depart(c, army, from);
  (c.marches||=[]).push(march);
  Object.assign(army,{state:ARMY_STATE.MARCH,resideWid:from,targetWid:target,beginTime,endTime:march.endTime,
    speed:speed*100,stayWid:0,isStay:0,resideWhenFinish:0});
  if(!army.lastResideWid) army.lastResideWid=Number(c.cityWid)||0;
  saveChars(c);
  return {ok:true,army,char:c,from,to:target,march};

  });
}

/** 野外要塞使用地图配置和占领归属，不创建玩家建筑。 */
function ownedWildFort(c,wid){
  if(!c||!wid)return null;
  const f=npcCityAt(wid,c.serverId);
  return f?.wildFort&&Number(npcCityState(f,c.serverId).ownerUid)===Number(c.userid)?f:null;
}
function ownedWildForts(c){
  return landScope.run(c?.serverId, () => {
  const ids=new Set(Object.entries(lands()).filter(([,l])=>Number(l.owner)===Number(c.userid)&&(!l.serverId||Number(l.serverId)===Number(c.serverId))).map(([w])=>Number(w)));
  for(const st of require('./npc-siege').owned(c.serverId))if(Number(st.ownerUid)===Number(c.userid))ids.add(Number(st.wid));
  return [...ids].map(w=>ownedWildFort(c,w)).filter(Boolean);

  });
}
function wildFortRemaining(c,f,armyId){
  const moving=new Set((c.marches||[]).map(m=>Number(m.armyId)));
  const occupied=new Set((c.armies||[]).filter(a=>Number(a.armyId)!==Number(armyId)&&
    !moving.has(Number(a.armyId))&&Number(a.resideWid)===Number(f.wid)).map(a=>Number(a.armyId)));
  for(const m of c.marches||[])if((m.transfer||m.autoReturn)&&Number(m.targetWid)===Number(f.wid)&&Number(m.armyId)!==Number(armyId))occupied.add(Number(m.armyId));
  return Math.max(0,(Number(f.capacity)||5)-occupied.size);
}

/** 调往已建成的本人要塞，抵达后该要塞成为部队归属地。 */
function transferToFort(c, army, f, owner = c) {
  if (Number(f.wid) !== Number(c.cityWid) && !(f.wildFort ? wildFortRemaining(c,f,army.armyId)>0 : require('./shared-fort').canEnter(c, owner, f, army.armyId)))
    return {ok:false,error:'fort_full'};
  const from = Number(army.resideWid) || Number(c.cityWid), to = Number(f.wid);
  if (from === to) {
    const changed = settleHome(c, army, to);
    saveChars(c);
    return {ok:true, char:c, army, from, to, changed};
  }
  const distance = widDistance(from, to);
  if (distance > MAX_MARCH_DISTANCE) return {ok:false,error:'too_far'};
  // 官方口径：调动速度为行军速度的 300%（耗时 1/3）。
  const speed = require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c, army)*3,'transfer',to) *
    (1 + require('./union-military-strategy').effect(c, to, 'transferSpeed')), unitTime = marchUnitTime(speed);
  const beginTime = Math.floor(Date.now()/1000);
  const id = nextMarchSeqId(c);
  const march = {id, pathId:id, marchType:2, transfer:true, armyId:Number(army.armyId), userid:Number(c.userid),
    lastWid:from, curWid:from, targetWid:to, originWid:from, beginTime,
    endTime:beginTime + marchSeconds(distance, speed), distance:Math.round(distance*10)/10,
    speed, unitTime, shiqi:moraleRules.RULES.initial};
  require('./march-appearance').depart(c, army, from);
  (c.marches ||= []).push(march);
  Object.assign(army, {state:ARMY_STATE.RETURN, resideWid:from, targetWid:to,
    lastResideWid:Number(army.lastResideWid) || Number(c.cityWid), beginTime, endTime:march.endTime,
    speed:speed*100, stayWid:0, isStay:0, resideWhenFinish:0});
  saveChars(c);
  return {ok:true, char:c, army, from, to, march};
}

function transferArmy(userid, serverId, armyId, targetWid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  const army = (c?.armies || []).find(a => Number(a.armyId) === Number(armyId));
  if (!c || !army) return {ok:false,error:'army_not_found'};
  if(require('./city-siege').holdoutBlocksArmyAction(c))return {ok:false,error:'holdout_active'};
  if ([ARMY_STATE.MARCH, ARMY_STATE.RETURN, ARMY_STATE.DRAW, 8, 9].includes(Number(army.state)))
    return {ok:false,error:'army_busy'};
  if (['base','middle','front'].some(k=>(c.heroes||[]).some(h=>
    Number(h.id)===Number(army[k])&&Number(army[k])>0&&h.recruitment)))
    return {ok:false,error:'army_recruiting'};
  // 驻守部队只能原地进入正在驻守的要塞/营垒（官方 2023-05-24 调动规则）；调往其他目标须先撤回出征地。
  const transferTarget=Number(targetWid)||0;
  if (Number(army.state) === ARMY_STATE.GARRISON && transferTarget !== (Number(army.resideWid)||0))
    return {ok:false,error:'garrison_need_recall'};
  const camps=require('./siege-camp'), camp=camps.at(targetWid);
  if(camp){
    const error=camps.enterCheck(c,army,camp);
    if(error)return {ok:false,error};
    const from=Number(army.resideWid)||Number(c.cityWid), to=Number(camp.wid);
    if(from===to){
      // ★ 2026-12-21 部队已经在目标营垒里：原来的 same_wid 会让客户端弹「调动失败」，
      //   而玩家在营垒界面重复点「调动/集结」就是这么发的。这里按幂等成功处理：
      //   把驻留状态补齐、刷新下一次集结时间、不扣政令、不产生行军。
      Object.assign(army,{state:0,resideWid:to,lastResideWid:to,targetWid:0,stayWid:0,isStay:0,resideWhenFinish:0,beginTime:0,endTime:0});
      if(!army.siegeCamp||Number(army.siegeCamp.wid)!==to)army.siegeCamp={wid:to,attackGuard:true,attackCity:true};
      army.siegeCamp.nextAttackTime=Math.floor(Date.now()/1000);
      saveChars(c);
      return {ok:true,char:c,army,from,to,campNoop:true};
    }
    const farm=require('./farm'), f=farm.ensureFarm(c);
    if(f.cur<1)return {ok:false,error:'decree_not_enough'};
    const distance=widDistance(from,to);
    if(distance>MAX_MARCH_DISTANCE)return {ok:false,error:'too_far'};
    const speed=require('./policy-effects').movementSpeed(c,army,armyMarchSpeed(c,army)*3,'transfer',to);
    const beginTime=Math.floor(Date.now()/1000), id=nextMarchSeqId(c);
    if(!farm.spendDecree(c,1))return {ok:false,error:'decree_not_enough'};
    const march={id,pathId:id,marchType:2,transfer:true,siegeCampTransfer:true,armyId:Number(army.armyId),userid:Number(c.userid),
      lastWid:from,curWid:from,targetWid:to,originWid:from,beginTime,endTime:beginTime+marchSeconds(distance,speed),
      distance:Math.round(distance*10)/10,speed,unitTime:marchUnitTime(speed),shiqi:moraleRules.RULES.initial};
    require('./march-appearance').depart(c, army, from);
    (c.marches||=[]).push(march);
    Object.assign(army,{state:ARMY_STATE.RETURN,resideWid:from,targetWid:to,beginTime,endTime:march.endTime,
      speed:speed*100,stayWid:0,isStay:0,resideWhenFinish:0});
    army.siegeCamp={wid:to,attackGuard:true,attackCity:true};
    saveChars(c);return {ok:true,char:c,army,from,to,march,campDecree:true};
  }
  const shared = require('./shared-fort').sharedFor(c, targetWid);
  const f = Number(targetWid) === Number(c.cityWid) ? {wid:c.cityWid} :
    (require('./fort').get(c, targetWid) || ownedWildFort(c,targetWid) || shared?.fort);
  if (!f || Number(f.endTime)) return {ok:false,error:'fort_not_found'};
  const r=transferToFort(c, army, f, shared?.char || c);
  if(r.ok){delete army.siegeCamp;saveCharsSoon();}
  return r;

  });
}

/** 250 世界标记：记录在地图上的个人标记（仅落存档，不参与任何玩法） */
function addMark(userid, serverId, wid, isUnion, text, color) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const target = Number(wid) || 0;
  if (!target) return { ok: false, error: 'bad_wid' };
  c.marks = Array.isArray(c.marks) ? c.marks : [];
  const mark = {
    wid: target,
    union: isUnion ? 1 : 0,
    text: String(text == null ? '' : text).slice(0, 64),
    color: Number(color) || 0,
    time: Math.floor(Date.now() / 1000),
  };
  // 同格同类型只保留一条（重复点标记不堆叠）
  c.marks = c.marks.filter((m) => !(Number(m.wid) === target && Number(m.union) === mark.union));
  c.marks.push(mark);
  if (c.marks.length > 200) c.marks = c.marks.slice(-200);
  saveChars(c);
  return { ok: true, mark, char: c };

  });
}

/** Finish only an existing return march, at that march's recorded destination. */
function finishReturn(userid, serverId, armyId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const army = (c.armies || []).find(a => Number(a.armyId) === Number(armyId));
  const march = (c.marches || []).find(m => Number(m.armyId) === Number(armyId) && Number(m.marchType) === 2);
  if (!army || !march) return { ok: false, error: 'not_returning' };
  const cost = instantReturnCost();
  const res = ensureRes(c);
  if (Number(res.hufu || 0) < cost) return { ok: false, error: 'hufu_not_enough' };
  res.hufu -= cost;
  c.marches = c.marches.filter(m => m !== march);
  const result = arriveMarch(c, army, march);
  saveChars(c);
  return { ok: true, char: c, army, march, result, changed: result.perHero || [], cost };

  });
}

// Settlement remains synchronous. A failed settlement must retain the march.
function settleDueMarch(c, m, now, computedWaves) {
  const profile = require('./battle-profile'), at = profile.start();
  try { return settleDueMarchInner(c, m, now, computedWaves); }
  finally { profile.end('main_settlement', at); }
}
function settleDueMarchInner(c, m, now, computedWaves) {
  if (allChars()[key(c.userid, c.serverId)] !== c ||
      !Array.isArray(c.marches) || !c.marches.includes(m) || Number(m.endTime) > now) return null;
  const profile = require('./battle-profile'), cloneAt = profile.start();
  const before = JSON.parse(JSON.stringify(c));
  profile.end('settlement_rollback_copy', cloneAt);
  c.marches = c.marches.filter(x => x !== m);
  const army = (c.armies || []).find(a => Number(a.armyId) === Number(m.armyId));
  // 逻辑轮次幂等键（区服:角色:行军ID:逻辑轮次；战报本身另有独立自增 id）：防重启重打重复出战报/二次扣兵
  const marchKey = `${Number(c.serverId) || 0}:${Number(c.userid) || 0}:${Number(m.id) || 0}:${Number(m.targetWid) || 0}:${Number(m.battleRound) || 0}`;
  let alreadySettled = false;
  try { alreadySettled = require('./battle-store').hasMarchKey(marchKey); } catch (_) {}
  if (alreadySettled) {
    if (army) {
      army.state = ARMY_STATE.STAY;
      army.resideWid = Number(m.targetWid) || Number(army.resideWid) || Number(c.cityWid);
      army.lastResideWid = Number(army.lastResideWid) || Number(c.cityWid);
      army.beginTime = 0; army.endTime = 0;
    }
    saveCharsSoon(1000, c);
    return { char: c, army, march: m, result: { ok: true, deduped: true } };
  }
  let r;
  _settleDeferDepth++;
  const prevSettleKey = _currentSettleKey;
  _currentSettleKey = marchKey;
  try {
    const arriveAt = profile.start();
    try { r = arriveMarch(c, army, m, computedWaves); }
    finally { profile.end('settlement_arrival', arriveAt); }
  } catch (e) {
    for (const k of Object.keys(c)) delete c[k];
    Object.assign(c, before);
    const retry = c.marches.find(x => Number(x.id) === Number(m.id));
    if (retry) retry.endTime = now + 5;
    r = { ok: false, error: e.message };
  } finally {
    _settleDeferDepth--;
    _currentSettleKey = prevSettleKey;
  }
  saveCharsSoon(1000, c);
  return { char: c, army, march: m, result: r };
}

function* dueMarchSteps(nowTs, onlyChars = null) {
  const now = nowTs || Math.floor(Date.now() / 1000);
  const list = onlyChars ? (Array.isArray(onlyChars) ? onlyChars : Array.from(onlyChars)) : Object.values(allChars());
  for (const c of list) {
    if (!c) continue;
    const due = (c.marches || []).filter(m => Number(m.endTime) <= now);
    for (const m of due) {
      const result = settleDueMarch(c, m, now);
      if (result) yield result;
    }
  }
}

// Only ordinary NPC-city attacks are eligible. Other actions retain their existing path.
// Build on a copy because arrival changes the army's location and state before combat.
// 返回轻量攻击方快照（只构造该队 A，不生成 61 波 Bs），并附带当前守军共享只读 lite 模板与版本号。
function planNpcBattle(c, m) {
  if (Number(m.marchType) !== 1 || m.garrison || m.farmAction || m.develop ||
      m.siegeRepeat || m.transfer || m.suppress || Number(m.targetWid) === Number(c.cityWid)) return null;
  return landScope.run(c.serverId, () => {
    const wid = Number(m.targetWid);
    if (require('./city-siege').at(wid, c.serverId)) return null;
    const city = npcCityAt(wid);
    if (!city || city.taishiCamp) return null;
    const siege = require('./npc-siege');
    const unionId = Number(require('./union').unionOfChar(c)?.id) || 0;
    if (!siege.allowed(city, c.serverId, c.userid, unionId).ok) return null;
    const sourceArmy = (c.armies || []).find(a => Number(a.armyId) === Number(m.armyId));
    if (!sourceArmy) return null;
    const ids = new Set([sourceArmy.base, sourceArmy.middle, sourceArmy.front].map(Number));
    const clone = x => JSON.parse(JSON.stringify(x));
    const army = clone(sourceArmy);
    const copy = { ...c,
      heroes: (c.heroes || []).map(h => ids.has(Number(h.id)) ? clone(h) : h),
      armies: (c.armies || []).map(a => a === sourceArmy ? army : a),
      marches: (c.marches || []).filter(x => Number(x.id) !== Number(m.id)) };

    army.shiqi = armyMoraleAt(copy, army, wid);
    Object.assign(army, { state: ARMY_STATE.MARCH, beginTime: 0, endTime: 0,
      stayWid: 0, isStay: 0, resideWhenFinish: 0, resideWid: wid, targetWid: wid,
      behavior: 0, armyEvent: '' });
    const prepared = siege.prepare(city, c.serverId);
    if (!prepared.enemy.waves.length) return null;
    const { A } = battleAttacker(copy, army, wid);
    const opts = battleCalculationOptions(wid, c.serverId);
    return {
      A, opts, wid,
      siegeRevision: Number(prepared.revision) || 0,
      lite: { level: prepared.enemy.level, waves: prepared.enemy.waves, lineups: prepared.enemy.lineups, defenderStates: prepared.defenderStates },
    };
  });
}

const yieldLoop = () => new Promise(resolve => setImmediate(resolve));
const perfNow = () => require('perf_hooks').performance.now();

// 方案一：同城/全量主线程分批串行结算，每队之间让出事件循环，单批连续计算严格受时间预算约束。
async function* mainBatchSteps(now, charList) {
  const items = [];
  for (const c of charList) {
    if (!c) continue;
    for (const m of (c.marches || [])) if (Number(m.endTime) <= now) items.push({ c, m });
  }
  for (const job of items) {
    const result = settleDueMarch(job.c, job.m, now, null);
    // 分批让出：每队结算完都让出一次事件循环，避免 600 队连续运行造成秒级卡顿
    await yieldLoop();
    if (result) yield result;
  }
}

// 方案二：Worker 批量并行（同城链式预推演 K 队/批，多 worker 满载并行），主线程按原顺序校验版本后提交。
async function* workerBatchSteps(now, charList) {
  const pool = require('./battle-worker-pool');
  const CHAIN_K = Math.max(1, Math.min(32, Number(process.env.STZB_SIEGE_CHAIN_K || 4)));
  const dueList = [];
  for (const c of charList) {
    if (!c) continue;
    for (const m of (c.marches || [])) if (Number(m.endTime) <= now) dueList.push({ c, m });
  }
  const unplanned = [];
  const groups = new Map(); // cityKey -> [{c, m, plan}]
  for (const item of dueList) {
    let p = null;
    try { p = planNpcBattle(item.c, item.m); } catch (_) { p = null; }
    if (!p) { unplanned.push(item); continue; }
    const gk = Number(item.c.serverId) + ':' + Number(item.m.targetWid);
    if (!groups.has(gk)) groups.set(gk, { gk, items: [] });
    groups.get(gk).items.push({ c: item.c, m: item.m, plan: p });
  }

  // 非 NPC 城常规行军直接主线程原路径处理（每条让出一次事件循环）
  for (const item of unplanned) {
    const r = settleDueMarch(item.c, item.m, now, null);
    await yieldLoop();
    if (r) yield r;
  }

  const cityStates = [];
  const batchPromises = [];
  for (const g of groups.values()) {
    const cityState = { gk: g.gk, nextSeq: 0, totalBatches: 0, done: new Map(), plannedRev: g.items[0].plan.siegeRevision };
    for (let off = 0; off < g.items.length; off += CHAIN_K) {
      const chunk = g.items.slice(off, off + CHAIN_K);
      const seq = cityState.totalBatches++;
      const p0 = chunk[0].plan;
      const batchRev = cityState.plannedRev;
      cityState.plannedRev += chunk.length;
      const job = {
        kind: 'chain',
        wid: p0.wid,
        baseRev: batchRev,
        lite: p0.lite,
        opts: p0.opts,
        firstA: p0.A,
        restA0s: chunk.slice(1).map(x => x.plan.A),
      };
      const rec = { cityState, seq, items: chunk, promise: null };
      rec.promise = pool.compute(job).then(
        res => { rec.results = Array.isArray(res) ? res : null; cityState.done.set(seq, rec); wakeCoordinator(); },
        () => { rec.results = null; cityState.done.set(seq, rec); wakeCoordinator(); },
      );
    }
    cityStates.push(cityState);
  }

  const readyQueue = [];
  let wakeFn = null;
  function wakeCoordinator() {
    // 把各城池已完成且序号连续的下一批推入 readyQueue（保证同城池严格按原顺序提交）
    for (const cs of cityStates) {
      while (cs.done.has(cs.nextSeq)) {
        readyQueue.push(cs.done.get(cs.nextSeq));
        cs.done.delete(cs.nextSeq);
        cs.nextSeq++;
      }
    }
    if (wakeFn) { const fn = wakeFn; wakeFn = null; fn(); }
  }
  wakeCoordinator();

  // 持续提交直到所有批次的队伍都结算完毕（批次完成回调唤醒 coordinator）
  const totalBatches = cityStates.reduce((s, c) => s + c.totalBatches, 0);
  const remainingCounter = { doneBatches: 0 };
  const allBatchesTotal = totalBatches;
  while (remainingCounter.doneBatches < allBatchesTotal) {
    if (!readyQueue.length) {
      // 等待新完成的批次入队
      await Promise.race([
        new Promise(resolve => { wakeFn = resolve; }),
        new Promise(resolve => setTimeout(resolve, 50)),
      ]);
      wakeCoordinator();
      continue;
    }
    const batch = readyQueue.shift();
    remainingCounter.doneBatches++;
    let sliceStart = perfNow();
    for (let j = 0; j < batch.items.length; j++) {
      const job = batch.items[j];
      const comp = batch.results && batch.results[j] ? batch.results[j] : null;
      const computedWaves = comp && comp.waves && comp.waves.length
        ? { waves: comp.waves } : null;
      const r = settleDueMarch(job.c, job.m, now, computedWaves);
      if (r) yield r;
      // 分批让出事件循环：单批累计超过 10ms 或每队结束后让出，保障网络与心跳响应
      if (perfNow() - sliceStart >= 10) { await yieldLoop(); sliceStart = perfNow(); }
    }
    await yieldLoop();
  }
}

// Dispatch independent cities together. A repeated city or character forms a barrier.
// 支持环境变量切换对比方案：STZB_SIEGE_SETTLE_MODE=main（主线程分批）/ worker（Worker 批量，默认）。
async function* dueMarchWorkerSteps(nowTs, onlyChars = null) {
  const now = nowTs || Math.floor(Date.now() / 1000);
  const pool = require('./battle-worker-pool');
  const mode = String(process.env.STZB_SIEGE_SETTLE_MODE || 'main').toLowerCase();
  const charList = onlyChars ? (Array.isArray(onlyChars) ? onlyChars : Array.from(onlyChars)) : Object.values(allChars());
  if (mode !== 'worker' || !pool.stats().size) { yield* mainBatchSteps(now, charList); return; }
  if (pool.setSize && Number(process.env.STZB_BATTLE_WORKERS || 4) > pool.stats().size) {
    pool.setSize(Math.max(1, Math.min(6, Number(process.env.STZB_BATTLE_WORKERS || 4))));
  }
  yield* workerBatchSteps(now, charList);
}
function dueMarches(nowTs) { return Array.from(dueMarchSteps(nowTs)); }

/* ---------------- 部队 ---------------- */
/**
 * 部队状态（Tb_army.state 第 11 列）取值。
 *
 * ★ 2026-12-09 原服抓包反推（玩家 12771 的 4 支部队，log_old_0/2/5）：
 *   - 0：待命（在城、无任务；target_wid/stay_wid 都是 0）
 *   - 1：出征行军（协议 6 回执后立刻 state=1、target_wid=目标、begin/end 有值）
 *   - 5：停留（打完后留在该地块：reside_wid=目标地、last_reside_wid=主城、
 *        is_stay=0、begin/end=0）
 *   - 6：驻守（ArmyState.REINFORCE）
 *   - 7：平局休整（ArmyState.REST_BETWEEN_WAR）
 *   以前只用了 0/1，占领后直接写 0，客户端把「在外面守着」的部队显示成待命，
 *   且 last_reside_wid 与 reside_wid 写成同一个值，客户端判定不出「离家在外」。
 */
const ARMY_STATE = { IDLE: 0, MARCH: 1, RETURN: 4, STAY: 5, GARRISON: 6, DRAW: 7 };

/** 部队 id = 主城 wid * 10 + 1（真实协议里就是这个规律） */
const armyIdOf = (cityWid) => Number(cityWid) * 10 + 1;

/** 保证角色有主力部队 */
function ensureArmy(char) {
  char.armies = char.armies || [];
  const id = armyIdOf(char.cityWid);
  let a = char.armies.find((x) => Number(x.armyId) === id);
  if (!a) {
    a = { armyId: id, resideWid: char.cityWid, front: 0, middle: 0, base: 0, state: 0 };
    char.armies.push(a);
    saveChars(char);
  }
  return a;
}

/**
 * 客户端 30/31 报文里的 pos 语义 —— 原服 90005 实抓铁证：
 *   [190700,841973,1907001,2]  → Tb_army col6=middle_heroid_u
 *   [190700,1192291,1907001,3] → Tb_army col5=front_heroid_u
 *   [190700,1192377,1907001,1] → Tb_army col7=base_heroid_u
 * 即 1=大营、2=中军、3=前锋。旧代码写成 1=前锋/3=大营，正好反了，
 * 玩家「放大营跑到前锋、放前锋跑到大营」就是这里。
 */
const SLOT_OF_POS = { 1: 'base', 2: 'middle', 3: 'front' };
function slotOfPos(pos) {
  return SLOT_OF_POS[Number(pos)] || 'front';
}

/** 下阵/换队时取消该武将未完成的征兵，退还剩余资源。
 *  客户端把征兵队列挂在武将身上；不取消的话，5700 的队列会跟着武将换队，
 *  重新上阵仍显示 5700，看起来就是「已征兵数取消不了」。 */
function cancelHeroRecruit(c, h) {
  if (!c || !h || !h.recruitment) return null;
  try {
    return require('./recruitment').cancel(c, [h.id], { hpMax: heroHpMax(h, c) });
  } catch (e) {
    console.error('[WORLD] 取消征兵失败：' + (e && e.message));
    return null;
  }
}

/**
 * 下阵损失兵力（官方口径）：
 *   「将武将从部队中移除时，其兵力会全部损失，但会返还 80% 的征兵所需资源。」
 * 之前下阵只清 armyId/pos，兵力原样留在武将身上：征兵满 → 下阵 → 再上阵还是满兵，
 * 等于下阵不掉兵、白嫖换队。
 * ★ 待命/不在战斗中的武将最低保留 100 兵（新卡 1 级也是 100），0 兵只存在于战斗中；
 *   所以下阵是把兵力压回 100，只对超出 100 的部分按单兵征兵单价(木/铁/粮)返还 80%。
 * 返回 { soldiers, hp, refund:{wood,iron,food} }，供 tcp 层推 Tb_user_res。
 */
const DISMISS_MIN_HP = 100;
function dismissHeroTroops(c, h) {
  if (!h) return null;
  const cap = Math.max(DISMISS_MIN_HP, c ? Number(heroHpMax(h, c)) || DISMISS_MIN_HP : DISMISS_MIN_HP);
  const floor = Math.min(DISMISS_MIN_HP, cap);
  const hp = Math.max(0, Math.floor(Number(h.hp) || 0));
  const lost = Math.max(0, hp - floor);
  h.hp = floor;
  h.wounded = 0;
  h.hurtEndTime = 0;
  const refund = { wood: 0, iron: 0, food: 0 };
  if (lost > 0 && c) {
    const unit = recruitUnitCost(h, c);
    const res = ensureRes(c);
    for (const k of ['wood', 'iron', 'food']) {
      const amount = Math.floor(lost * (Number(unit[k]) || 0) * 0.8);
      refund[k] = amount;
      if (amount > 0) res[k] = Math.min(Number(res[k + 'Max']) || Infinity, (Number(res[k]) || 0) + amount);
    }
  }
  return { soldiers: lost, hp: floor, refund };
}

/** 30 上阵：把武将放进部队某个位置（客户端 1=大营 2=中军 3=前锋） */
function setArmyHero(userid, serverId, heroUid, armyId, pos) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const unlockError = armyUnlockError(c, armyId, pos);
  if (unlockError) return { ok: false, error: unlockError };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };

  const current = (c.armies || []).find(x => Number(x.armyId) === Number(armyId));
  const targetSlot = slotOfPos(pos);
  const nextIds = ['front', 'middle', 'base'].filter(k => k !== targetSlot)
    .map(k => Number(current && current[k]) || 0).filter(id => id !== Number(heroUid));
  nextIds.push(Number(heroUid));
  const commandError = armyCommandCheck(c, nextIds);
  if (commandError) return { ok: false, error: commandError };

  // ★ 客户端点的是哪支部队就改哪支。原服 armyId = cityWid*10 + n（1<=n<=9），
  //   以前找不到就一律 fallback 到主力，导致「点第 2 队、服务端改了第 1 队」，
  //   客户端与存档对不上，看起来就是「上阵没生效」。这里按 armyId 补建部队。
  c.armies = c.armies || [];
  let a = c.armies.find((x) => Number(x.armyId) === Number(armyId));
  // ★ 新建部队必须让调用方知道：客户端 Tb_army 里没有这行，
  //   只能推 90005 的「插入」([1,'Tb_army',row])，推「更新」会被丢弃
  //   （日志实锤：recieve UPDATE request, but found no entry. TableName: Tb_army）。
  let created = false;
  if (!a) {
    const ownerWid = ownCityWid(c, Math.floor(Number(armyId) / 10)) ? Math.floor(Number(armyId) / 10) : c.cityWid;
    const n = Number(armyId) - ownerWid * 10;
    if (Number.isFinite(n) && n >= 1 && n <= 9) {
      a = {
        armyId: Number(armyId), resideWid: ownerWid, lastResideWid: ownerWid,
        front: 0, middle: 0, base: 0, state: 0,
      };
      c.armies.push(a);
      created = true;
    } else {
      a = ensureArmy(c);
    }
  }

  const slots = ['front', 'middle', 'base'];
  const slot = slotOfPos(pos);
  const changedArmies = [a];
  const displaced = [];
  let refund = null;

  // 该位置原来的人下场：army_id/pos 都要清，并且要把它的 Tb_hero 行推给客户端，
  // 否则界面上旧武将仍显示「在部队中」（以前只推新武将，漏了这一条）。
  // 被顶替下来同样属于「从部队移除」：兵力全部损失，返还 80% 征兵资源。
  const old = a[slot];
  if (old && Number(old) !== Number(heroUid)) {
    const oh = (c.heroes || []).find((x) => Number(x.id) === Number(old));
    if (oh) {
      cancelHeroRecruit(c, oh);
      const lost = dismissHeroTroops(c, oh);
      if (lost && lost.soldiers > 0) refund = lost;
      oh.armyId = 0; oh.pos = 0; displaced.push(oh);
    }
  }
  // 武将从本部队其他槽位移除
  for (const k of slots) if (Number(a[k]) === Number(heroUid)) a[k] = 0;
  // 同一武将不能同时挂在两支部队里（换队上阵时把旧部队的槽位清掉，并记下来一起推送）
  for (const other of c.armies) {
    if (Number(other.armyId) === Number(a.armyId)) continue;
    let touched = false;
    for (const k of slots) {
      if (Number(other[k]) === Number(heroUid)) { other[k] = 0; touched = true; }
    }
    if (touched) changedArmies.push(other);
  }
  // 换队/换位后原征兵队列不再属于新位置，先取消并退还剩余资源。
  cancelHeroRecruit(c, h);
  a[slot] = Number(heroUid);
  // ★ 上阵不再免费补兵（2026-12-08）：缺兵自己去征兵。
  //   只校正上限；老存档 hpMax 还是旧公式时同步过来，避免「兵力 4500 / 上限 100」。
  const hpMaxNow = heroHpMax(h, c);
  h.hpMax = hpMaxNow;
  if ((Number(h.hp) || 0) > hpMaxNow) h.hp = hpMaxNow;
  h.armyId = Number(a.armyId);
  h.pos = Number(pos);
  saveChars(c);
  return { ok: true, army: a, hero: h, char: c, changedArmies, displaced, created, refund };

  });
}

/**
 * 按位置下阵（协议 31 的真实报文）。
 *
 * ★ 原服实测 send = [40703, 407031, 1]：40703 是城 wid，**407031 = 城 wid*10+1 即部队 id**，
 *   最后一个 1/2/3 是位置，报文里根本没有 heroUid。
 *   旧实现把 p[1] 当 heroUid 去 heroes 里查，必然 hero_not_found，
 *   表现就是「武将下不了阵」。
 */
function removeArmyHeroByPos(userid, serverId, armyId, pos) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const a = (c.armies || []).find((x) => Number(x.armyId) === Number(armyId)) || ensureArmy(c);
  const slot = slotOfPos(pos);
  const uid = Number(a[slot]) || 0;
  if (!uid) return { ok: false, error: 'slot_empty', army: a };
  a[slot] = 0;
  const h = (c.heroes || []).find((x) => Number(x.id) === uid);
  let refund = null;
  if (h) { cancelHeroRecruit(c, h); refund = dismissHeroTroops(c, h); h.armyId = 0; h.pos = 0; }
  saveChars(c);
  return { ok: true, army: a, hero: h || null, removedUid: uid, char: c, refund };

  });
}

/** 下阵：把武将从一个部队位置上取下来（协议 31）。 */
function removeArmyHero(userid, serverId, heroUid, armyId) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const h = (c.heroes || []).find((x) => Number(x.id) === Number(heroUid));
  if (!h) return { ok: false, error: 'hero_not_found' };
  const a = (c.armies || []).find((x) => Number(x.armyId) === Number(armyId))
    || (c.armies || []).find((x) => ['front', 'middle', 'base'].some((k) => Number(x[k]) === Number(heroUid)));
  if (a) {
    for (const k of ['front', 'middle', 'base']) {
      if (Number(a[k]) === Number(heroUid)) a[k] = 0;
    }
  }
  cancelHeroRecruit(c, h);
  const refund = dismissHeroTroops(c, h);
  h.armyId = 0;
  h.pos = 0;
  saveChars(c);
  return { ok: true, army: a || null, hero: h, char: c, refund };

  });
}

/** 同队换位（协议 32 的真实语义）：交换一个部队里两个位置上的武将。 */
function swapArmySlots(userid, serverId, armyId, fromPos, toPos) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const unlockError = armyUnlockError(c, armyId, toPos) || armyUnlockError(c, armyId, fromPos);
  if (unlockError) return { ok: false, error: unlockError };
  const a = (c.armies || []).find((x) => Number(x.armyId) === Number(armyId)) || ensureArmy(c);
  const idx = (n) => slotOfPos(n);
  const A = idx(fromPos); const B = idx(toPos);
  const ha = a[A]; const hb = a[B];
  a[A] = hb || 0;
  a[B] = ha || 0;
  for (const [uid, pos] of [[ha, Number(toPos)], [hb, Number(fromPos)]]) {
    if (!uid) continue;
    const h = (c.heroes || []).find((x) => Number(x.id) === Number(uid));
    if (h) { cancelHeroRecruit(c, h); h.pos = pos; h.armyId = Number(a.armyId); }
  }
  saveChars(c);
  return { ok: true, army: a, char: c };

  });
}

/**
 * 跨队换位（协议 32 的完整语义）：把 (armyId1, pos1) 和 (armyId2, pos2)
 * 两个位置上的武将互换；目标位置为空时即把武将移动到该位置。
 * 同队传入相同 armyId 时退化为队内交换。两边部队分别校验统率上限。
 */
function swapArmyHeroes(userid, serverId, armyId1, pos1, armyId2, pos2) {
  return landScope.run(serverId, () => {
    const c = getCharacter(userid, serverId);
    if (!c) return { ok: false, error: 'character_not_found' };
    const id1 = Number(armyId1) || 0;
    const id2 = Number(armyId2) || 0;
    const n1 = Number(pos1) || 0;
    const n2 = Number(pos2) || 0;
    if (!id1 || !id2 || ![1, 2, 3].includes(n1) || ![1, 2, 3].includes(n2)) {
      return { ok: false, error: 'invalid_army_position' };
    }
    const unlockError = armyUnlockError(c, id1, n1) || armyUnlockError(c, id2, n2);
    if (unlockError) return { ok: false, error: unlockError };
    if (id1 === id2 && n1 === n2) return { ok: false, error: 'same_slot' };

    c.armies = c.armies || [];
    const createdArmies = [];
    const getArmyForSwap = (aid) => {
      let a = c.armies.find((x) => Number(x.armyId) === aid);
      if (a) return a;
      const ownerWid = ownCityWid(c, Math.floor(aid / 10)) ? Math.floor(aid / 10) : Number(c.cityWid);
      const seq = aid - ownerWid * 10;
      if (Number.isFinite(seq) && seq >= 1 && seq <= 9) {
        a = {
          armyId: aid, resideWid: ownerWid, lastResideWid: ownerWid,
          front: 0, middle: 0, base: 0, state: 0,
        };
        c.armies.push(a);
        createdArmies.push(aid);
        return a;
      }
      return ensureArmy(c);
    };
    const a1 = getArmyForSwap(id1);
    const a2 = getArmyForSwap(id2);
    const slots = ['front', 'middle', 'base'];
    const changedHeroes = [];

    if (id1 === id2) {
      const A = slotOfPos(n1);
      const B = slotOfPos(n2);
      const ha = Number(a1[A]) || 0;
      const hb = Number(a1[B]) || 0;
      if (!ha && !hb) return { ok: false, error: 'slot_empty' };
      a1[A] = hb;
      a1[B] = ha;
      for (const [uid, pos] of [[ha, n2], [hb, n1]]) {
        if (!uid) continue;
        const h = (c.heroes || []).find((x) => Number(x.id) === Number(uid));
        if (h) {
          cancelHeroRecruit(c, h);
          h.pos = Number(pos);
          h.armyId = Number(a1.armyId);
          changedHeroes.push(h);
        }
      }
      saveChars(c);
      return { ok: true, army: a1, armies: [a1], createdArmies, heroes: changedHeroes, char: c };
    }

    const slotKey1 = slotOfPos(n1);
    const slotKey2 = slotOfPos(n2);
    const uid1 = Number(a1[slotKey1]) || 0;
    const uid2 = Number(a2[slotKey2]) || 0;
    if (!uid1 && !uid2) return { ok: false, error: 'slot_empty' };

    const idx1 = slots.indexOf(slotKey1);
    const idx2 = slots.indexOf(slotKey2);
    const ids1 = slots.map((k) => Number(a1[k]) || 0);
    const ids2 = slots.map((k) => Number(a2[k]) || 0);
    ids1[idx1] = uid2;
    ids2[idx2] = uid1;
    const commandError = armyCommandCheck(c, ids1.filter(Boolean))
      || armyCommandCheck(c, ids2.filter(Boolean));
    if (commandError) return { ok: false, error: commandError };

    a1[slotKey1] = uid2;
    a2[slotKey2] = uid1;
    for (const [uid, pos, army] of [[uid1, n2, a2], [uid2, n1, a1]]) {
      if (!uid) continue;
      const h = (c.heroes || []).find((x) => Number(x.id) === Number(uid));
      if (h) {
        cancelHeroRecruit(c, h);
        h.armyId = Number(army.armyId);
        h.pos = Number(pos);
        changedHeroes.push(h);
      }
    }
    saveChars(c);
    return {
      ok: true, army: a1, armies: [a1, a2], createdArmies, heroes: changedHeroes, char: c,
    };
  });
}

/* ---------------- 建造 / 立即完成 ---------------- */
/** 13 建造：槽位 = buildId，没有就新增，有就置为建造中 */
function addBuild(userid, serverId, buildId, level = 1, cityWid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  ensureCityBuilds(c);
  if(Number(buildId)===12&&!require('./city-siege').at(cityWid,serverId))
    return require('./city-siege').createSubcity(c,cityWid);
  const r = upgradeBuild(userid, serverId, buildId, undefined, cityWid);
  if (r.ok) r.isNew = false;
  return r;

  });
}

/** 19 立即完成：把建造中状态清掉（19 报文不带 cityWid，多城时优先结束建造中的那行） */
function completeBuildRow(c, b, at) {
  if (Number(b.buildId) === 10 && (!Number(b.cityWid) || Number(b.cityWid) === Number(c.cityWid))) {
    c.mainHallMaxLevel = Math.max(Number(c.mainHallMaxLevel) || 0, Number(b.level) || 0);
  }
  const newCity = [12,100].includes(Number(b.buildId)) && !Number(b.previousLevel);
  if (newCity) require('./farm').ensureFarm(c, at);
  if(newCity) {
    const sub=(c.subcities||[]).find(s=>Number(s.wid)===Number(b.cityWid));
    if(sub)delete sub.originalLands;
  }
  b.endTime = 0;
  b.state = 0;
  delete b.previousLevel;
  delete b.paidCost;
  if (newCity) require('./farm').ensureFarm(c, at);
  if (Number(b.buildId) === 40) {
    const energy = require('./hero-energy');
    for (const h of c.heroes || []) energy.sync(h, c, at);
  }
  require('./leaderboard').powerChanged(c);
}

// 后续等级尚未预扣资源：上一级完成时再检查并扣除下一级资源；不足则计划中止。
function advanceBuildRow(c, b, at) {
  completeBuildRow(c, b, at);
  const queued = Array.isArray(b.upgradeQueue) && b.upgradeQueue.length ? b.upgradeQueue[0] : null;
  const next = queued && queued.policyBase ? require('./policy-effects').buildStep(c, {wid:Number(b.cityWid)||Number(c.cityWid), buildId:b.buildId, upgrade:true}, queued) : queued;
  if (next) {
    const res = ensureRes(c);
    let enough = true;
    for (const k of ['wood', 'stone', 'iron', 'food']) {
      if ((Number(next.cost[k]) || 0) > (Number(res[k]) || 0)) { enough = false; break; }
    }
    if (enough) {
      b.upgradeQueue.shift();
      for (const k of ['wood', 'stone', 'iron', 'food']) {
        const need = Number(next.cost[k]) || 0;
        if (need > 0) res[k] = Math.max(0, (Number(res[k]) || 0) - need);
      }
      b.previousLevel = b.level;
      b.level = next.level;
      b.state = 1;
      b.endTime = at + next.seconds;
      b.paidCost = { ...next.cost };
      if (!b.upgradeQueue.length) delete b.upgradeQueue;
      return true;
    } else {
      delete b.upgradeQueue;
    }
  }
  if (!b.upgradeQueue || !b.upgradeQueue.length) delete b.upgradeQueue;
  return false;
}

// 立即完成：官方每完成 1 级扣 20 虎符；有连升队列时一次完成整个队列。
const BUILD_FINISH_HUFU_PER_LEVEL = 20;

/** 城建日志 Tb_user_game_log：log_type=31，param=[玩家名,建筑ID,等级,城池wid,1] */
function recordBuildGameLog(c, buildId, level, cityWid, at) {
  if (!c) return null;
  const uid = Number(c.userid) || 0;
  const logs = Array.isArray(c.gameLogs) ? c.gameLogs : (c.gameLogs = []);
  const lastId = logs.length ? Number(logs[logs.length - 1][0]) || 0 : 0;
  const seq = Math.max(Number(c.gameLogSeq) || 0, lastId, uid * 1000) + 1;
  c.gameLogSeq = seq;
  const row = [seq, uid, 0, 31,
    JSON.stringify([String(c.name || ''), Number(buildId), Number(level),
      Number(cityWid) || Number(c.cityWid), 1]),
    Number(at) || Math.floor(Date.now() / 1000)];
  logs.push(row);
  if (logs.length > 100) logs.splice(0, logs.length - 100);
  return row;
}

function finishBuild(userid, serverId, buildId, cityWid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  // 19 的参数是 Tb_user_build.id，不是建筑种类 build_id。
  const b = (c.builds || []).find(x => Number(x.id) === Number(buildId)
    && (!Number(cityWid) || Number(x.cityWid) === Number(cityWid)))
    || findBuildRow(c, buildId, cityWid);
  if (!b) return { ok: false, error: 'build_not_found' };
  const now = Math.floor(Date.now() / 1000);
  const plannedLevels = Number(b.state)
    ? 1 + (Array.isArray(b.upgradeQueue) ? b.upgradeQueue.length : 0) : 0;
  const hufuNeed = plannedLevels * BUILD_FINISH_HUFU_PER_LEVEL;
  const curRes = ensureRes(c);
  if (hufuNeed > 0 && (Number(curRes.hufu) || 0) < hufuNeed) {
    return { ok: false, error: 'hufu_not_enough', build: b, char: c,
      need: hufuNeed, have: Number(curRes.hufu) || 0 };
  }
  let levelsFinished = 0;
  let at = Number(b.endTime) && Number(b.endTime) <= now ? Number(b.endTime) : now;
  while (Number(b.state)) {
    advanceBuildRow(c, b, at);
    levelsFinished++;
    at = now;
  }
  const hufuCost = levelsFinished * BUILD_FINISH_HUFU_PER_LEVEL;
  if (hufuCost > 0) {
    const res = ensureRes(c);
    res.hufu = Math.max(0, (Number(res.hufu) || 0) - hufuCost);
  }
  let gameLog = null;
  if (levelsFinished > 0) {
    // 仓库完工会改变资源上限；先结算到当前，保证 Tb_user_res.max / Tb_build_effect_user.res_max 同步。
    tickRes(c, { persist: false });
    gameLog = recordBuildGameLog(c, b.buildId, b.level, b.cityWid, now);
  }
  syncCityArmyUnlocks(c);
  saveChars(c);
  return { ok: true, build: b, char: c, levels: levelsFinished, hufuCost, gameLog };

  });
}

function cancelBuild(userid, serverId, rowId, cityWid) {
  return landScope.run(serverId, () => {
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'character_not_found' };
  const b = (c.builds || []).find(x => Number(x.id) === Number(rowId)
    && (!cityWid || Number(x.cityWid) === Number(cityWid))) || findBuildRow(c, rowId, cityWid);
  if (!b || !Number(b.state)) return { ok: false, error: 'build_not_in_progress' };
  const now = Math.floor(Date.now() / 1000);
  if (Number(b.endTime) && Number(b.endTime) <= now) {
    // 先结算已经完成的等级，再取消剩余施工。
    while (Number(b.state) && Number(b.endTime) && Number(b.endTime) <= now) advanceBuildRow(c, b, Number(b.endTime));
    if (!Number(b.state)) {
      syncCityArmyUnlocks(c);
      saveChars(c);
      return { ok: true, char: c, build: b };
    }
  }
  const canceledCity=require('./city-siege').cancelSubcity(c,b);
  if(canceledCity)return canceledCity;
  const res = ensureRes(c);
  // 只退还当前这一级已扣的资源；未开始的后续等级官方口径不预扣。
  if (b.paidCost) for (const k of ['wood', 'stone', 'iron', 'food']) res[k] = (Number(res[k]) || 0) + (Number(b.paidCost[k]) || 0);
  b.level = Math.max(0, Number(b.previousLevel) || 0);
  b.state = 0; b.endTime = 0;
  delete b.previousLevel; delete b.paidCost; delete b.upgradeQueue;
  syncCityArmyUnlocks(c);
  saveChars(c);
  return { ok: true, char: c, build: b };

  });
}

/** 到期建筑每秒结算；旧版 endTime=0 的孤立施工状态也能恢复。 */
function settleDueBuilds(now = Math.floor(Date.now() / 1000), onlyChars = null) {
  const done = [];
  const list = onlyChars ? (Array.isArray(onlyChars) ? onlyChars : Array.from(onlyChars)) : Object.values(allChars());
  for (const c of list) {
    if (!c) continue;
    const builds = (c.builds || []).filter(b => Number(b.state) && Number(b.endTime || 0) <= now);
    if (!builds.length) continue;
    builds.sort((a,b) => Number(a.endTime) - Number(b.endTime));
    let resourcesChanged = false;
    const gameLogs = [];
    for (const b of builds) {
      // 离线期间可能连续完成多级，保留实际的逐级完成时间。
      while (Number(b.state) && Number(b.endTime || 0) <= now) {
        const level = Number(b.level) || 0;
        const at = Number(b.endTime) || now;
        if (advanceBuildRow(c, b, at)) resourcesChanged = true;
        const log = recordBuildGameLog(c, b.buildId, level, b.cityWid, at);
        if (log) gameLogs.push(log);
      }
    }
    // 仓库升级完成时立即刷新资源上限（同 finishBuild 口径）。
    tickRes(c, { persist: false });
    syncCityArmyUnlocks(c);
    done.push({ char: c, builds, resourcesChanged, gameLogs });
  }
  if (done.length) saveCharsSoon(1000, done.map(x => x.char));
  return done;
}

/* ---------------- 数据行（99991 用） ---------------- */
const USER_COLS = (
  'userid,passport,aid,login_server_userid,help_id,role_id,name,role_name,state,reg_time,union_id,union_name,' +
  'next_join_time,affiliated_union_id,affiliated_union_name,rebel_cur,rebel_total,city_wid,xian_id,yuan_bao_cur,' +
  'hufu_cur,jiang_ling_cur,free_yuan_bao_cur,free_sitong_yuan_bao_cur,rmb_paid,branch_city_count,shu_cheng_count,' +
  'fort_count,land_count,renown_cur,renown_time,renown_add,renown_max,renown_exceed,renown_get_by_time,black_list,' +
  'tramp_time,introduction,power,got_first_card,newbie_guide,task_completed,login_time,logout_time,removed,' +
  'free_world_chat,yue_ka_endtime,yue_ka_time,move_city_time,ever_paid,freeze_yuanbao_count,freeze_yuanbao_time,' +
  'pay_blacklist,exclude_rank,season_rank,cur_season_rank,force,cheng_zhu_fu_level,cheng_zhu_fu_level_history,' +
  'inactive,language,country,time_zone,bandit_wu_xun,period_wu_xun,app_channel,sync_wait_server,in_treasure_room,' +
  'create_time,no_del,clan_id,clan_name,next_join_clan_time,source_platform,change_name_time,client_package,' +
  'jp_is_dmm,jp_other_paid_yuan_bao,jp_other_login_time,kr_old_account_id,active_shichangshi,' +
  'last_season_run_server_id,last_season_union_id,last_season_created_role,last_season_union_info,' +
  'build_construct_in_scene,season_rmb_paid'
).split(',');

/**
 * 700 武勋排行榜。原服实抓回包结构（logs/log_old_*.txt）：
 *   [rankType, myRank, myInfo, total, [[零基名次, info], …], None]
 *   info = { user_id, user_info: '["名字","0,0","0,0"]', kill_count, lose_count, refresh_time }
 *   myRank = -1 表示未上榜；rank_type 51 = 武勋榜（按 kill_count 降序）。
 * 以前这里是 samples.rankList() 硬编码的原服四人榜（杨如画/张三/李四/王五）。
 */
function rankList(serverId, opts) {
  return landScope.run(serverId, () => {
  const o = opts || {};
  const limit = Math.max(1, Math.min(300, Number(o.limit) || 20));
  const selfUid = Number(o.selfUid) || 0;
  const requested = Number(o.type);
  const type = Number.isInteger(requested) && requested >= 0 ? requested : 0;
  // 商店排行榜使用独立类型，保留原生排行榜协议。
  if (type >= 201 && type <= 208) {
    const metric = ['power', 'merit', 'siege', 'land'][(type - 201) % 4];
    const period = type <= 204 ? 'daily' : 'season';
    const view = require('./leaderboard').get().view(serverId, metric, period);
    const rows = view.rows;
    const me = rows.find(r => r.uid === selfUid);
    return [type, me ? me.rank - 1 : -1, me || {uid:selfUid, value:0}, rows.length,
      rows.slice(0, limit).map(r => [r.rank - 1, r]), null];
  }
  // 个人榜类型为 0。客户端先请求此榜，再显示主排行窗口。
  if (type === 0) {
    const table = powerTable().land || {};
    const landStats = new Map();
    for (const land of Object.values(lands())) {
      if (!land || !Number(land.owner) || (land.serverId && Number(land.serverId) !== Number(serverId))) continue;
      const uid = Number(land.owner), v = landStats.get(uid) || {count:0, power:0};
      const lv = Math.min(9, Math.max(1, Number(land.level) || 1));
      v.count++; v.power += Number(table[String(lv)]) || 0; landStats.set(uid, v);
    }
    const info = c => {
      const uid = Number(c.userid) || 0, stat = landStats.get(uid) || {count:0, power:0};
      return {
        user_id:uid, name:c.name || '无名', show_info:JSON.stringify(['0,301','0,0']),
        power:stat.power, land_count:9 + stat.count, branch_city_count:(c.subcities || []).filter(s=>!s.garrisonConfigId).length,
        shu_cheng_count:(c.subcities||[]).filter(s=>s.garrisonConfigId).length, region:Number(c.regionId) || 0, area:0,
      };
    };
    const chars = listCharacters(serverId);
    const ranked = chars.filter(c => Number(c.userid) > 0).map(info)
      .filter(x => x.power > 0).sort((a,b) => b.power - a.power || a.user_id - b.user_id);
    const idx = ranked.findIndex(x => x.user_id === selfUid);
    const self = idx >= 0 ? ranked[idx] : info(chars.find(c => Number(c.userid) === selfUid) || {userid:selfUid});
    return [0, idx, self, ranked.length, ranked.slice(0,limit).map((x,i) => [i,x]), null];
  }

  // 同盟榜按同盟汇总成员势力，城池只统计同盟占领的城池中心。
  if (type === 1) {
    const union = require('./union');
    const table = powerTable();
    const byUser = new Map();
    for (const land of Object.values(lands())) {
      if (!land || !Number(land.owner) || (land.serverId && Number(land.serverId) !== Number(serverId))) continue;
      const uid = Number(land.owner);
      const lv = Math.min(9, Math.max(1, Number(land.level) || 1));
      byUser.set(uid, (byUser.get(uid) || 0) + (Number(table.land?.[lv]) || 0));
    }
    const cities = new Map();
    for (const [wid, state] of Object.entries(mapCityState(serverId))) {
      const id = Number(state?.union_id) || 0;
      if (!id) continue;
      const city = npcCityAt(wid);
      if (!city || Number(city.city_type) !== 8 || Number(city.param) >= 70000) continue;
      const total = cities.get(id) || {count:0, value:0};
      total.count++;
      const level = Number(city.param) % 100;
      total.value += Number(table.guardCity?.[level]) || 0;
      cities.set(id, total);
    }
    const members = new Map();
    for (const c of listCharacters(serverId)) {
      const id = Number(c.unionId) || 0;
      if (!id) continue;
      const total = members.get(id) || {count:0, power:0};
      total.count++;
      total.power += byUser.get(Number(c.userid)) || 0;
      members.set(id, total);
    }
    const ranked = union.listUnions(serverId).map(u => {
      const m = members.get(Number(u.id)) || {count:0, power:0};
      const c = cities.get(Number(u.id)) || {count:0, value:0};
      return {union_id:Number(u.id), name:u.name || '无名同盟', level:Number(u.level) || 1,
        total_member:m.count, total_npc_city:c.count, power:m.power, occupy_city_value:c.value,
        region:Number(u.region) || 0, area:Number(u.area) || 0, force:0};
    }).sort((a,b) => b.power - a.power || b.occupy_city_value - a.occupy_city_value || a.union_id - b.union_id);
    const selfChar = listCharacters(serverId).find(c => Number(c.userid) === selfUid);
    const selfUnionId = Number(selfChar?.unionId) || 0;
    const idx = ranked.findIndex(u => u.union_id === selfUnionId);
    return [1, idx, idx >= 0 ? ranked[idx] : null, ranked.length,
      ranked.slice(0,limit).map((u,i) => [i,u]), {}];
  }
  // 太师势力尚无数据，其他未实现的类型也返回空榜，避免混入武勋榜。
  if (type !== 51) return [type, -1, null, 0, [], null];

  const rows = listCharacters(serverId)
    .map((c) => ({
      uid: Number(c.userid) || 0,
      name: c.name || '无名',
      kill: Math.max(0, Number(c.res && c.res.wu_xun_total) || 0),
      lose: Math.max(0, Number(c.loseCount) || 0),
      t: Number(c.killRefreshTime) || 0,
    }))
    .filter((x) => x.uid > 0 && x.kill > 0)
    .sort((a, b) => (b.kill - a.kill) || (a.uid - b.uid));

  const infoOf = (x) => ({
    user_id: x.uid,
    user_info: JSON.stringify([x.name, '0,0', '0,0']),
    kill_count: x.kill,
    lose_count: x.lose,
    refresh_time: x.t,
  });

  const idx = rows.findIndex((x) => x.uid === selfUid);
  const myRank = idx >= 0 ? idx : -1; // 协议名次从 0 开始，未上榜为 -1
  const me = idx >= 0 ? rows[idx] : null;
  const self = me || (() => {
    const c = getCharacter(selfUid, serverId) || {};
    return { uid: selfUid, name: c.name || '无名', kill: Math.max(0, Number(c.res && c.res.wu_xun_total) || 0),
      lose: Number(c.loseCount) || 0, t: Number(c.killRefreshTime) || 0 };
  })();

  const list = rows.slice(0, limit).map((x, i) => [i, infoOf(x)]);
  return [type, myRank, infoOf(self), rows.length, list, null];

  });
}

/**
 * 21 GET_FIELD_INFO_CMD 回包的 64 字段模板。
 * ★ 2026-12-04：旧实现手写 row[0..61]，与原服实抓有 10 处下标/类型错位
 *   （原服 [4][5]=0 我们填 100、[18]='' 我们塞字符串、[54]=数字我们塞了数组、
 *     [56] 才是 [0,0,0]）。类型错位会让客户端在产量面板 `.get()` 到错类型 → 空引用崩溃。
 * 现在以原服样本为模板深拷贝，只覆盖「标题/归属/等级」这些语义明确的字段，
 * 其余保持原服默认值，保证类型 100% 一致。
 */
const LAND_INFO_TPL_FILE = path.join(DATA_DIR, 'land_info_template.json');
let _landInfoTpl = null;
function landInfoTemplate() {
  if (_landInfoTpl) return _landInfoTpl;
  const t = readJson(LAND_INFO_TPL_FILE, []);
  _landInfoTpl = Array.isArray(t) && t.length === 64 ? t : new Array(64).fill(0);
  return _landInfoTpl;
}
function resetLandInfoTemplate() { _landInfoTpl = null; }

/** 生成本地块的 21 回包行（深拷贝模板后覆盖语义字段） */
function landInfoRow(wid,serverId=1,viewer=null) {
  return landScope.run(serverId, () => {
  const tpl = landInfoTemplate();
  const row = JSON.parse(JSON.stringify(tpl));
  const info = landInfo(wid);
  const land = getLand(wid);
  const level = (land && land.level) ? land.level : (info.level || 1);
  row[0] = `土地Lv.${level}`;
  // ★ 模板里的 [1]/[2] 是原服玩家的名字（荥阳马闲军 / 天神），必须无条件清空，
  //   否则无主地块会把别人的名字显示出来 —— 和 Tb_* 模板行泄露原服数据同一类事故。
  row[1] = '';
  row[2] = '';
  // [18] 资源类型：原服该位是字符串（空串），这里填资源名保持同类型
  row[18] = info.resType === '无' ? '' : info.resType;
  // 21 详情回包独立于地图段 14，普通领地也需要填充耐久。
  if (land && Number(land.owner) && (!land.serverId || Number(land.serverId)===Number(serverId))) {
    const d=landDurabilityOf(land,wid);
    const owner=getCharacter(land.owner,serverId);
    const camp=require('./taishi-camp');
    const home=camp.byUid(land.owner,serverId);
    if(home){row[1]=home.name;row[2]=camp.unionName(camp.nativeUnion(home));}
    const vision=require('./vision');
    const visible=!!viewer && (vision.friendly(viewer,owner) || vision.sees(viewer,wid));
    row[4]=visible?Math.round(d.cur):0;
    row[5]=visible?Math.round(d.max):0;
    row[6]=visible?(Number(land.durabilityTime)||Number(land.time)||0):0;
    row[7]=d.max>0?Math.floor(100*d.cur/d.max):0;
  }
  const city=npcCityAt(wid);
  if(city){
    const d=require('./npc-siege').display(city,serverId);
    const cityLevel=city.taishiCamp?require('./taishi-camp').advance(serverId,city).level:d.enemy.level;
    if(city.name)row[0]=city.name+' Lv.'+cityLevel;
    const u=require('./union').getUnion(d.state.unionId);
    row[2]=u&&Number(u.serverId)===Number(serverId)?String(u.name||''):'';
    if(d.state.taishiAiId||city.taishiCamp&&!d.state.ownerUid){
      const t=require('./taishi-camp'),union=d.state.unionId||city.unionId;
      row[2]=t.unionName(t.nativeUnion({unionId:union}));
    }
    if(d.state.ownerUid){const owner=getCharacter(d.state.ownerUid,serverId);row[1]=owner?.name||'';}
    row[4]=Math.floor(d.state.durability);
    row[5]=city.taishiCamp?require('./taishi-camp').advance(serverId,city).durability_max:Number(city.durability_max)||100;
    row[6]=d.recoverAt;
    row[7]=Math.floor(100*row[4]/row[5]);
    row[8]=require('./npc-siege').allianceOwned(city)
      ? require('./siege-presentation').firstOccupation(d.state,serverId) : null;
    row[9]='';
    row[10]=d.left;
    row[11]=d.total;
    row[12]=d.armyNumRecoverAt;
  }
  // 玩家主城/分城及其城区不在 lands.json 中：21 详情必须回填归属玩家、同盟与耐久，
  // 否则点击其他玩家主城时客户端拿不到信息（2026-12-25）。
  const site = require('./city-siege').at(wid, serverId);
  if (site) {
    const siteView = require('./city-siege').view(site, wid);
    const siteOwner = getCharacter(siteView.ownerUid, serverId) || site.char;
    const siteUnion = require('./union').unionOfChar(siteOwner);
    row[1] = siteOwner?.name || '';
    row[2] = siteUnion?.name || '';
    row[4] = Math.round(siteView.durability);
    row[5] = Math.round(siteView.max);
    row[6] = Number(siteView.time) || 0;
    row[7] = siteView.max > 0 ? Math.floor(100 * siteView.durability / siteView.max) : 0;
  }
  // 攻城营垒地块详情：客户端 LandOperationPanel._checkGongChengCanAttack 读取 row[56]。
  // 模板默认为 [0,0,0]，已集结队伍时也必须回填，否则误报「攻城营垒中没有队伍集结」。
  try {
    const sc=require('./siege-camp');
    if(sc.at(wid)){
      const campData=sc.landInfo(wid,serverId);
      if(campData)row[56]=campData;
    }
  } catch(e) { /* 营垒模块异常时保留模板默认值，不影响普通地块详情 */ }
  return { row, info, land, level };

  });
}

function userRow(c) {
  return landScope.run(c?.serverId, () => {
  const now = Math.floor(Date.now() / 1000);
  const row = new Array(USER_COLS.length).fill(0);
  const set = (name, v) => { const i = USER_COLS.indexOf(name); if (i >= 0) row[i] = v; };
  set('userid', c.userid);
  set('passport', `${c.userid}@ad.netease.win.163.com`);
  set('role_id', String(c.userid));
  set('name', c.name);
  set('role_name', `${c.name}#${c.userid}`);
  set('introduction', String(c.introduction || ''));
  set('city_wid', c.cityWid);
  set('reg_time', c.createTime || now);
  set('create_time', c.createTime || now);
  set('login_time', now);
  set('state', c.fallen?2:1);
  const affiliation = require('./city-siege').affiliation(c);
  set('affiliated_union_id',affiliation.id);
  set('affiliated_union_name',affiliation.name);
  set('rebel_cur',c.fallen?.rebelPaid||0);set('rebel_total',c.fallen?.rebelTotal||0);
  set('branch_city_count',(c.subcities||[]).filter(s=>!s.garrisonConfigId).length);set('shu_cheng_count',(c.subcities||[]).filter(s=>s.garrisonConfigId).length);set('move_city_time',c.moveCityTime||0);
  // 同盟归属（顶栏/头像旁的同盟名与 union_id，和同盟系统同源）
  try {
    const _uu = require('./union').unionOfChar(c);
    set('union_id', _uu ? Number(_uu.id) : 0);
    set('union_name', _uu ? String(_uu.name || '') : '');
  } catch (_) { /* 同盟模块不可用时保持默认 0/'' */ }
  // 第一赛季下 UserData.isNewbieTaskFinished 的判断是：
  //   if SysParamData.getCurrentSeason() == 1:
  //       return AllTableData.user[userID].get('newbie_guide', 0) > 0
  //   return True
  // 该值决定 ComponentMapInput._user_data_zoomable -> 新手期禁止缩放。
  // 私服没有官方引导流程，置 1 表示新手引导已完成，否则地图永远不能缩放。
  set('newbie_guide', 1);
  // 虎符：抽卡货币，客户端主界面资源栏直接从 Tb_user.hufu_cur 取值
  set('hufu_cur', (c.res && Number(c.res.hufu)) || 0);
  // 玉符：充值货币，顶栏「玉符」读 Tb_user.yuan_bao_cur
  set('yuan_bao_cur', (c.res && Number(c.res.yufu)) || 0);
  // 将令：Tb_user.jiang_ling_cur，玉符 1:1 兑换获得，用于购买画像/外观
  set('jiang_ling_cur', (c.res && Number(c.res.jiangling)) || 0);
  // 领地数：头像旁「x/上限」，必须与实占一致（以前漏设，固定走默认 0/9）
  set('land_count', 9 + landCount(c.userid));
  set('fort_count', (c.forts || []).filter(f=>!require('./fort').camp(f)).length);
  // 势力值：顶栏数字读 Tb_user.power，= 土地分值 + 守军城区 + 个人建筑（data/power_value.json）
  set('power', powerValue(c.userid, c.serverId));
  // 名望：决定领地上限。原服实抓为 1200000/1200000、renown_add=6000、
  //   renown_exceed=27500、renown_get_by_time=417500（玩家 109 块地）。
  //   给 20000 时客户端换算出的上限只有 2 块地，占地会被直接卡死。
  set('renown_cur', require('./renown').current(c));
  set('renown_max', require('./renown').maxRenown(c));
  set('renown_add', 6000);
  set('renown_time', Number(c.renownTime) || now);
  set('renown_exceed', Math.max(0, Number(c.renownExceed) || 0));
  set('renown_get_by_time', Math.max(0, Number(c.renownGetByTime) || 0));
  // 战报结算/个人页读的是 Tb_user.period_wu_xun；只写 Tb_user_res 会导致打了玩家仍显示 0 武勋。
  set('period_wu_xun', Math.max(0, Number(c.res && c.res.wu_xun_total) || 0));
  set('bandit_wu_xun', Math.max(0, Number(c.res && c.res.bandit_wu_xun) || 0));
  return row;

  });
}

const WORLD_CITY_COLS = (
  'wid,city_type,param,facade,facade3d,name,userid,farmer_userid,union_id,clan_id,op_userid,force_type,' +
  'durability_cur,durability_max,durability_time,durability_add_ratio,protect_end_time,flied_protect_end_time,' +
  'begin_time,end_time,first_end_time,belong_city,state,description,guard_end_time,borrow_land_union_id,' +
  'reduced_build_time,desert_reason,farmer_land_begin_time,farmer_land_state,farmer_land_end_time,' +
  'farmer_durability_cur,farmer_durability_max,farmer_durability_time,farmer_durability_add_ratio,' +
  'farmer_protect_end_time,reclamation_state,ai_buildable_time,jishou_buff_time,fort_share,link_bonfire_wid,' +
  'occupy_count,link_city_wid,link_city_state,supply_range,desert_after_build,well_range'
).split(',');

function worldCityRow(c) {
  const now = Math.floor(Date.now() / 1000);
  const cityType = Number(c.cityType) || 1;
  const row = new Array(WORLD_CITY_COLS.length).fill(0);
  const set = (name, v) => { const i = WORLD_CITY_COLS.indexOf(name); if (i >= 0) row[i] = v; };
  set('wid', c.cityWid);
  set('city_type', cityType);
  set('param', c.cityParam ?? (cityType === 5 ? 0 : 1));
  set('facade', c.facade ?? template().cityFacade ?? '');
  set('facade3d', c.beginnerProfile && cityType === 1 ? buildLevelList(c) : (c.facade3d ?? template().cityFacade3d ?? ''));
  set('name', c.name || '');
  set('userid', c.userid);
  set('union_id', c.unionId || 0);
  set('op_userid', c.opUserId ?? (cityType === 5 ? 0 : c.userid));
  set('force_type', Number(c.forceType) || 0);
  set('durability_cur', c.durability ?? 1600);
  set('durability_max', c.durabilityMax ?? 1600);
  set('durability_time', c.durabilityTime ?? c.createTime ?? now);
  set('protect_end_time',Number(c.protectEndTime)||0);
  set('guard_end_time', c.guardEndTime || 0);
  set('fort_share', Number(c.fortShare) || 0);
  set('state', c.cityState ?? 0); // 保留参考数据值，不推断枚举含义。
  set('begin_time', c.cityBeginTime ?? 0);
  set('end_time', c.cityEndTime ?? 0);
  set('belong_city', c.belongCity || 0);
  set('description', '');
  return row;
}

// 地图仅展示已完成的建筑等级。初建中的城池通过施工时间字段显示。
function siegeVisualBuildList(site) {
  const c=site.char;
  const completed=(c.builds||[]).filter(b=>Number(b.cityWid)===site.wid &&
    (Number(b.state)?Number(b.previousLevel):Number(b.level))>0)
    .map(b=>Number(b.buildId)+','+(Number(b.state)?Number(b.previousLevel):Number(b.level))).join(',');
  return completed;
}
function siegeSceneRow(site,w) {
  const cs=require('./city-siege'), v=cs.view(site,w), c=site.char, now=Math.floor(Date.now()/1000);
  // 地图地块的 0 段遵循原服 21 列结构，建筑列表固定在第 13 列。
  if(v.district)return {0:[5,0,v.ownerUid,mapOwnerUnionId(v.ownerUid,c.serverId),0,'','',site.wid,0,0,0,0,0,'',0,0,0,0,0,-1,0],
    2:[0,0,0,0,0,''],21:[5,Math.floor(v.durability),v.max,now]};
  const construction=!site.main&&(c.builds||[]).find(b=>Number(b.cityWid)===site.wid&&
    Number(b.buildId)===cs.hallId(site)&&Number(b.state)&&!Number(b.previousLevel));
  const facade=construction?'':site.main?(c.facade||template().cityFacade||'!1Y+E0;,*,Y~Y~Y~Y~Y~Y~Y~Y~'):site.site.garrisonConfigId?(require('./city-buildings').level(c,site.wid,100)>0?'ɴ':''):"!1)--*),'&";
  const builds=site.main?(buildLevelList(c)||c.cityBuildList||template().cityBuildList||CITY_BUILD_LIST):
    siegeVisualBuildList(site);
  const subLayout='1122050,100010;1122070,100003;1122090,100008;1122140,100009;1133050,50005;'+
    '1212010,10008;1221020,30005;1299010,0;1322010,100005;1322030,40005;1333050,80004;';
  const layout=site.main?(c.buildLayout||template().cityBuildLayout||DEFAULT_CITY_SCENE_LAYOUT):subLayout;
  const subParam=site.site.garrisonConfigId||site.site.cityParam||landConfigId(site.wid,site.site.centerLevel||1)||1;
  return {0:[site.main?1:site.site.garrisonConfigId?29:3,site.main?1:subParam,c.userid,mapOwnerUnionId(c.userid,c.serverId),c.createTime||now,facade,
    site.main?c.name||'':site.site.name||'分城',0,construction?1:0,0,
    construction?(Number(construction.beginTime)||0):0,construction?Number(construction.endTime)||0:0,0,builds,0,0,0,0,0,-1,0],
    2:[0,0,0,0,0,''],21:[site.main?1:site.site.garrisonConfigId?29:3,Math.floor(v.durability),v.max,now],4:[layout,'']};
}
function siegeWorldRow(site,w) {
  const cs=require('./city-siege'), v=cs.view(site,w), c=site.char;
  const construction=!site.main&&!v.district&&(c.builds||[]).find(b=>Number(b.cityWid)===site.wid&&
    Number(b.buildId)===cs.hallId(site)&&Number(b.state)&&!Number(b.previousLevel));
  const subParam=site.site.garrisonConfigId||site.site.cityParam||landConfigId(site.wid,site.site.centerLevel||1)||1;
  const subBuilds=v.district?'':siegeVisualBuildList(site);
  return worldCityRow({...c,cityWid:w,cityType:v.district?5:site.main?1:site.site.garrisonConfigId?29:3,cityParam:v.district?0:site.main?1:subParam,
    cityState:construction?1:0,cityBeginTime:construction?Number(construction.beginTime)||0:0,
    cityEndTime:construction?Number(construction.endTime)||0:0,
    userid:v.ownerUid,unionId:cs.unionId(cs.findChar(v.ownerUid,c.serverId)),
    name:!v.district?(site.main?c.name:(site.site.name||'')):'',facade:v.district||construction?'':site.main?(c.facade||template().cityFacade||''):site.site.garrisonConfigId?(construction?'':'ɴ'):"!1)--*),'&",
    facade3d:v.district||construction?'':site.main?(buildLevelList({...c,cityWid:w})||c.facade3d||''):subBuilds,opUserId:v.district?0:c.userid,
    durability:Math.floor(v.durability),durabilityMax:v.max,durabilityTime:Math.floor(Date.now()/1000),
    protectEndTime:v.protectEnd,belongCity:v.district?site.wid:0});
}
// 登录与增量同步共用领地耐久，保留已发生的拆迁。
function landWorldRow(wid, land, serverId) {
  const d = landDurabilityOf(land, wid);
  return worldCityRow({
    cityWid: Number(wid), cityType: 2, cityParam: landConfigId(wid, land.level),
    userid: Number(land.owner), unionId: mapOwnerUnionId(land.owner,serverId||land.serverId), name: '', facade: '', facade3d: '',
    durability: Math.round(d.cur), durabilityMax: Math.round(d.max),
    durabilityTime: Number(land.durabilityTime) || Number(land.time) || 0,
    belongCity: 0, cityState: land.abandonEndTime ? 2 : 0,
    protectEndTime: landProtectionEnd(land), cityBeginTime: Number(land.abandonBeginTime) || 0,
    cityEndTime: Number(land.abandonEndTime) || 0, opUserId: 0,
  });
}
function worldCityRows(c) {
  return landScope.run(c?.serverId, () => {
  if (!c || !c.cityWid) return [];
  const cs=require('./city-siege'), rows=[];
  const myUid=Number(c.userid);
  for(const owner of listCharacters(c.serverId)){
    const ownerUid=Number(owner.userid);
    for(const site of cs.sites(owner))
      for(const w of [site.wid,...cs.siteTiles(site)]) {
        // 归属直接读存档字段，口径同 cs.view() 的 ownerUid：中心格归城主，城区格看 districts[w]
        // （已释放的城区 ownerUid=0）。省掉每格一次完整的耐久/回复计算。
        const st=cs.state(site,w);
        const tileOwner=w===site.wid?ownerUid:(st.released?0:(st.ownerUid==null?ownerUid:Number(st.ownerUid)||0));
        if(tileOwner===myUid)rows.push(siegeWorldRow({...site,district:w!==site.wid},w));
      }
  }
  const existing = new Set(rows.map((row) => Number(row[0])));
  for (const f of c.forts || []) {
    rows.push(require('./fort').row(c, f));
    existing.add(Number(f.wid));
  }
  const sharing = require('./shared-fort');
  for (const owner of sharing.eligible(c) ? listCharacters(c.serverId) : []) {
    if (Number(owner.unionId)!==Number(c.unionId) || !sharing.eligible(owner)) continue;
    for (const f of owner.forts || []) {
      if (!existing.has(Number(f.wid)) && sharing.count(f)) {
        rows.push(require('./fort').row(owner,f));
        existing.add(Number(f.wid));
      }
    }
  }
  for (const [widStr, land] of Object.entries(lands())) {
    const wid = Number(widStr);
    if (Number(land.owner) !== Number(c.userid) || (land.serverId && Number(land.serverId)!==Number(c.serverId)) || existing.has(wid)) continue;
    const npc=npcCityAt(wid);
    if(npc){
      if(npc.wildFort){rows.push(npcCityRow(npc,c.serverId));existing.add(wid);}
      continue;
    }
    rows.push(landWorldRow(wid, land, c.serverId));
  }
  for(const row of npcSiegeRows(c.serverId))if(!existing.has(Number(row[0]))) {rows.push(row);existing.add(Number(row[0]));}
  for(const city of npcPreviewCities(c.serverId))if(!existing.has(Number(city.wid))) {
    rows.push(npcCityRow(city,c.serverId));existing.add(Number(city.wid));
  }
  const camp=require('./taishi-camp');
  if(camp.at(camp.CAMP.wid,c.serverId)&&!existing.has(camp.CAMP.wid))rows.push(npcCityRow(camp.CAMP,c.serverId));
  return rows;

  });
}

function npcCityState(city,serverId){return require('./npc-siege').view(city,serverId);}
function npcPreviewCities(serverId) {
 const preview=require('./npc-faction-preview');
 if (!preview.isPreviewCity({wid:preview.LUOYANG},serverId)) return [];
 const x=Math.floor(preview.LUOYANG/10000),y=preview.LUOYANG%10000, cities=[];
 for(let dx=-2;dx<=2;dx++)for(let dy=-2;dy<=2;dy++){
  const city=npcCityAt((x+dx)*10000+y+dy);
  if(preview.isPreviewCity(city,serverId))cities.push(city);
 }
 return cities;
}
function npcCityRow(city,serverId){
 if(city?.taishiCamp){
   const camp=require('./taishi-camp'),st=npcCityState(city,serverId),max=camp.advance(serverId,city).durability_max;
   return worldCityRow({cityWid:city.wid,cityType:city.city_type,cityParam:camp.advance(serverId,city).level,
    name:city.name,userid:st.ownerUid||city.uid,unionId:st.ownerUid?st.unionId:city.unionId,facade:st.ownerUid?'':city.facade,facade3d:'',
    forceType:st.ownerUid?0:camp.FORCE,durability:Math.floor(st.durability),durabilityMax:max,
    protectEndTime:st.protectEnd,opUserId:st.capturedBy||0});
 }
 city=require('./season-map-rules').cityFor(city,serverId);
 const st=npcCityState(city,serverId);
 return worldCityRow({cityWid:city.wid,cityType:city.city_type,cityParam:city.param,name:city.name,userid:st.ownerUid,unionId:st.unionId,
 facade:city.facade,facade3d:city.facade3d,forceType:st.taishiAiId?48:require('./npc-faction-preview').forceFor(city,serverId,st),durability:Math.floor(st.durability),durabilityMax:city.durability_max,durabilityTime:Math.floor(Date.now()/1000),
 guardEndTime:0,protectEndTime:st.protectEnd,belongCity:city.belong_city,opUserId:st.capturedBy||0});
}
function npcSceneRow(city,serverId){
 if(city?.taishiCamp){
   const camp=require('./taishi-camp'),st=npcCityState(city,serverId),max=camp.advance(serverId,city).durability_max;
    return {0:[city.city_type,camp.advance(serverId,city).level,st.ownerUid||city.uid,st.ownerUid?st.unionId||0:city.unionId,st.protectEnd||0,
    st.ownerUid?'':city.facade,city.name,0,0,0,0,0,st.ownerUid?0:camp.FORCE,'',0,0,0,0,-1,0],
    2:[0,0,0,0,0,''],3:(()=>{const d=require('./npc-siege').display(city,serverId),g=camp.garrison(serverId,city);return [d.state.enemy?Math.min(d.left,g.waveCount):g.waveCount,d.recoverAt,5];})(),21:[city.city_type,Math.floor(st.durability),max,Math.floor(Date.now()/1000)]};
 }
 city=require('./season-map-rules').cityFor(city,serverId);
 const st=npcCityState(city,serverId),time=Math.floor(Date.now()/1000);
 const preview=require('./npc-faction-preview');
 if(!preview.isPreviewCity(city,serverId)&&!st.taishiAiId)
  return {0:[Number(city.city_type),Number(city.param),Number(st.ownerUid)||0,Number(st.unionId)||0,st.protectEnd||0,'',city.name||'',Number(city.belong_city)||0,0,0,0,0,0,city.facade3d||'',0,0,0,0,0,-1,0],2:[0,0,0,0,0,''],21:[Number(city.city_type),Math.floor(st.durability),Number(city.durability_max),time]};
 const force=st.taishiAiId?48:preview.forceFor(city,serverId,st);
 // 客户端第 5 项解码外观，第 13 项读取城内建筑列表。
 return {0:[Number(city.city_type),Number(city.param),Number(st.ownerUid)||0,Number(st.unionId)||0,st.protectEnd||0,city.facade||'',city.name||'',Number(city.belong_city)||0,0,0,0,0,force,'',0,0,0,0,0,-1,0],2:[0,0,0,0,0,''],21:[Number(city.city_type),Math.floor(st.durability),Number(city.durability_max),time]};
}
function npcSiegeRows(serverId){return require('./npc-siege').touched(serverId).map(st=>npcCityAt(st.wid)).filter(Boolean).map(city=>npcCityRow(city,serverId));}
/** 共用当前的归属行生成逻辑，避免登录包与更新包字段不一致。 */
function cityBelongRow(c) {
  const cx = widX(c.cityWid), cy = widY(c.cityWid);
  let npcWid = 0;
  let bestD = Infinity;
  for (const city of mapCities()) {
    const distance = Math.abs(city.pos[0] - cx) + Math.abs(city.pos[1] - cy);
    if (distance < bestD) { bestD = distance; npcWid = Number(city.wid); }
  }
  return [1, c.userid, npcWid, c.regionId || 1, c.unionId || 0, c.cityWid];
}

/* Tb_user_city（32 列）：主城状态，客户端没有这行就不进地图 */
const USER_CITY_COLS = (
  'city_wid,userid,garrison,forces_cur,wood_cost,iron_cost,stone_cost,food_cost,state,end_time,' +
  'build_time,extend_wids,redif_add,redif_cur,redif_max,redif_time,training_redif_cur,' +
  'training_redif_add_speed,training_redif_max,training_redif_time,res_cost_record,limit_hp,' +
  'limit_level,limit_energy,limit_march_time,condition_active,land_pray_id,land_pray_direction,' +
  'redif_exceed,revenue_cur,mu_bing_time,mu_bing_freeze'
).split(',');

function userCityRow(c) {
  const row = new Array(USER_CITY_COLS.length).fill(0);
  const set = (name, v) => { const i = USER_CITY_COLS.indexOf(name); if (i >= 0) row[i] = v; };
  // 全部按原服主城（3870472）那一行对齐：
  //   [3870472, 12771, '0,0,0,', 98900, 2387, 2931, 0, 8399, 12, 0, 0,
  //    '3880471,3860473,3860471,3880473,3860472,3870473,3870471,3880472', ...]
  const cx = Math.floor(Number(c.cityWid) / 10000);
  const cy = Number(c.cityWid) % 10000;
  const nb = [];
  for (let dx = -1; dx <= 1; dx++) {
    for (let dy = -1; dy <= 1; dy++) {
      if (!dx && !dy) continue;
      nb.push((cx + dx) * 10000 + (cy + dy));
    }
  }
  set('city_wid', c.cityWid);
  set('userid', c.userid);
  set('garrison', '0,0,0,');                    // 原服是 '0,0,0,'，不是 ''
  set('forces_cur', 114516);
  set('wood_cost', 2311);
  set('iron_cost', 2823);
  set('food_cost', 8043);
  set('state', 12);                             // ★ 原服主城 state=12（不是 0）
  // 原服 8 格顺序（相对中心）：+1,-1 / -1,+1 / -1,-1 / +1,+1 / -1,0 / 0,+1 / 0,-1 / +1,0
  set('extend_wids', c.beginnerProfile ? (c.extendedWids || []).join(',') : [[1, -1], [-1, 1], [-1, -1], [1, 1], [-1, 0], [0, 1], [0, -1], [1, 0]]
    .map(([dx, dy]) => (cx + dx) * 10000 + (cy + dy)).join(','));
  const reserve = require('./recruitment').reserve(c);
  set('redif_cur', reserve.count);
  set('redif_time', reserve.time);
  set('training_redif_time', c.createTime || 0);
  set('res_cost_record', '54,1,90400,3,120800,2,226800;21,3,700,2,1400;23,1,700,2,1400;13,1,150,2,200;');
  set('condition_active', '');
  set('mu_bing_time', Number(c.internalProvisions?.recruitCity) === Number(c.cityWid) ? Number(c.internalProvisions.recruitTime) || 0 : 0);
  set('mu_bing_freeze', Number(reserve.freezeUntil) || 0);
  set('redif_add', reserve.rate);
  set('redif_max', reserve.max);
  // 主城行 revenue_cur = 当前总税收（城内设施主城+分城 + 守军城区），与收税实际到账一致。
  set('revenue_cur', require('./economy').revenueAmount(c));
  set('res_cost_record', '54,1,90400,3,120800,2,226800;21,3,700,2,1400;23,1,700,2,1400;13,1,150,2,200;');
  return row;
}

/**
 * Tb_user_build 行（17 列）
 * 字段顺序来自登录包下发的表头：
 *   id, city_wid, build_id, userid, level, state, queue, effect_state,
 *   end_time, build_userid, build_completed, build_count, upgrade_help_level,
 *   union_help_count, can_help_share, link_city_wid, link_city_state
 */
/** 新建角色时补齐facade3d列出的建筑，不覆盖已配置的建筑ID、等级和状态。 */
function syncBuildsFromFacade(c) {
  if (!c) return c;
  const f = c.facade3d ?? template().cityFacade3d ?? '';
  const parts = String(f).split(',');
  const builds = Array.isArray(c.builds) ? c.builds : [];
  const existing = new Set(builds.map((b) => Number(b.buildId)));
  let nextId = Math.max(0, ...builds.map((b) => Number(b.id) || 0)) + 1;
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const buildId = Number(parts[i]), level = Number(parts[i + 1]);
    if (!Number.isInteger(buildId) || buildId <= 0 || !Number.isInteger(level) || level < 0) continue;
    if (existing.has(buildId)) continue;
    builds.push({ id: nextId++, buildId, level, state: 0 });
    existing.add(buildId);
  }
  c.builds = builds;
  return c;
}

/**
 * 按 cityBuildList 校正玩家建筑，下发 Tb_user_build 前必须过一遍。
 *
 * 做两件事：
 *   1) 压制超限等级 —— 客户端 cfg_build 每个建筑只有 1..max_level 的配置。
 *      等级一旦超过，cfg_build[id][level] 是 None，设施界面 _refreshName 抛
 *      AttributeError: 'NoneType' object has no attribute 'res_cost'，点开就卡死。
 *   2) 补齐缺失建筑 —— user_build 里没有行的建筑，客户端取到的等级不是 0 而是
 *      一个错误 fallback，同样会炸 UI，也会让城内显示缺楼。
 *
 * 幂等，可重复调用。
 */
function ensureCityBuilds(c) {
  if (!c || !c.cityWid) return c;
  const cap = cityBuildLevelCap(Number(c.cityType) || 1);
  const builds = Array.isArray(c.builds) ? c.builds : (c.builds = []);
  const byId = new Map();
  for (const b of builds) if (!Number(b.cityWid) || Number(b.cityWid)===Number(c.cityWid)) byId.set(Number(b.buildId), b);
  let nextId = Math.max(0, ...builds.map((b) => Number(b.id) || 0)) + 1;
  let capped = 0;
  let added = 0;
  for (const idStr of Object.keys(cap)) {
    const buildId = Number(idStr);
    const top = cap[idStr];
    const b = byId.get(buildId);
    if (!b) {
      // 补齐一律用 1 级：cap 里的值只是「原服某个玩家的快照」，不代表该建筑一定支持到那么高，
      // 用 1 级是唯一保证不越界的选择（段14[13] 仍按快照下发，只影响外观不影响数值）。
      builds.push({ id: nextId++, buildId, level: c.beginnerProfile || buildId === 44 ? 0 : 1, state: 0, cityWid: Number(c.cityWid) });
      byId.set(buildId, builds[builds.length - 1]);
      added += 1;
      continue;
    }
    if (!Number(b.level) && !c.beginnerProfile && buildId !== 44) b.level = 1;
    if (Number(b.level) > top) {
      console.log(`[WORLD] ${c.userid} 建筑 ${buildId} 等级 ${b.level} 超过客户端上限 ${top}，已压制`);
      b.level = top;
      capped += 1;
    }
    if (!b.cityWid) b.cityWid = Number(c.cityWid);
  }
  if (capped || added) {
    console.log(`[WORLD] ${c.userid} 建筑校正完成：压制 ${capped} 个、补齐 ${added} 个，共 ${builds.length} 个`);
    saveChars(c);
  }
  return c;
}

// 官方 2025-04-23 戍城调整：疾风营54、铁壁营52、军机营53、尚武营51、募兵所37、兵营30、封禅台44、点将台(含晋160)
// 在戍城(cityType=29)内直接继承主城等级、无需本地建造升级。
// 本地存档行 level 仍是 0，若原样下发给客户端，客户端前置检查（如前锋营需募兵所Lv.5）会误判本地募兵所未建造而隐藏建造按钮。
const GARRISON_INHERIT_BUILD_IDS = new Set([30, 31, 32, 33, 34, 35, 160, 37, 44, 51, 52, 53, 54]);

function buildRow(b, c) {
  let level = Number(b.state) ? Math.max(0, Number(b.previousLevel) || 0) : (Number(b.level) || 0);
  let state = Number(b.state) || 0;
  let endTime = Number(b.endTime) || 0;
  const isGarrisonRow = Number(b.cityType) === 29 || (c.subcities || []).some(
    (s) => Number(s.wid) === Number(b.cityWid) && !!s.garrisonConfigId
  );
  if (isGarrisonRow && GARRISON_INHERIT_BUILD_IDS.has(Number(b.buildId))) {
    const main = (c.builds || []).find((x) => Number(x.buildId) === Number(b.buildId)
      && (!Number(x.cityWid) || Number(x.cityWid) === Number(c.cityWid)));
    level = main ? Math.max(0, Number(Number(main.state) ? main.previousLevel : main.level) || 0) : 0;
    state = 0;
    endTime = 0;
  }
  return [
    b.id,                          // 0  id
    Number(b.cityWid) || c.cityWid, // 1  city_wid（★ 必须按建筑自身归属下发，写死主城会让分城建筑显示在主城）
    b.buildId,                     // 2  build_id
    c.userid,                      // 3  userid
    level,                         // 4 level：施工期间仍为已完成等级，完成后才升至目标等级；戍城继承设施取主城已完成等级
    state,                         // 5  state
    0,                             // 6  queue
    0,                             // 7  effect_state
    endTime,                       // 8 end_time
    0,                             // 9  build_userid（原服是 0）
    state ? 0 : 1,                 // 10 build_completed
    Number(b.state) && b.upgradeQueue?.length ? b.upgradeQueue.length + 1 : 0, // 11 build_count
    '',                            // 12 upgrade_help_level（原服是空字符串）
    0,                             // 13 union_help_count
    0,                             // 14 can_help_share
    0,                             // 15 link_city_wid
    0,                             // 16 link_city_state
  ];
}

function reset() {
  tpl = null;
  chars = null;
  _buildCfgCache = null;
  _buildCapsByType = {};
}


/* ============ 武将画像（Tb_cfg_icon_shop / Tb_user_facade_card，936 购买） ============ */
let _heroCfgForFacade = null;
function _heroCfgForFacadeGet(id) {
  if (!_heroCfgForFacade) {
    try { _heroCfgForFacade = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hero_cfg.json'), 'utf8')); }
    catch (_e) { _heroCfgForFacade = {}; }
  }
  return _heroCfgForFacade[String(id)] || null;
}
let _iconShopCfg = null;
function _iconShopCfgGet(facadeId) {
  if (!_iconShopCfg) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'icon_shop_cfg.json'), 'utf8'));
      _iconShopCfg = raw && raw.items ? raw.items : (Array.isArray(raw) ? Object.fromEntries(raw.map(r => [String(r.heroid), r])) : (raw || {}));
    } catch (_e) { _iconShopCfg = {}; }
  }
  const row = _iconShopCfg[String(facadeId)];
  return row ? (row.heroid ? row : Object.assign({ heroid: Number(facadeId) }, row)) : null;
}
const HERO_FACADE_CURRENCIES = {
  96: { field: 'yufu', label: '四通玉符' },
  97: { field: 'jiangling', label: '将令' },
  98: { field: 'hufu', label: '虎符' },
  99: { field: 'yufu', label: '普通玉符' },
};
function parseFacadePrice(costStr) {
  if (!costStr) return null;
  for (const seg of String(costStr).split(';')) {
    const m = seg.trim().match(/^(\d+)\s*,\s*(\d+)$/);
    if (!m) continue;
    const cid = Number(m[1]), price = Number(m[2]);
    const cur = HERO_FACADE_CURRENCIES[cid];
    if (cur && price > 0) return { currency: cid, cost: price, field: cur.field, label: cur.label };
  }
  return null;
}
/** 兼容旧引用；实际售价按 data/icon_shop_cfg.json 中每个画像的 cost 字段解析。 */
const HERO_FACADE_PRICE = 1688;
function _facadeBaseHero(facadeId) {
  const shop = _iconShopCfgGet(facadeId);
  if (shop && Number(shop.base_hero_id) > 0) return Number(shop.base_hero_id);
  const cfg = _heroCfgForFacadeGet(facadeId);
  return cfg && Array.isArray(cfg.raw) ? (Number(cfg.raw[23]) || 0) : 0;
}
function _facadeOwned(c, fid, now) {
  return (c.facadeCards || []).some(r => Number(r.facade_heroid) === Number(fid) && (!Number(r.end_time) || Number(r.end_time) > now));
}
function _heroMatchesFacadeBase(h, baseHero) {
  if (!baseHero) return true;
  const hId = Number(h.heroId) || 0;
  if (hId === baseHero) return true;
  const hc = _heroCfgForFacadeGet(hId);
  if (hc && Array.isArray(hc.raw) && (Number(hc.raw[23]) === baseHero || Number(hc.raw[24]) === baseHero)) return true;
  return false;
}
/** 默认画像在客户端轮换池里的占位 ID（config_data.ROTATE_FACADE_DYNAMIC_ICON_DEFAULT = -1）。 */
const ROTATE_FACADE_DEFAULT = -1;
function _heroJudgeBase(h) {
  const hid = Number(h && h.heroId) || 0;
  const hc = _heroCfgForFacadeGet(hid);
  const base = hc && Array.isArray(hc.raw) ? Number(hc.raw[23]) || 0 : 0;
  return base > 0 ? base : hid;
}
function _facadeRowBaseHero(r) {
  const fid = Number(r && r.facade_heroid) || 0;
  if (fid > 0) return _facadeBaseHero(fid) || Number(r.base_heroid) || 0;
  return Number(r && r.base_heroid) || 0;
}
function _rotateRowAlive(r, now) {
  return !!r && Number(r.rotate) && (!Number(r.end_time) || Number(r.end_time) > now);
}
function _rotateRowsForHero(c, h, now) {
  const base = _heroJudgeBase(h);
  return (c.facadeCards || []).filter(r => {
    if (!_rotateRowAlive(r, now)) return false;
    if (Number(r.facade_heroid) === ROTATE_FACADE_DEFAULT) return Number(r.base_heroid) === base;
    const fb = _facadeRowBaseHero(r);
    return _heroMatchesFacadeBase(h, fb);
  });
}
function _makeDefaultFacadeRow(c, base, now) {
  let nextId = Number(c.nextFacadeCardId) || 0;
  if (!nextId) nextId = (c.facadeCards || []).reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  if (nextId <= 0) nextId = 1;
  c.nextFacadeCardId = nextId + 1;
  return {
    id: nextId, userid: Number(c.userid), base_heroid: base, facade_heroid: ROTATE_FACADE_DEFAULT,
    surface_tips: 0, first_use_time: now, end_time: 0, gain_type: 0,
    sender_role_id: '0', sender_role_name: '', sender_hero_head_id: 0, sender_head_frame: '',
    msg: '', read: 1, show_msg: 0, rotate: 1, rotate_add_time: now,
  };
}
/** 674 直接使用；1671 加入轮换（同时立即展示该画像）；1672 移出轮换。 */
function setHeroDynamicIcon(userid, serverId, heroUid, facadeId, action = 'use') {
  return landScope.run(serverId, () => {
  if (isDynamicSkinBlockedId(facadeId)) return { ok: false, error: 'dynamic_disabled' };
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'no_character' };
  const uid = Number(heroUid) || 0;
  const h = (c.heroes || []).find(x => Number(x.id) === uid);
  if (!h) return { ok: false, error: 'no_hero' };
  const fid = Number(facadeId) || 0;
  const now = Math.floor(Date.now() / 1000);
  const prev = Number(h.dynamicIcon) || 0;
  const isRemove = action === true || action === 'rotate_remove';
  const baseHero = _heroJudgeBase(h);
  if (!Array.isArray(c.facadeCards)) c.facadeCards = [];
  const findDefaultRow = () => c.facadeCards.find(r => Number(r.facade_heroid) === ROTATE_FACADE_DEFAULT && Number(r.base_heroid) === baseHero);

  if (isRemove) {
    let cardRow = null;
    let target = null;
    if (fid > 0) {
      target = c.facadeCards.find(r => Number(r.facade_heroid) === fid && (!Number(r.end_time) || Number(r.end_time) > now));
    } else {
      target = findDefaultRow();
    }
    let changedRotate = false;
    if (target && Number(target.rotate)) {
      const remaining = _rotateRowsForHero(c, h, now).filter(r => r !== target);
      if (remaining.length === 0) return { ok: false, error: 'last_rotate' };
      target.rotate = 0;
      target.rotate_add_time = 0;
      cardRow = target;
      changedRotate = true;
    }
    let next = prev;
    const removedActive = fid > 0 ? prev === fid : (fid === 0 && prev === 0);
    if (removedActive) {
      const alts = _rotateRowsForHero(c, h, now).filter(r => r !== target);
      const alt = alts.find(r => Number(r.facade_heroid) > 0) || alts[0];
      next = alt && Number(alt.facade_heroid) > 0 ? Number(alt.facade_heroid) : 0;
    }
    const heroChanged = next !== prev;
    if (heroChanged) h.dynamicIcon = next;
    if (heroChanged || changedRotate) saveChars(c);
    return { ok: true, changed: heroChanged || changedRotate, heroChanged, cardRow, cardNew: false, hero: h, facadeId: next };
  }

  // 默认画像（facadeId=0）：
  // - 674（英雄未上阵）：直接切回默认画像；
  // - 1671（英雄已上阵“加入轮换”）：按官方客户端逻辑写入 Tb_user_facade_card 的
  //   facade_heroid=-1 轮换行，否则 hasAnyFacadeInRotatePool/每名武将至少一款画像会一直错位。
  if (fid === 0) {
    if (action === 'rotate_add') {
      let row = findDefaultRow();
      let cardRow = null;
      let cardNew = false;
      if (!row) {
        row = _makeDefaultFacadeRow(c, baseHero, now);
        c.facadeCards.push(row);
        cardRow = row; cardNew = true;
      } else if (!Number(row.rotate)) {
        row.rotate = 1;
        row.rotate_add_time = now;
        cardRow = row;
      }
      const heroChanged = prev !== 0;
      if (heroChanged) h.dynamicIcon = 0;
      if (heroChanged || cardRow) saveChars(c);
      return { ok: true, changed: heroChanged || !!cardRow, heroChanged, cardRow, cardNew, hero: h, facadeId: 0 };
    }
    const heroChanged = prev !== 0;
    if (heroChanged) { h.dynamicIcon = 0; saveChars(c); }
    return { ok: true, changed: heroChanged, heroChanged, cardRow: null, cardNew: false, hero: h, facadeId: 0 };
  }

  const shop = _iconShopCfgGet(fid);
  const cfg = _heroCfgForFacadeGet(fid);
  const known = !!shop || (cfg && Number(cfg.raw[23]) > 0);
  if (!known) return { ok: false, error: 'unknown_facade' };
  const facadeBase = _facadeBaseHero(fid);
  if (facadeBase && !_heroMatchesFacadeBase(h, facadeBase)) return { ok: false, error: 'wrong_hero' };
  const ownedRow = (c.facadeCards || []).find(r => Number(r.facade_heroid) === fid && (!Number(r.end_time) || Number(r.end_time) > now));
  if (!ownedRow) return { ok: false, error: 'not_owned' };
  if (cfg && Array.isArray(cfg.raw)) {
    const staticId = Number(cfg.raw[24]) || 0;
    if (staticId && staticId !== fid && _iconShopCfgGet(staticId) && !_facadeOwned(c, staticId, now)) {
      return { ok: false, error: 'need_static', staticId };
    }
  }
  let cardRow = null;
  if (action === 'rotate_add' && !Number(ownedRow.rotate)) {
    ownedRow.rotate = 1;
    ownedRow.rotate_add_time = now;
    cardRow = ownedRow;
  }
  const heroChanged = prev !== fid;
  if (heroChanged) h.dynamicIcon = fid;
  if (heroChanged || cardRow) saveChars(c);
  return { ok: true, changed: heroChanged || !!cardRow, heroChanged, cardRow, cardNew: false, hero: h, facadeId: fid };

  });
}
let _dynSkinIdSet = null;
function _dynamicSkinIdSet() {
  if (_dynSkinIdSet) return _dynSkinIdSet;
  try { _dynSkinIdSet = require('./appearance-skin').dynamicSkinItemIds(); }
  catch (_e) { _dynSkinIdSet = new Set(); }
  return _dynSkinIdSet;
}
/** Identify dynamic portraits and restrict unverified ones. */
function isDynamicSkinId(id) { return _dynamicSkinIdSet().has(Number(id) || 0); }
function isDynamicSkinBlockedId(id) {
  return isDynamicSkinId(id) && !require('./appearance-skin').isDynamicSkinEnabled(id);
}

function heroFacadeRows(c) {
  if (!c || !Array.isArray(c.facadeCards)) return [];
  return c.facadeCards.filter(r => !isDynamicSkinBlockedId(r.facade_heroid)).map(r => ({
    id: Number(r.id), userid: Number(r.userid), base_heroid: Number(r.base_heroid),
    facade_heroid: Number(r.facade_heroid), surface_tips: Number(r.surface_tips) || 0,
    first_use_time: Number(r.first_use_time) || 0, end_time: Number(r.end_time) || 0,
    gain_type: Number(r.gain_type) || 0, sender_role_id: String(r.sender_role_id == null ? '0' : r.sender_role_id),
    sender_role_name: String(r.sender_role_name || ''), sender_hero_head_id: Number(r.sender_hero_head_id) || 0,
    sender_head_frame: String(r.sender_head_frame || ''), msg: String(r.msg || ''),
    read: Number(r.read) || 0, show_msg: Number(r.show_msg) || 0,
    rotate: Number(r.rotate) || 0, rotate_add_time: Number(r.rotate_add_time) || 0,
  }));
}
function buyHeroFacade(userid, serverId, facadeId) {
  return landScope.run(serverId, () => {
  if (isDynamicSkinBlockedId(facadeId)) return { ok: false, error: 'dynamic_disabled' };
  const c = getCharacter(userid, serverId);
  if (!c) return { ok: false, error: 'no_character' };
  const fid = Number(facadeId);
  const shop = _iconShopCfgGet(fid);
  if (!shop) return { ok: false, error: 'unknown_facade' };
  const price = parseFacadePrice(shop.cost);
  if (!price) return { ok: false, error: 'not_for_sale' };
  const baseHero = _facadeBaseHero(fid);
  if (!baseHero) return { ok: false, error: 'unknown_facade' };
  if (!Array.isArray(c.facadeCards)) c.facadeCards = [];
  const now = Math.floor(Date.now() / 1000);
  if (_facadeOwned(c, fid, now)) {
    // 动态画像可能已由商城发放。重试仅同步已有记录，不再次扣费。
    if (isDynamicSkinId(fid)) {
      const row = c.facadeCards.find(r => Number(r.facade_heroid) === fid && (!Number(r.end_time) || Number(r.end_time) > now));
      return { ok: true, existing: true, row, rows: [row], cost: 0, name: shop.good_name || '' };
    }
    return { ok: false, error: 'already_owned' };
  }
  const res = ensureRes(c);
  const have = Number(res[price.field]) || 0;
  if (have < price.cost) return { ok: false, error: 'not_enough', need: price.cost, have, currency: price.currency, label: price.label };
  res[price.field] = have - price.cost;
  let nextId = Number(c.nextFacadeCardId) || 0;
  if (!nextId) nextId = c.facadeCards.reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  if (nextId <= 0) nextId = 1;
  const makeRow = (facade, base) => {
    const nid = nextId++;
    return {
      id: nid, userid: Number(userid), base_heroid: base, facade_heroid: facade,
      surface_tips: 0, first_use_time: now, end_time: 0, gain_type: 0,
      sender_role_id: '0', sender_role_name: '', sender_hero_head_id: 0, sender_head_frame: '',
      msg: '', read: 1, show_msg: 0, rotate: 0, rotate_add_time: 0,
    };
  };
  const row = makeRow(fid, baseHero);
  const newRows = [row];
  c.facadeCards.push(row);
  // 动态/限定画像附带的绑定画像一并入库（客户端 bundled_heroid，例如动态画像附对应静态画像）
  const bundled = Number(shop.bundled_heroid) || 0;
  if (bundled && bundled !== fid && !_facadeOwned(c, bundled, now)) {
    const bBase = _facadeBaseHero(bundled) || baseHero;
    const bRow = makeRow(bundled, bBase);
    c.facadeCards.push(bRow);
    newRows.push(bRow);
  }
  c.nextFacadeCardId = nextId;
  saveChars(c);
  return {
    ok: true, row, rows: newRows, cost: price.cost, currency: price.currency, label: price.label,
    balance: res[price.field], jiangling: res.jiangling, name: shop.good_name || '',
  };

  });
}

module.exports = {
  heroFacadeRows, buyHeroFacade, HERO_FACADE_PRICE, setHeroDynamicIcon,
  saveLands, saveLandsSoon, buildUpgradeSeconds, template, saveTemplate, cancelBuild, settleDueBuilds, activeCardPackIds, cityProgress, armyUnlockError, syncCityArmyUnlocks, extendCity,
  allChars, saveChars, saveCharsSoon, markCharsDirty, flushChars, verifyCharsPersisted, initFromDb, popDueChars, refreshDueForChar, rebuildDueIndex, listCharacters, getCharacter, peekCharacter, ensureCharacter, createRole, markCreated, renameCharacter, RENAME_COST,
  upsertCharacter, deleteCharacter,
  widX, widY, inRect, scenePayload, upgradeBuild,
  validRoleName, randomCityWid, birthRegions, isValidCityArea, findValidCityWid, MAP_SIZE, MIN_CITY_GAP, addBuild, finishBuild, addHero, consumeHeroMaterial, migrateHeroes, transformHeroes, skillExpOfStar, drawDupExpOfStar, learnSkill, transferSkill, reinforceSkill, forgetSkill, awakeSkill, inheritHero, skillTotalExpAtLevel, skillLevelByTotalExp, researchSkill, improveSkill, ensureResearched, researchedSkillUid, skillResearchLevel, skillLibrary, skillQuality, skillName, heroSkillString, skillProtoCfg, resetSkillProtoCfg, drawHeroes, setCardsNotNew, rotateCardPack, cardRotateCount, isRealHero, cardPack, cardPacks, drawCost, isRedBeautyPack, assignHero, armyIdOf, ensureArmy, setArmyHero, removeArmyHeroByPos, removeArmyHero, swapArmySlots, swapArmyHeroes,
  heroAdvanceCfg, resetHeroAdvanceCfg, heroPointAttrs, heroPointTotal, heroPointLeft, heroStatAdd, heroPointPushes, configHeroPoints, resetHeroPoints, advanceHero,
  powerValues, mapIdentityData, getLand, landProtectionEnd, protectedEnemyLand, landMapRow, landConfigId, isWarLand, occupiedLandProgress, conquerLand, abandonLand, cancelAbandonLand, settleAbandonedLands, landCount, landTotal, landLimit, powerValue, lands, sceneChange, ensureRes, addRes, addItem, itemCount, consumeItem, useHeroEnergyItem,
  awardTask, claimProgress, taskCfg, resetTaskCfg, taskRows, ensureTasks, updateTaskProgress,
  giveHufu, giveCurrency, RES_DEFAULT, recruit, cancelRecruit, settleRecruitments, recruitCostStr, recruitUnitCost,
  resRate, tickRes, BUILD_RES_FALLBACK, buildResCfg, buildName, resetBuildResCfg, defenderOf, defenderSide, landLevel, armyPower, resolveBattle, LAND_DEFENDER, LAND_DEFENDER_RECOVER_SECONDS, settleLandDefenderRecovery, heroSkills, heroInitialSkills, heroMainSkill, heroRef, inSupply, supplyInfo, canUseCityReserve, structuresOf, SUPPLY_BY_TYPE, SUPPLY_CITY, SUPPLY_FORT,
  mapBorn, mapCities, mapCityState, mapRegions, mapJunxian, seasonBornPoint, junxianAt,
  landInfo, regionAt, roadCells, mapLayers, bornToGrid, bornToGridWid, BORN_SCALE, RES_TYPES, TERRAINS, LEVEL_WEIGHTS,
  saveBattle, flushBattles, listBattles, listBattlesPage:listBattles, markBattlesRead, getBattle, getBattleMeta, getBattles, battleDisplayJoinIds, battleDisplayJoinId, addPvpMerit, wuxunForKills, battleResultCode, battleReportOf, battleReportString, reportSurfaceStrings, landTitle, reportSkeleton,
  addPendingBattle, listPending, removePending, resumeDueBattles, RESUME_DELAY,
  repairStayLocations, setArmyStayPlan, setArmyPlan, startMarch, dueMarches, dueMarchSteps, dueMarchWorkerSteps, arriveMarch, callBackArmy, cancelMarchArmy, finishReturn, settleHome, currentMarchWid, stayArmy, reinforceStayCache, playerGarrisons, garrisonBattleOptions, playerCityAt, ARMY_STATE, addMark, refreshArmyTroops, refillArmyFull, heroHpMax, barracksLevel, barracksHpAdd, heroCityWid, normalizeBuildCity, findBuildRow, syncBarracksLv, marchRowOf, marchPathRowOf, marchSceneRow, marchClearRow, staySceneRow,
  HERO_EXP_NEED, HERO_MAX_LEVEL, expToNext, grantHeroExp, battleExpGain,
  widXY, widDistance, armyMarchSpeed, heroMarchSpeed, marchSeconds, MAX_MARCH_DISTANCE,
  siegeSceneRow, siegeWorldRow, landWorldRow, userRow, rankList, landInfoRow, landInfoTemplate, resetLandInfoTemplate, worldCityRow, worldCityRows, cityBelongRow, buildRow, userCityRow, reset,
  repairLegacyArmyFormations, evictArmiesFromLand, ensureCityBuilds, cityLevelByDurability, buildCfg, cityBuildLevelCap, buildLevelList, completedCityBuildLevel, CITY_BUILD_LIST, buildUpgradeCost, buildCostTable,
  TPL_FILE, CHAR_FILE,
};


module.exports.preloadBattles = function() {
  try {
    const info = battleStore.init();
    if (battleStore.onMetaLoaded) battleStore.onMetaLoaded(() => { rebuildBattleCounts(); battleDisplayJoins = null; });
    rebuildBattleCounts();
    battleDisplayJoins = null;
    return info;
  } catch (e) { console.error('[WORLD] 预载战报失败：' + e.message); return {}; }
};

module.exports.mapBattleFeed=mapBattleFeed;
module.exports.npcCityRow=npcCityRow;
module.exports.npcCityState=npcCityState;
module.exports.npcSiegeRows=npcSiegeRows;

module.exports.npcCityAt=npcCityAt;
module.exports.armyCommandLimit=armyCommandLimit;
module.exports.heroCommandCost=heroCommandCost;
module.exports.armyCommandCheck=armyCommandCheck;

// 名望任务按区服配置和角色实际状态生成。
module.exports.renownData = function(c, options = {}) {
  // ★ 性能：名望/成就统计同样要重扫全量地块 + 势力值，而 prepareIncremental 每次
  //   组装 90005 都会调一次。与任务同步共用 250ms 窗口缓存（状态变化走 invalidateTaskSync）。
  //   缓存过期但已有结果时：先用旧值顶住，30ms 后后台异步重算 —— 不带 invalidate 走到
  //   这里的请求（抽卡等）不会改变名望任何条件值，旧值就是正确值；带 invalidate 的路径
  //   （攻城等）invalidate 后没有 hit，仍走同步计算，保证当帧名望行是新鲜的。
  const hit = _renownSyncCache.get(c), now = Date.now();
  if (hit && now - hit.at < 250) {
    if (hit.data.changed) {
      if (options.persist === false) markCharsDirty(c);
      else saveCharsSoon(1000, c);
    }
    return hit.data;
  }
  const syncNow = () => {
    const openTime = require('./servers').get(c.serverId)?.openTime;
    const data = require('./renown').sync(c, {openTime, lands, powerValue, ensureRes, buildCaps:buildCfg().byCityType});
    const policy = require('./policy');
    if (policy.autoUnlockCamp(c)) data.changed = true;
    if (policy.ensurePoints(c)) data.changed = true;
    if (data.changed) {
      if (options.persist === false) markCharsDirty(c);
      else saveCharsSoon(1000, c);
    }
    _renownSyncCache.set(c, { at: Date.now(), data });
    return data;
  };
  if (hit) {
    if (!hit.refreshing) {
      hit.refreshing = true;
      const sid = c.serverId;
      const timer = setTimeout(() => landScope.run(sid, () => {
        try { syncNow(); }
        catch (e) {
          hit.refreshing = false;
          console.error('[WORLD] 名望后台同步失败：' + (e && e.message));
        }
      }), 30);
      if (timer.unref) timer.unref();
    }
    if (hit.data.changed) {
      if (options.persist === false) markCharsDirty(c);
      else saveCharsSoon(1000, c);
    }
    return hit.data;
  }
  return syncNow();
};

module.exports.beginOriginReturn = beginOriginReturn;
module.exports.transferArmy = transferArmy;

Object.assign(module.exports,{ownedWildFort,ownedWildForts,wildFortRemaining,armyAtFort});

module.exports.armyMoraleAt = armyMoraleAt;

module.exports.cityLevelByDurability=cityLevelByDurability;
// 连胜播报：给 tcp 的视野内播报复用同一套「折叠组连胜」判定
module.exports.battleStreakBanner=battleStreakBanner;
module.exports.summarizeStreakMembers=summarizeStreakMembers;
module.exports.buildTestArmyRow=buildTestArmyRow;
module.exports.isDynamicSkinId = isDynamicSkinId;
module.exports.isDynamicSkinBlockedId = isDynamicSkinBlockedId;
module.exports.heroMatchesFacadeBase = _heroMatchesFacadeBase;
module.exports.heroStarOf = function (id) { return Number(heroStars()[String(Number(id))]) || 0; };
module.exports.heroNameOf = function (id) { return String((heroCfgMap()[String(Number(id))] || {}).name || ''); };

module.exports.recentMapBattles = recentMapBattles;

module.exports.preserveResetSkill = preserveSkillLibrary;

module.exports.skillLearnLimit = skillLearnLimit;
module.exports.ensureTasks = ensureTasks;
module.exports.invalidateTaskSync = invalidateTaskSync;
module.exports.invalidateLandCounts = invalidateLandCounts;
module.exports.cityVisibilityScene = cityVisibilityScene;

// The maintenance scanners run once for each populated world, including offline worlds.
for (const name of ['settleAbandonedLands', 'settleLandDefenderRecovery']) {
  const scan = module.exports[name];
  module.exports[name] = (...args) => landStore.ids().flatMap(sid => landScope.run(sid, () => scan(...args)));
}
