'use strict';

const versions = require('../data/tianxia_cfg.json');

// The client selects the progress table using the server opening time.
// These ranges come from start_effective_time / end_effective_time.
function versionAt(openTime) {
  const t = Number(openTime) || Number(require('./servers').list()[0]?.openTime) || 0;
  const second = versions['2']['1'];
  return t >= second.effectiveStart ? versions['2'] : versions['1'];
}

function byProgressId(progressId, openTime) {
  const v = versionAt(openTime);
  const raw = Number(progressId) || 0;
  // 客户端用的是带版本前缀的 cfgId（如 4004），本地表按基础 id（4）索引
  return v[String(raw)] || v[String(raw % 1000)] || null;
}

module.exports = { versionAt, byProgressId };

