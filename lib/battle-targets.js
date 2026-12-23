'use strict';

// 普通目标范围由配置编号区分，数量另由 attack_max 决定。
function targetScope(attackType, skillId) {
  const type=Number(attackType)||0;
  if(type===0)return 'self';
  if(type===99)return 'last';
  // 率尔方雅随机选取自身以外的敌我武将。
  if(type===113&&Number(skillId)===200273)return 'bothExceptSelf';
  const low=type%100;
  if(low===11||low===13)return 'alliesExceptSelf';
  if(low===21||low===23||low===24)return 'own';
  if(low===41||low===43)return 'enemy';
  // 触发类等特殊目标继续走原有的阵营判定。
  return low<30?'own':'enemy';
}
function inScope(source,target,scope) {
  if(scope==='self')return source===target;
  if(scope==='alliesExceptSelf')return source.side===target.side&&source!==target;
  if(scope==='own')return source.side===target.side;
  if(scope==='enemy')return source.side!==target.side;
  if(scope==='bothExceptSelf')return source!==target;
  return false;
}
module.exports={targetScope,inScope};
