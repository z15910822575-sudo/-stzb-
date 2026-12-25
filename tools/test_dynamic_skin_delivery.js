'use strict';
const assert = require('assert');
const appearance = require('../lib/appearance-skin');
const portraits = require('../lib/portrait-assets');
const world = require('../lib/world');
const schema = require('../lib/schema99991');

const ENABLED = [
  '110031', '110115', '110129', '110142', '110159', '110166', '110187',
  '110194', '110197', '110208', '110213', '110218', '110223', '110226',
  '110236', '110237', '110247', '110252', '110259', '110262', '110278',
  '110279', '110289', '110293', '110298', '110299'
];
const BLOCKED = ['101380', '111042'];
assert.strictEqual(appearance.DYNAMIC_SKIN_DELIVERY_ENABLED, true);
for (const id of ENABLED) {
  assert.strictEqual(appearance.isDynamicSkinEnabled(id), true, 'enabled ' + id);
  assert.strictEqual(world.isDynamicSkinBlockedId(id), false, 'not blocked ' + id);
}
for (const id of BLOCKED) {
  assert.strictEqual(appearance.isDynamicSkinEnabled(id), false, 'disabled ' + id);
  assert.strictEqual(world.isDynamicSkinBlockedId(id), true, 'blocked ' + id);
}
const dynamicGoods = appearance.mallGoods().filter(g => g.skinType === 'hero_dynamic');
assert.strictEqual(dynamicGoods.length, ENABLED.length);
assert.deepStrictEqual(dynamicGoods.map(g => String(g.itemId)).sort(), [...ENABLED].sort());

const hero = {id:1001,heroId:100023,level:1,hp:100,skills:[],dynamicIcon:110247};
const c = {userid:123,serverId:1,heroes:[hero],facadeCards:[
  {id:1,userid:123,base_heroid:100023,facade_heroid:110247},
  {id:2,userid:123,base_heroid:100023,facade_heroid:101090},
  {id:3,userid:123,base_heroid:100023,facade_heroid:111042}
]};
assert.deepStrictEqual(world.heroFacadeRows(c).map(r=>r.facade_heroid),[110247,101090]);
const iconColumn = schema.tableColumns('Tb_hero').indexOf('dynamic_icon');
assert.strictEqual(schema.heroRow(c,hero)[iconColumn],110247);
assert(world.reportSurfaceStrings([hero],[],c).attackerSurface.includes('100023,110247,0'));
assert.strictEqual(hero.dynamicIcon,110247);
assert.strictEqual(c.facadeCards.length,3);

const blockedSkin = appearance.getSkin('hero_dynamic_101380');
assert(blockedSkin);
assert.throws(()=>appearance.apply(c,1,blockedSkin.id),/暂未开放/);

const ids=appearance.dynamicSkinItemIds(), index=portraits.getIndex();
assert(index && Object.keys(index).length > 1000);
assert(portraits.isDynamicSkinResource('card/card_icon/card_icon_11024701.astc',ids));
assert(portraits.isDynamicSkinResource('card/card_2d_videos/facade_videos/110150_1.mp4',ids));
assert(!portraits.isDynamicSkinResource('card/card_big/big_card_100023.jpg',ids));
for (const id of ENABLED) {
  assert(index[`card/card_videos_new/new_video_${id}_1.mp4`], 'video ' + id);
  assert(index[`cg/card_play/card_${id}_0.mp4`], 'play0 ' + id);
  assert(index[`cg/card_play/card_${id}_1.mp4`], 'play1 ' + id);
}
for (const id of BLOCKED) {
  assert(!Object.keys(index).some(n => portraits.isDynamicSkinResource(n, new Set([Number(id)]))), 'blocked resource ' + id);
}
assert(!Object.keys(index).some(n=>/facade_videos\//.test(n)));
assert(portraits.getResourceInfo('card/card_big/big_card_110031.jpg'));
assert.strictEqual(portraits.getResourceInfo('card/card_videos_new/new_video_101380_1.mp4'), null);
assert(Object.keys(index).some(n=>n.startsWith('card/card_big/big_card_100')));
portraits.getPortrait('card/card_videos_new/new_video_101380_1.mp4').then(
  ()=>{throw Error('blocked dynamic video unexpectedly served');},
  e=>assert.match(e.message,/Unknown portrait/)
).then(()=>console.log('PASS 26款动态皮肤开放，其余32款保持禁用')).catch(e=>{console.error(e);process.exitCode=1;});