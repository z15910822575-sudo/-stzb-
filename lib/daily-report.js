'use strict';

/**
 * 5070 DAILY_REPORT_GET_DETAIL.
 *
 * The captured response mixes displayed strings with semantic category/report
 * IDs. The generic numeric UID scrubber remaps values such as 1003, after which
 * the client cannot resolve Tb_cfg_daily_report and raises AttributeError.
 * Preserve numeric protocol IDs and sanitize only displayed strings.
 */

const sanitize = require('./origin-sanitize');

function scrubStrings(value, depth = 0) {
  if (depth > 12 || value == null) return value;
  if (Array.isArray(value)) return value.map((item) => scrubStrings(item, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const [key, item] of Object.entries(value)) {
      out[sanitize.scrubText(key, { name: '' })] = scrubStrings(item, depth + 1);
    }
    return out;
  }
  if (typeof value === 'string') return sanitize.scrubText(value, { name: '' });
  return value;
}

function detail(dayTimestamp) {
  const raw = sanitize.rawSample(5070);
  if (!Array.isArray(raw)) return [];

  const payload = scrubStrings(raw);
  const timestamp = Number(dayTimestamp) || Math.floor(Date.now() / 1000);
  while (payload.length < 5) payload.push('');
  payload[4] = timestamp;
  return payload;
}

module.exports = { detail, scrubStrings };
