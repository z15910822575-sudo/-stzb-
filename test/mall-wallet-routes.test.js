'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
test('商城充值、平台支付和余额购买完整流程', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mall-wallet-routes-'));
  t.after(() => fs.rmSync(root, { recursive:true, force:true }));
  fs.cpSync(path.resolve(__dirname, '../lib'), path.join(root,'lib'), { recursive:true });
  fs.mkdirSync(path.join(root,'data'));
  function stub(name, exports) {
    const id = require.resolve(path.join(root,'lib',name));
    require.cache[id] = { id, filename:id, loaded:true, exports };
  }
  const role = { userid:571286, name:'测试角色', level:1, res:{} };
  stub('world', { getCharacter: uid => Number(uid) === role.userid ? role : null, saveChars() {} });
  stub('mail', { send: () => ({ id:1, from:'商城', title:'奖励', time:1 }) });
  stub('tcp', { pushFramesTo() {} });
  Object.assign(process.env, { SHUJIE_PAY_PID:'2072', SHUJIE_PAY_KEY:'testkey01234567890123456789',
    SHUJIE_PAY_ORIGIN:'https://pay.test' });
  const gateway = require(path.join(root,'lib/shujiepay'));
  gateway.confirm = async () => true;
  const { attach } = require(path.join(root,'lib/http'));
  const { buildMallRouter } = require(path.join(root,'lib/routes-mall'));
  const server = http.createServer(); attach(server, buildMallRouter({}), {side:'mall',port:0});
  await new Promise(resolve => server.listen(0,'127.0.0.1',resolve));
  t.after(() => server.close());
  const base = 'http://127.0.0.1:' + server.address().port;
  let cookies = {};
  async function post(route, body, extra = {}) {
    const headers = { 'Content-Type':'application/json', Origin:'https://pay.test', 'X-Forwarded-Proto':'https',
      Cookie:Object.entries(cookies).map(([k,v])=>k+'='+v).join('; '), ...extra };
    const res = await fetch(base+route, {method:'POST', headers, body:JSON.stringify(body)});
    const c = res.headers.get('set-cookie');
    if (c) { const [k,v] = c.split(';')[0].split('='); cookies[k] = v; }
    return { status:res.status, body:await res.json() };
  }
  const scope = {accountId:'571286', serverId:1};
  async function verify(mode='verify') {
    const r = await post('/api/shujie/password-verify', {...scope, mode, password:'test123456', confirm:'test123456'});
    assert.equal(r.status,200);
  }
  async function summary() { return (await post('/api/wallet/summary',scope)).body.data; }
  async function notify(sn, money, trade) {
    const p = {pid:'2072', out_trade_no:sn, trade_no:trade, trade_status:'TRADE_SUCCESS', type:'wxpay', money};
    p.sign = gateway.sign(p, process.env.SHUJIE_PAY_KEY); p.sign_type = 'MD5';
    const r = await fetch(base+'/api/shujie/notify', {method:'POST',
      headers:{'Content-Type':'application/x-www-form-urlencoded'}, body:new URLSearchParams(p)});
    return r.text();
  }
  assert.equal((await post('/api/shujie/password-status',scope)).body.configured,false);
  await verify('setup');
  const top = await post('/api/wallet/topup',{...scope,amount:'10.00'});
  assert.equal(top.status,200);
  assert.equal((await post('/api/shujie/checkout',{orderSn:top.body.data.orderSn,type:'wxpay'})).status,200);
  assert.equal(await notify(top.body.data.orderSn,'10.00','trade001'),'success');
  assert.equal(await notify(top.body.data.orderSn,'10.00','trade001'),'success');
  assert.deepEqual(await summary(),{balance:1000,totalRecharge:1000,configured:true});
  await verify();
  const buy = await post('/api/order/create',{...scope,goodId:90002,paymentMethod:'balance'});
  assert.equal(buy.status,200); assert.equal(buy.body.data.payChannel,'balance');
  assert.deepEqual(await summary(),{balance:990,totalRecharge:1000,configured:true});
  await verify();
  const direct = await post('/api/order/create',{...scope,goodId:90002,paymentMethod:'platform'});
  assert.equal(direct.status,200);
  assert.equal((await post('/api/shujie/checkout',{orderSn:direct.body.data.orderSn,type:'wxpay'})).status,200);
  assert.equal(await notify(direct.body.data.orderSn,'0.10','trade002'),'success');
  assert.deepEqual(await summary(),{balance:990,totalRecharge:1010,configured:true});
  const saved = {...cookies}; cookies = {};
  assert.deepEqual(await summary(),{balance:0,totalRecharge:0,configured:false});
  cookies = saved;
  assert.equal((await post('/api/wallet/orders',scope)).body.data.length,3);
  assert.equal((await post('/api/wallet/topup',{...scope,amount:'5000.01'})).status,400);
});
