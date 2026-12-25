'use strict';
/**
 * 武将/战报/要塞外观「简单版」——0 元测试商品：
 *   data/appearance_skins.json:
 *     type=winning      连胜播报（激活值写入 Tb_user_stuff_one.winning_streak_facade + Tb_hero 外观卡）
 *     type=fort         要塞外观（Tb_hero 外观卡 + Tb_world_city_facade_new 绑定 + 5028 刷新要塞场景）
 *     type=hero_dynamic 武将动态皮肤（Tb_user_facade_card 画像行 + Tb_hero.dynamic_icon 装配，不生成 Tb_hero 外观卡）
 *
 * 客户端库藏外观页由 FacadeSystemHelper.getFacadeDataMap() 读取 Tb_hero 里的外观卡行生成，
 * 因此已购外观必须同时下发 Tb_hero（heroid=外观配置ID，heroid_u=外观卡唯一实例ID）。
 * 要塞场景通过 Tb_world_city_facade_new 的 heroid_u 关联外观卡、heroid 指定造型。
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'appearance_skins.json');
let _cache = null;
let _cacheMtime = 0, _cacheCheckedAt = 0;

// 客户端 CardState：NORMAL=0, CONSCRIPTION=1, USING=2（实测点击使用发送 p=[heroUid, 2]）
const CARD_STATE_NORMAL = 0;
const CARD_STATE_USING = 2;
// 外观卡实例 ID 段，避开真实武将 ID（最大约 100 万）且留出按玩家/商品区分空间
const APPEARANCE_HERO_UID_BASE = 1000000000;

// tb_cfg_hero_appear.valid_time：前四款 20 天，焰映雄关/瀚漠飞天永久
const VALID_TIME_OVERRIDE = {
  '101090': 1728000,
  '101136': 1728000,
  '101187': 1728000,
  '101254': 1728000,
  '101533': 0,
  '101658': 0,
};

// 先开放资源齐全的 26 款动态皮肤；其余款式缺少原始视频/头像框，保持禁用避免 404。
const DYNAMIC_SKIN_DELIVERY_ENABLED = true;
const DYNAMIC_SKIN_ENABLED_IDS = new Set([
  110031, 110115, 110129, 110142, 110159, 110166, 110187,
  110194, 110197, 110208, 110213, 110218, 110223, 110226,
  110236, 110237, 110247, 110252, 110259, 110262, 110278,
  110279, 110289, 110293, 110298, 110299,
]);
function isDynamicSkinEnabled(id) {
  if (!DYNAMIC_SKIN_DELIVERY_ENABLED) return false;
  const value = Number(id) || 0;
  return value > 0 && DYNAMIC_SKIN_ENABLED_IDS.has(value) && skins('hero_dynamic').some(s => Number(s.itemId) === value);
}
function isDynamicSkinBlocked(skin) { return isDynamicSkin(skin) && !isDynamicSkinEnabled(skin.itemId); }
function isDynamicSkin(skin) {
  return !!skin && String(skin.type) === 'hero_dynamic';
}
function dynamicSkinItemIds() {
  const set = new Set();
  try { for (const s of skins('hero_dynamic')) set.add(Number(s.itemId) || 0); } catch (_e) {}
  // 官方客户端 icon_shop_cfg 中 shop_type=2 的条目同样是动态皮肤（111xxx 等），暂停期间一并隐藏/清零。
  try {
    const shop = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'icon_shop_cfg.json'), 'utf8'));
    for (const item of Object.values(shop.items || {})) {
      if (Number(item && item.shop_type) === 2) set.add(Number(item.heroid) || 0);
    }
  } catch (_e) {}
  return set;
}

function loadConfig() {
  const now = Date.now();
  if (_cache && now - _cacheCheckedAt < 1000) return _cache;
  _cacheCheckedAt = now;
  try {
    const st = fs.statSync(FILE);
    const mt = st.mtimeMs || 0;
    if (_cache && mt === _cacheMtime) return _cache;
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    _cache = raw && typeof raw === 'object' ? raw : { skins: [] };
    _cacheMtime = mt;
  } catch (_e) {
    _cache = { skins: [] };
  }
  return _cache;
}

function skins(type) {
  const list = loadConfig().skins;
  const arr = Array.isArray(list) ? list.filter((s) => s && s.id && s.type && s.itemId) : [];
  return type ? arr.filter((s) => String(s.type) === String(type)) : arr;
}

function getSkin(id) {
  const sid = String(id || '').trim();
  if (!sid) return null;
  return skins().find((s) => String(s.id) === sid) || null;
}

function getSkinByItem(itemId, type) {
  const iid = String(itemId || '').trim();
  if (!iid) return null;
  return skins(type).find((s) => String(s.itemId) === iid) || null;
}

/** 商城商品视图（kind 固定为 skin，交给现有外观按钮/已拥有逻辑） */
function mallGoods() {
  return skins().filter((s) => !isDynamicSkinBlocked(s)).map((s, i) => ({
    goodId: Number(s.goodId) || (26 + i),
    name: s.goodName || s.name || String(s.id),
    price: Number(s.price) || 0,
    kind: 'skin',
    skinType: String(s.type),            // winning / fort / hero_dynamic
    skinId: String(s.id),
    skinName: String(s.skinName || s.name || s.id),
    itemId: String(s.itemId),
    bookType: Number(s.bookType) || 0,
    once: s.once !== false,
    test: !!s.test,
  }));
}

function validTimeOf(skin) {
  if (!skin) return 0;
  if (skin.validTime !== undefined && skin.validTime !== null && Number.isFinite(Number(skin.validTime))) {
    return Math.max(0, Math.floor(Number(skin.validTime)));
  }
  return Number(VALID_TIME_OVERRIDE[String(skin.itemId)] || 0);
}

function appearanceHeroUid(c, skin) {
  const uid = Number(c && c.userid) || 0;
  const goodId = Number(skin && skin.goodId) || 0;
  // 例：571286 / goodId 35 → 1007128635，稳定、唯一且不超出 int32
  return APPEARANCE_HERO_UID_BASE + (uid % 100000) * 100 + goodId;
}

function ownedStore(c, create) {
  if (!c) return {};
  if (!c.appearanceOwned || typeof c.appearanceOwned !== 'object') {
    if (!create) return {};
    c.appearanceOwned = {};
  }
  return c.appearanceOwned;
}

function ownsSkin(c, skin) {
  if (!c || !skin) return false;
  const key = String(skin.goodId);
  const st = ownedStore(c, false);
  if (st && st[key]) return true;
  if (c.mallPendingSkins && c.mallPendingSkins[key]) return false;
  const goods = c.recharge && c.recharge.goods;
  return !!(goods && Number(goods[key] || 0) >= 1);
}

function ensureOwned(c, skin) {
  if (!c || !skin) return;
  const st = ownedStore(c, true);
  const key = String(skin.goodId);
  if (!st[key]) {
    st[key] = {
      goodId: Number(skin.goodId) || 0,
      itemId: String(skin.itemId),
      type: String(skin.type),
      gotAt: Math.floor(Date.now() / 1000),
    };
  }
}

function gotAtOf(c, skin) {
  const st = ownedStore(c, false);
  const key = skin ? String(skin.goodId) : '';
  const rec = key && st ? st[key] : null;
  if (rec && Number(rec.gotAt) > 0) return Number(rec.gotAt);
  const now = Math.floor(Date.now() / 1000);
  const ct = Number(c && c.createTime) || 0;
  const vt = validTimeOf(skin);
  // 老订单没有 appearanceOwned：用建号时间做领取时间；超过有效期则保证测试卡仍可用
  if (ct > 0 && (vt <= 0 || now - ct < vt)) return ct;
  return now;
}

function endTimeOf(c, skin) {
  const vt = validTimeOf(skin);
  if (vt <= 0) return 0;
  const now = Math.floor(Date.now() / 1000);
  const got = gotAtOf(c, skin);
  const end = got + vt;
  return end > now ? end : now + vt;
}

/** 当前生效的要塞外观（用于地图 5026/5028 的 WORLD_CITY_FACADE_NEW 分块与服务端展示）。 */
function activeFortFacade(c) {
  if (!c) return null;
  const set = fortActiveSet(c);
  if (!set.length) return null;
  let skin = getSkinByItem(c.fortFacade, 'fort');
  if (!skin || !ownsSkin(c, skin) || !set.includes(String(skin.itemId))) {
    skin = skins('fort').find((s) => ownsSkin(c, s) && set.includes(String(s.itemId))) || null;
  }
  if (!skin) return null;
  return {
    skin,
    bookType: Number(skin.bookType) || 0,
    itemId: Number(skin.itemId) || 0,
    endTime: endTimeOf(c, skin),
  };
}

/** 当前角色是否正在使用该外观（商城 applied 展示） */
function applied(c, skinId) {
  if (!c) return false;
  const skin = getSkin(skinId);
  if (!skin) return false;
  if (['march_line','march_flag','march_plate'].includes(skin.type)) return require('./march-appearance').using(c, skin);
  if (skin.type === 'winning') return String(c.winningStreakFacade || '') === String(skin.itemId);
  if (skin.type === 'fort') return String(c.fortFacade || '') === String(skin.itemId);
  if (skin.type === 'hero_dynamic') {
    const fid = Number(skin.itemId) || 0;
    return (c.heroes || []).some((h) => Number(h && h.dynamicIcon) === fid);
  }
  return false;
}

function winningValue(c) {
  return String((c && c.winningStreakFacade) || '');
}

/** 当前「使用中」的要塞外观集合（itemId 列表）；老存档默认只有 fortFacade */
function fortActiveSet(c) {
  if (!c) return [];
  const raw = c.fortFacadeActive;
  let arr = [];
  if (Array.isArray(raw)) arr = raw;
  else if (raw && typeof raw === 'object') arr = Object.keys(raw).filter((k) => raw[k]);
  if (!arr.length && c.fortFacade) arr = [String(c.fortFacade)];
  return [...new Set(arr.map(String).filter(Boolean))];
}

function isCardUsing(c, skin) {
  if (!c || !skin) return false;
  if (['march_line','march_flag','march_plate'].includes(skin.type)) return require('./march-appearance').using(c, skin);
  if (skin.type === 'winning') return String(c.winningStreakFacade || '') === String(skin.itemId);
  if (skin.type === 'fort') return fortActiveSet(c).includes(String(skin.itemId));
  if (skin.type === 'hero_dynamic') return (c.heroes || []).some((h) => Number(h && h.dynamicIcon) === Number(skin.itemId));
  return false;
}

function appearanceHeroRow(c, skin, now) {
  if (!c || !skin) return null;
  const schema = require('./schema99991');
  const ts = Number(now) || Math.floor(Date.now() / 1000);
  const using = isCardUsing(c, skin) ? CARD_STATE_USING : CARD_STATE_NORMAL;
  return schema.typedEconomyRow('Tb_hero', {
    heroid_u: appearanceHeroUid(c, skin),
    heroid: Number(skin.itemId) || 0,
    userid: Number(c.userid) || 0,
    armyid: 0,
    ...(['march_line','march_flag'].includes(skin.type) ? require('./march-appearance').cardBinding(c, skin) : {}),
    hurt_end_time: endTimeOf(c, skin),
    state: using,
    level: 1,
    energy: 0,
    energy_add: 0,
    energy_time: ts,
    exp: 0,
    hp: 0,
    hp_max: 0,
    advance_num: 0,
    hero_type: 2,
    hero_type_ext: '',
    hero_type_availible: '',
    hero_type_feature: '',
    hero_type_advance: 0,
    hero_features: '',
    hero_features_hidden_count: 0,
    hero_features_total_count: 0,
    hero_features_time: 0,
    card_border: 0,
    dynamic_icon: 0,
    surface_tips: 0,
    get_time: gotAtOf(c, skin),
    read_time: ts,
    is_rent: 0,
    get_red_dot: 0,
    feature_flag: 0,
    skill: '',
    recurit_unit_res_cost: '',
  });
}

/** 所有已购外观对应的 Tb_hero 外观卡行（登录下发；库藏外观列表依赖它生成） */
function heroRows(c) {
  if (!c) return [];
  const now = Math.floor(Date.now() / 1000);
  const out = [];
  for (const skin of skins()) {
    if (skin.type === 'hero_dynamic') continue; // 动态画像走 Tb_user_facade_card，不能写成 Tb_hero 外观卡
    if (!ownsSkin(c, skin)) continue;
    try {
      const row = appearanceHeroRow(c, skin, now);
      if (row) out.push(row);
    } catch (_e) { /* 单张外观卡失败不影响其它卡 */ }
  }
  return out;
}

function fortRowId(c, index) {
  const uid = Number(c && c.userid) || 0;
  return uid * 1000 + Number(index) + 1;
}

function finishedForts(c) {
  let fortMod = null;
  try { fortMod = require('./fort'); } catch (_e) { fortMod = null; }
  return ((c && c.forts) || []).filter((f) => {
    if (!f || !Number(f.wid)) return false;
    if (Number(f.endTime) > 0) return false;
    try { if (fortMod && fortMod.camp(f)) return false; } catch (_e) {}
    return true;
  });
}

/** 生成当前角色所有完工要塞的 Tb_world_city_facade_new 行（8 列，按列序手拼） */
function fortFacadeRowsForSkin(c, skin) {
  if (!c || !skin || skin.type !== 'fort') return [];
  const now = Number(c.fortFacadeChangeTime) || Math.floor(Date.now() / 1000);
  const heroUid = appearanceHeroUid(c, skin);
  const endTime = endTimeOf(c, skin);
  const cols = ['id', 'wid', 'userid', 'book_type', 'heroid', 'heroid_u', 'end_time', 'change_time'];
  return finishedForts(c).map((f, i) => {
    const values = {
      id: fortRowId(c, i),
      wid: Number(f.wid),
      userid: Number(c.userid) || 0,
      book_type: Number(skin.bookType) || 0,
      heroid: Number(skin.itemId) || 0,
      heroid_u: heroUid,
      end_time: endTime,
      change_time: now,
    };
    return cols.map((k) => values[k]);
  });
}

function worldCityFacadeRows(c) {
  if (!c) return [];
  const active = activeFortFacade(c);
  return active ? fortFacadeRowsForSkin(c, active.skin) : [];
}

function _heroFacadeRowBase(c, fid, now) {
  return (c.facadeCards || []).find((r) =>
    Number(r.facade_heroid) === Number(fid) && (!Number(r.end_time) || Number(r.end_time) > now)) || null;
}

/** 往 Tb_user_facade_card 新增一条画像行（静态画像 / 动态画像共用） */
function _ensureHeroFacadeOwned(c, fid, baseHero, now) {
  if (!Array.isArray(c.facadeCards)) c.facadeCards = [];
  const exist = _heroFacadeRowBase(c, fid, now);
  if (exist) return { row: exist, isNew: false };
  let nextId = Number(c.nextFacadeCardId) || 0;
  if (!nextId) nextId = (c.facadeCards || []).reduce((m, r) => Math.max(m, Number(r.id) || 0), 0) + 1;
  if (nextId <= 0) nextId = 1;
  const row = {
    id: nextId,
    userid: Number(c.userid) || 0,
    base_heroid: Number(baseHero) || 0,
    facade_heroid: Number(fid) || 0,
    surface_tips: 0,
    first_use_time: now,
    end_time: 0,
    gain_type: 0,
    sender_role_id: '0',
    sender_role_name: '',
    sender_hero_head_id: 0,
    sender_head_frame: '',
    msg: '',
    read: 1,
    show_msg: 0,
    rotate: 0,
    rotate_add_time: 0,
  };
  c.facadeCards.push(row);
  c.nextFacadeCardId = nextId + 1;
  return { row, isNew: true };
}

/**
 * 武将动态皮肤（book_type=3，CARD_FUNC_DYNAMIC_ICON）：
 *  - 发 Tb_user_facade_card 动态画像行（facade_heroid=动态配置ID）
 *  - 若没有对应静态画像，同时补发静态画像行（客户端要求静态画像才允许使用动态效果）
 *  - 若角色拥有对应武将，优先装配到正在用该静态画像/其它画像的同名武将，并推 Tb_hero.dynamic_icon
 */
function applyHeroDynamic(c, skin) {
  if (!isDynamicSkinEnabled(skin.itemId)) throw new Error('该动态皮肤暂未开放');
  const world = require('./world');
  const schema = require('./schema99991');
  ensureOwned(c, skin);
  const now = Math.floor(Date.now() / 1000);
  const fid = Number(skin.itemId) || 0;
  const staticId = Number(skin.staticId) || 0;
  const baseHero = Number(skin.baseHeroId) || 0;
  const ops = [];
  const pushRow = (row, isNew) => {
    const typed = schema.facadeCardRow(world.heroFacadeRows({ facadeCards: [row] })[0]);
    if (!typed) return;
    ops.push(isNew ? [1, 'Tb_user_facade_card', typed] : schema.updateRow('Tb_user_facade_card', typed));
  };
  const dyn = _ensureHeroFacadeOwned(c, fid, baseHero, now);
  // 已有画像也同步给客户端，修复旧购买记录的显示状态。
  pushRow(dyn.row, dyn.isNew);
  let gotStatic = false;
  if (staticId && staticId !== fid) {
    const st = _ensureHeroFacadeOwned(c, staticId, baseHero, now);
    if (st.isNew) { pushRow(st.row, true); gotStatic = true; }
  }

  let hero = null;
  if (baseHero > 0) {
    const matches = (c.heroes || []).filter((h) => h && world.heroMatchesFacadeBase(h, baseHero));
    hero = matches.find((h) => Number(h.dynamicIcon) === fid)
      || (staticId > 0 ? matches.find((h) => Number(h.dynamicIcon) === staticId) : null)
      || matches.find((h) => Number(h.dynamicIcon) > 0)
      || matches[0] || null;
    if (hero && Number(hero.dynamicIcon || 0) !== fid) {
      hero.dynamicIcon = fid;
      const row = schema.heroRow(c, hero);
      if (row) ops.push(schema.updateRow('Tb_hero', row));
    } else if (hero) {
      hero = null; // 已经装配该动态皮肤，不重复推 Tb_hero
    }
  }
  world.saveChars(c);

  const name = skin.skinName || skin.name || skin.id;
  const frames = [];
  const ex = schema.stuffExRow(c);
  if (ex) ops.push(schema.updateRow('Tb_user_stuff_ex', ex));
  if (ops.length) frames.push([90005, ops, '武将动态皮肤：' + name]);
  const desc = hero
    ? `武将动态皮肤「${name}」已解锁并装配到对应武将${gotStatic ? '（已补发对应静态画像）' : ''}`
    : `武将动态皮肤「${name}」已解锁${gotStatic ? '（已补发对应静态画像）' : ''}，可在武将卡外观界面更换`;
  return { skin, desc, ops, frames, equippedHeroUid: hero ? Number(hero.id) : 0 };
}

function applyWinning(c, skin) {
  const world = require('./world');
  const schema = require('./schema99991');
  const wasOwned = ownsSkin(c, skin);
  ensureOwned(c, skin);
  c.winningStreakFacade = String(skin.itemId);
  c.winningStreakFacadeBookType = Number(skin.bookType) || 0;
  world.saveChars(c);

  const now = Math.floor(Date.now() / 1000);
  const ops = [];
  const row = schema.stuffOneRow(c);
  if (row) ops.push(schema.updateRow('Tb_user_stuff_one', row));

  // 确保本次外观卡存在，并同步所有已购连胜播报卡的使用状态
  const newRow = appearanceHeroRow(c, skin, now);
  if (newRow) ops.push(wasOwned ? schema.updateRow('Tb_hero', newRow) : [1, 'Tb_hero', newRow]);
  for (const s of skins('winning')) {
    if (String(s.id) === String(skin.id)) continue;
    if (!ownsSkin(c, s)) continue;
    const r = appearanceHeroRow(c, s, now);
    if (r) ops.push(schema.updateRow('Tb_hero', r));
  }

  const frames = [];
  if (ops.length) frames.push([90005, ops, '连胜播报外观：' + (skin.skinName || skin.name)]);
  return {
    skin,
    desc: `连胜播报已切换为「${skin.skinName || skin.name}」`,
    ops,
    frames,
  };
}

function pushFortSceneFrames(c, frames) {
  // 每座完工要塞先发一帧清空外观缓存，再发一帧新外观：
  // 客户端 3D 控制器 onMapFacadeHeroInfoChange 只有 wid 不在 m_facade_wids 时才会重建模型，
  // 连续两帧等价于先取消再使用时，旧缓存被清掉，模型才会真正重建。
  const world = require('./world');
  for (const f of finishedForts(c)) {
    try {
      const scene = world.sceneChange(f.wid, Number(c.userid), 1, { serverId: c.serverId, char: c });
      let clearScene = null;
      try {
        const seg = scene && scene[14];
        if (seg && Object.keys(seg).length) {
          clearScene = JSON.parse(JSON.stringify(scene));
          for (const k of Object.keys(clearScene[14] || {})) {
            const land = clearScene[14][k];
            if (land && typeof land === 'object') land[1] = {};
          }
        }
      } catch (_e) { clearScene = null; }
      if (clearScene) frames.push([5028, clearScene, 0]);
      frames.push([5028, scene, 0]);
    } catch (_e) {}
  }
}

function applyFort(c, skin) {
  const world = require('./world');
  const schema = require('./schema99991');
  const wasOwned = ownsSkin(c, skin);
  ensureOwned(c, skin);
  const oldSkin = getSkinByItem(c.fortFacade, 'fort');
  const oldRows = oldSkin ? fortFacadeRowsForSkin(c, oldSkin) : [];
  const now = Math.floor(Date.now() / 1000);
  c.fortFacade = String(skin.itemId);
  c.fortFacadeBookType = Number(skin.bookType) || 0;
  c.fortFacadeChangeTime = now;
  c.fortFacadeActive = [String(skin.itemId)];
  world.saveChars(c);

  const newRows = fortFacadeRowsForSkin(c, skin);
  const ops = [];

  // 首次获得该外观：把新卡插进客户端库藏；其余已购要塞外观同步使用状态
  let insertedNew = false;
  for (const s of skins('fort')) {
    if (!ownsSkin(c, s)) continue;
    const r = appearanceHeroRow(c, s, now);
    if (!r) continue;
    const isNewRow = !wasOwned && String(s.id) === String(skin.id) && !insertedNew;
    if (isNewRow) { insertedNew = true; ops.push([1, 'Tb_hero', r]); }
    else ops.push(schema.updateRow('Tb_hero', r));
  }

  for (const row of oldRows) ops.push([3, 'Tb_world_city_facade_new', Number(row[0])]);
  for (const row of newRows) ops.push([1, 'Tb_world_city_facade_new', row]);

  const frames = [];
  const name = skin.skinName || skin.name || skin.id;
  if (ops.length) frames.push([90005, ops, '要塞外观：' + name]);

  // 逐个刷新完工要塞场景，让客户端按最新外观表重建模型
  pushFortSceneFrames(c, frames);
  return {
    skin,
    desc: newRows.length
      ? `要塞外观已切换为「${name}」（已同步 ${newRows.length} 座要塞）`
      : `要塞外观已设为「${name}」（当前没有已完工要塞，新建/下次登录后生效）`,
    ops,
    frames,
  };
}

/**
 * 库藏外观「使用 / 取消使用」按钮协议 2520 HERO_ACTIVE_FACADE：
 * 入参 [外观卡 heroid_u, state]；实测 state=2 为使用，0 为取消。
 * 要塞外观支持多选「使用中」；地图模型按最新点击使用的外观切换。
 */
function activateCard(c, heroUid, wantUsing) {
  if (!c) return { ok: false, uid: heroUid, state: false, frames: [], note: '角色不存在' };
  const world = require('./world');
  const schema = require('./schema99991');
  const now = Math.floor(Date.now() / 1000);
  const skin = skins().find((s) => ownsSkin(c, s) && appearanceHeroUid(c, s) === Number(heroUid));
  if (!skin) return { ok: false, uid: Number(heroUid) || 0, state: false, frames: [], note: '外观卡不存在或未拥有 ' + heroUid };
  const name = skin.skinName || skin.name || skin.id;

  if (skin.type === 'march_plate') return require('./march-appearance').togglePlate(c, skin, !!wantUsing);
  if (['march_line','march_flag'].includes(skin.type))
    return { ok:false, uid:Number(heroUid), state:isCardUsing(c,skin), frames:[], note:'请在待命部队中绑定' };

  if (skin.type === 'winning') {
    if (wantUsing) {
      const r = applyWinning(c, skin);
      const frames = (r.frames || []).map(([cmd, payload]) => [cmd, payload, 0]);
      return { ok: true, uid: Number(heroUid), state: true, frames, note: r.desc };
    }
    if (String(c.winningStreakFacade || '') === String(skin.itemId)) {
      c.winningStreakFacade = ''; c.winningStreakFacadeBookType = 0;
      world.saveChars(c);
      const ops = [schema.updateRow('Tb_user_stuff_one', schema.stuffOneRow(c)),
        schema.updateRow('Tb_hero', appearanceHeroRow(c, skin, now))];
      return { ok:true, uid:Number(heroUid), state:false, frames:[[90005,ops,0]], note:'已取消连胜播报' };
    }
    return { ok: true, uid: Number(heroUid), state: false, frames: [], note: name + ' 未使用' };
  }

  if (skin.type !== 'fort') return { ok: false, uid: Number(heroUid), state: false, frames: [], note: '不支持的外观类型' };

  const item = String(skin.itemId);
  const set = fortActiveSet(c);
  const fortHeroOps = () => {
    const ops = [];
    for (const s of skins('fort')) {
      if (!ownsSkin(c, s)) continue;
      const r = appearanceHeroRow(c, s, now);
      if (r) ops.push(schema.updateRow('Tb_hero', r));
    }
    return ops;
  };
  const fortScenePush = (frames) => {
    pushFortSceneFrames(c, frames);
  };

  if (wantUsing) {
    const oldRows = worldCityFacadeRows(c);
    const alreadyActive = set.length === 1 && set[0] === item;
    c.fortFacadeActive = [item];
    const alreadyShown = String(c.fortFacade || '') === item;
    c.fortFacade = item;
    c.fortFacadeBookType = Number(skin.bookType) || 0;
    if (!alreadyShown) c.fortFacadeChangeTime = now;
    world.saveChars(c);
    if (alreadyActive && alreadyShown) {
      return { ok: true, uid: Number(heroUid), state: true, frames: [], note: `要塞外观已在使用中：${name}` };
    }
    const newRows = fortFacadeRowsForSkin(c, skin);
    const ops = fortHeroOps();
    for (const row of oldRows) ops.push([3, 'Tb_world_city_facade_new', Number(row[0])]);
    for (const row of newRows) ops.push([1, 'Tb_world_city_facade_new', row]);
    const frames = [];
    if (ops.length) frames.push([90005, ops, 0]);
    fortScenePush(frames);
    return {
      ok: true, uid: Number(heroUid), state: true, frames,
      note: `要塞外观使用：${name}（${newRows.length} 座要塞）`,
    };
  }

  // 取消使用：允许全部取消，回退到默认要塞外观并同步清空地图外观数据
  if (!set.includes(item)) {
    return { ok: true, uid: Number(heroUid), state: false, frames: [], note: `要塞外观未使用：${name}` };
  }
  const oldRows = worldCityFacadeRows(c);
  const remaining = set.filter((x) => x !== item);
  c.fortFacadeActive = remaining;
  let mapChanged = false;
  if (String(c.fortFacade || '') === item) {
    mapChanged = true;
    c.fortFacade = '';
    c.fortFacadeBookType = 0;
    c.fortFacadeChangeTime = now;
    const alt = skins('fort').find((s) => remaining.includes(String(s.itemId)));
    if (alt) {
      c.fortFacade = String(alt.itemId);
      c.fortFacadeBookType = Number(alt.bookType) || 0;
    }
  }
  world.saveChars(c);
  const ops = fortHeroOps();
  const frames = [];
  if (mapChanged) {
    const newRows = worldCityFacadeRows(c);
    for (const row of oldRows) ops.push([3, 'Tb_world_city_facade_new', Number(row[0])]);
    for (const row of newRows) ops.push([1, 'Tb_world_city_facade_new', row]);
  }
  if (ops.length) frames.push([90005, ops, 0]);
  if (mapChanged) fortScenePush(frames);
  return { ok: true, uid: Number(heroUid), state: false, frames, note: `取消使用要塞外观：${name}` };
}

function apply(c, sid, skinId) {
  if (!c) throw new Error('角色不存在');
  const skin = getSkin(skinId);
  if (!skin) throw new Error('外观不存在');
  if (['march_line','march_flag','march_plate'].includes(skin.type)) return require('./march-appearance').apply(c,skin);
  if (skin.type === 'winning') return applyWinning(c, skin);
  if (skin.type === 'fort') return applyFort(c, skin);
  if (skin.type === 'hero_dynamic') {
    if (!isDynamicSkinEnabled(skin.itemId)) throw new Error('该动态皮肤暂未开放');
    return applyHeroDynamic(c, skin);
  }
  throw new Error('不支持的外观类型 ' + skin.type);
}

module.exports = {
  DYNAMIC_SKIN_DELIVERY_ENABLED, FILE, loadConfig, skins, getSkin, getSkinByItem, mallGoods, applied,
  winningValue, appearanceHeroUid, validTimeOf, endTimeOf, heroRows, appearanceHeroRow,
  ownsSkin, ensureOwned, fortActiveSet, isCardUsing, activeFortFacade, fortFacadeRowsForSkin, worldCityFacadeRows,
  activateCard, apply, isDynamicSkinEnabled, isDynamicSkinBlocked, isDynamicSkin, dynamicSkinItemIds,
};
