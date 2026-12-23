'use strict';
/**
 * 通用指令探针：99991 握手 → 发送指定 cmd，打印回包与 90005/90002。
 * 用法：node tools/probe-cmd.js <sdkuid> <cmd> '<json数组>' [token]
 */
const net = require('net');
const path = require('path');
const { encodeUp, FrameParser } = require(path.join(__dirname, '..', 'lib', 'protocol'));

const UID = Number(process.argv[2] || 571286);
const CMD = Number(process.argv[3] || 61);
const ARGS = process.argv[4] || '[]';
const TOKEN = process.argv[5] || 'probe';
const SID = 1;
const PORT = 58209;

const sock = net.connect(PORT, '127.0.0.1', () => {
  console.log(`== cmd ${CMD} args ${ARGS} ==`);
  sock.write(encodeUp(99991, {
    seq: 1, serverId: SID,
    plain: JSON.stringify([1, `${UID}@ad.netease.win.163.com`, TOKEN, []]),
  }));
});
const parser = new FrameParser('down');
let sent = false;
sock.on('data', (chunk) => {
  for (const f of parser.push(chunk)) {
    const txt = String(f.plainText || '');
    if (f.cmd === 99991 && !sent) {
      sent = true;
      sock.write(encodeUp(CMD, { seq: 2, serverId: SID, plain: ARGS }));
    } else if (f.cmd === CMD) {
      console.log('RECV', CMD, txt.slice(0, 400));
    } else if (f.cmd === 90002) {
      console.log('RECV 90002', txt.slice(0, 300));
    } else if (f.cmd === 90005) {
      const tables = (txt.match(/"(Tb_[a-z_]+)"/g) || []).map(s => s.replace(/"/g, ''));
      console.log('RECV 90005', txt.length + 'B', [...new Set(tables)].join(','));
    } else if (f.cmd === 5028) {
      console.log('RECV 5028', txt.length + 'B 场景变更');
    }
  }
});
sock.on('error', (e) => { console.log('sock err', e.message); process.exit(1); });
setTimeout(() => { sock.destroy(); process.exit(0); }, 6000);
