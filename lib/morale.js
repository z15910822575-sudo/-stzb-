'use strict';

// 初始士气 110，概率中性士气 100。概率曲线按公开示例拟合，尚未核实完整公式。
const RULES = Object.freeze({
  initial:110, neutral:100, supplied:130, max:150, distanceLoss:1,
  nightStart:0, nightEnd:6, nightLoss:10,
  winGain:5, drawLoss:10, loss:10, bonusLimit:20, diminishingAt:10
});
const clamp = n => Math.max(0, Math.min(RULES.max, Math.round(n)));
function probabilityFactor(morale) {
  const n=Number(morale);
  const value=Number.isFinite(n) ? Math.max(0, Math.min(RULES.max,n)) : RULES.initial;
  return 3*value/(value+2*RULES.neutral);
}
// 战报与战法判定均以士气 100 为中性概率基准。
function reportModifier(morale) {
  const percent=Math.round((probabilityFactor(morale)-1)*1000)/10;
  return Object.is(percent,-0) ? 0 : percent;
}
function probability(base, morale) {
  return Math.max(0,Math.min(1,Number(base)*probabilityFactor(morale)));
}
function at(supply, bonus=0, time=Math.floor(Date.now()/1000), context={}) {
  const outside=Math.min(...(supply.details||[]).map(d=>Math.max(0,d.dist-d.range)),Infinity);
  const base=supply.inSupply ? RULES.supplied : RULES.initial-(Number.isFinite(outside)?outside:0)*RULES.distanceLoss;
  const hour=new Date((Number(time)+28800)*1000).getUTCHours();
  const night=hour>=RULES.nightStart&&hour<RULES.nightEnd;
  const nightLoss=night&&!supply.inSupply ? RULES.nightLoss : 0;
  return clamp(base+(Number(bonus)||0)-nightLoss-(Number(context.disasterLoss)||0));
}
function afterBattle(bonus, outcome, ownPower, enemyPower) {
  const old=Math.max(-RULES.bonusLimit,Math.min(RULES.bonusLimit,Number(bonus)||0));
  let delta=outcome==='draw' ? -RULES.drawLoss : outcome==='lose' ? -RULES.loss :
    outcome==='win' && Number(enemyPower)>=Math.max(1,Number(ownPower))*0.8 ? RULES.winGain : 0;
  if(Math.abs(old)>=RULES.diminishingAt && Math.sign(old)===Math.sign(delta)) delta=Math.sign(delta)*Math.ceil(Math.abs(delta)/2);
  return Math.max(-RULES.bonusLimit,Math.min(RULES.bonusLimit,old+delta));
}
module.exports={RULES,probabilityFactor,reportModifier,probability,at,afterBattle};
