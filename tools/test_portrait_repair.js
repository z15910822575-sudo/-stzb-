'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const plan = require('../data/portrait_cipher_repair_plan.json');
const { getRepairedPortrait } = require('../lib/portrait-repair');
const { crc32 } = require('../lib/zip');
const { buildGameRouter } = require('../lib/routes-game');
const key = Buffer.from('8e509fe8596791fb', 'hex');
function decode(data) {
  const out = Buffer.alloc(data.length);
  const aligned = data.length - data.length % 8;
  for (let i = 0; i < data.length; i++) out[i] = data[i] ^ (i < aligned ? key[i & 7] : 0xe1);
  return out;
}
function validate(b, name) {
  if (b[0] === 0xff && b[1] === 0xd8) {
    assert.equal(b.readUInt16BE(b.length - 2), 0xffd9, name);
    return;
  }
  assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', name);
  let pos = 8, ended = false;
  while (pos + 12 <= b.length) {
    const size = b.readUInt32BE(pos), end = pos + 12 + size;
    assert(end <= b.length, name);
    const chunk = b.subarray(pos + 4, end - 4);
    assert.equal(crc32(chunk), b.readUInt32BE(end - 4), name);
    pos = end;
    if (chunk.subarray(0, 4).toString() === 'IEND') { ended = true; break; }
  }
  assert(ended && pos === b.length, name);
}
(async () => {
  let count = 0;
  for (const name of Object.keys(plan)) {
    const fixed = await getRepairedPortrait(name);
    validate(decode(fixed), name);
    count++;
  }
  assert.equal(await getRepairedPortrait('../unknown'), null);
  const router = buildGameRouter({ publicHost: 'localhost', httpPort: 11752 });
  const name = Object.keys(plan)[0];
  const url = '/portrait-repair/res/' + name;
  let status, body;
  await router.match('GET', url).route.handler({
    url: new URL(url, 'http://localhost'), note() {},
    res: { writeHead(code) { status = code; return this; }, end(b) { body = b; } }
  });
  assert.equal(status, 200);
  assert.equal(crypto.createHash('sha256').update(body).digest('hex'),
    crypto.createHash('sha256').update(await getRepairedPortrait(name)).digest('hex'));
  const bad = '/portrait-repair/res/not-listed.png';
  await router.match('GET', bad).route.handler({
    url: new URL(bad, 'http://localhost'), note() {},
    res: { writeHead(code) { status = code; return { end() {} }; }, end() {} }
  });
  assert.equal(status, 404);
  console.log('Portrait repair validated:', count);
})().catch(e => { console.error(e); process.exitCode = 1; });
