'use strict';
/**
 * 端到端探测：直接连游戏服 TCP，模拟客户端发帧，打印回包。
 * 用于在用户无法配合时自证服务端行为。
 *
 * 用法（在服务端目录下）：node tools/e2e_probe.js [cmd...]
 *   node tools/e2e_probe.js 10        只测战报
 *   node tools/e2e_probe.js 31 30 10  测下阵/上阵/战报
 *   node tools/e2e_probe.js 301       测抽卡（会真扣虎符）
 */
const net = require('net');
const path = require('path');
const { encodeUp, FrameParser } = require(path.join(__dirname, '..', 'lib', 'protocol'));
const world = require(path.join(__dirname, '..', 'lib', 'world'));

const UID = Number(process.env.PROBE_UID || 571286);
const SID = Number(process.env.PROBE_SID || 1);
const PORT = Number(process.env.PROBE_PORT || 58209);
const want = process.argv.slice(2).filter((x) => /^\d+$/.test(x)).map(Number);

const c = world.getCharacter(UID, SID);
if (!c) { console.log('!! 取不到角色', UID, SID); process.exit(1); }
const army = (c.armies || [])[0] || {};
const filled = (c.heroes || []).filter((h) => Number(h.armyId) === Number(army.armyId));
const idle = (c.heroes || []).filter((h) => !Number(h.armyId));

console.log('== 存档现状 ==');
console.log('  cityWid', c.cityWid, '| armyId', army.armyId,
  '| front/middle/base', army.front || 0, army.middle || 0, army.base || 0);
console.log('  上阵武将', filled.map((h) => `${h.id}(hero${h.heroId},hp${h.hp || 0})`).join(' ') || '无');
console.log('  空闲武将', idle.slice(0, 5).map((h) => `${h.id}(hero${h.heroId})`).join(' ') || '无');
console.log('  战报', world.listBattles(UID, 3).map((b) => b.id).join(','));
console.log('  虎符', (c.res || {}).hufu);

const sock = net.connect(PORT, '127.0.0.1', () => {
  console.log(`\n== 连上 ${PORT} ==`);
  let seq = 1;
  const send = (cmd, payload) => {
    const plain = JSON.stringify(payload);
    console.log(`  SEND ${cmd} ${plain}`);
    sock.write(encodeUp(cmd, { seq: seq++, serverId: SID, plain }));
  };

  // 下阵：原服报文 [cityWid, armyId, pos]
  const doRemove = () => send(31, [Number(c.cityWid), Number(army.armyId), 1]);
  // 上阵：给一个空闲武将放到 1 号位
  const doAdd = () => {
    const h = (world.getCharacter(UID, SID).heroes || []).find((x) => !Number(x.armyId));
    if (!h) { console.log('  !! 没有空闲武将，跳过上阵'); return; }
    send(30, [Number(c.cityWid), UID, Number(h.id), Number(army.armyId), 1]);
  };
  // 战报：用存档里最新一条 id
  const doReport = () => {
    const list = world.listBattles(UID, 8).map((b) => Number(b.id));
    send(10, [list, 0, SID]);
  };
  // 战报详情：用存档里最新一条 id
  const doReportDetail = () => {
    const list = world.listBattles(UID, 8).map((b) => Number(b.id));
    send(6231, [list[0] || 0, 1, 0]);
  };
  // 抽卡：东吴子池单抽
  const doDraw = () => send(301, [801, 48100, 1, 2, 1, 1902, 2, 0, 1]);
  // 邮件：收件箱 / 通知 / 联系人 / 正文（原服报文形状）
  const mailIds = () => (require(path.join(__dirname, '..', 'lib', 'mail')).inbox(UID, SID) || [])
    .map((r) => Number(r[4]));
  const doInbox = () => send(202, []);
  const doOutbox = () => send(203, []);
  const doNotify = () => send(3758, []);
  const doContacts = () => send(220, []);
  const doMailInfo = () => {
    const ids = mailIds();
    send(204, [ids[0] || 0, 2, 0]);
  };
  const doMailPreview = () => send(226, [UID]);
  const doMailClaimAll = () => send(221, [UID]);
  // 208 单封领取：取收件箱里第一封未领取带附件的
  const doMailClaimOne = () => {
    const mail = require(path.join(__dirname, '..', 'lib', 'mail'));
    const box = mail.inbox(UID, SID) || [];
    const target = box.find((r) => Number(r[6]) === 1) || box[0];
    if (!target) { console.log('  收件箱为空，跳过 208'); return; }
    send(208, [Number(target[4])]);
  };

  const plan = want.length ? want : [10];
  let i = 0;
  const tick = () => {
    if (i >= plan.length) { setTimeout(() => sock.end(), 800); return; }
    const cmd = plan[i++];
    if (cmd === 10) doReport();
    else if (cmd === 6231) doReportDetail();
    else if (cmd === 30) doAdd();
    else if (cmd === 31) doRemove();
    else if (cmd === 301) doDraw();
    else if (cmd === 202) doInbox();
    else if (cmd === 203) doOutbox();
    else if (cmd === 204) doMailInfo();
    else if (cmd === 220) doContacts();
    else if (cmd === 226) doMailPreview();
    else if (cmd === 208) doMailClaimOne();
    else if (cmd === 221) doMailClaimAll();
    else if (cmd === 3758) doNotify();
    else if (cmd === 4968) send(4968, [4]);
    // 6231 战报详情：原服回包 [0, {battle_id, report}, 2001]（3 元素，第三位服务器编号）
    else if (cmd === 6231) {
      const all = w.listBattles(UID, 20) || [];
      const id = Number(process.env.PROBE_BATTLE_ID) || (all[0] && all[0].id) || 0;
      send(6231, [id, 1, 0]);
    }
    // ---- 2026-12-04 补的六个协议 ----
    // 211 邮件全部已读：原服 send [2] → recv 2（会真的把当前账号邮件置已读）
    else if (cmd === 211) send(211, [2]);
    // 64 立即返回：拿第 1 支部队试（本来就该在家，无副作用）
    else if (cmd === 64) send(64, [Number(army.armyId), 0, 0]);
    // 63 撤回：优先拿一支「不在主城」的部队，验证返程行军（有时间）与帧形状
    else if (cmd === 63) {
      const live = (world.getCharacter(UID, SID).armies || [])
        .find((x) => Number(x.state) !== 0 || Number(x.resideWid) !== Number(c.cityWid)) || army;
      console.log('  用部队', live.armyId, 'state', live.state, 'reside', live.resideWid);
      send(63, [Number(live.armyId)]);
    }
    // 61 驻守：**故意用不存在的部队 id**，只验 handler 能被正确触发、不误改存档
    else if (cmd === 61) send(61, [3870470, 999999999, 0, 0, 0, 0, 0]);
    // 5193 查地块归属（原服回 None）
    else if (cmd === 5193) send(5193, [3870470, Number(army.armyId)]);
    // 514 批量头像
    else if (cmd === 514) send(514, [UID]);
    // 700 武勋排行榜：原服 [0, 条数, rank_type=51]
    else if (cmd === 700) send(700, [0, 5, 51]);
    // 21 地块详情：参数是 x,y（wid = x*10000+y）
    else if (cmd === 21) send(21, [387, 470]);
    // 250 世界标记（原服不回包，看不到 RECV 是正常的）
    else if (cmd === 250) send(250, [3870470, false, '探针标记', 0]);
    // ---- B 类（原服数据 → 清洗 + 配置）----
    else if (cmd === 100) send(100, [1004, 0]);
    else if (cmd === 103) send(103, []);
    else if (cmd === 106) send(106, [1004, 1]);
    else if (cmd === 111) send(111, []);
    else if (cmd === 135) send(135, []);
    else if (cmd === 142) send(142, []);
    else if (cmd === 143) send(143, []);
    else if (cmd === 3409) send(3409, [0, '1', String(Math.floor(Date.now() / 1000))]);
    else if (cmd === 4159) send(4159, []);
    else if (cmd === 711) send(711, []);
    else if (cmd === 871) send(871, [0]);
    // 任务领奖：原服 send=(task_id_u) → recv=task_id。线上角色未完成任务时会走拒绝路径（无副作用）
    else if (cmd === 400) send(400, [101970]);
    // 武将养成：80 属性点 / 85 洗点 / 83 进阶（会改存档，只在线下自测用）
    else if (cmd === 80) send(80, [Number((filled[0] || {}).id || 0), 0, 0, 5, 0]);
    else if (cmd === 85) send(85, [Number((filled[0] || {}).id || 0)]);
    // ★ 原服 83 = [目标卡uid, [同名材料卡uid]]，不是 [armyId, [目标卡uid]]
    else if (cmd === 83) {
      const target = idle.find((x) => idle.some((y) => y.id !== x.id && y.heroId === x.heroId)) || filled[0] || {};
      const mat = idle.find((x) => x.id !== target.id && x.heroId === target.heroId);
      console.log(`  进阶目标 ${target.id}(hero${target.heroId}) 材料 ${mat ? mat.id : '无'}`);
      send(83, [Number(target.id || 0), mat ? [Number(mat.id)] : []]);
    }
    else if (cmd === 1242) send(1242, [Number((idle[0] || filled[0] || {}).id || 0)]);
    // 战法：71 学习 / 70 强化 / 72 遗忘 / 73 觉醒（会改存档，只线下自测用）
    else if (cmd === 71) send(71, [Number((filled[0] || {}).id || 0), 200228, 1]);
    else if (cmd === 70) {
      const pick = (c.heroes || []).map((h) => ({ h, s: (h.skills || []).find((x) => Number(x.level) < 10) }))
        .find((x) => x.s);
      console.log(`  强化目标 ${pick ? pick.h.id + '/' + pick.s.id + ' Lv' + pick.s.level : '无'}`);
      if (pick) send(70, [Number(pick.h.id), Number(pick.s.id)]);
      else console.log('  跳过：没有未满级战法');
    }
    else if (cmd === 72) send(72, [Number((filled[0] || {}).id || 0), 200228]);
    else if (cmd === 73) send(73, [Number((filled[0] || {}).id || 0), [200228]]);
    else console.log('  跳过未知', cmd);
    setTimeout(tick, 700);
  };
  // 先补一次 99991 登录握手：不握手时 conn.sdkuid 为空，
  // 存档里又不止一个角色时 resolveUid 兜底不到人。
  // ★ p[0] 必须是「JSON 字符串」（原服形状），服务端 JSON.parse(p[0]).sdkuid 才取得到 uid；
  //   直接传数字会被 parse 成 number，取不到 sdkuid → 一律回落到 571286。
  console.log(`  SEND 99991 (握手 uid=${UID})`);
  sock.write(encodeUp(99991, {
    seq: seq++, serverId: SID,
    plain: JSON.stringify([JSON.stringify({ sdkuid: UID }), `${UID}@ad.netease.win.163.com`, 'probe', []]),
  }));
  setTimeout(tick, 600);
});

const parser = new FrameParser('down');
sock.on('data', (chunk) => {
  let frames;
  try { frames = parser.push(chunk); } catch (e) { console.log('拆帧失败', e.message); sock.destroy(); return; }
  for (const f of frames) {
    const txt = f.plainText || '';
    if (f.cmd === 6231) {
      try {
        const o = JSON.parse(txt);
        const r = o[1].report;
        const segs = r.split('#');
        console.log(`  RECV 6231 seq=${f.seq} (${txt.length}B) 回包元素=${o.length} 第三元素=${JSON.stringify(o[2])} report=${r.length}字 段数=${segs.length}`);
        for (const key of ['0e1,', '3r1,', '5p1,', '6t1,', '4b1,', '0l1,', '0v1,', '8c1,', 'i0{', '091', '092', '093', '094', '095', '096']) {
          console.log(`    ${key} ${r.includes(key) ? 'OK' : '缺失'}`);
        }
        console.log(`    i0 ${(segs.find((x) => x.startsWith('i0{')) || '').slice(0, 140)}`);
      } catch (e) { console.log(`  RECV 6231 解析失败: ${e.message} ${txt.slice(0, 200)}`); }
      continue;
    }
    console.log(`  RECV ${f.cmd} seq=${f.seq} (${txt.length}B) ${txt.slice(0, 600)}${txt.length > 600 ? '…' : ''}`);
  }
});
sock.on('error', (e) => console.log('连接错误', e.message));
sock.on('close', () => console.log('\n== 连接关闭 =='));
setTimeout(() => { try { sock.destroy(); } catch (e) {} }, 15000);
