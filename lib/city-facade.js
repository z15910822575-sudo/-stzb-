'use strict';
/**
 * 城邑外观（皮肤）购买：协议 3946 BUILD_FACADE_BUY_BUILD_FACADE。
 *   buyType=1（BUY_TYPE_FACADE）：[1, [[facadeId, num], ...]]  → 单件/批量购买
 *   buyType=2（BUY_TYPE_SCHEME）：[2, schemeId, activityId]   → 整套购买
 * 配置来自客户端 db_data.cfg.tb_cfg_build_facade / tb_cfg_build_facade_scheme，
 * 已导出到 data/build_facade_cfg.json。价格按 config.cost（"96,价格"）统一扣玉符。
 * 已购部件按 Tb_user_build_facade 库存行持久化在角色 char.buildFacadeRows 中：
 *   active_wid=0 表示未摆放（已拥有），end_time=0 永久，belong_wid=主城 wid。
 */
const fs = require('fs');
const path = require('path');

const CFG_FILE = path.join(__dirname, '..', 'data', 'build_facade_cfg.json');
let _cfg = null;

function cfg() {
  if (!_cfg) {
    try { _cfg = JSON.parse(fs.readFileSync(CFG_FILE, 'utf8')); } catch (_e) { _cfg = { facade: {}, scheme: {} }; }
    if (!_cfg.facade) _cfg.facade = {};
    if (!_cfg.scheme) _cfg.scheme = {};
  }
  return _cfg;
}
function facadeInfo(id) { return cfg().facade[String(id)] || null; }
function schemeInfo(id) { return cfg().scheme[String(id)] || null; }
function parsePrice(cost) {
  const parts = String(cost || '').split(',');
  if (parts.length !== 2) return 0;
  const n = parseInt(parts[1], 10);
  return Number.isFinite(n) && n > 0 ? n : 0;
}
function facadePrice(id) { const f = facadeInfo(id); return f ? parsePrice(f.cost) : 0; }
function schemePrice(id) { const s = schemeInfo(id); return s ? parsePrice(s.cost) : 0; }
// 与客户端 CityFacadeUtils.isFacadeMainCity 口径一致：带 build_facade_type 的主城/城墙类部件，
// 一套方案里只算 1 件（其余位置字段只是预设摆放坐标）。
function isMainFacade(id) { const f = facadeInfo(id); return !!(f && Number(f.build_facade_type || 0) !== 0); }

/** 解析方案串：段格式 "facadeId*10+rotate,pos1[,pos2...]"；返回 [{facadeId,rotate,positions}] */
function parseSchemeSegments(schemeStr) {
  const out = [];
  for (const seg of String(schemeStr || '').split(';')) {
    const text = seg.trim();
    if (!text) continue;
    const nums = text.split(',').map((x) => Number(x));
    const raw = nums[0];
    if (!Number.isFinite(raw) || raw <= 0) continue;
    const facadeId = raw > 999999 ? Math.floor(raw / 10) : raw;
    const rotate = raw > 999999 ? raw % 10 : 0;
    const positions = nums.slice(1).filter((x) => Number.isFinite(x));
    out.push({ raw, facadeId, rotate, positions });
  }
  return out;
}

/** 方案 → {facadeId: 数量} 与摆放坐标列表 */
function schemeContent(schemeId) {
  const s = schemeInfo(schemeId);
  if (!s) return null;
  const counts = {};
  const placements = [];
  for (const seg of parseSchemeSegments(s.scheme)) {
    const main = isMainFacade(seg.facadeId);
    const posList = main ? [seg.positions[0] || 0] : (seg.positions.length ? seg.positions : [0]);
    const count = main ? 1 : Math.max(1, posList.length);
    counts[seg.facadeId] = (counts[seg.facadeId] || 0) + count;
    for (let i = 0; i < count; i++) {
      placements.push({ facadeId: seg.facadeId, rotate: seg.rotate, pos: posList[i] !== undefined ? posList[i] : 0 });
    }
  }
  return { cfg: s, counts, placements };
}

function ensureOwned(c) {
  if (!Array.isArray(c.buildFacadeRows)) c.buildFacadeRows = [];
  return c.buildFacadeRows;
}

/** 购买 3946。返回 {ok,...}；不改 Tb_user 推送，由调用方拼 90005。 */
function purchase(c, buyType, arg) {
  const world = require('./world');
  const res = world.ensureRes(c);
  let total = 0;
  let grant = {};
  let replyItems = null;
  let schemeId = 0;
  if (buyType === 1) {
    if (!Array.isArray(arg) || !arg.length || arg.length > 200) return { ok: false, error: 'bad_request' };
    const items = [];
    grant = {};
    for (const it of arg) {
      if (!Array.isArray(it) || it.length < 2) return { ok: false, error: 'bad_request' };
      const fid = Number(it[0]), num = Number(it[1]);
      if (!Number.isInteger(fid) || fid <= 0 || !Number.isInteger(num) || num <= 0 || num > 2000) return { ok: false, error: 'bad_request' };
      if (!facadeInfo(fid)) return { ok: false, error: 'unknown_item', item: fid };
      const price = facadePrice(fid);
      if (price <= 0) return { ok: false, error: 'not_for_sale', item: fid };
      items.push([fid, num]);
      grant[fid] = (grant[fid] || 0) + num;
      total += price * num;
    }
    replyItems = items;
  } else if (buyType === 2) {
    schemeId = Number(arg);
    const content = schemeContent(schemeId);
    if (!schemeId || !content) return { ok: false, error: 'unknown_item', item: schemeId };
    total = schemePrice(schemeId);
    if (total <= 0) return { ok: false, error: 'not_for_sale', item: schemeId };
    grant = content.counts;
    replyItems = schemeId;
  } else {
    return { ok: false, error: 'bad_request' };
  }
  if (!(total > 0)) return { ok: false, error: 'bad_request' };
  const have = Number(res.yufu) || 0;
  if (have < total) return { ok: false, error: 'yufu_not_enough', need: total, have };

  // 扣玉符（对应 Tb_user.yuan_bao_cur）
  res.yufu = have - total;

  const rows = ensureOwned(c);
  let seq = Number(c.facadeRowSeq) || 0;
  const uid = Number(c.userid) || 0;
  const wid = Number(c.cityWid) || 0;
  const newRows = [];
  for (const [fidStr, count] of Object.entries(grant)) {
    const fid = Number(fidStr);
    for (let i = 0; i < count; i++) {
      seq += 1;
      const row = {
        id: uid * 1000 + 500 + seq,
        build_facade_id: fid,
        userid: uid,
        end_time: 0,
        belong_wid: wid,
        active_wid: 0,
        active_pos: 0,
        active_rotate: 0,
        is_season: 1,
        is_manor: 0,
        return_after_review: 0,
      };
      rows.push(row);
      newRows.push(row);
    }
  }
  c.facadeRowSeq = seq;
  world.saveChars(c);
  return { ok: true, buyType, schemeId, total, replyItems, newRows, yufuLeft: res.yufu };
}

/** 应用套装（7036）：把方案中的每个部件绑定到已购库存行（active_wid/pos/rotate），并更新 buildLayout。 */
function applyScheme(c, schemeId) {
  const world = require('./world');
  const content = schemeContent(schemeId);
  if (!content) return { ok: false, error: 'unknown_item' };
  if (!parsePrice(content.cfg.cost)) return { ok: false, error: 'not_for_sale' };
  const rows = ensureOwned(c);
  // 需要拥有方案里的全部部件数量（仅统计永久且当前未过期库存）
  const need = Object.assign({}, content.counts);
  for (const row of rows) {
    const fid = Number(row.build_facade_id);
    if (!need[fid] || Number(row.end_time || 0) !== 0) continue;
    need[fid] -= 1;
  }
  for (const [fid, left] of Object.entries(need)) {
    if (left > 0) return { ok: false, error: 'not_owned', item: Number(fid), need: left };
  }
  // 先清空原摆放，再按方案逐件绑定
  const changed = [];
  for (const row of rows) {
    if (Number(row.active_wid || 0) !== 0) {
      row.active_wid = 0; row.active_pos = 0; row.active_rotate = 0;
      changed.push(row);
    }
  }
  const used = new Set();
  const wid = Number(c.cityWid) || 0;
  for (const pl of content.placements) {
    const row = rows.find((r) => !used.has(r.id) && Number(r.build_facade_id) === pl.facadeId
      && Number(r.end_time || 0) === 0);
    if (!row) return { ok: false, error: 'not_owned', item: pl.facadeId, need: 1 };
    used.add(row.id);
    row.active_wid = wid;
    row.active_pos = Number(pl.pos) || 0;
    row.active_rotate = Number(pl.rotate) || 0;
    if (!changed.includes(row)) changed.push(row);
  }
  c.buildLayout = String(content.cfg.scheme || '');
  world.saveChars(c);
  return { ok: true, schemeId, cfg: content.cfg, changedRows: changed, layout: c.buildLayout };
}

module.exports = { CFG_FILE, cfg, facadeInfo, schemeInfo, facadePrice, schemePrice, parseSchemeSegments, schemeContent, purchase, applyScheme };
