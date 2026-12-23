'use strict';

const assert = require('assert');
const crypto = require('crypto');
const assets = require('../lib/game-assets');

async function main() {
  const name = 'cg/zhaomu/zhaomu_shuai.mp4';
  const info = assets.catalog[name];
  assert(info && info.version > 2511416028);
  const noArchive = () => { throw new Error('Unexpected upstream request'); };
  const [first, second] = await Promise.all([
    assets.load(name, noArchive, '/unused'),
    assets.load(name, noArchive, '/unused')
  ]);
  assert.strictEqual(first, second);
  assert.strictEqual(first.length, info.size);
  assert.strictEqual(crypto.createHash('sha256').update(first).digest('hex'), info.sha256);
  const key = Buffer.from('8e509fe8596791fb', 'hex');
  const decoded = Buffer.from(first);
  for (let i = 0; i < decoded.length; i++) decoded[i] ^= key[i & 7];
  assert.strictEqual(decoded.toString('ascii', 4, 8), 'ftyp');
  let offset = 0;
  const boxes = new Set();
  while (offset + 8 <= decoded.length) {
    let size = decoded.readUInt32BE(offset);
    if (size === 1) {
      assert(offset + 16 <= decoded.length);
      size = Number(decoded.readBigUInt64BE(offset + 8));
    } else if (size === 0) size = decoded.length - offset;
    assert(size >= 8 && offset + size <= decoded.length, 'Invalid MP4 box');
    boxes.add(decoded.toString('ascii', offset + 4, offset + 8));
    offset += size;
  }
  assert.strictEqual(offset, decoded.length);
  assert(boxes.has('moov') && boxes.has('mdat'));
  await assert.rejects(assets.load('../summon_intro/zhaomu_shuai.mp4', noArchive, '/unused'),
    err => err.code === 'UNKNOWN_ASSET');
  console.log('Summon intro asset checks passed');
}
main().catch(err => { console.error(err); process.exitCode = 1; });
