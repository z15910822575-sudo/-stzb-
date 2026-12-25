'use strict';
const cfg = require('../data/hero_cfg.json');
const COMMANDS = new Set([
  'SEASON_HONOR_USE_CARD_BORDER', 'SEASON_HONOR_ACTIVE_CARD_BORDER',
  'ROTATE_CARD_BORDER_ADD', 'ROTATE_CARD_BORDER_REMOVE',
]);
const MARKER = '__stzb_card_border_v1__';
const PANLONG = 110997;
const DEFAULT = -2;
const YULONG = 101260;
function available(c,base,fid) {
  return [YULONG,PANLONG].includes(fid) && !!owned(c,base,fid);
}
function canonical(id) {
  id = Number(id);
  return [110997, 110998, 110999].includes(id) ? PANLONG : id;
}
function judgeId(id) {
  const r = cfg[String(id)]?.raw;
  if (!r) return 0;
  const base = Number(r[23]) || 0;
  return [3,4].includes(Number(r[4])) && Number(cfg[String(base)]?.raw?.[4]) === 4 ? base : Number(id);
}
function eligible(id) {
  return Number(cfg[String(judgeId(id))]?.raw?.[4]) === 4;
}
function grantMallBorder(c, heroId) {
  const base=judgeId(heroId);
  if(!c || !eligible(base))return {error:'该武将无法使用御龙卡框'};
  if(owned(c,base,YULONG))return {error:'该武将已拥有御龙卡框'};
  const row=newRow(c,base,YULONG,false);
  row.surface_tips=1;
  return {row};
}
function inArmy(c, uid) {
  return (c.armies || []).some(a => ['front','middle','base','counsellor'].some(k => Number(a[k]) === uid));
}
function owned(c, base, fid) {
  const now = Math.floor(Date.now()/1000);
  return (c.facadeCards || []).find(r => Number(r.base_heroid) === base &&
    canonical(r.facade_heroid) === fid && (!Number(r.end_time) || Number(r.end_time) > now));
}
function newRow(c, base, fid, rotate) {
  if (!Array.isArray(c.facadeCards)) c.facadeCards = [];
  const max = c.facadeCards.reduce((n,r) => Math.max(n, Number(r.id)||0), 0);
  const id = Math.max(max+1, Number(c.nextFacadeCardId)||1);
  c.nextFacadeCardId = id+1;
  const now = Math.floor(Date.now()/1000);
  const r = {id, userid:Number(c.userid), base_heroid:base, facade_heroid:fid,
    surface_tips:0, first_use_time:now, end_time:0, gain_type:0,
    sender_role_id:'0', sender_role_name:'', sender_hero_head_id:0,
    sender_head_frame:'', msg:'', read:1, show_msg:0, rotate:rotate?1:0,
    rotate_add_time:rotate?now:0};
  c.facadeCards.push(r);
  return r;
}
// Validate all inputs before consuming a material or changing persistent state.
function change(c, action, heroUid, value, world, serverId) {
  const uid = Number(heroUid), raw = Number(value);
  if (!c || !COMMANDS.has(action) || !Number.isSafeInteger(uid) ||
      !Number.isSafeInteger(raw) || uid <= 0 || value == null) return {error:'参数无效'};
  const h = (c.heroes || []).find(x => Number(x.id) === uid);
  if (!h || !eligible(h.heroId)) return {error:'该武将无法使用卡框'};
  const base = judgeId(h.heroId);
  const rotAction = action === 'ROTATE_CARD_BORDER_ADD' || action === 'ROTATE_CARD_BORDER_REMOVE';
  const fid = rotAction && raw === 0 ? DEFAULT : canonical(raw);
  const active = canonical(Number(h.cardBorder)||0);
  const result = {hero:h, rows:[], removed:[], refunded:[]};
  if (action === 'SEASON_HONOR_USE_CARD_BORDER') {
    if (raw !== YULONG) return {error:'蟠龙卡框通过后续赛季荣誉获取'};
    const grant=grantMallBorder(c,h.heroId);
    if(grant.error)return grant;
    result.rows.push(grant.row);
  } else if (action === 'SEASON_HONOR_ACTIVE_CARD_BORDER') {
    if (inArmy(c, uid)) return {error:'部队中的武将无法更换卡框'};
    if (fid !== 0 && !available(c, base, fid))
      return {error:'卡框尚未解锁'};
    h.cardBorder = fid;
  } else {
    if (fid !== DEFAULT && !available(c, base, fid))
      return {error:'卡框尚未解锁'};
    const r = owned(c, base, fid);
    if (inArmy(c, uid) && action === 'ROTATE_CARD_BORDER_REMOVE')
      return {error:'部队中的武将无法更换轮换卡框'};
    if (action === 'ROTATE_CARD_BORDER_ADD') {
      const row = r || newRow(c, base, fid, true);
      row.rotate = 1;
      row.rotate_add_time = Math.floor(Date.now()/1000);
      // 上阵武将的「使用」走轮换池；尚未佩戴卡框时立即生效，避免只入池不显示。
      if (inArmy(c, uid) && fid !== DEFAULT && active === 0) h.cardBorder = fid;
      result.rows.push(row);
    } else {
      if (!r) return {error:'卡框不在轮换中'};
      r.rotate = 0;
      result.rows.push(r);
      if ((fid === DEFAULT && active === 0) || fid === active) h.cardBorder = 0;
    }
  }
  world.saveCharsSoon();
  return result;
}
module.exports = {grantMallBorder, COMMANDS, MARKER, PANLONG, YULONG, DEFAULT, canonical, judgeId, eligible, change};
