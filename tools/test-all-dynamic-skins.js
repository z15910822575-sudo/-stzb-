'use strict';
// Exercise the catalog using in-memory characters only.
const assert = require('assert');
const ap = require('../lib/appearance-skin');
const world = require('../lib/world');
const bundle = require('../lib/cosmetic-bundle');
const avatar = require('../lib/avatar');
const portraits = require('../lib/portrait-assets');
const shop = require('../data/icon_shop_cfg.json').items;
const heroes = require('../data/hero_cfg.json');
world.saveChars = () => {};
const expected = Object.keys(shop).filter(id => shop[id].shop_type === 2 &&
  (shop[id].icon_hero_id || heroes[id]?.raw?.[37] === 1));
const skins = ap.skins('hero_dynamic');
assert.equal(skins.length, expected.length);
assert.equal(new Set(ap.mallGoods().map(g => g.goodId)).size, ap.mallGoods().length);
for (const id of expected) {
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
assert(!ap.isDynamicSkinEnabled(999999));
console.log('all dynamic skins passed:', expected.length);
