'use strict';
const cfg = require('../data/hero_cfg.json');
const custom = require('./custom-heroes');
const KEYS = ['atk','def','int','spd','siege'];
// 固定属性，单位为属性点；100126（祢衡）只保留速度、攻城固定，其余按正常属性计算。
const FIXED_COMBAT_STATS = { 100126: { spd: 9999, siege: 9999 } };
function fixedValue(heroId, key) {
  const v = FIXED_COMBAT_STATS[Number(heroId)];
  if (v == null) return undefined;
  if (typeof v === 'number') return KEYS.includes(key) ? v : undefined;
  return v[key];
}
function fixedStat(h, key) {
  return KEYS.includes(key) ? fixedValue(h?.heroId, key) : undefined;
}
function row(h) {
  const data = custom.isCustom(h.heroId) ? custom.heroConfig() : cfg[String(h.heroId)];
  return data && data.raw || [];
}
function level(h) { return Math.max(1, Math.min(50, Math.trunc(Number(h.level) || 1))); }
function points(h) {
  return [0,1,2,3].map(i => Math.max(0, Math.trunc(Number(h.attrs && h.attrs[i]) || 0)));
}
function pointTotal(h) {
  const female = Number(row(h)[22]) === 1;
  return Math.floor(level(h)/10) * (female ? 15 : 10) + Math.max(0,Math.trunc(Number(h.advanceNum)||0))*10;
}
function normalize(h) {
  const allocation=points(h),total=pointTotal(h);
  if(allocation.reduce((a,b)=>a+b,0)<=total)return false;
  // 旧规则发放过多属性点：保留原方案供追溯，重置加点以便按新额度重新分配。
  if (!h.attrsBeforeMilestonesV1) h.attrsBeforeMilestonesV1={attrs:allocation,level:h.level,advanceNum:h.advanceNum||0};
  h.attrs=[0,0,0,0];return true;
}
function base(h,i){return Number(row(h)[8+i])||0;}
function grow(h,i){return Number(row(h)[13+i])||0;}
function borderBonus(h,i) {
  if (i < 0 || i >= KEYS.length) return 0;
  return Number(cfg[String(Number(h.cardBorder) || 0)]?.raw?.[8+i]) || 0;
}
function add(h,i){
  const fixed = fixedValue(h.heroId, KEYS[i]);
  // 客户端使用基础值加 Tb_hero 的加成，属性以百分之一为单位。
  if (fixed != null && i >= 0 && i < 5) return Math.round(fixed * 100) - base(h,i);
  const allocation=points(h);
  // 原服 Tb_hero 实测：35 级、成长 198 的攻击将 attack_add=6732=198×34。
  // 成长只按「已升级次数」计，1 级不加成长；之前用 level 会多算一整级。
  return Math.round(grow(h,i)*Math.max(0,level(h)-1))+(i<4?(allocation[i]||0)*100:0);
}
function stats(h) {
  return Object.fromEntries(KEYS.map((key,i)=>[key,(base(h,i)+add(h,i)+borderBonus(h,i))/100]));
}
module.exports={KEYS,row,level,points,pointTotal,normalize,base,grow,add,stats,fixedStat,borderBonus};
