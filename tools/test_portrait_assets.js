'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');
const { createZip } = require('../lib/zip');
const portraits = require('../lib/portrait-assets');
const { buildGameRouter } = require('../lib/routes-game');

async function main() {
  const reenc = require('../data/portrait_reenc_astc/index.json');
  const index = portraits.getIndex();
  assert(index && Object.keys(index).length > 1000);
  for (const [name, info] of Object.entries(index)) {
    assert(Number.isInteger(info.version) && info.version > 0);
    assert(Number.isInteger(info.size) && info.size > 0);
    assert(/\.(?:jpg|astc|mp4|png)$/.test(name), name);
    if (info.file) {
      assert.equal(info.file, name);
      const bytes = fs.readFileSync(path.join(__dirname, '..', 'data', info.layer === 'reenc' ? 'portrait_reenc_astc' : info.layer === 'detail' ? 'portrait_detail_refresh' : info.layer === 'report' ? 'portrait_report_png' : info.layer === 'official' ? 'portrait_official_refresh' : info.layer === 'native' ? 'portrait_native_refresh' : 'portrait_updates', info.layer === 'display' ? 'display' : 'files', name));
      assert(portraits.valid(name, info, bytes), name);
    } else {
      assert(info.archive.includes('@' + path.basename(name) + '@'), name);
    }
  }
  for (const id of [100424, 100005, 100337, 100022]) {
    const picture = index['card/card_picture/pic_card_' + id + '.astc'];
    assert(picture && ['native', 'official', 'detail'].includes(picture.layer) && picture.version > 12000000);
  }
  assert.equal(index['card/card_big/big_card_100424.jpg'].layer, 'detail');
  for (const id of [100005, 100337, 100619, 100687, 100033]) {
    for (const name of [
      `card/card_big/big_card_${id}.jpg`, `card/card_images/card_${id}.astc`,
      `card/card_summon/card_${id}.astc`, `card/card_picture/pic_card_${id}.astc`,
      `card/card_report/card_${id}.astc`, `card/card_long_icon/card_${id}.astc`,
      `card/card_icon/card_icon_${id}01.astc`, `card/card_icon/card_icon_${id}02.astc`
    ]) {
      assert.equal(index[name]?.layer, reenc[name] ? 'reenc' : ([100022, 100005, 100337].includes(id) ? 'native' : 'official'), name);
      const bytes = await portraits.getPortrait(name);
      assert(portraits.valid(name, index[name], bytes), name);
      assert.equal(require('crypto').createHash('sha256').update(bytes).digest('hex'), index[name].sha256);
    }
  }
  // Other five-star cards receive native detail resources when the client manifest provides them.
  assert(Object.keys(index).filter(n => n.startsWith('card/card_picture/')).length > 50);

  for (const id of [100003, 100010, 100023, 100027, 100126]) {
    assert(index['card/card_big/big_card_' + id + '.jpg']);
    assert(index['card/card_images/card_' + id + '.astc']);
  }
  for (const name of [
    'card/card_big/big_card_100811.jpg',
    'card/card_images/card_100811.astc',
    'card/card_summon/card_100811.astc',
    'card/card_icon/card_icon_10080501.astc',
    'card/card_long_icon/card_100805.astc'
  ]) {
    assert(index[name] && index[name].file, name);
    assert(portraits.valid(name, index[name], await portraits.getPortrait(name)), name);
  }
  for (const id of [100005, 100337, 100022, 100068]) {
    for (const name of ['card/card_big/big_card_' + id + '.jpg', 'card/card_images/card_' + id + '.astc',
      'card/card_long_icon/card_' + id + '.astc', 'card/card_icon/card_icon_' + id + '01.astc']) {
      assert(index[name] && index[name].file && index[name].version > 2000000, name);
      assert(portraits.valid(name, index[name], await portraits.getPortrait(name)), name);
    }
  }
  // Native .jpg archives can contain PNG data, with the same resource encryption.
  const key = Buffer.from('8e509fe8596791fb', 'hex');
  const encryptedHeader = hex => Buffer.from(Buffer.from(hex, 'hex').map((v, i) => v ^ key[i]));
  const png = encryptedHeader('89504e470d0a1a0a');
  const jpeg = encryptedHeader('ffd8ffe000104a46');
  const jpgName = 'card/card_big/big_card_100688.jpg';
  assert(portraits.valid(jpgName, { size: 8 }, png));
  assert(portraits.valid(jpgName, { size: 8 }, jpeg));
  assert(!portraits.valid('card/card_images/card_100688.astc', { size: 8 }, png));
  assert(!portraits.valid(jpgName, { size: 9 }, png));
  const member = 'card/card_big/big_card_100003.jpg';
  const payload = Buffer.from('test portrait');
  assert(portraits.extractMember(createZip([{ name: member, data: payload }]), member).equals(payload));
  assert.throws(() => portraits.extractMember(Buffer.alloc(20), member));

  const router = buildGameRouter({ publicHost: 'localhost', httpPort: 11752 });
  async function textResponse(url) {
    let body;
    const match = router.match('GET', url);
    assert(match);
    await match.route.handler({
      url: new URL(url, 'http://localhost'),
      req: { headers: { host: 'localhost' } },
      text: value => { body = value; },
      note: () => {},
      res: {}
    });
    return body;
  }
  const patch = await textResponse('/pl/patch_list8');
  const routesSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'routes-game.js'), 'utf8');
  const hotfixVersion = routesSource.match(/const HOTFIX_VERSION = '([^']+)'/)[1];
  assert(patch.includes(hotfixVersion));
  assert(patch.includes('def getRetailUrlFormat'));
  const zipMatch = router.match('GET', '/' + hotfixVersion + '.zip');
  let hotfixZip;
  await zipMatch.route.handler({ params: { version: hotfixVersion }, req: { headers: {}, socket: {} },
    note: () => {}, res: { writeHead: () => {}, end: b => { hotfixZip = b; } } });
  assert.equal(hotfixZip.length, 900000);
  assert.equal(hotfixZip.readUInt32LE(0), 0x04034b50);

  const manifest = await textResponse('/portrait-assets/retail1.8.1.2511415866.stzb5.all.txt');
  assert.equal(manifest.split('\n').length, Object.keys(index).length);
  assert(manifest.includes('res/card/card_big/big_card_100003.jpg'));
  assert(manifest.includes('res/card/card_icon/card_icon_10012601.astc'));
  assert(manifest.includes('res/card/card_long_icon/card_100126.astc'));
  const mainManifest = await textResponse('/portrait-assets/main.retail1.8.1.1603670.stzb5.all.txt');
  assert.equal(mainManifest.replace(/^1,/gm, '0,'), manifest);
  for (const name of ['card/card_big/big_card_100811.jpg', 'card/card_images/card_100811.astc',
    'card/card_summon/card_100811.astc', 'card/card_icon/card_icon_10080501.astc',
    'card/card_long_icon/card_100805.astc']) {
    const match = router.match('GET', '/portrait-assets/resources/res/' + name);
    let response, status;
    await match.route.handler({
      url: new URL('/portrait-assets/resources/res/' + name, 'http://localhost'),
      note: () => {}, req: { method: 'GET', headers: {} },
      res: { writeHead: code => { status = code; return { end: () => {} }; }, end: data => { response = data; } }
    });
    assert.equal(status, 200);
    assert(portraits.valid(name, index[name], response));
  }
  console.log('Portrait index, archive and manifest checks passed');
}

main().catch(error => { console.error(error); process.exitCode = 1; });
