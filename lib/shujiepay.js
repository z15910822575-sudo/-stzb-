'use strict';
// 数捷 PAY V1。密钥仅由服务端环境变量提供。
const crypto = require('crypto');
const GATEWAY = 'https://www.shujiepay.com';
function config(env = process.env) {
  const pid = String(env.SHUJIE_PAY_PID || '');
  const key = String(env.SHUJIE_PAY_KEY || '');
  let origin = '';
  try {
    const u = new URL(env.SHUJIE_PAY_ORIGIN || '');
    if (u.protocol === 'https:' && !u.username && !u.password &&
        u.pathname === '/' && !u.search && !u.hash &&
        !/^(localhost|127\.|0\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(u.hostname)) origin = u.origin;
  } catch (_) {}
  return { pid, key, origin, enabled: /^\d+$/.test(pid) && /^[A-Za-z0-9]{16,128}$/.test(key) && !!origin };
}
function canonical(p) {
  return Object.keys(p).filter(k => k !== 'sign' && k !== 'sign_type' &&
    typeof p[k] === 'string' && p[k] !== '').sort().map(k => k + '=' + p[k]).join('&');
}
function sign(p, key) {
  return crypto.createHash('md5').update(canonical(p) + key, 'utf8').digest('hex');
}
function verify(p, key) {
  if (!p || p.sign_type !== 'MD5' || !/^[a-f0-9]{32}$/i.test(p.sign || '')) return false;
  return crypto.timingSafeEqual(Buffer.from(p.sign.toLowerCase(), 'hex'), Buffer.from(sign(p, key), 'hex'));
}
function cents(s) {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(String(s))) return null;
  const [a, b = ''] = String(s).split('.');
  return Number(a) * 100 + Number(b.padEnd(2, '0'));
}
function checkout(o, type, cfg) {
  if (!cfg.enabled || !['wxpay', 'alipay'].includes(type)) throw new Error('支付通道不可用');
  const amount = Math.round(Number(o.price) * 100);
  if (!Number.isSafeInteger(amount) || amount <= 0) throw new Error('订单金额无效');
  const p = { pid: cfg.pid, type, out_trade_no: o.orderSn,
    notify_url: cfg.origin + '/api/shujie/notify',
    return_url: cfg.origin + '/api/shujie/return?order=' + encodeURIComponent(o.orderSn),
    name: String(o.name || '商城商品').slice(0, 40), money: (amount / 100).toFixed(2) };
  p.sign = sign(p, cfg.key);
  p.sign_type = 'MD5';
  return { url: GATEWAY + '/submit.php', fields: p };
}
// 回调验签后再通过平台查询接口确认，查询失败时让平台重试。
async function confirm(p, o, cfg, fetchImpl = fetch) {
  if (!cfg.enabled || !verify(p, cfg.key) || !o || o.paymentProvider !== 'shujie' ||
      p.pid !== cfg.pid || p.out_trade_no !== o.orderSn || p.trade_status !== 'TRADE_SUCCESS' ||
      !/^[A-Za-z0-9_-]{1,100}$/.test(p.trade_no || '') ||
      cents(p.money) !== Math.round(Number(o.price) * 100) ||
      !['wxpay', 'alipay'].includes(p.type) || p.type !== o.paymentType) return false;
  const u = new URL(GATEWAY + '/api.php');
  u.search = new URLSearchParams({ act: 'order', pid: cfg.pid, key: cfg.key, out_trade_no: o.orderSn }).toString();
  const res = await fetchImpl(u, { redirect: 'error', signal: AbortSignal.timeout(10000) });
  if (!res.ok) return false;
  const q = await res.json();
  return Number(q.code) === 1 && Number(q.status) === 1 && String(q.pid) === cfg.pid &&
    String(q.out_trade_no) === o.orderSn && String(q.trade_no) === p.trade_no &&
    cents(q.money) === Math.round(Number(o.price) * 100) && String(q.type) === o.paymentType;
}
module.exports = { config, canonical, sign, verify, cents, checkout, confirm };
