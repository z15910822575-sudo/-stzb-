'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const http = require('http');

test('推广注册、隔离查询、签名支付和分成快照', async t => {
  // 使用独立目录，避免触碰真实账号、订单和推广账本。
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-aff-test-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  const project = path.resolve(__dirname, '..');
  fs.cpSync(path.join(project, 'lib'), path.join(root, 'lib'), { recursive:true });
  fs.mkdirSync(path.join(root, 'data'));
  fs.copyFileSync(path.join(project, 'data/portrait_cipher_repair_plan.json'), path.join(root, 'data/portrait_cipher_repair_plan.json'));
  // 热更内容与本测试无关，保留启动时需要的文件名和公共目录配置。
  for (const name of ['game_asset_catalog.json','season_presentation_assets.json','taishi_s1.json','taishi_camps_s1.json',
    'taishi_native_armies.json','taishi_army_profiles.json'])
    fs.copyFileSync(path.join(project, 'data', name), path.join(root, 'data', name));
  for (const name of fs.readdirSync(path.join(project, 'data')).filter(n => /^hotfix_.*\.py$/.test(n)))
    fs.writeFileSync(path.join(root, 'data', name), '');
  const { Router, attach } = require(path.join(root, 'lib/http'));
  const { addAdminRoutes } = require(path.join(root, 'lib/agent-routes'));
  const { affiliates, Affiliates, rateToBps, commission } = require(path.join(root, 'lib/agent-affiliates'));
  const store = require(path.join(root, 'lib/store'));
  // 测试支付确认和归属时不启动地图与战斗数据。
  const worldPath = require.resolve(path.join(root, 'lib/world'));
  require.cache[worldPath] = { id:worldPath, filename:worldPath, loaded:true, exports:{ getCharacter:() => null } };
  const { buildGameRouter } = require(path.join(root, 'lib/routes-game'));
  const { buildMallRouter } = require(path.join(root, 'lib/routes-mall'));
  const servers = [];
  async function listen(router, side, basicAuth) {
    const server = http.createServer(); attach(server, router, { side, port:0, basicAuth });
    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    servers.push(server); return 'http://127.0.0.1:' + server.address().port;
  }
  t.after(() => { for (const s of servers) s.close(); });
  const adminRouter = new Router('test-admin');
  addAdminRoutes(adminRouter, { adminAuth:{ user:'admin', pass:'test-password' } });
  const admin = await listen(adminRouter, 'admin', { user:'admin', pass:'test-password' });
  const game = await listen(buildGameRouter({}), 'game');
  const mall = await listen(buildMallRouter({}), 'mall');
  async function post(base, route, body, extra = {}) {
    const headers = { 'Content-Type':'application/json', 'X-Agent-Request':'1', Origin:base, ...extra };
    return fetch(base + route, { method:'POST', headers, body:JSON.stringify(body) });
  }
  const auth = { Authorization:'Basic ' + Buffer.from('admin:test-password').toString('base64') };
  assert.equal((await fetch(admin + '/api/agents')).status, 401);
  assert.equal((await post(admin, '/api/agents', {}, { ...auth, Origin:'https://evil.example' })).status, 403);
  async function create(name, username, rate) {
    const res = await post(admin, '/api/agents', { name, username, rate, password:'test-password-123' }, auth);
    assert.equal(res.status, 200); return (await res.json()).data;
  }
  const a = await create('代理甲', 'agent_a', '12.50');
  const b = await create('代理乙', 'agent_b', '20');
  assert.notEqual(a.inviteCode, b.inviteCode);
  assert.equal(rateToBps('12.50'), 1250);
  assert.equal(commission(600, 1250), 75);
  assert.throws(() => rateToBps('100.01'));
  const reg = await fetch(game + '/api/auth/register', { method:'POST',
    headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
    body:new URLSearchParams({ username:'19999999999', password:'player-pass', invite_code:a.inviteCode }) });
  assert.equal(reg.status, 200);
  const player = store.findByPhone('19999999999');
  assert.equal(player.agentId, a.id);
  const invalid = await fetch(game + '/api/auth/register', { method:'POST',
    headers:{ 'Content-Type':'application/x-www-form-urlencoded' },
    body:new URLSearchParams({ username:'18888888888', password:'player-pass', invite_code:'invalid' }) });
  assert.equal(invalid.status, 200); assert.equal(store.findByPhone('18888888888'), undefined);
  const order = { orderSn:'TESTORDER001', accountId:player.sdkuid, price:6, goodId:2,
    serverId:1, status:'pending' };
  store.orders.set(order.orderSn, order);
  process.env.AGENT_PAYMENT_SECRET = 'test-secret-'.repeat(4);
  const body = { orderSn:order.orderSn, transactionId:'gateway-00000001', amountCents:600, timestamp:Date.now() };
  const sign = b => crypto.createHmac('sha256', process.env.AGENT_PAYMENT_SECRET).update(JSON.stringify(b)).digest('hex');
  assert.equal((await post(mall, '/api/pay/agent-confirm', body, { 'X-Agent-Signature':'0'.repeat(64) })).status, 401);
  const wrong = { ...body, amountCents:601 };
  assert.equal((await post(mall, '/api/pay/agent-confirm', wrong, { 'X-Agent-Signature':sign(wrong) })).status, 400);
  assert.equal((await post(mall, '/api/pay/agent-confirm', body, { 'X-Agent-Signature':sign(body) })).status, 200);
  assert.equal((await post(mall, '/api/pay/agent-confirm', body, { 'X-Agent-Signature':sign(body) })).status, 200);
  assert.equal(affiliates.read().orders.TESTORDER001.commission, 75);
  assert.equal((await post(admin, '/api/agents/' + a.id, { rate:'30' }, auth)).status, 200);
  assert.equal(affiliates.read().orders.TESTORDER001.commission, 75);
  const second = { ...order, orderSn:'TESTORDER002', status:'pending' };
  store.orders.set(second.orderSn, second);
  const next = { ...body, orderSn:second.orderSn, transactionId:'gateway-00000002', timestamp:Date.now() };
  assert.equal((await post(mall, '/api/pay/agent-confirm', next, { 'X-Agent-Signature':sign(next) })).status, 200);
  assert.equal(affiliates.read().orders.TESTORDER002.commission, 180);
  const duplicate = { ...next, transactionId:body.transactionId };
  assert.equal((await post(mall, '/api/pay/agent-confirm', duplicate, { 'X-Agent-Signature':sign(duplicate) })).status, 409);
  const simulated = { ...order, orderSn:'TESTMOCK001', status:'pending' };
  store.orders.set(simulated.orderSn, simulated);
  assert.equal((await post(mall, '/api/pay/mock', { orderSn:simulated.orderSn })).status, 403);
  assert.equal(affiliates.read().orders.TESTMOCK001, undefined);
  simulated.status = 'paid';
  const mockAsReal = { ...body, orderSn:simulated.orderSn, transactionId:'gateway-00000003' };
  assert.equal((await post(mall, '/api/pay/agent-confirm', mockAsReal, { 'X-Agent-Signature':sign(mockAsReal) })).status, 409);
  const third = { ...order, orderSn:'TESTORDER003', status:'pending' };
  store.orders.set(third.orderSn, third);
  const reused = { ...body, orderSn:third.orderSn };
  assert.equal((await post(mall, '/api/pay/agent-confirm', reused, { 'X-Agent-Signature':sign(reused) })).status, 409);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data/accounts.json'))).users['19999999999'].agentId, a.id);
  async function login(username) {
    const res = await post(game, '/api/agent-portal/login', { username, password:'test-password-123' });
    assert.equal(res.status, 200); return res.headers.get('set-cookie').split(';')[0];
  }
  const ca = await login('agent_a'), cb = await login('agent_b');
  const reportA = await (await fetch(game + '/api/agent-portal/me', { headers:{ Cookie:ca } })).json();
  const reportB = await (await fetch(game + '/api/agent-portal/me', { headers:{ Cookie:cb } })).json();
  assert.equal(reportA.data.orders.length, 2);
  assert.equal(reportA.data.agents[0].simulation.amount, 0);
  assert.equal(reportA.data.agents[0].verified.commission, 255);
  assert.equal(reportB.data.orders.length, 0);
  assert.equal(reportB.data.agents[0].id, b.id);
  assert.equal((await post(admin, '/api/agents/' + a.id, { enabled:false }, auth)).status, 200);
  assert.equal((await fetch(game + '/api/agent-portal/me', { headers:{ Cookie:ca } })).status, 401);
  assert.equal(affiliates.resolveInvite(a.inviteCode), null);
  assert.equal(new Affiliates(affiliates.file).read().orders.TESTORDER001.amount, 600);
  delete process.env.AGENT_PAYMENT_SECRET;
});
