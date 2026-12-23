'use strict';

// 战前战法按类型分阶段，同阶段按当前速度处理。
const PREPARATION_TYPES = ['passive', 'formation', 'troop', 'command'];

// 率土士气调整战法概率，伤害不直接乘士气系数。
function moraleDamageFactor() { return 1; }

module.exports = { PREPARATION_TYPES, moraleDamageFactor };
