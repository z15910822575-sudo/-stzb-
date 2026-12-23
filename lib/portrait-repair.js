'use strict';

const crypto = require('node:crypto');
const portraits = require('./portrait-assets');
const plan = require('../data/portrait_cipher_repair_plan.json');
const key = Buffer.from('8e509fe8596791fb', 'hex');

function repairTail(source) {
  const result = Buffer.from(source);
  const aligned = result.length - result.length % 8;
  for (let i = aligned; i < result.length; i++) result[i] ^= key[i & 7] ^ 0xe1;
  return result;
}

async function getRepairedPortrait(name) {
  if (!Object.prototype.hasOwnProperty.call(plan, name)) return null;
  const entry = plan[name];
  const info = portraits.getIndex()?.[name];
  if (!info || info.version !== entry.version) throw new Error('Portrait version changed');
  const source = await portraits.getPortrait(name);
  const hash = crypto.createHash('sha256').update(source).digest('hex');
  if (hash !== entry.sourceSha256) throw new Error('Portrait source changed');
  return repairTail(source);
}

module.exports = { getRepairedPortrait, repairTail };
