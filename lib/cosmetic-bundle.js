'use strict';

// The client binds a dynamic portrait to its avatar and profile background.
const fs = require('fs');
const path = require('path');
let shop, heroes;
function configs() {
  if (!shop) {
    shop = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/icon_shop_cfg.json'), 'utf8')).items;
    heroes = JSON.parse(fs.readFileSync(path.join(__dirname, '../data/hero_cfg.json'), 'utf8'));
  }
}
function bundle(id) {
  id = Number(id) || 0;
  if (!require('./appearance-skin').isDynamicSkinEnabled(id)) return null;
  configs();
  const item = shop[String(id)];
  const icon = Number(heroes[String(id)]?.raw?.[36]) || 0;
  const frame = Number(item?.head_frame_id) || 0;
  return item && icon && frame ? { id, icon, frame, background: id * 100 + 1 } : null;
}
function owned(c, id, now = Math.floor(Date.now() / 1000)) {
  return (c?.facadeCards || []).some(r => Number(r.facade_heroid) === Number(id) &&
    (!Number(r.end_time) || Number(r.end_time) > now));
}
function ownedBundles(c) {
  const now = Math.floor(Date.now() / 1000);
  return (c?.facadeCards || []).filter(r => !Number(r.end_time) || Number(r.end_time) > now)
    .map(r => bundle(r.facade_heroid)).filter(Boolean);
}
function background(c) {
  // Keep the player's existing selection. Unlocking a portrait does not
  // change the currently selected profile background.
  return Number(c?.playerBgId) || 0;
}
function boundFrame(c, icon) {
  const b = ownedBundles(c).find(x => x.icon === Number(icon));
  return b ? String(b.frame) + ',0' : null;
}
function validBackground(c, id) {
  return id === 0 || ownedBundles(c).some(b => b.background === id);
}
module.exports = { bundle, owned, ownedBundles, background, boundFrame, validBackground };
