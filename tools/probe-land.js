'use strict';
/**
 * 落地（建号）链路探针：模拟客户端 99991 握手 + cmd 2 建号，打印真实回包。
 * 用法：node tools/probe-land.js <sdkuid> [regionId] [name]
 */
const net = require('net');
const path = require('path');
const { encodeUp, FrameParser } = require(path.join(__dirname, '..', 'lib', 'protocol'));

const UID = Number(process.argv[2] || 571301);
const REGION = Number(process.argv[3] || 11);
const NAME = process.argv[4] || '落地探针';
const TOKEN = process.argv[5] || 'probe';
const SID = 1;
const PORT = 58209;

const sock = net.connect(PORT, '127.0.0.1', () => {
  console.log('== 连上', PORT, 'uid', UID, 'region', REGION, '==');
  sock.write(encodeUp(99991, {
    seq: 1, serverId: SID,
    plain: JSON.stringify([1, `${UID}@ad.netease.win.163.com`, TOKEN, []]),
  }));
});

const parser = new FrameParser('down');
let stage = 0;
sock.on('data', (chunk) => {
  const frames = parser.push(chunk);
  for (const f of frames) {
    const txt = f.plainText || '';
    console.log(`RECV ${f.cmd} ${txt.length}B`);
    if (f.cmd === 99991) {
      let o; try { o = JSON.parse(txt); } catch (e) { console.log('  parse err', e.message, txt.slice(0, 120)); continue; }
      const pk = o[1];
      if (Array.isArray(pk) && Array.isArray(pk[11])) {
        console.log('  新号落地包：regions =', JSON.stringify(pk[11]));
      } else {
        console.log('  已存在角色/普通登录包：', JSON.stringify(pk).slice(0, 160));
      }
      stage = 1;
      setTimeout(() => {
        console.log('SEND 2 建号', JSON.stringify([REGION, 0, NAME]));
        sock.write(encodeUp(2, { seq: 2, serverId: SID, plain: JSON.stringify([REGION, 0, NAME]) }));
      }, 400);
    } else if (f.cmd === 2) {
      console.log('  建号回包原始：', JSON.stringify(String(txt).slice(0, 300)));
      let o; try { o = JSON.parse(txt); } catch (e) { o = null; }
      if (Array.isArray(o)) {
        const g = o[1];
        console.log('  建号回包：首元素=' + JSON.stringify(o[0]) + ' 第二元素类型=' + (Array.isArray(g) ? 'array/' + g.length : typeof g));
        if (Array.isArray(g)) console.log('    组数=' + g.length + ' 首组=' + JSON.stringify(g[0]).slice(0, 100));
      }
      setTimeout(() => { sock.destroy(); process.exit(0); }, 500);
    } else if (f.cmd === 90002) {
      console.log('  服务端错误推送：', txt.slice(0, 200));
    }
  }
});
sock.on('error', (e) => { console.log('socket err', e.message); process.exit(1); });
setTimeout(() => { console.log('超时退出'); sock.destroy(); process.exit(2); }, 12000);
