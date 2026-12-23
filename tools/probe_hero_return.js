'use strict';
/**
 * 1240 CHECK_HERO_RETURN 真实帧探针（只读，不改存档）
 *
 * 用法：node tools/probe_hero_return.js
 *   连游戏服依次发 75/76/73 三种子协议，打印回包形状，用于自证
 *   「拆解武将」的前置校验已经按原服返回 [sub, []] / [sub, [[uid,0,0,0],…]]。
 */
const net = require('net');
const path = require('path');
const { encodeUp, FrameParser } = require(path.join(__dirname, '..', 'lib', 'protocol'));
const world = require(path.join(__dirname, '..', 'lib', 'world'));

const UID = Number(process.env.PROBE_UID || 571286);
const SID = Number(process.env.PROBE_SID || 1);
const PORT = Number(process.env.PROBE_PORT || 58209);

const c = world.getCharacter(UID, SID);
if (!c) { console.log('!! 取不到角色', UID, SID); process.exit(1); }

const onField = new Set();
for (const a of c.armies || []) for (const k of ['front', 'middle', 'base']) if (a[k]) onField.add(Number(a[k]));
const idle = (c.heroes || []).filter((h) => !onField.has(Number(h.id)));
const cards = idle.slice(0, 2).map((h) => Number(h.id));
if (!cards.length) { console.log('!! 没有空闲武将卡'); process.exit(1); }

const cases = [
  { payload: [75, [cards[0], 200724, false, 1]], label: '75 拆解/研习' },
  { payload: [76, [200658, cards, 1]], label: '76 战法进阶' },
  { payload: [73, [cards[0], cards, 1]], label: '73 觉醒' },
];

const sock = net.connect(PORT, '127.0.0.1', () => {
  console.log(`== 连上 ${PORT}（角色 ${UID}:${SID}，空闲卡 ${cards.join(',')}）==`);
  let seq = 1;
  // 先握手，避免 resolveUid 兜底不到人
  sock.write(encodeUp(99991, {
    seq: seq++, serverId: SID,
    plain: JSON.stringify([JSON.stringify({ sdkuid: UID }), `${UID}@ad.netease.win.163.com`, 'probe', []]),
  }));
  setTimeout(() => {
    for (const cs of cases) {
      const plain = JSON.stringify(cs.payload);
      console.log(`SEND 1240 ${plain}   // ${cs.label}`);
      sock.write(encodeUp(1240, { seq: seq++, serverId: SID, plain }));
    }
  }, 700);
});

const parser = new FrameParser('down');
let got = 0;
sock.on('data', (buf) => {
  for (const f of parser.push(buf)) {
    if (f.cmd !== 1240) continue;
    got++;
    console.log(`RECV 1240 ${f.plainText}`);
  }
  if (got >= cases.length) sock.end();
});

setTimeout(() => { try { sock.end(); } catch (e) {} }, 5000);
sock.on('close', () => {
  console.log(got ? `\n共收到 ${got}/${cases.length} 个 1240 回包` : '\n!! 没有收到 1240 回包');
  process.exit(got >= cases.length ? 0 : 1);
});
sock.on('error', (e) => { console.log('!! 连接错误', e.message); process.exit(1); });
