'use strict';
const assert = require('assert');
const crypto = require('crypto');
const fs = require('fs');
const portraits = require('../lib/portrait-assets');
const { buildGameRouter } = require('../lib/routes-game');

async function main() {
  const detail = require('../data/portrait_detail_refresh/index.json');
  const reenc = require('../data/portrait_reenc_astc/index.json');
  const index = portraits.getIndex();
  const key = Buffer.from('8e509fe8596791fb', 'hex');
  const router = buildGameRouter({ publicHost: 'localhost', httpPort: 11752 });
  for (const [name, info] of Object.entries(detail)) {
    if (!index[name]) continue; // hidden while dynamic skin delivery is paused
    if (index[name].layer === 'reenc') {
      // 12x12 astc 已转码为 8x8 astc（reenc 层覆盖 detail）
      assert(reenc[name], name);
      const bytes = await portraits.getPortrait(name);
      assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), reenc[name].sha256, name);
      continue;
    }
    assert.equal(index[name].layer, 'detail', name);
    const bytes = await portraits.getPortrait(name);
    assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), info.sha256, name);
    if (name.endsWith('.png')) {
      const header = Buffer.from(bytes.subarray(0, 8).map((v, i) => v ^ key[i]));
      assert.equal(header.toString('hex'), '89504e470d0a1a0a', name);
    }
    const url = '/portrait-assets/res/' + name;
    const match = router.match('GET', url);
    assert(match, name);
    let status, body;
    await match.route.handler({ url: new URL(url, 'http://localhost'), req: { method: 'GET', headers: {} },
      note: () => {}, res: { writeHead(n) { status = n; return this; }, end(b) { body = b; } } });
    assert.equal(status, 200, name);
    assert(body.equals(bytes), name);
  }
  for (const id of [100814, 100032, 100424, 100005, 100337, 100619, 100687, 100033]) {
    for (const name of [`card/card_big/big_card_${id}.jpg`, `card/card_images/card_${id}.png`,
      `card/card_picture/pic_card_${id}.png`, `card/card_summon/card_${id}.png`])
      assert(index[name], name);
  }
  // Match the native client's word-wise cipher, including its byte-wise tail.
  const jpeg = await portraits.getPortrait('card/card_big/big_card_100814.jpg');
  const aligned = Math.floor(jpeg.length / 8) * 8;
  const decoded = Buffer.from(jpeg.map((v, i) => v ^ (i < aligned ? key[i & 7] : 0xe1)));
  assert.equal(decoded.subarray(0, 3).toString('hex'), 'ffd8ff');
  assert.equal(decoded.subarray(-2).toString('hex'), 'ffd9');
  const version = fs.readFileSync(require.resolve('../lib/routes-game'), 'utf8').match(/const HOTFIX_VERSION = '([^']+)'/)[1];
  const match = router.match('GET', '/' + version + '.zip');
  let zip;
  await match.route.handler({ params: { version }, req: { headers: {}, socket: {} },
    note: () => {}, res: { writeHead() {}, end(b) { zip = b; } } });
  assert.equal(zip.length, 900000);
  console.log('Portrait detail resources, routes and hotfix passed');
}
main().catch(e => { console.error(e); process.exit(1); });
