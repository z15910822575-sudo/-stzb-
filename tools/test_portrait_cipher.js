'use strict';
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const { crc32 } = require('../lib/zip');
const portraits = require('../lib/portrait-assets');
const plan = require('../data/portrait_cipher_repair_plan.json');
const key = Buffer.from('8e509fe8596791fb', 'hex');
function decode(data, legacy = false) {
  const out = Buffer.allocUnsafe(data.length);
  const aligned = Math.floor(data.length / 8) * 8;
  for (let i = 0; i < aligned; i++) out[i] = data[i] ^ key[i & 7];
  for (let i = aligned; i < data.length; i++) out[i] = data[i] ^ (legacy ? key[i & 7] : 0xe1);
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
  const index = portraits.getIndex();
  let published = 0, pending = 0, republished = 0;
  for (const [name, entry] of Object.entries(plan)) {
    if (!index[name]) continue; // resource removed from the index (e.g. dynamic skins disabled)
    const raw = await portraits.getPortrait(name);
    const hash = crypto.createHash('sha256').update(raw).digest('hex');
    if (index[name].version === entry.version + 100000000) {
      assert.equal(hash, index[name].sha256, name);
      validate(decode(raw), name);
      published++;
    } else if (index[name].version > entry.version) {
      // Republished with new art/PNG at a higher version; the served bytes use the current cipher.
      assert.equal(hash, index[name].sha256, name);
      validate(decode(raw, true), name);
      republished++;
    } else {
      assert.equal(index[name].version, entry.version, name);
      assert.equal(hash, entry.sourceSha256, name);
      validate(decode(raw, true), name);
      pending++;
    }
  }
  console.log('Portrait cipher checks passed, published:', published, 'pending:', pending, 'republished:', republished);
})().catch(e => { console.error(e); process.exitCode = 1; });
