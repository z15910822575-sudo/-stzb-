'use strict';

// 部分伤害增减配置的 9000 表示 90%，普通配置的 25 表示 25%。
// 仅处理已核对的固定值，属性点数和伤害率使用各自的单位。
const FIXED_HUNDREDTHS = new Set([332, 335, 351, 352, 522, 524, 532, 534]);
function fixedHundredths(eid, constant, intel) {
  return FIXED_HUNDREDTHS.has(Number(eid)) && Number(constant) === 9000 && Number(intel || 0) === 0;
}

// 旧战报保存了未换算的状态值。仅修正输出，保留原始战报数据。
function reportValue(event, rules) {
  const v = Number(event.value) || 0;
  if (v >= 45 && v <= 90 && (rules[String(event.skillId)]?.details || []).some(
    d => Number(d.effect_id) === Number(event.eid) && fixedHundredths(d.effect_id, d.constant_param, d.intel_param)
  )) return v / 100;
  return v;
}
module.exports = { fixedHundredths, reportValue };
