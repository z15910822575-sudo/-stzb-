'use strict';
/**
 * 城邑外观「简单版」：给角色挂一套预设 buildLayout 布局串（客户端 seg[4] 建筑布局）。
 *   data/city_skins.json:
 *     { "skins": [ { "id":"...", "goodId":20, "name":"...", "price":0, "test":true,
 *                    "layout":"1122050,100010;..." , "desc":"..." } ] }
 * 购买皮肤（商城 kind:'skin'）→ 自动应用；已拥有的皮肤可在商城点「点击应用」随时切换。
 * 应用时写入 char.citySkin / char.buildLayout，并按布局生成 Tb_user_build_facade 行；
 * 推送 90005（表行） + 5028（主城场景 seg[14][4]=[layout,''] 触发客户端重建主城模型）。
 */
const fs = require('fs');
const path = require('path');

const FILE = path.join(__dirname, '..', 'data', 'city_skins.json');
let _cache = null;
let _cacheMtime = 0, _cacheCheckedAt = 0;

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

function skins() {
  const c = loadConfig();
  return Array.isArray(c.skins) ? c.skins.filter((s) => s && s.id && s.layout) : [];
}

function getSkin(id) {
  const sid = String(id || '').trim();
  if (!sid || sid === 'default') return null;
  return skins().find((s) => String(s.id) === sid) || null;
}

/** 解析布局串 "部件ID*10+旋转,槽位;..." → [{build_facade_id, rotate, pos}] */
function parseLayout(layout) {
  const out = [];
  const text = String(layout || '');
  for (const part of text.split(';')) {
    const p = part.trim();
    if (!p) continue;
    const [a, b] = p.split(',');
    const code = Number(a);
    const pos = Number(b);
    if (!Number.isFinite(code) || !Number.isFinite(pos)) continue;
    const rotate = ((code % 10) + 10) % 10;
    const fid = Math.floor(code / 10);
    if (!fid) continue;
    out.push({ build_facade_id: fid, rotate, pos });
  }
  return out;
}

/** 当前皮肤（未应用过则 null） */
function currentSkin(c) {
  return c ? getSkin(c.citySkin) : null;
}

/** 当前角色应下发的 Tb_user_build_facade 行规格（不含模板类型转换） */
function facadeSpecs(c) {
  const skin = currentSkin(c);
  if (!skin) return [];
  const uid = Number(c.userid) || 0;
  const wid = Number(c.cityWid) || 0;
  const parts = parseLayout(skin.layout);
  return parts.map((p, i) => ({
    id: uid * 1000 + i + 1,
    build_facade_id: p.build_facade_id,
    userid: uid,
    end_time: 0,
    belong_wid: wid,
    active_wid: wid,
    active_pos: p.pos,
    active_rotate: p.rotate,
    is_season: 1,
    is_manor: 0,
    return_after_review: 0,
  }));
}

/**
 * 应用皮肤（切换 / 购买到账）。
 * skinId 为空或 'default' 时恢复默认城池外观。
 * 返回 { skin, desc, ops, frames }，其中 frames = [[90005, ops, note], [5028, scene, note]]。
 * 注意：先改存档并 saveChars，再由调用方 pushFramesTo（或直接用返回帧）。
 */
function applySkin(c, sid, skinId) {
  if (!c) throw new Error('角色不存在');
  const world = require('./world');
  const schema = require('./schema99991');
  const oldSpecs = facadeSpecs(c);
  const skin = getSkin(skinId);
  const wid = Number(c.cityWid) || 0;

  c.citySkin = skin ? String(skin.id) : '';
  c.buildLayout = skin ? String(skin.layout) : '';
  world.saveChars(c);

  const ops = [];
  for (const sp of oldSpecs) ops.push([3, 'Tb_user_build_facade', Number(sp.id)]);
  let newRows = [];
  try { newRows = schema.facadeRows(c) || []; } catch (_e) { newRows = []; }
  for (const row of newRows) ops.push([1, 'Tb_user_build_facade', row]);

  const frames = [];
  const name = skin ? (skin.name || skin.id) : '默认外观';
  if (ops.length) frames.push([90005, ops, '城邑外观：' + name]);
  if (wid) {
    try {
      const scene = world.sceneChange(wid, Number(c.userid), 1, { serverId: c.serverId, char: c });
      frames.push([5028, scene, '城邑外观刷新：' + name]);
    } catch (e) {
      frames.push([90005, [], '城邑外观场景刷新失败：' + e.message]);
    }
  }
  return { skin, desc: skin ? `城邑外观已切换为「${name}」` : '已恢复默认城邑外观', ops, frames };
}

module.exports = { FILE, loadConfig, skins, getSkin, currentSkin, parseLayout, facadeSpecs, applySkin };
