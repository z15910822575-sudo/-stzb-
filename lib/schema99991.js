'use strict';
/**
 * 99991 登录应答 + 表结构
 *
 * 数据来源：data/table_schema_99991.txt（从抓包提取的原服原文）
 *   [1, [uid, 建号时间, 建号时间, 28800], 1, 2001, [组0, 组1...], serverId]
 *   组0 = [表结构字符串, [表名, 行数据], ...]
 *
 * 处理原则：
 *   - 表结构原样保留（354 张表，客户端建数据模型要用）
 *   - 抓包里属于原玩家的数据行全部剔除（含 12771 的行）
 *   - 玩家/主城/建筑的数据行按「当前账号 + 当前大区」的角色存档生成
 */

const fs = require('fs');
const path = require('path');
const world = require('./world');

const FILE = path.join(__dirname, '..', 'data', 'table_schema_99991.txt');
const ORIGIN_UID = 12771; // 抓包里的原玩家 uid
const ORIGIN_NAMES = ['杨如画', '汝阴十九步']; // 抓包里的原玩家昵称

let cached = null;
let cachedColumns = null;

/**
 * 兵种（Tb_hero.hero_type）兜底表：heroId → 兵种 id。
 *
 * ★ 2026-12-02：之前只有 data/hero_ref.json 的 99 条能给出 hero_type，其余武将
 *   全部落到 1（步兵）。实测 hero_cfg.json 的 f6 就是兵种（吕布 3、貂蝉 1，
 *   与 hero_ref 完全一致，覆盖 2024 个武将），应优先用它。
 *   兵种给错时客户端武将页按兵种查配置会取不到卡片，整页按钮点不动。
 */
let heroTypeCache = null;
function heroTypeFromCfg(heroId) {
  if (!heroTypeCache) {
    heroTypeCache = {};
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'hero_cfg.json'), 'utf8'));
      for (const [k, v] of Object.entries(raw)) {
        const t = Number(v && v.f6) || 0;
        if (t > 0) heroTypeCache[k] = t;
      }
    } catch (e) { /* 缺文件时退回 hero_ref / 1 */ }
  }
  return heroTypeCache[String(heroId)] || 0;
}

/** 表列序由实际登录表头决定，90005 操作码2使用列号/值对。 */
function tableColumns(name) {
  if (!cachedColumns) {
    cachedColumns = {};
    for (const def of load()[4][0][0].split(';')) {
      if (!def) continue;
      const parts = def.split(',');
      cachedColumns[parts[0]] = parts.slice(1);
    }
  }
  const columns = cachedColumns[name];
  if (!columns) throw new Error(`Unknown table: ${name}`);
  return columns;
}

/** 把一条完整行编码为合法的90005稀疏更新，包含主键列0。
 *  skipNames 可选：要从增量里剔除的列名（主键列 0 永远保留）。
 *  用途：征兵（37/38/35 及每秒结算）不改体力 —— 客户端 ArmyWholeView._onHeroUpdated
 *  只要发现这次 Tb_hero 增量里带了 energy 字段，就会播「体力上限 +50」的绿色飘字
 *  （_playHeroEffect → _showTextEffect("{0} +{1}" / ARMY_ENERGY_MAX_TIPS, getCityAddEnergy/10000)）。
 *  整行推送每次都带 energy，所以每点一次征兵就会弹一次。 */
/** 独立构造一行（不依赖 build 内部的 tpl 缓存），供 90005 增量与登录共用的皮肤外观行生成。 */
let _standaloneTpl = null;
function standaloneTypedRow(name, override) {
  if (!_standaloneTpl) {
    _standaloneTpl = {};
    const g0 = load()[4][0];
    for (let i = 1; i < g0.length; i++) {
      const entry = g0[i];
      if (!Array.isArray(entry)) continue;
      const [tname, rows] = entry;
      if (Array.isArray(rows) && rows.length && Array.isArray(rows[0])) _standaloneTpl[tname] = rows[0];
    }
  }
  const t = _standaloneTpl[name];
  if (!t) return null;
  const list = tableColumns(name);
  return t.map((v, i) => {
    const col = list[i];
    if (col && override && Object.prototype.hasOwnProperty.call(override, col)) return override[col];
    if (typeof v === 'string') return '';
    if (typeof v === 'number') return 0;
    if (Array.isArray(v)) return [];
    if (v && typeof v === 'object') return {};
    return null;
  });
}

/** 构造一条 Tb_user_build_facade 行（供 90005 单行插入与登录下发共用）。 */
function facadeRow(spec) {
  if (!spec) return null;
  return standaloneTypedRow('Tb_user_build_facade', spec);
}
function facadeCardRow(spec) {
  if (!spec) return null;
  return standaloneTypedRow('Tb_user_facade_card', spec);
}

/** 生成角色全部 Tb_user_build_facade 行：
 *  1) 城邑预设皮肤（char.citySkin）对应的已摆放行；
 *  2) 官方 3946 购买后存放在 char.buildFacadeRows 的库存/摆放行（active_wid=0 未摆放）。 */
function facadeRows(c) {
  if (!c) return [];
  const rows = [];
  const seen = new Set();
  if (c.citySkin) {
    try {
      const specs = require('./city-skin').facadeSpecs(c) || [];
      for (const sp of specs) {
        const row = standaloneTypedRow('Tb_user_build_facade', sp);
        if (row) { rows.push(row); seen.add(Number(sp.id)); }
      }
    } catch (_e) { /* 预设皮肤不可用时忽略 */ }
  }
  if (Array.isArray(c.buildFacadeRows)) {
    for (const sp of c.buildFacadeRows) {
      if (!sp) continue;
      const id = Number(sp.id) || 0;
      if (id && seen.has(id)) continue;
      const row = standaloneTypedRow('Tb_user_build_facade', sp);
      if (row) { rows.push(row); if (id) seen.add(id); }
    }
  }
  return rows;
}

function updateRow(name, row, skipNames) {
  const columns = tableColumns(name);
  if (!Array.isArray(row) || row.length !== columns.length) {
    throw new Error(`Invalid ${name} row length: ${Array.isArray(row) ? row.length : 'not-array'}; expected ${columns.length}`);
  }
  let skip = null;
  if (Array.isArray(skipNames) && skipNames.length) {
    skip = new Set();
    for (const n of skipNames) {
      const idx = columns.indexOf(String(n));
      if (idx > 0) skip.add(idx);
    }
  }
  const changes = [];
  for (let i = 0; i < row.length; i++) {
    if (skip && skip.has(i)) continue;
    if (row[i] === undefined) throw new Error(`Undefined ${name}.${columns[i]}`);
    changes.push(i, row[i]);
  }
  return [2, name, changes];
}

// 客户端 UserData.guardState 从 Tb_user_guard 读取状态及截止时间。
function holdoutRow(char) {
  const st = require('./city-siege').holdoutStatus(char);
  const state = { none:0, preparing:1, holding:2, cooldown:3, booked:4 }[st.state] || 0;
  const end = state===1 || state===4 ? st.prepareEnd : state===2 ? st.holdEnd : state===3 ? st.cooldownEnd : 0;
  return [Number(char.userid), state, state===4 ? st.bookingTime : 0, end, 0];
}

function load() {
  if (cached) return cached;
  cached = JSON.parse(fs.readFileSync(FILE, 'utf8'));
  // The captured login schema predates the client's registered plot record table.
  // PlotDataManager reads user_boot.param to restore completed guide groups.
  const group = cached[4][0];
  if (!group[0].split(';').some(def => def.split(',')[0] === 'Tb_user_boot')) {
    group[0] += (group[0].endsWith(';') ? '' : ';') + 'Tb_user_boot,userid,param;';
    group.push(['Tb_user_boot', []]);
  }
  return cached;
}

// Build a single row with the same template typing used by the login packet.
let rowTemplates = null;
function typedSingleRow(name, values) {
  if (!rowTemplates) {
    rowTemplates = {};
    for (const entry of load()[4][0].slice(1)) {
      if (Array.isArray(entry) && Array.isArray(entry[1]) && Array.isArray(entry[1][0]))
        rowTemplates[entry[0]] = entry[1][0];
    }
  }
  const template = rowTemplates[name];
  if (!template) return null;
  const columns = tableColumns(name);
  return template.map((value, i) => {
    if (Object.prototype.hasOwnProperty.call(values, columns[i])) return values[columns[i]];
    if (typeof value === 'string') return '';
    if (typeof value === 'number') return 0;
    if (Array.isArray(value)) return [];
    if (value && typeof value === 'object') return {};
    return null;
  });
}

function heroAchieveRow(row) {
  const cols=tableColumns('Tb_hero_achieve');
  return cols.map(k=>row[k]??(['fight_achieve_data','policy_achieve_data','current_season_finish_count','hero_achieve_special_title_record'].includes(k)?'':0));
}

function cityEffectRow(char) {
  const progress = world.cityProgress(char);
  // 「税收统计」弹窗：城内设施=tax_base，城外设施=build_out_money_add，守军城市=tax_add，
  // 政策加成由 tax_max 与 tax_policy_percent_add（10000=无政策）体现，tax_max=当前总税收。
  const ts = require('./economy').taxStats(char);
  return typedSingleRow('Tb_build_effect_city', {
    city_wid: char.cityWid, userid: char.userid,
    energy_max_add: require('./hero-energy').cityMaxAdd(char,char.cityWid),
    durability_max: require('./city-siege').cap({char,wid:char.cityWid,main:true},false),
    around_durability_max: require('./city-siege').cap({char,wid:char.cityWid,main:true},true),
    hp_max: world.barracksHpAdd(world.barracksLevel(char, char.cityWid)),
    army_max: progress.armyMax, army_pos_front: progress.frontMax,
    city_extend_max: progress.extensionMax, army_cost_max: world.armyCommandLimit(char),
    exchange_discount_add: require('./economy').exchangeRate(char),
    res_max: require('./city-buildings').warehouseCapCity(char, char.cityWid),
    tax_base: ts.inner, tax_add: ts.district, build_out_money_add: 0,
    tax_policy_percent_add: ts.percent, tax_max: ts.total,
  });
}

function subcityEffectRow(char, sub) {
  const cs=require('./city-siege'), site={char,site:sub,wid:Number(sub.wid),main:false};
  const eco = require('./economy');
  const base = sub.garrisonConfigId ? 0 : eco.cityTaxBase(char, sub.wid), taxed = sub.garrisonConfigId ? 0 : eco.cityTax(char, sub.wid);
  const percent = base > 0 && taxed !== base ? 10000 + Math.round((taxed - base) / base * 10000) : 10000;
  const progress = world.cityProgress(char, Number(sub.wid));
  return typedSingleRow('Tb_build_effect_city',{city_wid:Number(sub.wid),userid:char.userid,
    hp_max:world.barracksHpAdd(world.barracksLevel(char,sub.wid)),
    army_max:progress.armyMax, army_pos_front:progress.frontMax,
    army_cost_max:world.armyCommandLimit(char),
    energy_max_add:require('./hero-energy').cityMaxAdd(char,sub.wid),
    durability_max:cs.cap(site,false),around_durability_max:cs.cap(site,true),
    exchange_discount_add:eco.exchangeRate(char),
    res_max:require('./city-buildings').warehouseCapCity(char,sub.wid),
    tax_base:base, tax_add:0, build_out_money_add:0,
    tax_policy_percent_add:percent, tax_max:taxed});
}

// 原服 Tb_user_city：戍城 extend_wids 为该城 3 格城区 wid（110708 → "100708,100709,110709"），
// 分城/野外要塞留空。缺这串时客户端把每格城区都当成一座城画，表现为戍城建模重复。
function cityExtendWids(char, wid) {
  const sub = (char.subcities || []).find(s => Number(s.wid) === Number(wid));
  if (!sub || !sub.garrisonConfigId) return '';
  const tiles = require('./city-siege').siteTiles({ char, site: sub, wid: Number(wid), main: false }) || [];
  return tiles.join(',');
}

// 要塞的据点行和建筑效果行供客户端判断可调动容量。
function fortUserCityRow(char, fort) {
  const sub = (char.subcities || []).some(s => Number(s.wid) === Number(fort.wid));
  const reserve = sub ? require('./recruitment').reserve(char, fort.wid) : null;
  // 原服抓包：完工要塞/采垦场的 Tb_user_city 行 state=0、garrison 为空串（主城才是 12）。
  return typedSingleRow('Tb_user_city', {
    city_wid: Number(fort.wid), userid: char.userid, garrison: '',
    state: 0, build_time: Number(fort.beginTime) || 0, extend_wids: cityExtendWids(char, fort.wid), res_cost_record: '',
    condition_active: '',
    ...(reserve ? {redif_cur:reserve.count, redif_max:reserve.max, redif_add:reserve.rate,
      redif_time:reserve.time, mu_bing_freeze:Number(reserve.freezeUntil)||0,
      mu_bing_time:Number(char.internalProvisions?.recruitCity) === Number(fort.wid) ? Number(char.internalProvisions.recruitTime)||0 : 0} : {}),
  });
}
function fortEffectRow(char, fort) {
  const stats = require('./fort').levelStats(char, fort);
  const share = require('./shared-fort').capacity(char,fort);
  return typedSingleRow('Tb_build_effect_city', {
    city_wid: Number(fort.wid), userid: char.userid,
    durability_max: stats.durability, reside_max: stats.capacity,
    remain_reside: share.remaining,
    fort_share: share.slots > 0 ? 1 : 0,
    fort_share_change_end_time: Number(fort.shareCloseAt)||0,
    fort_share_count: share.slots,
    remain_fort_share_count: share.shareRemaining,
    other_army_count: share.guests,
  });
}

function wildFortEffectRow(char, fort) {
  return typedSingleRow('Tb_build_effect_city',{city_wid:Number(fort.wid),userid:char.userid,
    durability_max:Number(fort.durability_max)||200,reside_max:Number(fort.capacity)||5,
    hp_max:2900,fort_share_count:Number(fort.capacity)||5,exchange_discount_add:40,
    remain_reside:world.wildFortRemaining(char,fort)});
}

/** 个人建筑效果 Tb_build_effect_user：res_max 与当前实际资源上限一致（仓库升级会同步增加）。 */
function userEffectRow(char) {
  if (!char) return null;
  const res = world.ensureRes(char);
  const cb = require('./city-buildings');
  return typedSingleRow('Tb_build_effect_user', {
    userid: Number(char.userid) || 0,
    res_max: Math.max(Number(res.woodMax) || 0, Number(res.stoneMax) || 0,
      Number(res.ironMax) || 0, Number(res.foodMax) || 0),
    exchange_discount_add: require('./economy').exchangeRate(char),
    policy_hero_exchange_discount_add: 0,
    policy_hero_guard_time_add: 0,
    alert_time_add: cb.beaconSeconds(char, char.cityWid),
    renown_max: require('./renown').maxRenown(char),
    worker_max: 0,
  });
}

/** 城建日志行 Tb_user_game_log：存档里按 [log_id,user_id,index,log_type,param,log_time] 存储。 */
function gameLogRow(row) {
  if (!Array.isArray(row)) return null;
  const cols = tableColumns('Tb_user_game_log');
  const v = {};
  cols.forEach((name, i) => { v[name] = row[i]; });
  return typedSingleRow('Tb_user_game_log', {
    log_id: Number(v.log_id) || 0,
    user_id: Number(v.user_id) || 0,
    index: Number(v.index) || 0,
    log_type: Number(v.log_type) || 31,
    param: String(v.param || ''),
    log_time: Number(v.log_time) || 0,
  });
}

// 客户端按卡槽类型解析 card_count，格式为 0,数量;1,数量;2,数量;。
function cardCountValue(char) {
  const heroes = char.heroes || [];
  const collection = require('./hero-exchanges');
  const normal = heroes.filter(h => !collection.byHeroId(h.heroId) &&
    !Number(h.seasonItem || h.seasonOnly || h.seasonHero)).length;
  const season = heroes.filter(h => !collection.byHeroId(h.heroId) &&
    Number(h.seasonItem || h.seasonOnly || h.seasonHero)).length;
  return '0,' + normal + ';1,0;2,' + season + ';';
}

function userStuffRow(char) {
  const { icon: headId, hero: headHero, frame } = require('./avatar').avatar(char);
  return typedSingleRow('Tb_user_stuff', {
    userid: char.userid,
    honor: Number(char.honor)||0,
    hero_exchange: require('./hero-exchanges').flags(char),
    changed_name: Number(char.renameUsed) ? 1 : 0,
    cur_hero_head_id: String(headHero) + ',' + String(headId),
    head_frame: frame,
    occupy_land_level: world.occupiedLandProgress(char).flags,
    progress_reward_state: require('./tianxia-reward').rewardState(char),
    // 必须带 serverId：landScope 省略时默认主区(1)，2~5区角色算出 0，招募卡包「历史势力值≥200」判定会一直不满足。
    power_history: Math.max(Number(char.powerHistory) || 0, world.powerValue(char.userid, char.serverId)),
    task_version: 23,
    guidance_version: 1,
    check_born_city: 1,
  });
}

function stuffOneRow(char) {
  return typedSingleRow('Tb_user_stuff_one', {
    userid: char.userid,
    help_guide_record: char.helpGuideRecord || '',
    winning_streak_facade: require('./appearance-skin').winningValue(char),
  });
}
function tempOneRow(char) {
  return typedSingleRow('Tb_user_stuff_temp_one', {
    userid: char.userid,
    gear_create_group: Number(char.gearCreateGroup)||1,
    gear_create_group_refresh_time: require('./gear').nextRefreshTime(char.lastGearCreateTime),
    card_extract_801_double_count: Math.max(0, Math.min(10, Number(char.card801DoubleCount) || 0)),
    conquered_level: world.occupiedLandProgress(char).max,
    conquer_count: Number(char.conquerCount) || world.landCount(char.userid,char.serverId),
    skip_newbie: char.guideState && char.guideState.mainCompleted === false ? 0 : (char.createTime ? 1 : 0),
    last_farm_wood_iron_day_time: Number(char.lastFarmDayTime) || 0,
    last_training_day_time: Number(char.lastTrainingDayTime) || 0,
    last_reward_renown_level: Number(char.renownRewardLevel) || 0,
  });
}

/* 屯田/练兵只用到的行，按需构造，避免一次点击触发 355 张表全量 tableIndex。 */
function farmPushRows(char, opts = {}) {
  const farm = require('./farm'), now = Math.floor(Date.now() / 1000), out = {};
  const put = (name, row) => { if (row) out[name] = [row]; };
  const fr = farm.farmRow(char);
  put('Tb_user_farm', typedSingleRow('Tb_user_farm', {
    user_id: char.userid, decree_cur: fr[1], decree_city_add: fr[2], decree_max: fr[3],
    decree_time: fr[4], decree_last: fr[5], decree_add_interval: fr[6],
  }));
  const cr = farm.consumeRow(char);
  put('Tb_user_consume', typedSingleRow('Tb_user_consume', {
    userid: cr[0], decree_buy_count: cr[1], next_decree_refresh_time: cr[2],
  }));
  put('Tb_user_stuff_temp_one', tempOneRow(char));
  put('Tb_user_stuff_temp_ex', typedSingleRow('Tb_user_stuff_temp_ex', {
    last_farm_time: Number(char.lastFarmTime) || 0,
    last_farm_day_time: Number(char.lastFarmDayTime) || 0,
    farm_count: Number(char.farmCount) || 0,
    hero_inherit_count: Math.max(0, Number(char.heroInheritCount) || 0),
    researched_policy: require('./policy').systemString(char),
    last_world_event_comment_time: Number(char.lastWorldEventCommentTime) || 0,
    free_world_event_comment: Math.max(0, Number(char.freeWorldEventComment) || 0),
  }));
  put('Tb_user_res', resRow(char));
  const uu = userUnionRows(char);
  if (uu.Tb_user) out.Tb_user = [uu.Tb_user];
  if (opts.servant) {
    const s = opts.servant;
    const row = farm.servantRow(s, char);
    const names = tableColumns('Tb_user_servant'), values = {};
    names.forEach((name, i) => { values[name] = row[i]; });
    put('Tb_user_servant', typedSingleRow('Tb_user_servant', values));
  }
  if (opts.formation) {
    const f = Array.isArray(char.trainingFormation) ? char.trainingFormation : [];
    put('Tb_user_soldier_training_army', [Number(char.userid), ...[0, 1, 2].map(i => Number(f[i]) || 0)]);
  }
  if (opts.army) put('Tb_army', armyRowsFor(char, now, Number(opts.army.armyId))[0] || null);
  for (const h of opts.heroes || []) {
    const row = heroRowsFor(char, now, new Set([Number(h.id)])).heroRows[0];
    if (row) (out.Tb_hero ||= []).push(row);
  }
  return out;
}

/**
 * @param {{ char: object, serverId: number }} opts
 */
function userAndUnionRows(char, now) {
  const createTime = char.createTime || now;
  const ours = [];
    const _union = (() => { try { return require('./union').unionOfChar(char); } catch (_) { return null; } })();
    const _nation = (() => { try { return require('./nation').ofChar(char); } catch (_) { return null; } })();
    const _affiliation = require('./city-siege').affiliation(char);
    const u = typedSingleRow('Tb_user', {
      userid: char.userid,
      passport: `${char.userid}@ad.netease.win.163.com`,
      role_id: String(char.userid),
      name: char.name,
      role_name: `${char.name}#${char.userid}`,
      introduction: String(char.introduction || ''),
      city_wid: char.cityWid,
      reg_time: createTime,
      create_time: createTime,
      change_name_time: Number(char.changeNameTime) || createTime,
      login_time: now,
      state: char.fallen?2:1,
      affiliated_union_id: _affiliation.id,
      affiliated_union_name: _affiliation.name,
      rebel_cur: char.fallen?.rebelPaid||0, rebel_total: char.fallen?.rebelTotal||0,
      move_city_time: char.moveCityTime||0,
      union_id: _union ? Number(_union.id) : 0,
      union_name: _union ? String(_union.name || '') : '',
      // 势力值与占地数必须非 0，否则客户端认为玩家无地、不涂绿、不建城
      // ★ 势力值 = 名下野外地块等级分值之和（data/power_value.json，按游戏内面板抄录）。
      //   以前写死 0，顶栏势力值永远是 0；原服玩家 109 块地 → power=17882，可由土地表反推。
      force: 0,
      power: world.powerValue(char.userid, char.serverId),
      // ★ 领地数以前写死 9，头像旁永远「9/200」，与实际占领数对不上。
      //   现在按 lands.json 里 owner==userid 的野外格实时统计（主城九格是建筑，不计）。
      //   保底 1：为 0 时客户端按「无地玩家」处理，不涂绿。
      land_count: 9 + world.landCount(char.userid,char.serverId),
      // 占地上限由名望换算，名望为 0 时上限也是 0（界面显示 0/0）
      // 占地上限由城主府等级决定；等级 0 时上限为 0（界面 0/0）
      // 城主府等级 = buildId 10 的实际等级（写死 12 会超客户端上限）。
      // 原服实抓玩家为 2 级，取其城主府建筑等级；无则 1。
      cheng_zhu_fu_level: (() => {
        const lv = world.completedCityBuildLevel(char, 10);
        return Number.isFinite(lv) && lv > 0 ? Math.min(lv, 20) : 1;
      })(),
      // ★ 名望（2026-12-09 原服硬证据修正）：原服 Tb_user 实抓玩家 12771 是
      //   renown_cur=1200000、renown_max=1200000、renown_add=6000、renown_exceed=27500、
      //   renown_get_by_time=417500，名下 109 块地。
      //   领地上限由名望换算得出（原服满名望对应 120~200 块地）。以前写 20000 且
      //   renown_add=0，客户端换算后上限只剩 2 块，玩家占地直接被锁死。
      renown_cur: require('./renown').current(char),
      renown_time: Number(char.renownTime) || now,
      renown_add: 6000,
      renown_max: require('./renown').maxRenown(char),
      renown_exceed: Math.max(0, Number(char.renownExceed) || 0),
      renown_get_by_time: Math.max(0, Number(char.renownGetByTime) || 0),
      branch_city_count: (char.subcities||[]).filter(s=>!s.garrisonConfigId).length,
      shu_cheng_count: (char.subcities||[]).filter(s=>s.garrisonConfigId).length,
      fort_count: (char.forts || []).filter(f=>!require('./fort').camp(f)).length,
      // 虎符（抽卡货币）：与 world.ensureRes(char).hufu 同源，缺这行会一直是 0
      hufu_cur: (char.res && Number(char.res.hufu)) || 0,
      // 玉符（充值货币）：Tb_user.yuan_bao_cur，与 res.yufu 同源。
      // 和虎符是两个字段，客户端顶栏分开显示，缺这行玉符永远是 0。
      yuan_bao_cur: (char.res && Number(char.res.yufu)) || 0,
      // 将令：玉符 1:1 兑换获得，用于购买画像/外观（Tb_user.jiang_ling_cur）
      jiang_ling_cur: (char.res && Number(char.res.jiangling)) || 0,
      // 武勋：period_wu_xun 是本赛季累计；bandit_wu_xun 专指讨贼，不混用。
      bandit_wu_xun: 0,
      period_wu_xun: Number(world.ensureRes(char).wu_xun_total) || 0,
      // 第一赛季 isNewbieTaskFinished 判据，为 0 时地图禁止缩放
      newbie_guide: 1,
    });
    if (u) ours.push(['Tb_user', [u]]);
    if (_union) {
      const union = require('./union');
      const office = _union.offices?.[String(char.userid)];
      const unionAttr = typedSingleRow('Tb_user_union_attr', {
        user_id: char.userid, join_time: Number(char.unionJoinTime) || Number(_union.createTime) || now,
        donate: Number(char.unionScore) || 0, contribution_cur: Number(char.unionScore) || 0,
        contribution_week: Number(char.unionWeeklyScore) || 0,
        official_id: union.officialId(char), official_sequence: Number(office?.slot) || 0,
        npc_city_wid: union.cityChiefWid(char),
        official_appoint_time: Number(office?.time) || Number(_union.createTime) || 0,
        nation_union_ids: _nation ? (_nation.memberUnionIds || []).join(',') : '',
        zhou_fu_count: _nation ? (require('./nation').row(_nation)[17] || 0) : (() => {
          try { return _union ? (require('./nation').qualifiedCounties(_union.id, char.serverId) || 0) : 0; } catch (_) { return 0; }
        })(),
        union_level: Number(_union.level) || 1,
        military_strategy_time: require('./union-military-strategy').launchTimes(_union),
        military_strategy_end: require('./union-military-strategy').endTimes(_union),
      });
      if (unionAttr) ours.push(['Tb_user_union_attr', [unionAttr]]);
    }
    // 非国家成员也需要公共国家表才能识别地图上的国都和国家颜色。
    try {
      for (const [name, rows] of require('./nation').tables(char))
        if (rows && rows.length) ours.push([name, rows]);
    } catch (e) { console.error('[NATION] 登录表生成失败', e.message); }

  return ours;
}

function armyRowsFor(char, now, onlyId = null) {
    // 部队：主力部队一行 Tb_army
    // ★ 字段合规性同样来自原服 6 支真实部队：army_hero_type / facade_ids / shiqi /
    //   shiqi_update_time / build_speed_add / is_real_march_end 这 6 列 6/6 全非默认。
    //   army_hero_type 是「每个位置 兵种,兵种;」拼串（实测 = 该位置武将的 Tb_hero.hero_type），
    //   留空串会让客户端按 ';' 切成 [''] 再取兵种，武将/部队页渲染直接中断。
    const refs = world.heroRef();
    const heroTypeOf = (hid) => {
      const u = Number(hid) || 0;
      if (!u) return 0;
      const h = (char.heroes || []).find((x) => Number(x.id) === u);
      if (!h) return 0;
      return Number(h.heroType) || heroTypeFromCfg(h.heroId) || Number((refs[String(h.heroId)] || {}).hero_type) || 1;
    };
    const armyRows = [];
    for (const a of char.armies || []) {
      if (onlyId != null && Number(a.armyId) !== Number(onlyId)) continue;
      if (world.armyUnlockError(char, a.armyId)) continue;
      const typeStr = [a.front, a.middle, a.base]
        .map((u) => {
          const t = heroTypeOf(u);
          return t ? `${t},${t};` : '0,0;';
        })
        .join('');
      const activeMarch = (char.marches || []).find(m => Number(m.armyId) === Number(a.armyId));
      const returning = Number(a.state) === 4 && activeMarch && Number(activeMarch.marchType) === 2;
      const transferring = returning && activeMarch.transfer === true;
      const atFort = world.armyAtFort(char, a);
      const row = typedSingleRow('Tb_army', {
        armyid: a.armyId,
        userid: char.userid,
        // 客户端停留时用 reside_wid 查归属据点的补给范围和预备兵，
        // 实际停留位置单独由 stay_wid 表示。驻守/据点驻扎仍使用所在地。
        reside_wid: returning && !transferring ? Number(activeMarch.targetWid) :
          Number(a.state) === 5 && !atFort
            ? (Number(a.lastResideWid) || require('./city-buildings').armyCityWid(char, a) || char.cityWid)
            : (a.resideWid || char.cityWid),
        // 保留出发据点，供归属和返回逻辑使用。
        last_reside_wid: returning && !transferring ? Number(activeMarch.targetWid) : (Number(a.lastResideWid) || char.cityWid),
        front_heroid_u: a.front || 0,
        middle_heroid_u: a.middle || 0,
        base_heroid_u: a.base || 0,
        counsellor_heroid_u: 0,
        // 客户端 NORMAL=0 按部队 ID 推算主城，RESIDE=5 才按驻地坐标定位。
        // 客户端 ArmyState.STAY=25，24 是 KUI_DI，26 是 GROUP_STAY。
        state: transferring ? 2 : atFort ? 5 : Number(a.state) === 5 ? 25 : (a.state || 0),
        // RESIDE 的目标必须与驻地一致，客户端据此定位据点并显示撤退操作。
        target_wid: atFort ? Number(a.resideWid) : returning && !transferring ? Number(activeMarch.lastWid) : (Number(a.targetWid) || 0),
        // 驻守/停留相关列：客户端的状态标签直接读这几列，缺一个就会退回「待命」
        stay_wid: Number(a.stayWid) || (Number(a.state)===5 ? Number(a.resideWid || a.targetWid) : 0) || 0,
        is_stay: a.isStay ? 1 : 0,
        reside_when_finish: a.resideWhenFinish ? 1 : 0,
        plan_setting: require('./army-return-plan').setting(a),
        stay_count: Number(a.stayCount) || 0,
        fight_count: Number(a.fightCount) || 0,
        kill_count: Number(a.killCount) || 0,
        wuxun_get: Number(a.wuxunGet) || 0,
        gongxun_get: Number(a.gongxunGet) || 0,
        max_single_fight_kill_count: Number(a.maxSingleFightKillCount) || 0,
        max_single_fight_kill_wid: Number(a.maxSingleFightKillWid) || 0,
        wu_xun_list: String(a.wuXunList || ''),
        hurt_time: Number(a.hurtTime) || 0,
        army_group_state: Number(a.armyGroupState) || 0,
        reside_time: Number(a.resideTime) || now,
        // 只有行军态才有 begin/end；待命/停留/驻守原服这两列是 0。
        // 之前一律兜底成 now，客户端会按「计时中」画进度条。
        begin_time: Number(a.beginTime) || 0,
        end_time: Number(a.endTime) || 0,
        speed: Number(a.speed) || 14700,
        build_speed_add: 20,
        army_hero_type: typeStr,
        facade_ids: `0,${now};0,${now};0,${now};`,
        army_nameplate: Number(require('./appearance-skin').getSkinByItem(a.marchPlateId)?.itemId) || 0,
        shiqi: activeMarch ? Number(activeMarch.shiqi ?? a.shiqi ?? 110) :
          Number(a.state)===0 ? 110 : world.armyMoraleAt(char,a,Number(a.resideWid)||Number(char.cityWid),now),
        shiqi_update_time: now,
        real_march_id: activeMarch ? Number(activeMarch.id) : 0,
        path_id: activeMarch ? Number(activeMarch.pathId) || Number(activeMarch.id) : 0,
        is_real_march_end: activeMarch ? 0 : 1,
        // 练兵 / 部队屯田 / 79 开发状态（lib/farm.js 写入 army.training / farming）
        training_completed: Number(a.farmAction ? a.farmAction.completed : a.trainingCompleted) || 0,
        training_count: Number(a.farmAction ? a.farmAction.count : a.trainingCount) || 0,
        last_duct_training_decree: Number(a.lastDuctTrainingDecree) || 0,
        first_training_per_day: Number(a.firstTrainingPerDay) || 0,
        behavior: Number(a.behavior) || 0,
        army_event: a.armyEvent || '',
        battle_show: a.battleShow || '',
      });
      if (row) armyRows.push(row);
    }
  return armyRows;
}

// Incremental pushes use the same row generators as login without building every table.
function prepareIncremental(char) {
  require('./fort').ensureBuildings(char);
  world.ensureTasks(char);
  // 行构造是只读路径：允许改内存，但不在这里落盘。
  world.renownData(char, { persist: false });
}
function normalizeIncremental(row, char) {
  if (!row) return null;
  let json = JSON.stringify(row).split(String(ORIGIN_UID)).join(String(char.userid));
  for (const name of ORIGIN_NAMES) json = json.split(name).join(char.name);
  return JSON.parse(json);
}
function userUnionRows(char) {
  if (process.env.REPLAY_ORIGIN === '1') {
    const t = tableIndex(char);
    return { Tb_user: t.Tb_user?.[0], Tb_user_union_attr: t.Tb_user_union_attr?.[0] };
  }
  prepareIncremental(char);
  const result = {};
  for (const [name, rows] of userAndUnionRows(char, Math.floor(Date.now() / 1000)))
    result[name] = normalizeIncremental(rows[0], char);
  return result;
}

function heroIdentityRow(char, entry) {
  return typedSingleRow('Tb_hero_identity', {
    id: Number(entry.heroid), userid: Number(char.userid), heroid: Number(entry.heroid),
    identity: Number(entry.identity), next_switch_time: Number(entry.nextSwitchTime) || 0,
    reset_policy_time: Number(entry.resetPolicyTime) || 0, forget_policy_time: Number(entry.forgetPolicyTime) || 0,
    hero_rate_affair: entry.heroRateAffair || '',
  });
}
function heroRowsFor(char, now, ids = null) {
  // 登录/重连/任何 Tb_hero 快照前先结算一次征兵：兵力已满的队列要清掉，
  // 否则客户端会一直显示「征兵中 +N」和错误的剩余时间。
  try {
    const changed = require('./recruitment').settle(char, world.heroHpMax);
    if (changed.length) world.saveCharsSoon(1000);
  } catch (e) { /* 单个角色结算失败不影响登录 */ }
  const refs = world.heroRef();
    // 武将：每个武将一行 Tb_hero
    // ★ 字段合规性来自原服 99991 的 155 行实测：hero_type / hp_max / 五维加成 / read_time
    //   这 8 列在原服**没有一行是默认值**。hero_type=0 时客户端武将页按兵种查配置取不到，
    //   整页渲染中断，表现为「进入武将就什么都点不了」。
    const heroRows = [];
    for (const h of char.heroes || []) {
      if (ids && !ids.has(Number(h.id))) continue;
      const ref = refs[String(h.heroId)] || {};
      const lv = Number(h.level) || 1;
      // ★ 兵力上限 = world.heroHpMax()（等级×100 + 兵营加成），必须同源。
      //   必须把 char 传进去：兵营（buildId 30）等级存在角色存档里，
      //   不传就只能算等级部分，征兵界面会按「无兵营」的上限卡住。
      const hpMax = world.heroHpMax(h, char);
      const energySnap = require('./hero-energy').snapshot(h,char);
      const pendingAdd = h.recruitment
        ? Math.max(0, Number(h.recruitment.count || 0) - Number(h.recruitment.applied || 0)) : 0;
      const row = typedSingleRow('Tb_hero', {
        heroid_u: h.id,
        heroid: h.heroId,
        userid: char.userid,
        gearid_u: Number(require('./gear').equipped(char,h)?.id)||0,
        armyid: h.armyId || 0,
        // Native CardState.CONSCRIPTION=1 controls cancellation and reserve reinforcement UI.
        state: h.recruitment ? 1 : (Number(h.state)===1 ? 0 : (h.state || 0)),
        level: lv,
        energy: energySnap.value,
        // 原服 Tb_hero 实测 energy_add=50（校场满级带来的体力上限 +50），不是恢复速率。
        // 之前塞 3333，客户端按「体力上限增加」显示，征兵界面会一直弹绿色 +3333 提示。
        energy_add: Math.round((Number(energySnap.cap) - require('./hero-energy').MAX) / 10000),
        // 只有体力真正结算/消耗时才更新 energy_time，避免每次刷新都触发一次恢复提示。
        energy_time: Number(h.energyTime) || now,
        exp: h.exp || 0,
        // 原服征兵中武将行：hp = 目标兵力（当前 + 待征），hp_adding = 待征数量，
        // hp_balance_time = 本次快照时刻，hp_end_time = 结束时刻，recruit_time = 本次征兵总时长。
        // 客户端 HeroData.getHeroHp 按 hp - hp_adding + hp_adding*(now-hp_balance_time)/(hp_end_time-hp_balance_time)
        // 推算当前兵力；之前 hp 传当前值、recruit_time=0，会让立即征兵界面算出负数兵力，
        // 表现为进度条全黑、拖不动。
        hp: (Number(h.hp) || 0) + pendingAdd,
        hp_max: hpMax,
        hp_adding: pendingAdd,
        hp_end_time: h.recruitment ? Number(h.recruitment.end) || 0 : 0,
        hp_balance_time: h.recruitment ? now : 0,
        recruit_time: h.recruitment
          ? Math.max(0, (Number(h.recruitment.end) || 0) - (Number(h.recruitment.begin) || 0)) : 0,
        // 列 69 recurit_unit_res_cost：客户端算「可征多少兵 / 要花多少资源」的唯一来源，
        //   原服每行都有值（'1,8000,3,11000,4,15000' 三档 = 木/铁/粮，每千兵）。
        //   留空会让征兵界面算不出成本，表现为「点征兵没反应」。
        recurit_unit_res_cost: require('./policy').recruitCostString(char, h, world.recruitCostStr(h)),
        wounded_soldier: h.wounded || 0,
        dead_soldier: h.dead || 0,
        // 武将累计武勋（势力间战斗按伤害分摊）
        wu_xun: Number(h.wuXun) || 0,
        hurt_end_time: h.hurtEndTime || 0,
        // 属性点 / 进阶：与协议 80/85/83 同一套模型（world.heroStatAdd）
        point_left: world.heroPointLeft(h),
        clean_point_time: h.cleanPointTime || 0,
        advance_num: h.advanceNum || 0,
        // 兵种：原服从不给 0；顺序 = 角色身上显式值 → hero_cfg.f6（2024 将全覆盖）→ hero_ref → 1
        hero_type: h.heroType || heroTypeFromCfg(h.heroId) || ref.hero_type || 1,
        hero_type_effect: Number(h.heroTypeEffect) || 0,
        hero_type_ext: String(h.heroTypeExt || ''),
        hero_type_availible: String(h.heroTypeAvailable || ''),
        hero_type_feature: String(h.heroTypeFeatures || ''),
        hero_type_advance: Number(h.heroTypeAdvance) || 0,
        // 兵种特性（619）：原服 Tb_hero 有这四列；缺列会让客户端把特性当「未学习」
        hero_features: String(h.heroFeatures || ''),
        hero_features_hidden_count: Number(h.heroFeaturesHiddenCount) || 0,
        hero_features_total_count: Number(h.heroFeaturesTotalCount) || 0,
        hero_features_time: Number(h.heroFeaturesTime) || 0,
        // 五维 = 原服参考值按等级缩放 × 进阶倍率 + 玩家分配点数×100
        attack_add: world.heroStatAdd(h, 0),
        defence_add: world.heroStatAdd(h, 1),
        intel_add: world.heroStatAdd(h, 2),
        speed_add: world.heroStatAdd(h, 3),
        destroy_add: world.heroStatAdd(h, 4),
        skill: (h.skills || []).map((x) => `${x.id},${x.level};`).join('') || '',
        // 武将画像（Tb_cfg_icon_shop / Tb_user_facade_card）：当前装备的画像 configId，0=默认画像
        // Suppress only dynamic portraits that have not been enabled.
        dynamic_icon: world.isDynamicSkinBlockedId(h.dynamicIcon) ? 0 : (Number(h.dynamicIcon) || 0),
        card_border: Number(h.cardBorder) || 0,
        // 觉醒状态（协议 73 写入）：列24 awake_state
        awake_state: h.awakeState || 0,
        policy_awake_state: Number(h.policyAwaken) || 0,
        policy_state: Number(h.policyState) || 0,
        policy_level: Number(h.policyLevel) || 0,
        policy_wid: Number(h.policyWid) || 0,
        policy_time: Number(h.policyTime) || 0,
        policy_feature: Number(h.policyFeature) || 0,
        policy_next_appoint_time: Number(h.policyNextAppointTime) || 0,
        // read_time 原服 155 行全部非 0，客户端用它判断「新卡」红点
        // 列 92 feature_flag：7048 SET_HERO_FEATURE_FLAG 写的就是这一列；
        // 登录包不带它，客户端会一直重发 7048（表现为开卡卡死）。
        feature_flag: Number(h.featureFlag) || 0,
        read_time: h.readTime || h.getTime || now,
        get_time: h.getTime || now,
      });
      if (row) heroRows.push(row);
    }

    // 库藏外观页从 Tb_hero 读取已拥有的外观卡，登录快照也必须包含这些行。
    // 单张武将增量仍只返回请求的武将。
    if (!ids) {
      const seen = new Set(heroRows.map(row => Number(row[0])));
      for (const row of require('./appearance-skin').heroRows(char)) {
        if (!seen.has(Number(row[0]))) { heroRows.push(row); seen.add(Number(row[0])); }
      }
    }

    // 武将临时表：真实抽卡时 Tb_hero 与 Tb_hero_temp 同批插入（主键都是 heroid_u）。
    // 缺这张表，抽卡后图鉴/新武将红点读不到对应行。
    const heroTempRows = [];
    for (const h of char.heroes || []) {
      if (ids && !ids.has(Number(h.id))) continue;
      const advCfg = world.heroAdvanceCfg();
      const plan = [Number(advCfg.pointPlanPrefix) || 0]
        .concat(world.heroPointAttrs(h)).join(',') + ';';
      const row = typedSingleRow('Tb_hero_temp', {
        heroid_u: h.id,
        heroid: h.heroId,
        userid: char.userid,
        last_hero_type: Number(h.lastHeroType) || 0,
        // 原服实抓：协议 80 加点后 Tb_hero_temp[18] = '0,p1,p2,p3,p4;'
        config_points_plan: plan,
      });
      if (row) heroTempRows.push(row);
    }
  return { heroRows, heroTempRows };


}

function itemRowsFor(char, now, onlyId = null) {
    // 背包道具：8 列 id/item_id/userid/repo_type/item_num/valid_time/season_item/get_time
    return (char.items || []).filter(it => onlyId == null || Number(it.id) === Number(onlyId))
      .map((it) => typedSingleRow('Tb_user_item', {
      id: Number(it.id),
      item_id: Number(it.itemId),
      userid: char.userid,
      repo_type: Number(it.repoType) || 0,
      item_num: Number(it.num) || 0,
      valid_time: Number(it.validTime) || 0,
      season_item: Number(it.seasonItem) || 0,
      get_time: Number(it.getTime) || now,
    })).filter(Boolean);


}

function build({ char, serverId }, tableRowsOnly = false) {
  if (char) { require('./fort').ensureBuildings(char); world.ensureTasks(char); world.renownData(char, { persist: false }); }
  // Baseline clients do not contain the custom hero configuration. Keep owned
  // instances in the save, but withhold unassigned custom cards until the
  // custom client is deployed. Otherwise S1ActivityShowHelper loops on null cfg
  // during loading_view_close and never finishes entering the map.
  if (char && process.env.EXPOSE_CUSTOM_HEROES !== '1') {
    const custom = require('./custom-heroes');
    char = { ...char, heroes: (char.heroes || []).filter(h =>
      !custom.isCustom(h.heroId) || Number(h.armyId) > 0) };
  }
  // 调试开关：REPLAY_ORIGIN=1 时原样回放抓包（含原玩家城池），用于定位是数据问题还是资源问题
  if (process.env.REPLAY_ORIGIN === '1') {
    const raw = JSON.parse(JSON.stringify(load()));
    raw[5] = serverId;
    return tableRowsOnly ? raw[4][0] : JSON.stringify(raw);
  }
  // Complete-server default: only rows generated from the local save are exposed.
  // The original snapshot remains useful as a type template, but sending its rows
  // leaks another player's state and creates IDs that do not exist on this server.
  // Keep an explicit switch for forensic debugging.
  const exposeOriginTables = process.env.EXPOSE_ORIGIN_TABLES === '1';
  // Copy only the containers written below. Template rows remain read-only.
  const base = load().slice();
  base[4] = base[4].slice();
  const g0 = base[4][0];
  const schemaStr = g0[0];

  // 列名表：表名 → [列名...]
  if (!cachedColumns) tableColumns('Tb_user');
  const cols = cachedColumns;

  // 1. 原服的数据行按表名建索引（同时当模板用，保证每列类型正确）
  const GEN_TABLES = new Set([
    'Tb_sys_junxian', // 郡县归属按当前区服生成。
    'Tb_junxian_weather', // 郡县今日/明日天气 + 风向，由 lib/weather.js 按北京日序生成。
    'Tb_junxian_special_weather', // 没有真实灾害记录时保持空表。
    'Tb_user_map_event', // 大地图事件（展示级）：按主城周围生成，供「事件」按钮 3807 / 领取 4894 使用。
    'Tb_fight_area', // 战役区域表：按进行中的战役事件生成，供主界面叫阵按钮/战场叫阵使用。
    // 巡察（每日事务）功能暂停，先注释相关代码：
    // 'Tb_user_daily_task_level', 'Tb_user_daily_task',
    'Tb_sys_param', // 系统参数由当前区服生成，名望配置依赖开服时间。
    'Tb_user_stuff_temp_one',
    'Tb_gear', 'Tb_buy_gear',
    'Tb_hero_identity', 'Tb_hero_identity_slave',
    'Tb_user', 'Tb_user_union_attr', 'Tb_user_city', 'Tb_world_city', 'Tb_user_build', 'Tb_army', 'Tb_user_npc_army',
    'Tb_user_revenue', 'Tb_user_black_market', 'Tb_user_guard',
    // 个人建筑效果与城建日志按当前角色生成，不透传原玩家数据。
    'Tb_build_effect_user', 'Tb_user_game_log',
    // 武将画像（936 购买）：原服模板是别人的画像，必须按当前角色存档生成
    'Tb_user_facade_card', 'Tb_hero_achieve',
    // 行军表也必须由我们生成：原服模板里带着别的玩家的行军队列，
    // 原样下发会让客户端在地图上画出一条不属于这个账号的行军。
    'Tb_real_march', 'Tb_real_march_path',
    'Tb_army_alert', // ★ 敌军来袭预警：客户端左侧部队列表红色条目，由 lib/army-alert.js 按当前行军队列派生。
    // ★ 战报索引表：客户端列表页的 battle_id **全部来自这张表**，
    //   点开时再用协议 10 拿这些 id 拉详情。原服模板里 100 行都是别人的战报，
    //   原样下发就会出现「列表有条目、点开空白」——因为服务端 10 里没有这些 id。
    //   必须换成我们自己 battles.json 里的 id，索引与详情才对得上。
    'Tb_battle_report_attack',
    // ★ 道具背包：原服模板里 3 行是别人的道具（首行 item_id=2000100014, num=104）。
    //   不下发这些行、换成我们自己的 items，邮件领到的道具才看得到。
    'Tb_user_item',
    // ★ 邮件两张表（2026-12-03）：客户端「可领取/已领取」看的是
    //   Tb_mail_receive.award，列表/正文靠 Tb_mail_send 定位。
    //   原服模板里是别人的 94 封，我们的 mailId 一行都不在 → 全部渲染成「已领取」，
    //   按钮点不动。必须用 data/mail.json 生成（见 lib/mail-rows.js）。
    'Tb_mail_send', 'Tb_mail_receive',
    // ★ 领地表（2026-12-03）：客户端「领地」列表读 Tb_developed_land / Tb_farmer_land。
    //   原服模板里这两张表是同一账号在旧地图的地（wid=170700/160700…），
    //   与私服地块（3870472+）完全对不上 → 玩家在领地列表里找不到自己的地，
    //   也就没有「放弃土地」入口。必须按我们的 lands.json 生成。
    'Tb_developed_land', 'Tb_farmer_land',
    // ★ 任务表：客户端任务列表读 Tb_task / Tb_task_completed。原服模板里是
    //   别人（164773）的 13 条任务，不下发就看不到任何任务、400 也点不到。
    'Tb_task', 'Tb_task_completed',
    'Tb_user_renown_task', 'Tb_user_renown_task_condition',
    // ★ 战法库表：原服模板里是别人（164773）的已学战法。不下发会让战法页
    //   显示原服玩家的战法收藏。我们按本服武将已学战法生成（见下）。
    'Tb_user_skill', 'Tb_hero_exchange',
    // ★ 政令 / 家臣屯田 / 每日政令购买：原服模板是别人（12771）的状态，
    //   必须按当前角色存档生成（lib/farm.js）。
    'Tb_user_farm', 'Tb_user_servant', 'Tb_user_consume',
    // 练兵出征阵容关系表（客户端可据此恢复上次练兵阵容）
    'Tb_user_soldier_training_army',
    // 城邑外观：按角色当前皮肤生成的建筑外观行（原服模板是别人的 18 行）
    'Tb_user_build_facade',
    // 要塞外观：按角色当前外观生成的 Tb_world_city_facade_new 行
    'Tb_world_city_facade_new',
    // 私聊会话索引：原服登录表里按联系人下发，客户端私聊页据此建会话列表
    'Tb_player_chat_send', 'Tb_player_chat_receive',
  ]);
  const kept = [];
  const tpl = {};
  for (let i = 1; i < g0.length; i++) {
    const entry = g0[i];
    if (!Array.isArray(entry)) continue;
    const [name, rows] = entry;
    if (Array.isArray(rows) && rows.length && Array.isArray(rows[0])) {
      tpl[name] = rows[0]; // 第一行当模板
    }
    if (GEN_TABLES.has(name)) continue;
    kept.push(exposeOriginTables ? entry : [name, []]);
  }

  /**
   * 按列类型生成行：模板行只用来判断每列是 字符串/数字/数组/字典/None，
   * 值一律按我们的规则填（默认 ''、0、[]、{}、null），不保留原玩家任何数据
   */
  const typedRow = (name, override) => {
    const t = tpl[name];
    if (!t) return null;
    const list = cols[name] || [];
    return t.map((v, i) => {
      const col = list[i];
      if (col && Object.prototype.hasOwnProperty.call(override, col)) return override[col];
      if (typeof v === 'string') return '';
      if (typeof v === 'number') return 0;
      if (Array.isArray(v)) return [];
      if (v && typeof v === 'object') return {};
      return null;
    });
  };

  // 2. 用角色存档生成我们自己的数据行
  const ours = [];
  // SysParamData.getServerOpenTime() reads param_id=1. An empty table
  // returns 0, so RenownTaskCfgData has no group 0 and the view raises KeyError.
  const server = require('./servers').get(serverId);
  const openTime = Number(server && server.openTime) || 1795688262;
  // 只补「ID_SEASON(12)」这一行：SysParamData.getCurrentSeason() 读它，
  // isOpenWeather = isFunOpenInSeason(SEASON_FUNC_WEATHER) 依赖赛季号；
  // 之前不发这行，赛季恒为 0 → 大地图天气块永远空。
  // ★ 千万不要再整表下发：ID_CFG_DB_ID(26)=2001 会把客户端切到另一套剧本配置，
  //   大地图城池/地块信息会全部消失（2026-12-22 09:07 已踩过，已回退）。
  const { classicSeasonNumber } = require('./card-pack-seasons');
  ours.push(['Tb_sys_param', [[1, String(openTime)], [3, String(serverId)], [12, String(classicSeasonNumber(server))]]]);
  ours.push(['Tb_sys_junxian', [require('./nation-county-sync').countyRow(serverId)]]);
  // 天气（展示级）：按郡县编号生成今日/明日天气与风向。
  ours.push(['Tb_junxian_weather', require('./weather').rows()]);
  // 特殊天气由真实灾害或祭坛记录提供。当前没有对应数据，使用空表。
  // 天下页面读取 871，兵种入口还会读取登录表中的完成列表。
  const sysUserRows = require('./tianxia-state').configRows(openTime, serverId);
  if (char) {
    try {
      const row = require('./season-presentation').store().get(require('./servers').get(serverId), char.userid, char);
      if (row) sysUserRows.push(row);
    } catch (e) { console.error('[结算动画] 登录数据读取失败：' + e.message); }
    try {
      const row = require('./season-player-settlement').rowFor(server, char.userid, char);
      if (row) sysUserRows.push(row);
    } catch (e) { console.error('[赛季结算查询] 登录数据读取失败：' + e.message); }
  }
  ours.push(['Tb_sys_user_config', sysUserRows]);
  if (char) {
    const now = Math.floor(Date.now() / 1000);
    const createTime = char.createTime || now;
    ours.push(['Tb_user_map_event', require('./map-events').rowsOf(char, serverId)]);
    // 战役区域：主界面进入战役区块后显示「叫阵」按钮（BattleFieldBarrageData 依赖此表）。
    try { ours.push(['Tb_fight_area', require('./fight-area').rows(serverId)]); } catch (_e) { ours.push(['Tb_fight_area', []]); }
    // 事件评论已赞记录：客户端 BattleFieldCommentData._initData 用它恢复 m_likedList。
    try { ours.push(['Tb_world_event_comment_zan', require('./map-event-comments').likeRowsFor(char.userid, serverId)]); } catch (_e) {}
    ours.push(['Tb_user_boot', [[char.userid, JSON.stringify(char.plotRecords || {})]]]);
    // 巡察功能暂停，先注释相关代码：
    // ours.push(['Tb_user_daily_task_level', [require('./daily-task').levelRow(char, now)]]);
    // ours.push(['Tb_user_daily_task', []]);

    // 地图守军恢复标记直接按 userid 访问这张单行状态表。
    // 用模板保留列类型，所有状态从空值初始化，避免携带原服角色状态。
    const tempOne = tempOneRow(char);
    if (tempOne) ours.push(['Tb_user_stuff_temp_one', [tempOne]]);

    ours.push(...userAndUnionRows(char, now));
    ours.push(['Tb_user_guard', [holdoutRow(char)]]);

    // 初始化与增量推送共用生成器：只发当前角色主城，不透传原玩家的22座城。
    const finishedForts = (char.forts || []).filter(f => !Number(f.endTime));
    ours.push(['Tb_user_city', [world.userCityRow(char), ...(char.subcities||[]).map(f=>fortUserCityRow(char,f)), ...finishedForts.map(f => fortUserCityRow(char, f)).filter(Boolean), ...world.ownedWildForts(char).map(f=>fortUserCityRow(char,f)).filter(Boolean)]]);
    // 原服口径：Tb_user_fortify 只承载施工中的要塞/采垦场（state=1 倒计时），完工无行。
    // 2026-12-19 已证实完工行（state=0）会搞挂客户端筑城/出征面板。
    const fortifying = (char.forts || []).filter(f => Number(f.endTime) > 0);
    ours.push(['Tb_user_fortify', fortifying.map(f => require('./fort').fortifyRow(char, f))]);
    const economy = require('./economy');
    ours.push(['Tb_user_revenue', [economy.revenueRow(char)]]);
    const marketRow = economy.marketRow(char);
    if (marketRow) ours.push(['Tb_user_black_market', [marketRow]]);
    const cityEffect = cityEffectRow(char);
    if (cityEffect) ours.push(['Tb_build_effect_city', [cityEffect, ...(char.subcities||[]).map(f=>subcityEffectRow(char,f)), ...finishedForts.filter(f=>!require('./fort').camp(f)).map(f => fortEffectRow(char, f)), ...world.ownedWildForts(char).map(f=>wildFortEffectRow(char,f)).filter(Boolean)]]);
    const userEffect = userEffectRow(char);
    if (userEffect) ours.push(['Tb_build_effect_user', [userEffect]]);
    ours.push(['Tb_user_game_log', (char.gameLogs || []).map(gameLogRow).filter(Boolean)]);
    ours.push(['Tb_world_city', world.worldCityRows(char)]);
    ours.push(['Tb_user_build_facade', facadeRows(char)]);
    try {
      ours.push(['Tb_world_city_facade_new', require('./appearance-skin').worldCityFacadeRows(char)]);
    } catch (_e) { ours.push(['Tb_world_city_facade_new', []]); }
    // 地图重新登录时恢复仍在计时的城池守军标记。
    const siege = require('./npc-siege');
    const npcArmyRows = siege.touched(serverId).map(st => {
      const city = world.npcCityAt(st.wid);
      if (!city) return null;
      const d = siege.display(city, serverId);
      if (!d.recoverAt) return null;
      const _army = ((d.enemy && d.enemy.armyIds) || []).join(',');
      if (!_army) return null;
      return typedRow('Tb_user_npc_army', {
        id: Number(st.wid), userid: Number(char.userid), wid: Number(st.wid),
        npc_army_id: 0, army: _army, recover_time: d.recoverAt,
      });
    }).filter(Boolean);
    // 2026-12-20 官方土地守军恢复规则：登录时补发仍在 10 分钟恢复倒计时内的普通土地守军标记。
    for (const [widStr, land] of Object.entries(world.lands(char.serverId) || {})) {
      if (!land || Number(land.owner)) continue;
      const at = Number(land.npcDefenderRecoverAt) || 0;
      if (at <= now) continue;
      if (land.serverId && Number(land.serverId) !== Number(serverId)) continue;
      const e = world.defenderOf(Number(widStr), world.landLevel(Number(widStr),serverId));
      if (!e || !Number(e.recoverAt)) continue;
      const _army = (e.armyIds || []).join(',');
      if (!_army) continue;
      const row = typedRow('Tb_user_npc_army', {
        id: Number(widStr), userid: Number(char.userid), wid: Number(widStr),
        npc_army_id: 0, army: _army, recover_time: Number(e.recoverAt),
      });
      if (row) npcArmyRows.push(row);
    }
    ours.push(['Tb_user_npc_army', npcArmyRows]);
    ours.push(['Tb_user_city_belong_npc_city', [world.cityBelongRow(char)]]);

    // 私聊会话索引（内容走 4979/2100，不落登录表）
    try {
      const chatTables = require('./chat').tables(char);
      ours.push(['Tb_player_chat_send', chatTables.send]);
      ours.push(['Tb_player_chat_receive', chatTables.receive]);
    } catch (e) { console.error('[CHAT] 私聊索引生成失败', e.message); }

    // 资源：一行 Tb_user_res（141 列）
    const res = world.ensureRes(char);
    // 客户端用 cur + add * (serverTime - time) / 3600 推算余额。
    // time 缺失为0会从1970年累计并立即显示仓库满额；必须与余额快照配套。
    const resTime = Math.min(Math.floor(Date.now() / 1000), Number(char.resTime) || Math.floor(Date.now() / 1000));
    const resRow = typedRow('Tb_user_res', {
      userid: char.userid,
      money_cur: res.money, money_accumulated: Number(res.moneyAccumulated) || 0,
      login_money: Number(res.loginMoney) || 0, policy_point: Number(res.policy) || 0,
      policy_point_renown: Number(res.policyRenown) || 0,
      wood_cur: res.wood,
      stone_cur: res.stone,
      iron_cur: res.iron,
      food_cur: res.food,
      wood_time: resTime,
      stone_time: resTime,
      iron_time: resTime,
      food_time: resTime,
      wu_zhu_cur: res.wu_zhu,
      gong_xun_cur: res.gong_xun,
      // 武勋货币：势力间战斗结算写入；周武勋 / 累计 / 下周一清零时间
      wu_xun: Number(res.wu_xun) || 0,
      wu_xun_total: Number(res.wu_xun_total) || 0,
      wu_xun_zero_time: Number(res.wu_xun_zero_time) || 0,
      // 战法经验：武将卡转化所得，客户端「战法」页从这里读，缺这行永远是 0
      skill_value_cur: Number(res.skill) || 0,
      wood_max: res.woodMax,
      stone_max: res.stoneMax,
      iron_max: res.ironMax,
      food_max: res.foodMax,
      wood_add: res.woodAdd,
      stone_add: res.stoneAdd,
      iron_add: res.ironAdd,
      food_add: res.foodAdd,
    });
    if (resRow) ours.push(['Tb_user_res', [resRow]]);

    // 招募页按用户卡包状态表展示可用池，不能只提供服务端抽卡配置。
    // extract_id_u 用原服抓包的真实主键（客户端 Tb_cfg_card_extract 按它关联）；
    // 901-905 原服未下发，用未占用段 52606-52610，卡包识别靠 refresh_way_id。
    const extractRows = cardExtractRows(char);
    ours.push(['Tb_user_card_extract', extractRows]);

    ours.push(['Tb_army', armyRowsFor(char, now)]);

    // 行军：出征途中才会有行。空数组 = 地图上没有这账号的部队在跑。
    // ★ 这两张表在抓包里是空表（模板 0 行），typedRow 没有模板可依，直接按列序手拼。
    const marchRows = [];
    const marchPathRows = [];
    for (const m of char.marches || []) {
      marchRows.push(world.marchRowOf(m));
      marchPathRows.push(world.marchPathRowOf(m));
    }
    ours.push(['Tb_real_march', marchRows]);
    ours.push(['Tb_real_march_path', marchPathRows]);
    // 敌军来袭预警：目标归属当前玩家的在途敌军（玩家出征 + 太师进攻），
    // 列序见 lib/army-alert.js COLUMNS，客户端 AllTableData.army_alert 渲染红色条目。
    ours.push(['Tb_army_alert', require('./army-alert').rowsFor(char, serverId, now)]);

    const heroTables = heroRowsFor(char, now);
    ours.push(['Tb_hero', heroTables.heroRows], ['Tb_hero_temp', heroTables.heroTempRows]);
    ours.push(['Tb_hero_identity', require('./policy').identityEntries(char).map(e => heroIdentityRow(char, e))]);
    ours.push(['Tb_hero_identity_slave', []]);

    // 任务列表：原服模板里是别人（164773）的 13 条任务，必须换成自己的
    try { world.ensureTasks(char); } catch (e) { /* 配置为空时忽略 */ }
    const taskData = world.taskRows(char);
    ours.push(['Tb_task', taskData.rows]);
    ours.push(['Tb_task_completed', taskData.completed]);
    const renown = world.renownData(char);
    ours.push(['Tb_user_renown_task', renown.tasks], ['Tb_user_renown_task_condition', renown.conditions]);

    // 主战法只在 Tb_hero.skill。可转移战法的状态与 71/72 推送保持一致。
    const userSkillRows = [...world.skillLibrary(char).values()].map(entry => typedRow('Tb_user_skill', {
      skill_id_u: world.researchedSkillUid(entry.skillId), skill_id: entry.skillId,
      userid: char.userid, learned_hero: entry.learnedHero, learned_num: entry.learnedNum,
      researched_num: entry.num, research_progress: entry.progress, skill_type: 1, skill_state: 1,
    }));
    ours.push(['Tb_user_skill', userSkillRows.filter(Boolean)]);
    const exchangeRows = Object.keys(char.heroExchanges || {}).map(id => require('./hero-exchanges').row(char,id));
    ours.push(['Tb_hero_exchange', exchangeRows]);

    ours.push(['Tb_user_item', itemRowsFor(char, now)]);

    // 邮件：发送表 + 收取表都要有，客户端才有「可领取」状态。
    // mail.list() 会顺带建出新手邮件（box 首次访问即初始化），这里正好一次性下发。
    const mails = require('./mail').visibleList(char.userid, serverId);
    const mailRows = require('./mail-rows');
    if (mails.length) {
      ours.push(['Tb_mail_send', mails.map(mailRows.sendRow)]);
      ours.push(['Tb_mail_receive', mails.map((m) => mailRows.recvRow(m, char.userid))]);
    }

    // 战报索引：客户端的战报列表就靠这张表的 battle_id，点开时用 10 按 id 拉详情。
    // 表里每一行的 battle_id 必须能在 data/battles.json 里查到，否则「列表有、点开空」。
    const attackRows=[], defendRows=[];
    for (const b of world.listBattles(char.userid,100,char.serverId) || []) {
      const row=battleIndexRow(b);
      // 只有带有效己方(守方)阵容快照的防守战报才放进 defend 表；旧战报 defenderSnapshot 为空时
      // battleReportView 会回退到攻方视角，索引行必须同步归到 attack 表，否则 all_heroid 为空、列表不渲染。
      if (row) (battleIsDefenderView(b) ? defendRows : attackRows).push(row);
    }
    ours.push(['Tb_battle_report_attack',attackRows]);
    ours.push(['Tb_battle_report_defend',defendRows]);
    // 建筑等级必须先校正到客户端 cfg_build 的上限内，否则设施界面取不到配置会崩
    world.ensureCityBuilds(char);
    ours.push(['Tb_user_build', (char.builds || []).map((b) => world.buildRow(b, char))]);

    // 这两张表记录开发/农场状态，不是普通领地索引。普通占领地只进入 Tb_world_city。
    // 农场使用旧编码，开发地使用实际资源配置编号。
    const resCodeOf = (res) => ({ 木: 61, 石: 63, 铁: 72, 粮: 74 }[res] || 0);
    const developedRows = [];
    const farmerRows = [];
    for (const [widStr, land] of Object.entries(world.lands(char.serverId) || {})) {
      const wid = Number(widStr);
      const owner = Number(land && land.owner) || 0;
      if (!wid || owner !== Number(char.userid)) continue;
      const t = Number(land.time) || now;
      const code = resCodeOf(world.landInfo(wid).resType);
      const d = typedRow('Tb_developed_land', {
        wid, userid: owner, new_res_type: world.landConfigId(wid, land.level), is_wen_chen: 0, source: '0', state: 0,
      });
      if (d && land.developed === true) developedRows.push(d);
      const f = typedRow('Tb_farmer_land', {
        wid, city_type: 2, param: String(code), facade: '', facade3d: '', name: '',
        userid: owner, farmer_userid: '0', union_id: 0, clan_id: 0, op_userid: '0',
        force_type: 0, durability_cur: '100', durability_max: '100',
        durability_time: String(t), durability_add_ratio: '0',
        protect_end_time: String(world.landProtectionEnd(land)),
        begin_time: '0', end_time: '0', first_end_time: '0', belong_city: '0',
        state: 0, description: '', guard_end_time: '0', borrow_land_union_id: 0,
        reduced_build_time: '0', desert_reason: '0', farmer_land_begin_time: '0',
        farmer_land_state: 0, farmer_land_end_time: '0',
        farmer_durability_cur: '0', farmer_durability_max: '0',
        farmer_durability_time: '0', farmer_durability_add_ratio: '0',
        farmer_protect_end_time: '0', reclamation_state: 0,
      });
      if (f && land.farmer === true) farmerRows.push(f);
    }
    if (developedRows.length) ours.push(['Tb_developed_land', developedRows]);
    if (farmerRows.length) ours.push(['Tb_farmer_land', farmerRows]);

    // 政令 / 家臣屯田 / 每日政令购买：按当前角色状态动态生成
    try {
      const farm = require('./farm');
      const farmRow = typedRow('Tb_user_farm', {
        user_id: char.userid,
        decree_cur: farm.farmRow(char)[1],
        decree_city_add: farm.farmRow(char)[2],
        decree_max: farm.farmRow(char)[3],
        decree_time: farm.farmRow(char)[4],
        decree_last: farm.farmRow(char)[5],
        decree_add_interval: farm.farmRow(char)[6],
      });
      if (farmRow) ours.push(['Tb_user_farm', [farmRow]]);
      const servantRows = farm.servantRows(char).map((row) => {
        const s = {};
        const names = tableColumns('Tb_user_servant');
        names.forEach((n, i) => { s[n] = row[i]; });
        return typedRow('Tb_user_servant', s);
      }).filter(Boolean);
      ours.push(['Tb_user_servant', servantRows]);
      const consume = farm.consumeRow(char);
      const consumeRow = typedRow('Tb_user_consume', {
        userid: consume[0], decree_buy_count: consume[1], next_decree_refresh_time: consume[2],
      });
      if (consumeRow) ours.push(['Tb_user_consume', [consumeRow]]);
      // 练兵阵容：默认空表，后续由部队练兵写入
      const formation = Array.isArray(char.trainingFormation) ? char.trainingFormation : null;
      ours.push(['Tb_user_soldier_training_army', formation && formation.length
        ? [[Number(char.userid), ...[0, 1, 2].map(i => Number(formation[i]) || 0)]] : []]);
    } catch (e) {
      // 屯田模块异常不影响登录主流程
    }
  }

  // Keep the table set stable even when the current player has no rows for a
  // generated feature. Missing table entries can make clients keep stale config.
  // 这些表以用户为主键，客户端直接索引自身行；清空会让场景初始化失败。
  // 只补模板证明是单行的表；已有存档生成器优先，多行关系表不猜默认值。
  if (char) {
    const generated = new Set(ours.map((entry) => entry[0]));
    if (cols.Tb_user_red_dot_new) {
      const completedProgress = require('./season-rules').rulesFor(server).seasonProgressDots
        ? require('./b-class').seasonProgress(openTime, serverId).filter(p => p.state === 1).map(p => p.progress_id)
        : [];
      const tips = require('./client-tips').columns(char, completedProgress);
      const tipFields = {};
      for (const [i, values] of tips.season.entries()) tipFields['red_dot_' + i] = JSON.stringify(values);
      for (const [i, values] of tips.permanent.entries()) tipFields['red_dot_permanent_' + i] = JSON.stringify(values);
      const row = typedRow('Tb_user_red_dot_new', {
        userid: char.userid,
        ...tipFields,
      });
      if (row) {
        ours.push(['Tb_user_red_dot_new', [row]]);
        generated.add('Tb_user_red_dot_new');
      }
    }
    // ★ Tb_user_login 真实签到/登录奖励状态：通用循环会填全 0，
    //   客户端读 cycle_login_days=0 抛异常并每次登录都弹「登录奖励」。
    //   原服实抓 [userid, login_time, 1, 1, 5, 5]（5 天一轮、当日已领）。
    if (!generated.has('Tb_user_login') && cols.Tb_user_login) {
      const loginRow = typedRow('Tb_user_login', {
        userid: char.userid,
        login_time: Number((char.lastLoginReward || {}).time) || Number(char.createTime) || 0,
        cycle_cur: Number((char.lastLoginReward || {}).cycle) || 1, cycle_max: 1,
        cycle_login_days: Number((char.lastLoginReward || {}).cycleDays) || 5,
        login_days: Number((char.lastLoginReward || {}).loginDays) || 5,
      });
      if (loginRow) {
        ours.push(['Tb_user_login', [loginRow]]);
        generated.add('Tb_user_login');
      }
    }
    for (const entry of g0.slice(1)) {
      if (!Array.isArray(entry) || generated.has(entry[0])) continue;
      const [name, rows] = entry;
      // 演武需要独立关卡初始化，不能生成指向配置 ID 0 的假进度。
      if (name === 'Tb_user_exercise') continue;
      const key = (cols[name] || [])[0];
      if (!['userid', 'user_id'].includes(key) || !Array.isArray(rows) || rows.length !== 1) continue;
      const defaults = { [key]: char.userid };
      if (name === 'Tb_user_stuff') {
        defaults.progress_reward_state = require('./tianxia-reward').rewardState(char);
        // 原服快照：changed_name=0 表示本赛季未改名，客户端据此显示改名入口
        defaults.changed_name = Number(char.renameUsed) ? 1 : 0;
        defaults.hero_exchange = require('./hero-exchanges').flags(char);
        Object.assign(defaults, require('./gear').materialRow(char,name,cols[name]));
        // 原服快照 cur_hero_head_id="100016,10001601"（"武将ID,头像ID"），head_frame="0,0"
        const { icon: headId, hero: headHero, frame } = require('./avatar').avatar(char);
        defaults.cur_hero_head_id = String(headHero) + ',' + String(headId);
        defaults.head_frame = frame;
        defaults.occupy_land_level = world.occupiedLandProgress(char).flags;
        defaults.power_history = Math.max(Number(char.powerHistory) || 0, world.powerValue(char.userid, char.serverId));
        // ★ 2026-12-15：task_version 默认 0 时，客户端 hasTaskTypeInTargetThisVersion(taskVersion=0)
        //   抛 KeyError: 0（进/出主城 traceback）→ HelpGuideManager 卡在 already in guide →
        //   地图点地块无任何响应（表现就是「无法出征/选地无展示」）。
        //   原服 Tb_user_stuff 行 task_version=23、guidance_version=1、check_born_city=1；
        //   版本 1 同样不在本客户端索引内；采用原服快照版本 23。
        defaults.task_version = 23;
        defaults.guidance_version = 1;
        defaults.check_born_city = 1;
      }
      if (name === 'Tb_user_newbie_guide') {
        defaults.newbie_change_name = char.nameConfirmed === true ? 1 : 0;
        // Existing placed cities retain the completed prologue. Operation
        // guides use their own per-role records, independent of naming.
        const guide = char.guideState || {};
        defaults.newbie_guide_type = Number(guide.type) || 5;
        defaults.newbie_guide_step = guide.step ?? (char.createTime ? 22 : 0);
        defaults.newbie_guide_index = Number(guide.index) || 0;
        defaults.newbie_guide_skip = guide.mainCompleted === false ? 0 : (char.createTime ? 1 : 0);
      }
      if (name === 'Tb_user_stuff_temp') {
        defaults.card_count = cardCountValue(char);
        defaults.newbie_guide_change_name = char.nameConfirmed === true ? 1 : 0;
        // 原服快照：allow_change_name_time = create_time + 3天（改名窗口截止），change_name_free=0（500虎符）
        defaults.allow_change_name_time = (Number(char.createTime) || Math.floor(Date.now()/1000)) + 3*86400;
        defaults.change_name_free = Number(char.changeNameFree) ? 1 : 0;
      }
      if (name === 'Tb_user_stuff_temp_one') {
        defaults.gear_create_group = Number(char.gearCreateGroup)||1;
        defaults.last_gear_create_time = Number(char.lastGearCreateTime)||0;
      }
      if (name === 'Tb_user_stuff_one') {
        defaults.help_guide_record = char.helpGuideRecord || '';
        defaults.winning_streak_facade = require('./appearance-skin').winningValue(char);
      }
      if (name === 'Tb_user_stuff_ex') {
        defaults.gear_feature_hammer = require('./gear').amount(char,78);
        defaults.recruit_letter = Number(char.recruitLetters) || 0;
        defaults.activity_recruit_letter = Number(char.activityRecruitLetters) || 0;
        defaults.homepage_background = require('./cosmetic-bundle').background(char);
      }
      if (name === 'Tb_user_stuff_temp_ex') {
        defaults.last_farm_time = Number(char.lastFarmTime) || 0;
        defaults.last_farm_day_time = Number(char.lastFarmDayTime) || 0;
        defaults.farm_count = Number(char.farmCount) || 0;
        // 武将传承已用次数（前 10 次免费，之后每次 200 虎符；客户端据此显示剩余免费次数）
        defaults.hero_inherit_count = Math.max(0, Number(char.heroInheritCount) || 0);
        // 已研究的系统政策（S1 基础政令）。客户端 AffairPolicyDataMgr 从
        // researched_policy 解析已研究政策，屯田/练兵/驻守/开发/计略 等按钮
        // 的显示都依赖它；留空会导致这些操作按钮全部不出现。
        // 格式与原服一致："政策ID,研究时间戳;..."
        defaults.researched_policy = require('./policy').systemString(char);
        // 大地图事件评论每日免费次数状态（3808/3809 与客户端 getFreeCount 同源）
        defaults.last_world_event_comment_time = Number(char.lastWorldEventCommentTime) || 0;
        defaults.free_world_event_comment = Math.max(0, Number(char.freeWorldEventComment) || 0);
      }
      const row = typedRow(name, defaults);
      if (row) {
        ours.push([name, [row]]);
        generated.add(name);
      }
    }
  }
  if (char && cols.Tb_hero_achieve) {
    ours.push(['Tb_hero_achieve',(char.heroAchieves||[]).map(heroAchieveRow)]);
  }
  if (char && cols.Tb_user_facade_card) {
    const generatedFacade = new Set(ours.map((entry) => entry[0]));
    if (!generatedFacade.has('Tb_user_facade_card')) {
      const rows = world.heroFacadeRows(char).map(facadeCardRow).filter(Boolean);
      ours.push(['Tb_user_facade_card', rows]);
    }
  }
  if (char) ours.push(['Tb_gear', require('./gear').list(char).map(g=>require('./gear').row(g,tableColumns('Tb_gear')))]);
  const emitted = new Set(ours.map((entry) => entry[0]));
  for (const name of GEN_TABLES) {
    if (cols[name] && !emitted.has(name)) {
      ours.push([name, []]);
      emitted.add(name);
    }
  }

  // 生成表只能出现一次，避免后面的原玩家行覆盖当前角色的资源/武将等数据。
  const generatedNames = new Set(ours.map((entry) => entry[0]));
  base[4][0] = [schemaStr, ...ours, ...kept.filter((entry) => !generatedNames.has(entry[0]))];
  for (const entry of ours) {
    const columns = tableColumns(entry[0]);
    for (const row of entry[1]) {
      if (!Array.isArray(row) || row.length !== columns.length) {
        throw new Error(`Invalid initial ${entry[0]} row length`);
      }
    }
  }
  base[1] = [char ? char.userid : 0, char ? char.createTime : 0, char ? char.createTime : 0, 28800];
  // Other groups in the original login frame also carry original-server state.
  // Announcements are intentionally empty until configured locally.
  if (Array.isArray(base[4])) {
    if (Array.isArray(base[4][1])) base[4][1] = require('./world-events').loginRows(serverId, char);
    base[4][9] = char ? Number(char.userid) : 0;
  }
  base[5] = serverId;

  // 3. 把原玩家的身份全部换成我们的（uid + 昵称），不留「杨如画」
  const serialize = (value) => {
    let out = JSON.stringify(value);
    out = out.split(String(ORIGIN_UID)).join(String(char ? char.userid : 0));
    for (const name of ORIGIN_NAMES) out = out.split(name).join(char ? char.name : '');
    return out;
  };
  // Incremental updates need only the first table group.
  return tableRowsOnly ? JSON.parse(serialize(base[4][0])) : serialize(base);
}

/** 只返回 14 组表数据（CREATE_ROLE 的返回结构和 99991 的第 4 段一致） */
function groups({ char, serverId }) {
  const base = JSON.parse(build({ char, serverId }));
  return base[4];
}

function reset() { cached = null; cachedColumns = null; rowTemplates = null; }

/* 单条 Tb_user_res 行（资源变化 90005 推送用） */
function resRow(char) {
  const res = world.ensureRes(char);
  const value = key => Number(res[key]) || 0;
  const now = Math.floor(Date.now() / 1000);
  const time = Math.min(now, Number(char.resTime) || now);
  return typedSingleRow('Tb_user_res', {
    userid: char.userid, money_cur: value('money'), money_accumulated: value('moneyAccumulated'),
      login_money: Number(res.loginMoney) || 0, policy_point: Number(res.policy) || 0,
    policy_point_renown: Number(res.policyRenown) || 0,
    wood_cur: value('wood'), stone_cur: value('stone'), iron_cur: value('iron'), food_cur: value('food'),
    wood_time: time, stone_time: time, iron_time: time, food_time: time,
    wu_zhu_cur: value('wu_zhu'), gong_xun_cur: value('gong_xun'),
    wu_xun: value('wu_xun'), wu_xun_total: value('wu_xun_total'),
    wu_xun_zero_time: Number(res.wu_xun_zero_time) || 0,
    skill_value_cur: Number(res.skill) || 0,
    wood_max: value('woodMax'), stone_max: value('stoneMax'), iron_max: value('ironMax'), food_max: value('foodMax'),
    wood_add: value('woodAdd'), stone_add: value('stoneAdd'), iron_add: value('ironAdd'), food_add: value('foodAdd'),
    mu_bing_time: Number(char.internalProvisions?.recruitTime) || 0,
    shi_cang_time: Number(char.internalProvisions?.warehouseTime) || 0,
    wood_shi_cang_freeze: Math.ceil(Number(char.internalProvisions?.freeze?.wood) || 0),
    stone_shi_cang_freeze: Math.ceil(Number(char.internalProvisions?.freeze?.stone) || 0),
    iron_shi_cang_freeze: Math.ceil(Number(char.internalProvisions?.freeze?.iron) || 0),
    food_shi_cang_freeze: Math.ceil(Number(char.internalProvisions?.freeze?.food) || 0),
  });
}

/* 单条 Tb_user_stuff_ex 行（招募信数量变化 90005 推送用，字段口径同 build 的通用单行表） */
function stuffExRow(char) {
  return typedSingleRow('Tb_user_stuff_ex', {
    userid: char.userid,
    recruit_letter: Number(char.recruitLetters) || 0,
    activity_recruit_letter: Number(char.activityRecruitLetters) || 0,
    homepage_background: require('./cosmetic-bundle').background(char),
  });
}

/* Tb_user_card_extract 全量行（招募页卡包状态）：build 与 301 抽卡推送共用同一实现 */
function cardExtractRows(char) {
  const now = Math.floor(Date.now() / 1000);
  const createTime = char.createTime || now;
  const windows = require('./season-entitlements').store().windows(char);
  const cityLv = require('./city-buildings').level(char, char.cityWid, 10);
  return world.activeCardPackIds(char).map(id => {
    const state = (char.cardExtractInfo || {})[String(id)] || {};
    const limited = require('./season-pack-free').status(id, world.cardPack(id), state, windows[id]?.quota, { level: cityLv, now });
    return typedSingleRow('Tb_user_card_extract', {
      extract_id_u: ({801:48100,101:48101,1910:48102,725:52602,281:52603,906:52604,907:52605,901:52606,902:52607,903:52608,904:52609,905:52610})[id] || (48000 + id), userid: char.userid, refresh_way_id: id,
      got_time: windows[id]?.start || createTime, end_time: windows[id]?.end || 0, free_time: limited ? Number(state.freeTime) || 0 : id === 801 ? 1 : 0,
      used_time: Number(state.usedTime) || 0,
      // is_new 按存档状态，默认 0：客户端退出招募页会发 302 清成全 0，不再每次登录当新卡包
      is_new: state.isNew === true || (windows[id] && !char.cardExtractSeen) ? 1 : 0,
      used_count_total: limited?.halfDay ? limited.used : (Number(state.total) || 0),
      total_count: limited ? limited.total : 0,
      // 汉末三国(281)按半日窗口计数；其余限定包沿用累计已抽
      used_count_daily: limited?.halfDay ? limited.used : 0,
      // 原服 801/101/1910 行 used_count_free 均为 1（免费次数已用），填 0 客户端每次登录给「免费」提示
      used_count_free: limited ? limited.used : 1,
      // 原服 801 行 used_count_half/free_count/half_count/half_time/switch_count_rotate = 1/1/1/1/3：
      // 半价/免费标记不置已用，每次进招募会反复弹「新卡包/半价」提示。
      used_count_half: 1,
      free_count: limited ? limited.free : id === 801 ? 1 : 0,
      half_count: id === 801 ? 1 : 0,
      half_time: id === 801 ? 1 : 0,
      switch_count_rotate: id === 801 ? world.cardRotateCount(char) : 0,
      hidden_init_round: 1,
      // 30 次保底进度：自上次 5★ 起已抽次数（原服 801 行该字段非 0）
      hidden_recruit_count: Number(state.pity) || 0,
      hidden_show_count: Number(state.pity) || 0,
      quality_appear_hidden_count: '0',
    });
  }).filter(Boolean);
}

/* 一批新武将的 Tb_hero + Tb_hero_temp 行（301 抽卡 90005 推送用）：一次 prepare，避免逐行重建 */
function heroRowsWithTemp(char, heroes) {
  if (process.env.REPLAY_ORIGIN === '1') {
    const t = tableIndex(char), ids = new Set(heroes.map(h => Number(h.id)));
    return {
      heroRows: (t.Tb_hero || []).filter(r => ids.has(Number(r[0]))),
      heroTempRows: (t.Tb_hero_temp || []).filter(r => ids.has(Number(r[0]))),
    };
  }
  prepareIncremental(char);
  const ids = new Set(heroes.map(h => Number(h.id)));
  const custom = require('./custom-heroes');
  const visible = process.env.EXPOSE_CUSTOM_HEROES === '1' ? char : {
    ...char, heroes: (char.heroes || []).filter(h => !custom.isCustom(h.heroId) || Number(h.armyId) > 0)
  };
  const tables = heroRowsFor(visible, Math.floor(Date.now() / 1000), ids);
  return {
    heroRows: tables.heroRows.map(row => normalizeIncremental(row, char)),
    heroTempRows: tables.heroTempRows.map(row => normalizeIncremental(row, char)),
  };
}

/* 单条 Tb_developed_land 行（开发完成后只推这一行，不再重建全表） */
function developedLandRow(char, wid) {
  const w = Number(wid) || 0;
  const land = (world.lands(char.serverId) || {})[String(w)];
  if (!w || !land || Number(land.owner) !== Number(char.userid)) return null;
  if (land.developed !== true) return null;
  // ★ typedRow 只是 build() 内部的闭包，这里必须用模块级 typedSingleRow。
  //   以前调用不到 typedRow（ReferenceError），开发到达时整段推送帧全部中断：
  //   新战报行/地图/停留部队都发不出去，表现就是「开发完没战报、停留不生效」。
  return typedSingleRow('Tb_developed_land', {
    wid: w, userid: Number(land.owner) || 0,
    new_res_type: world.landConfigId(w, land.level), is_wen_chen: 0, source: '0', state: 0,
  });
}

/* 单条 Tb_army 行（上阵后 90005 推送用） */
function armyRow(char, army) {
  if (process.env.REPLAY_ORIGIN === '1') {
    return (tableIndex(char).Tb_army || []).find(r => Number(r[0]) === Number(army.armyId)) || null;
  }
  prepareIncremental(char);
  const custom = require('./custom-heroes');
  const visible = process.env.EXPOSE_CUSTOM_HEROES === '1' ? char : {
    ...char, heroes: (char.heroes || []).filter(h => !custom.isCustom(h.heroId) || Number(h.armyId) > 0)
  };
  return normalizeIncremental(armyRowsFor(visible, Math.floor(Date.now() / 1000), army.armyId)[0], char);
}

// Respect the same custom-card visibility rules as the login packet.
function heroRows(char, heroes) {
  if (process.env.REPLAY_ORIGIN === '1') {
    const t = tableIndex(char), ids = new Set(heroes.map(h => Number(h.id)));
    return (t.Tb_hero || []).filter(r => ids.has(Number(r[0])));
  }
  prepareIncremental(char);
  const ids = new Set(heroes.map(h => Number(h.id)));
  const custom = require('./custom-heroes');
  const visible = process.env.EXPOSE_CUSTOM_HEROES === '1' ? char : {
    ...char, heroes: (char.heroes || []).filter(h => !custom.isCustom(h.heroId) || Number(h.armyId) > 0)
  };
  return heroRowsFor(visible, Math.floor(Date.now() / 1000), ids).heroRows
    .map(row => normalizeIncremental(row, char));
}
function heroRow(char, hero) {
  return heroRows(char, [hero])[0] || null;
}
function heroTempRow(char, hero) {
  if (process.env.REPLAY_ORIGIN === '1') {
    return (tableIndex(char).Tb_hero_temp || []).find(r => Number(r[0]) === Number(hero.id)) || null;
  }
  prepareIncremental(char);
  const custom = require('./custom-heroes');
  if (process.env.EXPOSE_CUSTOM_HEROES !== '1' && custom.isCustom(hero.heroId) && !Number(hero.armyId)) return null;
  const tables = heroRowsFor(char, Math.floor(Date.now() / 1000), new Set([Number(hero.id)]));
  return normalizeIncremental(tables.heroTempRows[0], char);
}

function itemRow(char, it) {
  if (process.env.REPLAY_ORIGIN === '1') {
    return (tableIndex(char).Tb_user_item || []).find(r => Number(r[0]) === Number(it.id)) || null;
  }
  prepareIncremental(char);
  return normalizeIncremental(itemRowsFor(char, Math.floor(Date.now() / 1000), it.id)[0], char);
}

function battleIsDefenderView(b) {
  if (!b || !b.defenderView) return false;
  const ds = b.defenderSnapshot;
  const dh = Array.isArray(ds) ? (Array.isArray(ds[0]) ? ds[0] : ds) : [];
  return dh.length > 0;
}
function battleIndexRow(b) {
  if (!b) return null;
  const ds = b.defenderSnapshot;
  const defenderHeroes = Array.isArray(ds) ? (Array.isArray(ds[0]) ? ds[0] : ds) : [];
  const dv = battleIsDefenderView(b);
  // 旧防守战报 defenderSnapshot 为空时回退到己方快照，避免 all_heroid 为空导致整行不显示
  const heroes=(dv ? defenderHeroes : (b.heroSnapshot && b.heroSnapshot.length ? b.heroSnapshot : defenderHeroes)) || [];
  const displayJoinId = world.battleDisplayJoinId(b);
  const displayRoot = world.getBattleMeta(displayJoinId) || b;
  // 客户端以 armyid 和 join_id 拼接连续战报的分组键。防守方多支部队
  // 共用组首的索引 armyid，详情和存档继续保留各自的真实部队 ID。
  const displayArmyId = Number(displayRoot.armyId) || (dv ? Number(displayRoot.id) : 0) || 0;
  return typedSingleRow(dv?'Tb_battle_report_defend':'Tb_battle_report_attack',{
    battle_id:Number(b.id)||0,userid:Number(b.userid)||0,
    // 未读战报 = 0（官方新战报默认未读 → 客户端出现「战报提示按钮」）；老战报没有 read 字段按已读处理
    read:Number(b.read)===0?0:1,armyid:displayArmyId,
    join_id:displayJoinId,is_pvp:b.pvp?1:0,
    result:require('./world').battleResultCode(b),wid:Number(b.wid)||0,event_id:0,other_event_id:0,
    all_heroid:heroes.map(h=>Number(h.heroId)||0).filter(Boolean).slice(0,5).join(','),
    complete_title:'',red_dot_read:Number(b.red_dot_read)===0?0:1,public_share_count:0
  });
}

/* 单条 Tb_battle_report_attack 行（行军结算后 90005 插入，战报列表才会多一条） */
function battleRow(char, battleId) {
  const t = tableIndex(char);
  const cols = tableColumns('Tb_battle_report_attack');
  const i = cols.indexOf('battle_id');
  if (i < 0) return null;
  return (t['Tb_battle_report_attack'] || []).find((r) => Number(r[i]) === Number(battleId)) || null;
}

/**
 * 一次性 build，返回 name → rows 索引。
 * 抽卡 10 连时逐个调 heroRow 会 build 20 次全表，用这个只 build 一次。
 */
function tableIndex(char) {
  const g0 = build({ char, serverId: char.serverId }, true);
  const idx = {};
  for (const e of g0.slice(1)) {
    if (Array.isArray(e) && Array.isArray(e[1])) idx[e[0]] = e[1];
  }
  return idx;
}

module.exports = { cardCountValue, heroAchieveRow, holdoutRow, heroIdentityRow, facadeRows, facadeRow, facadeCardRow, developedLandRow, typedEconomyRow: typedSingleRow, build, groups, heroRow, heroTempRow, heroRowsWithTemp, itemRow, battleRow, battleIndexRow, tableIndex, userUnionRows, heroRows, armyRow, resRow, stuffExRow, userStuffRow, stuffOneRow, cardExtractRows, cityEffectRow, subcityEffectRow, fortUserCityRow, fortEffectRow, wildFortEffectRow, userEffectRow, gameLogRow, tempOneRow, farmPushRows, updateRow, tableColumns, load, reset, FILE };
