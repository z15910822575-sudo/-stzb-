'use strict';
const { encodeDown, hexDump } = require('./protocol');

// Only reuse immutable, identical payloads. Per-connection session tracking
// and socket writes still run for each recipient.
function prepare(cmd, payload) {
  if (cmd !== 90005 && cmd !== 5028) throw new Error('Unsupported shared command');
  const plain = JSON.stringify(payload);
  const frame = encodeDown(cmd, 0, Buffer.from(plain, 'utf8'));
  return { cmd, payload, frame, preview: plain.length > 4000 ? plain.slice(0, 4000) + '…' : plain,
    hex: hexDump(frame) };
}
function matches(shared, cmd, payload) {
  return !!shared && shared.cmd === cmd && shared.payload === payload &&
    (cmd === 90005 || cmd === 5028);
}
// Match the cases where vision.filterChange cannot alter a map update.
function canShareScene(scene) {
  return Array.isArray(scene) && !Object.keys(scene[6] || {}).length &&
    Object.values(scene[14] || {}).every(row => Array.isArray(row?.[0]) &&
      ![3, 5].includes(Number(row[0][0])) && !row?.[1]);
}
module.exports = { prepare, matches, canShareScene };
