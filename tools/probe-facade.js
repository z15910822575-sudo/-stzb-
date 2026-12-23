'use strict';
/**
 * 画像装备探针：99991 握手 → 674/1671/1672 [heroUid, facadeId]，打印回包与推送。
 * 用法：node tools/probe-facade.js <sdkuid> <cmd> <heroUid> <facadeId> [token]
 */
const net = require('net');
const path = require('path');
const { encodeUp, FrameParser } = require(path.join(__dirname, '..', 'lib', 'protocol'));

const UID = Number(process.argv[2] || 571286);
const CMD = Number(process.argv[3] || 674);
const HERO = Number(process.argv[4] || 0);
const FACADE = Number(process.argv[5] || 0);
const TOKEN = process.argv[6] || 'probe';
const SID = 1;
const PORT = 58209;

const sock = net.connect(PORT, '127.0.0.1', () => {
  console.log(`== cmd ${CMD} hero ${HERO} facade ${FACADE} ==`);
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
      sock.write(encodeUp(CMD, { seq: 2, serverId: SID, plain: JSON.stringify([HERO, FACADE]) }));
    } else if (f.cmd === CMD) {
      console.log('RECV', CMD, txt.slice(0, 300));
    } else if (f.cmd === 90002) {
      console.log('RECV 90002 提示:', txt.slice(0, 300));
    } else if (f.cmd === 90005) {
      const hasHero = txt.includes('Tb_hero');
      console.log('RECV 90005', txt.length + 'B', hasHero ? '含 Tb_hero' : '', txt.includes('Tb_user_facade_card') ? '含 facade_card' : '');
      if (hasHero) {
        const m = txt.match(/\[1,\s*"Tb_hero",\s*\[([^\]]{0,120})/);
        if (m) console.log('   Tb_hero 前段:', m[1].slice(0, 110));
      }
    }
  }
});
sock.on('error', (e) => { console.log('sock err', e.message); process.exit(1); });
setTimeout(() => { sock.destroy(); process.exit(0); }, 6000);
