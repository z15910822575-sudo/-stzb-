'use strict';

// The card record includes cards acquired in the past, even after consumption.
function validId(value) {
  const id = Number(value);
  return Number.isSafeInteger(id) && id >= 100000 && id < 10000000 ? id : 0;
}
function remember(char, value) {
  const id = validId(value);
  if (!char || !id) return false;
  if (!char.heroCardRecords || typeof char.heroCardRecords !== 'object' || Array.isArray(char.heroCardRecords))
    char.heroCardRecords = {};
  if (char.heroCardRecords[id]) return false;
  char.heroCardRecords[id] = 1;
  return true;
}
function seed(char) {
  let changed = false;
  for (const h of char?.heroes || []) if (remember(char, h?.heroId)) changed = true;
  return changed;
}
function text(char) {
  const ids = new Set();
  for (const [id, value] of Object.entries(char?.heroCardRecords || {}))
    if (value && validId(id)) ids.add(validId(id));
  for (const h of char?.heroes || []) if (validId(h?.heroId)) ids.add(validId(h.heroId));
  return [...ids].sort((a, b) => a - b).map(id => id + ',1;').join('');
}
module.exports = { remember, seed, text };
