'use strict';
const fs = require('fs'), os = require('os'), path = require('path'), net = require('net'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..'), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-protocol-gaps-'));
const sockets = [];
let live;
const sleep = ms => new Promise(r => setTimeout(r, ms));

function useFixture() {
  fs.cpSync(path.join(root, 'lib'), path.join(temp, 'lib'), { recursive: true });
  fs.mkdirSync(path.join(temp, 'data'));
  for (const name of fs.readdirSync(path.join(root, 'data'))) {
    if (!/\.(json|txt)$/.test(name) || /^(characters|lands|battles|accounts|npc_sieges|tcp_session_state|mail|last_login|uid_by_ip|login_trace|login_url)(\.|$)/.test(name)) continue;
    fs.copyFileSync(path.join(root, 'data', name), path.join(temp, 'data', name));
  }
  for (const d of ['map', 'seasons']) fs.cpSync(path.join(root, 'data', d), path.join(temp, 'data', d), { recursive: true });
  fs.cpSync(path.join(root, 'config'), path.join(temp, 'config'), { recursive: true });
  for (const name of ['characters', 'lands', 'battles', 'accounts', 'tcp_session_state']) fs.writeFileSync(path.join(temp, 'data', name + '.json'), '{}');
  fs.writeFileSync(path.join(temp, 'data', 'maintenance_whitelist.json'), '[]');
  fs.writeFileSync(path.join(temp, 'data', 'season_rollovers.json'), '{}');
  fs.writeFileSync(path.join(temp, 'data', 'season_merge_plans.json'), '{"plans":{}}');
  fs.writeFileSync(path.join(temp, 'data', 'war_preparation_transfers.json'), '{}');
  fs.writeFileSync(path.join(temp, 'data', 'season_settlements.json'), '{}');
  return temp;
}
async function freePort() {
  const s = net.createServer();
  await new Promise((resolve, reject) => { s.once('error', reject); s.listen(0, '127.0.0.1', resolve); });
  const p = s.address().port;
  await new Promise(resolve => s.close(resolve));
  return p;
}
async function main() {
  useFixture();
  process.env.GAME_TCP_COUNT = '1';
  const store = require(temp + '/lib/store'), world = require(temp + '/lib/world');
  const protocol = require(temp + '/lib/protocol'), servers = require(temp + '/lib/servers');
  const seasonal = require(temp + '/lib/season-course');
  assert.equal(seasonal.mondayZeroTime(Date.UTC(2026, 11, 25, 6, 5, 0)), 1797782400, '周一零点按北京时间计算');
  const srv = { id: 1, name: 'test', status: 'normal' };
  servers.list = () => [srv];
  servers.get = id => Number(id) === 1 ? srv : null;
  const uid = Number(store.createUser('test', 'test').sdkuid);
  const token = store.issueToken(uid, 'test').token.slice(0, 32);
  const now = Math.floor(Date.now() / 1000), cityWid = 4350835;
  world.upsertCharacter({
    userid: uid, serverId: 1, name: '测试甲', createTime: now, cityWid, cityType: 1,
    season: 1, beginnerProfile: true, builds: [], heroes: [], marches: [], armies: [],
    resTime: now, res: { wood: 10000, stone: 10000, iron: 10000, food: 10000,
      money: 10000, hufu: 1000, yufu: 0, woodMax: 985000, stoneMax: 985000,
      ironMax: 985000, foodMax: 985000 },
  });

  const gameTcp = await freePort(); let loginTcp = await freePort(); while (loginTcp === gameTcp) loginTcp = await freePort();
  live = require(temp + '/lib/tcp').startTcpServers({ host: '127.0.0.1', gameTcp, loginTcp });
  await Promise.all([live.login, ...live.games].map(s => s.listening ? Promise.resolve() : new Promise(r => s.once('listening', r))));

  async function connect() {
    const s = net.connect(gameTcp, '127.0.0.1'), parser = new protocol.FrameParser('down');
    sockets.push(s);
    s.frames = [];
    s.on('data', b => { for (const f of parser.push(b)) {
      let value = f.plainText;
      try { value = JSON.parse(f.plainText); } catch (_) {}
      s.frames.push({ cmd: f.cmd, value });
    }});
    await new Promise((r, j) => { s.once('connect', r); s.once('error', j); });
    return s;
  }
  function send(s, cmd, body = []) {
    const frame = protocol.encodeUp(cmd, { plain: JSON.stringify(body), serverId: 1 });
    const auth = Buffer.alloc(36); Buffer.from(token).copy(auth, 4, 0, 32);
    auth.copy(frame, 8); s.write(frame);
  }
  async function waitFrame(s, cmd, from = 0) {
    for (let i = 0; i < 150; i++) {
      const hit = s.frames.slice(from).find(f => f.cmd === cmd);
      if (hit) return hit;
      await sleep(20);
    }
    assert.fail(`Expected ${cmd}, got ${s.frames.map(f => f.cmd).join(',')}`);
  }

  try {
    // 顶号：后登录连接激活时，旧连接先收到 90002[90010] + 90010[5] 再断开。
    const old = await connect();
    send(old, 694); await waitFrame(old, 694); await sleep(800);
    const cur = await connect();
    send(cur, 694); await waitFrame(cur, 694);
    const kickNotice = await waitFrame(old, 90002);
    assert.deepEqual(kickNotice.value, [90010, '登录状态已失效，请重新登录']);
    const kickCode = await waitFrame(old, 90010);
    assert.deepEqual(kickCode.value, [5]);
    await sleep(150);
    assert(old.destroyed || old.readableEnded, '旧连接应被关闭');

    // 510 赛季历程：当前玩家 91 字段，不再返回原服样本玩家。
    const f510Before = cur.frames.length;
    send(cur, 510, [1795593600, 2002]);
    const r510 = await waitFrame(cur, 510, f510Before);
    assert.equal(Object.keys(r510.value).length, 91);
    assert.equal(r510.value.id, uid);
    assert.equal(r510.value.userid, uid);
    assert.equal(r510.value.user_name, '测试甲#' + uid);
    assert.equal(r510.value.cfg_db_id, 2002);
    assert.equal(r510.value.open_time, 1795593600);
    assert.equal(r510.value.city_count, 1);
    assert.equal(r510.value.land_count, 9);
    assert.equal(r510.value.renown_level, 1);
    assert.equal(r510.value.current_week_monday_zero_time, seasonal.mondayZeroTime());
    assert.equal(r510.value.army_kill_enemy_max_base, '');

    // 725 战场聊天区域：回官方空结构。
    const f725Before = cur.frames.length;
    send(cur, 725, [0]);
    const r725 = await waitFrame(cur, 725, f725Before);
    assert.deepEqual(r725.value, [0, [], [], {}]);

    // 6351/6326：先推 6326 空关系，再回 6351 None。
    const f6351Before = cur.frames.length;
    send(cur, 6351, []);
    const n6326 = await waitFrame(cur, 6326, f6351Before);
    assert.deepEqual(n6326.value, [[[], []], [[], []]]);
    const r6351 = await waitFrame(cur, 6351, f6351Before);
    assert.equal(r6351.value, null);
    assert(cur.frames.slice(f6351Before).filter(f => f.cmd === 6326).length === 1 && cur.frames.slice(f6351Before).filter(f => f.cmd === 6351).length === 1, '6326/6351 各一次');
    assert(cur.frames.slice(f6351Before).findIndex(f => f.cmd === 6326) < cur.frames.slice(f6351Before).findIndex(f => f.cmd === 6351), '6326 先于 6351');

    // 维护踢在线连接：同样下发 90002[90010] + 90010[5] 后断开。
    srv.status = 'maintenance';
    const fMaintBefore = cur.frames.length;
    send(cur, 90006, []);
    const maintNotice = await waitFrame(cur, 90002, fMaintBefore);
    assert.deepEqual(maintNotice.value, [90010, '登录状态已失效，请重新登录']);
    const maintCode = await waitFrame(cur, 90010, fMaintBefore);
    assert.deepEqual(maintCode.value, [5]);
    await sleep(150);
    assert(cur.destroyed || cur.readableEnded, '维护踢下线后连接应关闭');

    console.log('PASS 协议补齐：510 当前玩家赛季历程、725 空结构、6351/6326 顺序、顶号与维护 90010 通知');
  } finally {
    sockets.forEach(s => s.destroy());
    if (live) [live.login, ...live.games].forEach(s => { try { s.close(); } catch (_) {} });
  }
}
main().then(() => { fs.rmSync(temp, { recursive: true, force: true }); process.exit(0); }).catch(e => {
  fs.rmSync(temp, { recursive: true, force: true }); console.error(e); process.exit(1);
});
