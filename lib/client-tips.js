'use strict';

// The client stores red-dot records in several JSON columns. Keep the column
// supplied by SET_CLIENT_RED_DOT_DATA so a reconnect restores the same layout.
function set(c, group, index, value, column = 0) {
  const key = String(index);
  if (!['season', 'permanent'].includes(group) || !/^\d+$/.test(key)) return false;
  const max = group === 'season' ? 4 : 12;
  const col = Number(column);
  if (!Number.isInteger(col) || col < 0 || col >= max) return false;
  c.clientTips ||= {};
  c.clientTipsColumns ||= {};
  c.clientTips[group] ||= {};
  c.clientTipsColumns[group] ||= {};
  c.clientTips[group][key] = String(value);
  c.clientTipsColumns[group][key] = col;
  return true;
}

function columns(c, completedWorldProgress = []) {
  const result = { season: Array.from({length: 4}, () => ({})),
    permanent: Array.from({length: 12}, () => ({})) };
  for (const group of ['season', 'permanent']) {
    for (const [key, value] of Object.entries(c.clientTips?.[group] || {})) {
      const col = Number(c.clientTipsColumns?.[group]?.[key] ?? 0);
      const target = result[group][col] || result[group][0];
      target[key] = value;
    }
  }
  // TipsRecordDefineOld.GDZF_SHOW_WORLD_COMPLETE_RECORD is permanent index 5541.
  // Forced-completed progress must be marked seen or the enter flow repeatedly
  // opens the completion window and requests 871 on every frame.
  if (completedWorldProgress.length) {
    const key = '5541';
    const column = result.permanent.find(values => Object.hasOwn(values, key)) || result.permanent[0];
    const seen = new Set(String(column[key] || '').split(',').filter(Boolean));
    for (const id of completedWorldProgress) {
      const base = Number(id) % 1000;
      if (Number.isInteger(base) && base > 0) seen.add(String(base));
    }
    column[key] = [...seen].join(',');
  }
  return result;
}

module.exports = { set, columns };
