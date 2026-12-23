'use strict';

function city(c, wid) {
  return Number(wid) === Number(c.cityWid) ||
    (c.subcities || []).some(s => Number(s.wid) === Number(wid) && !Number(s.endTime));
}

function setting(army) {
  return [[1, army.buildAfterConquer], [2, army.stayAfterBattle], [3, army.backAfterBattle],
    [4, army.recruitAfterReturn], [5, army.marchAccel], [11, army.autoRecruitFull]]
    .filter(([, enabled]) => enabled === true).map(([id]) => id + ',1;').join('');
}

// 1 出征并筑城、5 行军加速 是独立开关；2 停留、3 撤退立即返回、4 返回后征兵三选一互斥。
// 11 是征兵面板的持续满编开关。
function set(army, type, enabled) {
  const key = {1:'buildAfterConquer', 2:'stayAfterBattle', 3:'backAfterBattle',
    4:'recruitAfterReturn', 5:'marchAccel', 11:'autoRecruitFull'}[type];
  if (!key || ![0,1].includes(Number(enabled))) return false;
  if (Number(enabled) && [2,3,4].includes(Number(type))) {
    army.stayAfterBattle = false;
    army.backAfterBattle = false;
    army.recruitAfterReturn = false;
  }
  army[key] = Number(enabled) === 1;
  return true;
}

// 只为已到城的部队启动普通征兵，资源和耗时由现有征兵模块结算。
function recruitOnArrival(c, army, hpMax, unit, canUseCityReserve) {
  const ids = new Set(['base','middle','front'].map(k=>Number(army[k])).filter(Boolean));
  const heroes = (c.heroes || []).filter(h=>ids.has(Number(h.id)));
  const list = heroes.map(h=>[h.id, Math.max(0, hpMax(h,c) - (Number(h.hp)||0))]);
  const r = require('./recruitment').recruit(c, list, {type:0}, {hpMax, unit, canUseCityReserve});
  return {total:r.total, reasons:r.reasons, changed:r.changed};
}

module.exports = {city, setting, set, recruitOnArrival};