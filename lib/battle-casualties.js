'use strict';

const FIELDS=['dead','deadDirect','deadRounding','deadDecay','deadCollapse','lostWounded'];
// 每场战斗单独累计，跨波次传递伤兵时不重复累计已结算的阵亡。
function resetCasualties(h) {
  for(const key of FIELDS)h[key]=0;
}
function accumulateCasualties(h,delta) {
  for(const key of FIELDS)h[key]=(Number(h[key])||0)+(Number(delta[key])||0);
}
function splitDamage(dmg) {
  const n=Math.max(0,Math.floor(Number(dmg)||0));
  return {dead:Math.floor(n*.05),wounded:Math.floor(n*.95)};
}
function recordDamage(h, damage) {
  const amount=Math.min(Math.max(0,Math.floor(Number(h.troops)||0)),Math.max(0,Math.floor(Number(damage)||0)));
  const {dead,wounded}=splitDamage(amount);
  // 两项分别取整留下的差额也无法治疗，单独记录。
  const roundingLoss=amount-dead-wounded;
  h.troops-=amount; h.wounded+=wounded;
  h.deadDirect+=dead; h.deadRounding+=roundingLoss; h.dead+=dead+roundingLoss;
  return {amount,dead,wounded,roundingLoss};
}
function decayWounded(w) {return Math.floor(Math.max(0,Number(w)||0)*.87);}
function settleDeathWounded(w) {return Math.floor(Math.max(0,Number(w)||0)*.6);}
function settleWounded(h, reason) {
  const before=Math.max(0,Number(h.wounded)||0);
  const after=reason==='collapse'?settleDeathWounded(before):decayWounded(before);
  const lost=before-after;
  h.wounded=after; h.dead+=lost; h.lostWounded+=lost;
  if(reason==='collapse')h.deadCollapse+=lost; else h.deadDecay+=lost;
  return lost;
}
module.exports={FIELDS,resetCasualties,accumulateCasualties,splitDamage,recordDamage,decayWounded,settleDeathWounded,settleWounded};
