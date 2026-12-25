'use strict';

/**
 * 510 USER_GET_USER_SEASON_COURSE.
 *
 * The client response is a 91-field record. Persisted season statistics are
 * not complete yet, so use the captured record only as a type/key skeleton
 * (via origin-sanitize) and fill every visible value for the current player.
 */

const sanitize = require('./origin-sanitize');

function blankLike(value) {
  if (Array.isArray(value)) return [];
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.keys(value).map((key) => [key, blankLike(value[key])]));
  }
  if (typeof value === 'string') return '';
  if (typeof value === 'boolean') return false;
  if (typeof value === 'number') return 0;
  return null;
}

// 官方口径：周一 00:00（北京时间 UTC+8），例如 2026-12-21 00:00 CST = 1797782400。
function mondayZeroTime(nowMs = Date.now()) {
  const tz = 8 * 3600 * 1000;
  const date = new Date(nowMs + tz);
  date.setUTCHours(0, 0, 0, 0);
  const daysSinceMonday = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - daysSinceMonday);
  return Math.floor((date.getTime() - tz) / 1000);
}

function build({ request, userid, char, landCount }) {
  const sample = sanitize.rawSample(510);
  const row = sample && typeof sample === 'object' && !Array.isArray(sample)
    ? blankLike(sample)
    : {};
  const args = Array.isArray(request) ? request : [];
  const uid = Number(userid) || 0;
  const name = String((char && char.name) || '');

  row.id = uid;
  row.userid = uid;
  row.user_name = uid ? `${name}#${uid}` : name;
  row.cfg_db_id = Number(args[1]) || 2002;
  row.open_time = Number(args[0]) || 0;
  row.season = Number(char && char.season) || 1;
  row.season_over = 0;
  row.renown_level = 1;
  row.city_count = char && Number(char.cityWid) ? 1 + (Array.isArray(char.subcities) ? char.subcities.length : 0) : 0;
  row.land_count = Math.max(0, Number(landCount) || 0);
  row.current_week_monday_zero_time = mondayZeroTime();
  return row;
}

module.exports = { build, blankLike, mondayZeroTime };
