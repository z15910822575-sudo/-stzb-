'use strict';

const fs = require('fs'), os = require('os'), path = require('path');
const net = require('net'), assert = require('assert/strict');
const root = path.resolve(__dirname, '..');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-reconnect-auth-'));
fs.cpSync(path.join(root, 'lib'), path.join(temp, 'lib'), { recursive: true });
fs.mkdirSync(path.join(temp, 'data'));
// 仅复制静态配置，账号和会话始终使用临时目录中的测试数据。
for (const name of [
  'alliance-city-production', 'battle_skill_rules', 'card_pack', 'city_defenders',
  'city_siege_config', 'custom_heroes', 'economy_market', 'fort_levels', 'fort_native', 'garrison_city_cfg',
  'hero_cfg', 'hero_exp_need', 'hero_star', 'hero_type_cfg', 'land_defenders',
  'login_rewards', 'nation_strategy_config', 'policy_cfg', 'recruit_timing',
  'renown_native', 'skill_periodic', 'skill_table', 'tianxia_cfg', 'world_event_tags',
]) {
  const file = name + '.json';
  fs.copyFileSync(path.join(root, 'data', file), path.join(temp, 'data', file));
}
fs.copyFileSync(path.join(root, 'data', 'table_schema_99991.txt'), path.join(temp, 'data', 'table_schema_99991.txt'));
for (const name of ['characters', 'lands', 'battles', 'accounts', 'tcp_session_state']) {
  fs.writeFileSync(path.join(temp, 'data', name + '.json'), '{}');
}
process.env.GAME_TCP_COUNT = '1';
const store = require(temp + '/lib/store');
const world = require(temp + '/lib/world');
const protocol = require(temp + '/lib/protocol');
const servers = require(temp + '/lib/servers');
const logger = require(temp + '/lib/logger'), syncErrors = [];
const logSystem = logger.system.bind(logger);
logger.system = (...args) => {
  if (String(args[0]).includes('重连补同步失败')) syncErrors.push(String(args[0]));
  return logSystem(...args);
};
servers.list = () => [{ id: 1, name: 'test' }];
servers.get = id => Number(id) === 1 ? servers.list()[0] : null;
// 只验证身份门禁，不加载真实角色或玩家数据。
const getCharacter = world.getCharacter;
world.getCharacter = uid => uid ? { name: 'test', createTime: 0 } : null;
const uid = Number(store.createUser('test', 'test').sdkuid);
const token = store.issueToken(uid, 'test').token.slice(0, 32);
const sockets = [];

async function port() {
  const s = net.createServer();
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  const p = s.address().port;
  await new Promise(r => s.close(r));
  return p;
}
async function connect(p) {
  const s = net.connect(p, '127.0.0.1'), parser = new protocol.FrameParser('down');
  sockets.push(s);
  s.frames = [];
  s.on('data', b => { for (const f of parser.push(b)) s.frames.push(f.cmd); });
  await new Promise((r, j) => { s.once('connect', r); s.once('error', j); });
  return s;
}
function send(s, ticket, cmd, body = []) {
  const frame = protocol.encodeUp(cmd, { plain: JSON.stringify(body), serverId: 1 });
  const auth = Buffer.alloc(36); Buffer.from(ticket).copy(auth, 4, 0, 32);
  auth.copy(frame, 8); s.write(frame);
}
async function expect(s, cmd) {
  for (let i = 0; i < 100; i++) {
    if (s.frames.includes(cmd)) return;
    await new Promise(r => setTimeout(r, 20));
  }
  assert.fail(`Expected ${cmd}, received ${s.frames.join(',')}; ${syncErrors.join('; ')}`);
}

(async () => {
  let live;
  try {
    const gameTcp = await port(), loginTcp = await port(), publicPort = await port();
    process.env.STZB_PUBLIC_GAME_PORT = String(publicPort);
    live = require(temp + '/lib/tcp').startTcpServers({ host: '127.0.0.1', gameTcp, loginTcp });
    await Promise.all([live.login, ...live.games].map(s => s.listening ? Promise.resolve() : new Promise(r => s.once('listening', r))));
    const valid = await connect(gameTcp);
    send(valid, token, 694); await expect(valid, 694);
    const unknown = await connect(gameTcp);
    send(unknown, 'unknown-session-token-0123456789', 90008);
    await expect(unknown, 90008);
    assert(!unknown.frames.includes(90005), '未认证心跳不得触发角色同步');
    send(unknown, 'unknown-session-token-0123456789', 694);
    await expect(unknown, 90007);
    assert(!unknown.frames.includes(694), '未认证请求不得执行');
    const unknownEcho = await connect(gameTcp);
    send(unknownEcho, 'unknown-session-token-0123456789', 90009);
    await expect(unknownEcho, 90009);
    assert(!unknownEcho.frames.includes(90005), '未认证回显不得触发角色同步');
    const cachedGame = await connect(gameTcp);
    send(cachedGame, 'unknown-session-token-0123456789', 99991, [{ sdkuid: uid }]);
    await expect(cachedGame, 90007);
    const cachedLogin = await connect(loginTcp);
    send(cachedLogin, 'unknown-session-token-0123456789', 99992, [{ sdkuid: uid }]);
    await expect(cachedLogin, 90007);
    const fallback = await connect(loginTcp);
    send(fallback, token, 99992, [{ gas_token: token }]);
    await expect(fallback, 99992);
    await expect(fallback, 20003);
    send(fallback, token, 20003);
    await new Promise(r => setTimeout(r, 100));
    assert.equal(fallback.frames.filter(c => c === 20003).length, 1, '迟到的选服请求不得重复补发');
    const normal = await connect(loginTcp);
    send(normal, token, 99992, [{ gas_token: token }]);
    await expect(normal, 99992);
    send(normal, token, 20003);
    await expect(normal, 20003);
    await new Promise(r => setTimeout(r, 450));
    assert.equal(normal.frames.filter(c => c === 20003).length, 1, '正常选服不得重复补发');
    assert(!cachedLogin.frames.includes(20003), '无效登录不得补发');
    const resumed = await connect(gameTcp);
    send(resumed, token, 90008); await expect(resumed, 90008);
    send(resumed, token, 694); await expect(resumed, 694);
    const now = Math.floor(Date.now() / 1000), cityWid = 5150816;
    world.upsertCharacter({
      userid: uid, serverId: 1, name: 'test', createTime: now, cityWid, cityType: 1,
      beginnerProfile: true, builds: [], heroes: [], marches: [], armies: [],
      resTime: now, res: { wood: 10000, stone: 10000, iron: 10000, food: 10000,
        money: 10000, hufu: 1000, yufu: 0, woodMax: 985000, stoneMax: 985000,
        ironMax: 985000, foodMax: 985000 },
    });
    world.getCharacter = getCharacter;
    const sync = await connect(gameTcp);
    send(sync, token, 90008); await expect(sync, 90008);
    assert(!sync.frames.includes(90005), '心跳应先应答，再补同步');
    await expect(sync, 90005); await expect(sync, 5028);
    const count = sync.frames.filter(c => c === 90005).length;
    send(sync, token, 694);
    await new Promise(r => setTimeout(r, 700));
    assert.equal(sync.frames.filter(c => c === 90005).length, count, '心跳不得重复全量补同步');
    const tcp = require(temp + '/lib/tcp');
    assert.equal(tcp.pushFramesTo(uid, 1, [[90002, [0, 'test'], '测试推送']]), 1, '重连后接收实时推送');
    await expect(sync, 90002);
    send(sync, token, 99991, [1, uid + '@ad.netease.win.163.com', token]);
    await expect(sync, 99991);
    const publicResume = await connect(publicPort);
    send(publicResume, token, 90008); await expect(publicResume, 90008);
    await expect(publicResume, 90005); await expect(publicResume, 5028);
    assert.equal(tcp.pushFramesTo(uid, 1, [[90002, [0, 'public'], '测试推送']]), 1, '公共入口重连恢复推送');
    await expect(publicResume, 90002);
    send(publicResume, token, 99991, [1, uid + '@ad.netease.win.163.com', token]);
    await expect(publicResume, 99991);
    console.log('PASS 有效票据重连、状态与地图补同步、心跳去重及无票据拒绝');
  } finally {
    sockets.forEach(s => s.destroy());
    if (live) [live.login, ...live.games].forEach(s => s.close());
    fs.rmSync(temp, { recursive: true, force: true });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
