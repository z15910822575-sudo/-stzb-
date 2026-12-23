'use strict';
/**
 * 抽卡链路探针：99991 握手 + 301 抽卡，打印回包与 90005 推送里的道具相关行。
 * 用法：node tools/probe-draw.js <sdkuid> [packId] [count:1|5] [token]
 */
const net = require('net');
const path = require('path');
const { encodeUp, FrameParser } = require(path.join(__dirname, '..', 'lib', 'protocol'));

const UID = Number(process.argv[2] || 571308);
const PACK = Number(process.argv[3] || 801);
const COUNT = Number(process.argv[4] || 1);
const TOKEN = process.argv[5] || 'probe';
const SID = 1;
const PORT = 58209;

const sock = net.connect(PORT, '127.0.0.1', () => {
  console.log('== 连上', PORT, 'uid', UID, 'pack', PACK, 'count', COUNT, '==');
  sock.write(encodeUp(99991, {
    seq: 1, serverId: SID,
    plain: JSON.stringify([1, `${UID}@ad.netease.win.163.com`, TOKEN, []]),
  }));
});

const parser = new FrameParser('down');
let sent = false;
sock.on('data', (chunk) => {
  const frames = parser.push(chunk);
  for (const f of frames) {
    const txt = String(f.plainText || '');
    if (f.cmd === 99991 && !sent) {
      sent = true;
      const body = [PACK, 123456, COUNT === 5 ? 1 : 0, 0, 0, PACK, 2, 0, 1];
      console.log('SEND 301', JSON.stringify(body));
      sock.write(encodeUp(301, { seq: 2, serverId: SID, plain: JSON.stringify(body) }));
    } else if (f.cmd === 301) {
      console.log('RECV 301', txt.length + 'B', txt.slice(0, 160));
    } else if (f.cmd === 90005) {
      let o; try { o = JSON.parse(txt); } catch (e) { o = null; }
      const tables = [];
      const walk = (x) => {
        if (Array.isArray(x)) {
          if (typeof x[0] === 'string' && x[0].startsWith('Tb_')) tables.push(x[0]);
          x.forEach(walk);
        }
      };
      walk(o);
      console.log('RECV 90005', txt.length + 'B head:', txt.slice(0, 120));
      const hasStuff = txt.includes('stuff');
      const hasLetter = txt.includes('recruit_letter') || txt.includes('Tb_user_stuff');
      console.log('   含stuff:', hasStuff, '含recruit_letter:', hasLetter);
      if (hasStuff) require('fs').writeFileSync('/tmp/stuff.json', txt);
    } else if (f.cmd === 90002) {
      console.log('RECV 90002', txt.slice(0, 160));
    }
  }
});
sock.on('error', (e) => { console.log('sock err', e.message); process.exit(1); });
setTimeout(() => { sock.destroy(); process.exit(0); }, 8000);
