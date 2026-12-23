'use strict';
const fs = require('fs'), path = require('path'), crypto = require('crypto');
const store = require('./store'), world = require('./world'), servers = require('./servers');
const pay = require('./shujiepay'), auth = require('./shujie-auth'), transfer = require('./trade-transfer');
const { page } = require('./trade-page');

function createLedger(file) {
  let data;
  function read() {
    if (data) return data;
    try {
      const d = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!d || !d.listings || !d.orders || !Array.isArray(d.audit)) throw Error('invalid ledger');
      data = d;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      data = { listings: {}, orders: {}, audit: [] };
    }
    return data;
  }
  function update(fn) {
    const next = structuredClone(read()), result = fn(next);
    const tmp = file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    try {
      const fd = fs.openSync(tmp, 'wx', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(next)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, file);
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
    data = next;
    return result;
  }
  return { read, update };
}
function mount(r, cfg = {}, deps = {}) {
  const ledger = deps.ledger || createLedger(path.join(__dirname, '..', 'data', 'trade-market.json'));
  const payment = deps.payment || pay.config(), origin = payment.origin;
  const sessions = new Map(), limits = new Map(), confirming = new Map();
  const id = prefix => prefix + crypto.randomBytes(16).toString('hex');
  const hash = s => crypto.createHash('sha256').update(String(s)).digest('hex');
  const now = () => Date.now();
  const audit = (d, action, ref) => d.audit.push({ at: now(), action, ref });
  const fail = (msg, status = 400) => { const e = new Error(msg); e.public = true; e.status = status; throw e; };
  function wrapped(fn) {
    return async ctx => {
      try { return await fn(ctx); }
      catch (e) { return ctx.json({ code: e.public ? e.status : 503, msg: e.public ? e.message : '交易服务暂不可用，请稍后重试' }, e.public ? e.status : 503); }
    };
  }
  function https(ctx) {
    if (!origin || !auth.transportSecure(ctx.req) || String(ctx.req.headers.host || '').toLowerCase() !== new URL(origin).host)
      fail('请通过安全交易页面访问', 403);
    ctx.res.setHeader('Cache-Control', 'no-store');
    ctx.res.setHeader('X-Content-Type-Options', 'nosniff');
    ctx.res.setHeader('Referrer-Policy', 'no-referrer');
    ctx.res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self'; form-action 'self' https://www.shujiepay.com; frame-ancestors 'none'; base-uri 'none'");
  }
  function post(ctx) { https(ctx); if (!auth.secure(ctx.req, { origin })) fail('请求来源无效', 403); }
  function ip(ctx) {
    const remote = String(ctx.req.socket.remoteAddress || '');
    return ['127.0.0.1','::1','::ffff:127.0.0.1'].includes(remote)
      ? String(ctx.req.headers['x-forwarded-for'] || remote).split(',')[0].trim() : remote;
  }
  function limit(ctx, label, max = 20) {
    const t = now();
    for (const [k,v] of limits) if (v.until < t) limits.delete(k);
    const key = label + ':' + ip(ctx), v = limits.get(key) || { count:0, until:t+900000 };
    if (++v.count > max) fail('操作过于频繁，请稍后重试', 429);
    limits.set(key, v);
  }
  function cookie(ctx) {
    return /(?:^|;\s*)__Host-trade=([a-f0-9]{64})(?:;|$)/.exec(ctx.req.headers.cookie || '')?.[1] || '';
  }
  function current(ctx) {
    const key = hash(cookie(ctx)), s = sessions.get(key);
    if (!s || s.expires < now() || !transfer.sourceOf(store, s.uid)) { sessions.delete(key); return null; }
    return s;
  }
  function requireUser(ctx) { const s = current(ctx); if (!s) fail('请先登录游戏账号', 401); return s; }
  function clearUser(uid) { for (const [k,s] of sessions) if (String(s.uid) === String(uid)) sessions.delete(k); }
  function roles(uid) {
    return servers.list().map((s, i) => {
      const c = world.getCharacter(uid, i+1);
      return c && c.createTime ? { serverId:s.id, serverName:s.name, name:String(c.name || '角色'), level:Number(c.level) || 0 } : null;
    }).filter(Boolean);
  }
  function publicListing(l) {
    return { id:l.id, title:l.title, description:l.description, cents:l.cents, roles:l.roles,
      createdAt:l.createdAt, status:l.status };
  }
  function orderView(o, uid) {
    const l = ledger.read().listings[o.listingId];
    return { id:o.id, listingId:o.listingId, title:l?.title || '账号交易', cents:o.cents, status:o.status,
      side:String(o.sellerUid) === String(uid) ? 'seller' : 'buyer', createdAt:o.createdAt, paymentType:o.paymentType };
  }
  function recover() {
    const pending = Object.values(ledger.read().orders).filter(o => o.status === 'transferring');
    if (!pending.length) return;
    ledger.update(d => {
      for (const p of pending) {
        const o = d.orders[p.id], l = d.listings[o.listingId];
        const u = store.findByPhone(o.targetPhone || '');
        if (u && String(u.sdkuid) === String(o.sellerUid)) {
          o.status = 'delivered'; o.deliveredAt = now(); if (l) l.status = 'sold';
          audit(d, 'delivered_recovered', o.id);
        } else o.status = 'seller_confirmed';
        delete o.targetPhone;
      }
    });
  }
  function admin(ctx) {
    https(ctx);
    const expected = cfg.adminAuth;
    if (!expected || !expected.user || !expected.pass) fail('管理员入口未配置', 503);
    const match = /^Basic ([A-Za-z0-9+/=]+)$/.exec(ctx.req.headers.authorization || '');
    let decoded = '';
    try { if (match) decoded = Buffer.from(match[1], 'base64').toString('utf8'); } catch (_) {}
    if (!transfer.equal(decoded, expected.user + ':' + expected.pass)) {
      limit(ctx, 'admin', 60);
      ctx.res.setHeader('WWW-Authenticate', 'Basic realm="Trade Admin", charset="UTF-8"');
      fail('需要管理员认证', 401);
    }
  }
  function textField(v, max) { return String(v || '').trim().slice(0, max); }
  r.get('/trade', wrapped(ctx => {
    if (origin && !auth.transportSecure(ctx.req)) return ctx.redirect(origin + '/trade/');
    https(ctx); return ctx.html(page(false));
  }));
  r.get('/trade/admin', wrapped(ctx => { admin(ctx); return ctx.html(page(true)); }));
  r.get('/trade/api/catalog', wrapped(ctx => {
    https(ctx); recover();
    const listings = Object.values(ledger.read().listings).filter(l => l.status === 'active')
      .sort((a,b) => b.createdAt-a.createdAt).map(publicListing);
    return ctx.json({ code:200, data:listings, paymentEnabled:payment.enabled });
  }));
  r.post('/trade/api/action', wrapped(ctx => {
    post(ctx); recover();
    const b = ctx.body || {}, action = String(b.action || '');
    if (action === 'login') {
      limit(ctx, 'login', 20);
      const user = transfer.authenticate(store, String(b.phone || '').trim(), b.password);
      if (!user) fail('账号或密码错误，内置共享账号不可交易', 401);
      for (const [k,s] of sessions) if (s.expires < now()) sessions.delete(k);
      if (sessions.size >= 10000) fail('登录服务繁忙，请稍后重试', 503);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(hash(token), { uid:String(user.sdkuid), expires:now()+12*3600000 });
      ctx.res.setHeader('Set-Cookie', '__Host-trade=' + token + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=43200');
      return ctx.json({ code:200 });
    }
    if (action === 'logout') {
      sessions.delete(hash(cookie(ctx)));
      ctx.res.setHeader('Set-Cookie', '__Host-trade=; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=0');
      return ctx.json({ code:200 });
    }
    if (action === 'me') {
      const user = current(ctx);
      if (!user) return ctx.json({ code:200, data:null });
      const d = ledger.read();
      return ctx.json({ code:200, data:{ uid:user.uid, roles:roles(user.uid),
        listings:Object.values(d.listings).filter(l => l.sellerUid === user.uid).map(publicListing),
        orders:Object.values(d.orders).filter(o => o.sellerUid === user.uid || o.buyerUid === user.uid)
          .sort((a,b) => b.createdAt-a.createdAt).map(o => orderView(o,user.uid)) } });
    }
    const user = requireUser(ctx), uid = user.uid;
    if (action === 'list') {
      limit(ctx, 'list', 20);
      const title = textField(b.title, 40), description = textField(b.description, 600), contact = textField(b.contact, 120);
      const cents = pay.cents(String(b.price || ''));
      const rs = roles(uid);
      if (!title || !description || !contact || !rs.length || cents == null || cents < 10 || cents > 500000)
        fail('请填写标题、描述、私密结算联系方式及 0.10 至 5000 元价格，账号需有已创建角色');
      const listing = ledger.update(d => {
        if (Object.values(d.listings).some(l => l.sellerUid === uid && ['pending','active','reserved'].includes(l.status)))
          fail('该账号已有待审核、在售或交易中的商品');
        const l = { id:id('L'), sellerUid:uid, title, description, contact, cents, roles:rs, status:'pending', createdAt:now() };
        d.listings[l.id] = l; audit(d,'listing_submitted',l.id); return l;
      });
      return ctx.json({ code:200, data:publicListing(listing) });
    }
    if (action === 'withdraw') {
      ledger.update(d => {
        const l = d.listings[String(b.id || '')];
        if (!l || l.sellerUid !== uid || !['pending','active','rejected'].includes(l.status)) fail('商品当前不可撤下');
        l.status = 'withdrawn'; audit(d,'listing_withdrawn',l.id);
      });
      return ctx.json({ code:200 });
    }
    if (action === 'buy') {
      limit(ctx, 'buy', 20);
      if (!payment.enabled || !['wxpay','alipay'].includes(b.type)) fail('支付方式不可用');
      const order = ledger.update(d => {
        const l = d.listings[String(b.id || '')];
        if (!l || l.status !== 'active' || l.sellerUid === uid) fail('商品不可购买', 409);
        const o = { id:id('TR'), listingId:l.id, sellerUid:l.sellerUid, buyerUid:uid, cents:l.cents,
          price:l.cents/100, paymentProvider:'shujie', paymentType:b.type, status:'awaiting_payment', createdAt:now() };
        d.orders[o.id] = o; l.status = 'reserved'; l.orderId = o.id; audit(d,'order_created',o.id); return o;
      });
      const fields = { pid:payment.pid, type:order.paymentType, out_trade_no:order.id,
        notify_url:origin + '/trade/api/payment/notify', return_url:origin + '/trade/?order=' + order.id,
        name:'率土之滨账号交易', money:(order.cents/100).toFixed(2) };
      fields.sign = pay.sign(fields, payment.key); fields.sign_type = 'MD5';
      return ctx.json({ code:200, data:{ orderId:order.id, url:'https://www.shujiepay.com/submit.php', fields } });
    }
    if (action === 'seller_confirm') {
      limit(ctx, 'confirm', 20);
      const verified = transfer.authenticate(store, String(b.phone || '').trim(), b.password);
      if (!verified || String(verified.sdkuid) !== uid) fail('请重新核验卖家游戏账号', 401);
      ledger.update(d => {
        const o = d.orders[String(b.id || '')];
        if (!o || o.sellerUid !== uid || o.status !== 'paid') fail('订单当前不可确认交付', 409);
        o.status = 'seller_confirmed'; o.confirmedAt = now(); audit(d,'seller_confirmed',o.id);
      });
      return ctx.json({ code:200 });
    }
    if (action === 'deliver') {
      limit(ctx, 'deliver', 20);
      const o = ledger.read().orders[String(b.id || '')];
      const phone = String(b.newPhone || '').trim();
      if (!o || o.buyerUid !== uid || o.status !== 'seller_confirmed') fail('订单当前不可交付', 409);
      if (!/^[0-9]{6,20}$/.test(phone) || typeof b.newPassword !== 'string' || b.newPassword.length < 8 || b.newPassword.length > 128 || store.findByPhone(phone))
        fail('新登录账号须为未注册的 6 至 20 位数字，密码须为 8 至 128 位');
      ledger.update(d => {
        const row = d.orders[o.id]; row.status = 'transferring'; row.targetPhone = phone; audit(d,'transfer_started',o.id);
      });
      try { transfer.transfer(store, o.sellerUid, phone, b.newPassword, deps.transfer); }
      catch (e) {
        if (String(store.findByPhone(phone)?.sdkuid) === String(o.sellerUid)) clearUser(o.sellerUid);
        recover(); fail(e.message === '游戏账号保存失败，请稍后重试' ? e.message : '账号交付失败，请联系管理员', 409);
      }
      clearUser(o.sellerUid);
      recover();
      return ctx.json({ code:200, msg:'账号已交付，请使用新账号登录游戏' });
    }
    fail('未知操作');
  }));
  const notify = wrapped(async ctx => {
    const raw = ctx.req.method === 'GET' ? ctx.url.searchParams : new URLSearchParams(ctx.rawBody || '');
    const p = Object.create(null);
    for (const [k,v] of raw) { if (Object.hasOwn(p,k)) return ctx.text('fail', undefined, 400); p[k] = v; }
    const o = ledger.read().orders[String(p.out_trade_no || '')];
    if (!payment.enabled || !o || !pay.verify(p,payment.key)) return ctx.text('fail', undefined, 400);
    const key = o.id + ':' + p.trade_no;
    let job = confirming.get(key);
    if (!job) { job = pay.confirm(p, { ...o, orderSn:o.id }, payment); confirming.set(key, job); }
    try {
      if (!await job) return ctx.text('fail', undefined, 503);
      ledger.update(d => {
        const row = d.orders[o.id], l = d.listings[row.listingId];
        if (row.tradeNo) { if (row.tradeNo !== p.trade_no) fail('支付流水冲突', 409); return; }
        if (Object.values(d.orders).some(x => x.tradeNo === p.trade_no)) fail('支付流水已使用', 409);
        row.tradeNo = p.trade_no; row.paidAt = now();
        if (row.status === 'awaiting_payment' && l?.orderId === row.id && l.status === 'reserved') row.status = 'paid';
        else row.status = 'payment_review';
        audit(d,'payment_verified',row.id);
      });
      return ctx.text('success');
    } finally { confirming.delete(key); }
  });
  r.get('/trade/api/payment/notify', notify);
  r.post('/trade/api/payment/notify', notify);
  r.get('/trade/admin/data', wrapped(ctx => {
    admin(ctx); recover();
    const d = ledger.read();
    return ctx.json({ code:200, data:{ listings:Object.values(d.listings), orders:Object.values(d.orders) } });
  }));
  r.post('/trade/admin/action', wrapped(ctx => {
    post(ctx); admin(ctx); recover(); limit(ctx, 'admin-action', 120);
    const b = ctx.body || {};
    ledger.update(d => {
      const l = d.listings[String(b.id || '')], o = d.orders[String(b.id || '')];
      if (b.action === 'approve' || b.action === 'reject') {
        if (!l || l.status !== 'pending') fail('商品状态已变化', 409);
        if (b.action === 'approve') {
          if (!transfer.sourceOf(store,l.sellerUid)) fail('卖家账号不可交易');
          l.roles = roles(l.sellerUid); if (!l.roles.length) fail('账号没有角色');
        }
        l.status = b.action === 'approve' ? 'active' : 'rejected';
      } else if (b.action === 'cancel_unpaid') {
        if (!o || o.status !== 'awaiting_payment' || b.confirmed !== true) fail('请先在线下核对平台未付款');
        o.status = 'cancelled'; const item = d.listings[o.listingId];
        if (item?.orderId === o.id) { item.status = 'active'; delete item.orderId; }
      } else if (b.action === 'refund_record') {
        if (!o || !['paid','seller_confirmed','payment_review'].includes(o.status) || !textField(b.reference,100))
          fail('请填写已完成的退款流水号');
        o.status = 'refunded'; o.refundReference = textField(b.reference,100);
        const item = d.listings[o.listingId];
        if (item?.orderId === o.id) { item.status = 'active'; delete item.orderId; }
      } else if (b.action === 'payout_record') {
        if (!o || o.status !== 'delivered' || o.payoutReference || !textField(b.reference,100))
          fail('请填写已完成的卖家结算流水号');
        o.payoutReference = textField(b.reference,100); o.paidOutAt = now();
      } else fail('未知管理操作');
      audit(d, String(b.action), String(b.id));
    });
    return ctx.json({ code:200 });
  }));
}
module.exports = { mount, createLedger };
