'use strict';
const assert = require('assert');
const appearance = require('../lib/appearance-skin');
const portraits = require('../lib/portrait-assets');
const world = require('../lib/world');
const schema = require('../lib/schema99991');
assert.strictEqual(appearance.DYNAMIC_SKIN_DELIVERY_ENABLED, false);
assert.strictEqual(appearance.isDynamicSkinEnabled(110247), false);
assert.strictEqual(appearance.mallGoods().some(g => g.skinType === 'hero_dynamic'), false);
assert.strictEqual(world.isDynamicSkinBlockedId(110247), true);
assert.strictEqual(world.isDynamicSkinBlockedId(101090), false);
assert.strictEqual(world.isDynamicSkinBlockedId(111042), true);
const hero = {id:1001,heroId:100023,level:1,hp:100,skills:[],dynamicIcon:110247};
const c = {userid:123,serverId:1,heroes:[hero],facadeCards:[
  {id:1,userid:123,base_heroid:100023,facade_heroid:110247},
  {id:2,userid:123,base_heroid:100023,facade_heroid:101090}
]};
assert.deepStrictEqual(world.heroFacadeRows(c).map(r=>r.facade_heroid),[101090]);
const iconColumn = schema.tableColumns('Tb_hero').indexOf('dynamic_icon');
assert.strictEqual(schema.heroRow(c,hero)[iconColumn],0);
assert(!world.reportSurfaceStrings([hero],[],c).attackerSurface.includes('100023,110247,0'));
assert.strictEqual(hero.dynamicIcon,110247);
assert.strictEqual(c.facadeCards.length,2);
assert.throws(()=>appearance.apply(c,1,'hero_dynamic_110247'),/动态皮肤暂未开放/);
const ids=appearance.dynamicSkinItemIds(), index=portraits.getIndex();
assert(index && Object.keys(index).length > 1000);
assert(portraits.isDynamicSkinResource('card/card_icon/card_icon_11024701.astc',ids));
assert(portraits.isDynamicSkinResource('card/card_2d_videos/facade_videos/110150_1.mp4',ids));
assert(!portraits.isDynamicSkinResource('card/card_big/big_card_100023.jpg',ids));
assert(!Object.keys(index).some(n=>portraits.isDynamicSkinResource(n,ids)));
assert(portraits.getResourceInfo('card/card_big/big_card_110031.jpg'));
assert.strictEqual(portraits.getResourceInfo('card/card_videos/video_110247_1.mp4'), null);
assert(Object.keys(index).some(n=>n.startsWith('card/card_big/big_card_100')));
portraits.getPortrait('card/card_videos/video_110247_1.mp4').then(
  ()=>{throw Error('dynamic video unexpectedly served');},
  e=>assert.match(e.message,/Unknown portrait/)
).then(()=>console.log('PASS 动态皮肤暂停下发，普通立绘保留')).catch(e=>{console.error(e);process.exitCode=1;});
