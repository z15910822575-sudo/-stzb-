'use strict';
const assert = require('assert/strict'), crypto = require('crypto');
const p = require('../lib/protocol');
function word(n) { const b=Buffer.alloc(4);b.writeUInt32BE(n>>>0);return b; }
function xor(b,k) { const o=Buffer.alloc(b.length);for(let i=0;i<b.length;i++)o[i]=b[i]^k;return o; }
function oldHex(b,max) {
  if(!b||!b.length)return '';
  const s=b.subarray(0,max).toString('hex').replace(/(..)/g,'$1 ').trim();
  return b.length>max?s+` …(+${b.length-max}B)`:s;
}
for(const n of [0,1,3,4,31,32,33,95,96,97,1000,8192,65537]) {
  for(let offset=0;offset<5;offset++) {
    const b=crypto.randomBytes(n+offset).subarray(offset);
    const expected=Buffer.concat([word(9+n),word(5028),word(0),Buffer.from([5]),xor(b,p.DOWN_KEY)]);
    assert.deepEqual(p.encodeDown(5028,0,b),expected);
    for(const max of [0,1,32,96,200,-1]) assert.equal(p.hexDump(b,max),oldHex(b,max));
    const frame=p.encodeUp(21,{plain:b,key:55});
    assert.deepEqual(frame.subarray(57),xor(b,55));
  }
}
console.log('PASS byte-identical protocol frames and hex summaries');
