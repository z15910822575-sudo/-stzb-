'use strict';

// 客户端按天下基础编号读取已领奖状态。
function rewardState(char) {
  const earned = char?.progress || {};
  const rows = require('./b-class').cfg().season?.progress || [];
  return rows.filter(row => Number(earned[row.id]?.gotAward) === 1)
    .map(row => Number(row.progress_id)).filter(id => id > 0)
    .map(id => id + ',1;').join('') || 0;
}
module.exports = { rewardState };
