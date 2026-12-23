'use strict';
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const portraits = require('../lib/portrait-assets');
const required = require('../data/cosmetic-resource-index.json');

(async () => {
  const index = portraits.getIndex();
  assert(index, 'resource index unavailable');
  assert(required['card/card_icon/card_icon_11024701.astc']);
  assert(required['card/head_frame/frame_103029.astc']);
  let cachedCount = 0;
  for (const [name, info] of Object.entries(required)) {
    assert.deepStrictEqual(index[name], info);
    const cached = path.join(__dirname, '..', 'data', 'portrait_assets', name);
    if (!fs.existsSync(cached) && !info.file) {
      assert(info.archive && Number(info.size) > 0, 'missing on-demand resource metadata ' + name);
      continue;
    }
    cachedCount++;
    const bytes = await portraits.getPortrait(name);
    assert(portraits.valid(name, info, bytes), 'invalid resource ' + name);
  }
  assert(cachedCount > 0);
  console.log('cosmetic resources passed:', Object.keys(required).length, 'cached:', cachedCount);
})().catch(error => { console.error(error); process.exitCode = 1; });
