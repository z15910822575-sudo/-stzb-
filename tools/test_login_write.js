'use strict';
const assert = require('assert');
const EventEmitter = require('events');
const { createLoginWriter } = require('../lib/login-write');

async function main() {
  const socket = new EventEmitter();
  const chunks = [];
  socket.write = (part, cb) => { chunks.push(Buffer.from(part)); if (cb) setImmediate(cb); };
  socket.destroy = error => { throw error; };
  const write = createLoginWriter(socket, 4, 2);
  write(Buffer.from('abcdefghij'), 99992);
  write(Buffer.from('next'), 20003);
  await new Promise(resolve => setTimeout(resolve, 30));
  assert.deepStrictEqual(chunks.map(x => x.toString()), ['abcd', 'efgh', 'ij', 'next']);
  socket.emit('close');
  console.log('PASS 登录分段保持报文顺序');
}
main().catch(error => { console.error(error); process.exit(1); });
