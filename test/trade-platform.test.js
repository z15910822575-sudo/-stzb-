'use strict';
const test = require('node:test'), assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http');
test('交易审核、支付去重、交付与旧会话撤销', async t => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'trade-test-'));
  t.after(() => fs.rmSync(root, {recursive:true,force:true}));
  fs.cpSync(path.resolve(__dirname,'../lib'),path.join(root,'lib'),{recursive:true});
  fs.mkdirSync(path.join(root,'data'));
  function stub(name, exports) {
    const id=require.resolve(path.join(root,'lib',name)); require.cache[id]={id,filename:id,loaded:true,exports};
  }
  const roles=new Map();
  stub('world',{getCharacter:(uid,sid)=>roles.get(String(uid)+':'+sid)||null});
  let disconnected=[];
  stub('tcp',{disconnectAccount:uid=>disconnected.push(String(uid))});
  Object.assign(process.env,{SHUJIE_PAY_PID:'2072',SHUJIE_PAY_KEY:'testkey01234567890123456789',SHUJIE_PAY_ORIGIN:'https://pay.test'});
  const pay=require(path.join(root,'lib/shujiepay'));pay.confirm=async()=>true;
  const store=require(path.join(root,'lib/store'));
  const seller=store.createUser('19900000001','seller-password');
  const buyer=store.createUser('19900000002','buyer-password');
  roles.set(seller.sdkuid+':1',{createTime:1,name:'卖家角色',level:30});
  const oldSession=store.createSession(seller.sdkuid,'device');
  const oldToken=store.issueToken(seller.sdkuid,'device').token;
  const tcpState=require(path.join(root,'lib/tcp-session-state'));
  tcpState.bind('old-connection-token-123456789',seller.sdkuid,1);
  const {Router,attach}=require(path.join(root,'lib/http'));
  const r=new Router('test');require(path.join(root,'lib/trade-platform')).mount(r,
    {adminAuth:{user:'admin',pass:'test-admin-pass'}},
    {payment:{enabled:true,origin:'https://pay.test',pid:'2072',key:process.env.SHUJIE_PAY_KEY}});
  const server=http.createServer();attach(server,r,{side:'test',port:0});
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));t.after(()=>server.close());
  const base='http://127.0.0.1:'+server.address().port;
  function send(route, method, headers, body) {
    return new Promise((resolve,reject)=>{
      const req=http.request(base+route,{method,headers:{Host:'pay.test',...headers}},res=>{
        let text='';res.on('data',x=>text+=x);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,text}));
      });req.on('error',reject);req.end(body);
    });
  }
  const common={Origin:'https://pay.test','X-Forwarded-Proto':'https','Content-Type':'application/json'};
  async function post(route,body,cookie='',admin=false) {
    const headers={...common,Cookie:cookie};
    if(admin)headers.Authorization='Basic '+Buffer.from('admin:test-admin-pass').toString('base64');
    const res=await send(route,'POST',headers,JSON.stringify(body));
    const c=res.headers['set-cookie']?.[0].split(';')[0];
    return {status:res.status,body:JSON.parse(res.text),cookie:c};
  }
  const act=(action,body,c='')=>post('/trade/api/action',{action,...body},c);
  assert.equal((await act('login',{phone:'0',password:'0'})).status,401);
  const sl=await act('login',{phone:'19900000001',password:'seller-password'});
  const bl=await act('login',{phone:'19900000002',password:'buyer-password'});
  assert.equal(sl.status,200);assert.equal(bl.status,200);
  const listed=await act('list',{title:'测试账号',description:'三队',contact:'private-contact',price:'10.00'},sl.cookie);
  const lid=listed.body.data.id;
  assert.equal((await post('/trade/admin/action',{action:'approve',id:lid})).status,401);
  assert.equal((await post('/trade/admin/action',{action:'approve',id:lid},'',true)).status,200);
  assert.equal((await act('buy',{id:lid,type:'wxpay'},sl.cookie)).status,409);
  const bought=await act('buy',{id:lid,type:'wxpay'},bl.cookie);
  assert.equal(bought.status,200);
  assert.equal((await act('buy',{id:lid,type:'wxpay'},bl.cookie)).status,409);
  const oid=bought.body.data.orderId;
  const p={pid:'2072',type:'wxpay',out_trade_no:oid,trade_no:'trade-test-001',trade_status:'TRADE_SUCCESS',money:'10.00'};
  p.sign=pay.sign(p,process.env.SHUJIE_PAY_KEY);p.sign_type='MD5';
  async function notify() {
    return (await send('/trade/api/payment/notify?'+new URLSearchParams(p),'GET',{},null)).text;
  }
  assert.equal(await notify(),'success');assert.equal(await notify(),'success');
  assert.equal((await act('deliver',{id:oid,newPhone:'19900000003',newPassword:'new-password-123'},bl.cookie)).status,409);
  assert.equal((await act('seller_confirm',{id:oid,phone:'19900000001',password:'seller-password'},sl.cookie)).status,200);
  assert.equal((await act('deliver',{id:oid,newPhone:'19900000003',newPassword:'new-password-123'},bl.cookie)).status,200);
  assert.equal(store.findByPhone('19900000001'),undefined);
  assert.equal(store.findByPhone('19900000003').sdkuid,seller.sdkuid);
  assert.equal(store.sdkuidByCredential(oldSession),null);
  assert.equal(store.sdkuidByCredential(oldToken),null);
  assert.equal(tcpState.find('old-connection-token-123456789',1),null);
  assert.deepEqual(disconnected,[seller.sdkuid]);
  assert.equal((await act('me',{},sl.cookie)).body.data,null);
  assert.equal((await act('login',{phone:'19900000001',password:'seller-password'})).status,401);
  assert.equal((await act('login',{phone:'19900000003',password:'new-password-123'})).status,200);
  assert.equal((await post('/trade/admin/action',{action:'payout_record',id:oid,reference:'manual-001'},'',true)).status,200);
});
