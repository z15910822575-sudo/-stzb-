'use strict';
// Exercise the catalog using in-memory characters only.
const assert = require('assert');
const ap = require('../lib/appearance-skin');
const world = require('../lib/world');
const bundle = require('../lib/cosmetic-bundle');
const avatar = require('../lib/avatar');
const portraits = require('../lib/portrait-assets');
const shop = require('../data/icon_shop_cfg.json').items;
const ENABLED = [
  '110031', '110115', '110129', '110142', '110159', '110166', '110187',
  '110194', '110197', '110208', '110213', '110218', '110223', '110226',
  '110236', '110237', '110247', '110252', '110259', '110262', '110278',
  '110279', '110289', '110293', '110298', '110299'
];
world.saveChars = () => {};
const skins = ap.skins('hero_dynamic');
assert.equal(skins.length, 58);
const enabledSkins = skins.filter(s => ENABLED.includes(String(s.itemId)));
assert.equal(enabledSkins.length, ENABLED.length);
assert.equal(new Set(ap.mallGoods().map(g => g.goodId)).size, ap.mallGoods().length);
for (const id of ENABLED) {
  const skin = ap.getSkinByItem(id, 'hero_dynamic');
  assert(skin, 'missing catalog entry ' + id);
  assert(ap.isDynamicSkinEnabled(id), 'disabled ' + id);
  assert(!world.isDynamicSkinBlockedId(id), 'blocked ' + id);
  assert(ap.mallGoods().some(g => g.skinId === skin.id), 'not in mall ' + id);
  const hero = {id:1001, heroId:Number(skin.baseHeroId), level:1, hp:100, skills:[]};
  const c = {userid:123, serverId:1, heroes:[hero], facadeCards:[]};
  const result = ap.apply(c, 1, skin.id);
  assert.equal(hero.dynamicIcon, Number(id), 'equip ' + id);
  assert(c.facadeCards.some(r => r.facade_heroid === Number(id)), 'ownership ' + id);
  if (Number(skin.staticId)) assert(c.facadeCards.some(r => r.facade_heroid === Number(skin.staticId)), 'paired portrait ' + id);
  assert(result.frames.some(f => f[0] === 90005), 'sync ' + id);
  const b = bundle.bundle(id);
  assert(b && b.frame === shop[id].head_frame_id, 'frame ' + id);
  assert(avatar.setAvatar(c, b.icon), 'avatar ' + id);
  assert(bundle.validBackground(c, b.background), 'background ' + id);
  assert(portraits.getIndex(), 'resource index');
}
for (const skin of skins) {
  if (ENABLED.includes(String(skin.itemId))) continue;
  const id = String(skin.itemId);
  assert(!ap.isDynamicSkinEnabled(id), 'should stay disabled ' + id);
  assert(world.isDynamicSkinBlockedId(id), 'should stay blocked ' + id);
  assert(!ap.mallGoods().some(g => g.skinId === skin.id), 'should stay out of mall ' + id);
  const c = {userid:123, serverId:1, heroes:[{id:1001, heroId:Number(skin.baseHeroId), level:1, hp:100, skills:[]}], facadeCards:[]};
  assert.throws(() => ap.apply(c, 1, skin.id), /暂未开放/, 'apply should reject ' + id);
}
assert(!ap.isDynamicSkinEnabled(999999));
console.log('enabled dynamic skins passed:', ENABLED.length, 'blocked:', skins.length - ENABLED.length);