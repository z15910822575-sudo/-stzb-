'use strict';
// 支付密码按浏览器支付档案和角色保存。首次设置不需要游戏账号密码。
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

function transportSecure(req) {
  const ip = String(req.socket.remoteAddress || '');
  const loopback = ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(ip);
  return !!req.socket.encrypted || (loopback && req.headers['x-forwarded-proto'] === 'https');
}
function secure(req, cfg) {
  return !!cfg.origin && transportSecure(req) && req.headers.origin === cfg.origin;
}
function cookie(req, name) {
  const m = new RegExp('(?:^|;\\s*)' + name + '=([a-f0-9]{64})(?:;|$)').exec(req.headers.cookie || '');
  return m ? m[1] : '';
}
function digest(s) { return crypto.createHash('sha256').update(s).digest('hex'); }
function setCookie(res, name, value, age) {
  res.setHeader('Set-Cookie', name + '=' + value + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + age);
}
function derive(password, salt) {
  return new Promise((resolve, reject) => crypto.scrypt(password, salt, 32, (err, key) => err ? reject(err) : resolve(key)));
}
function createPayAuth(file = path.join(__dirname, '..', 'data', 'payment-passwords.json')) {
  const sessions = new Map(), attempts = new Map();
  let records, active = 0;
  function load() {
    if (records) return records;
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('invalid payment profiles');
      records = parsed;
    } catch (e) {
      if (e.code !== 'ENOENT') throw e;
      records = Object.create(null);
    }
    return records;
  }
  function save(next) {
    const tmp = file + '.tmp-' + crypto.randomBytes(8).toString('hex');
    try {
      fs.writeFileSync(tmp, JSON.stringify(next), { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, file);
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
    records = next;
  }
  function scopeOf(uid, sid) {
    const u = String(uid || ''), s = String(sid || '');
    return /^\d{1,16}$/.test(u) && /^\d{1,10}$/.test(s) ? u + ':' + s : '';
  }
  function profileOf(req) {
    const token = cookie(req, '__Host-pay-profile');
    return token ? digest(token) : '';
  }
  function recordKey(profile, scope) { return profile + ':' + scope; }
  function status(ctx, cfg) {
    if (!cfg.enabled || !secure(ctx.req, cfg)) return ctx.json({ code: 403, msg: '请使用安全支付页面' }, 403);
    const b = ctx.body || {}, scope = scopeOf(b.accountId, b.serverId);
    if (!scope) return ctx.json({ code: 400, msg: '角色信息无效' }, 400);
    let profile = profileOf(ctx.req);
    if (!profile) {
      const token = crypto.randomBytes(32).toString('hex');
      profile = digest(token);
      setCookie(ctx.res, '__Host-pay-profile', token, 31536000);
    }
    try {
      return ctx.json({ code: 200, configured: !!load()[recordKey(profile, scope)] });
    } catch (_) { return ctx.json({ code: 503, msg: '支付密码服务暂不可用' }, 503); }
  }
  async function authenticate(ctx, cfg) {
    if (!cfg.enabled || !secure(ctx.req, cfg)) return ctx.json({ code: 403, msg: '请使用安全支付页面' }, 403);
    const b = ctx.body || {}, scope = scopeOf(b.accountId, b.serverId), profile = profileOf(ctx.req);
    const password = typeof b.password === 'string' ? b.password : '';
    if (!scope || !profile) return ctx.json({ code: 400, msg: '请重新打开商城确认支付' }, 400);
    if (password.length < 6 || password.length > 64)
      return ctx.json({ code: 400, msg: '支付密码须为 6 至 64 位' }, 400);
    const key = recordKey(profile, scope), now = Date.now();
    for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    for (const [k, v] of sessions) if (v.expires < now) sessions.delete(k);
    const attempt = attempts.get(key) || { count: 0, until: now + 15 * 60 * 1000 };
    if (attempt.count >= 10 || active >= 4) return ctx.json({ code: 429, msg: '尝试次数过多，请稍后重试' }, 429);
    attempt.count++; attempts.set(key, attempt); active++;
    try {
      const old = load()[key];
      if (b.mode === 'setup') {
        if (old) return ctx.json({ code: 409, msg: '支付密码已设置，请输入支付密码' }, 409);
        if (password !== b.confirm) return ctx.json({ code: 400, msg: '两次支付密码不一致' }, 400);
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = (await derive(password, salt)).toString('hex');
        // 防止并发首次设置覆盖已有密码。
        if (load()[key]) return ctx.json({ code: 409, msg: '支付密码已设置，请输入支付密码' }, 409);
        save({ ...load(), [key]: { salt, hash } });
      } else {
        if (!old) return ctx.json({ code: 409, msg: '请先设置支付密码' }, 409);
        const actual = await derive(password, old.salt);
        const expected = Buffer.from(old.hash, 'hex');
        if (expected.length !== actual.length || !crypto.timingSafeEqual(actual, expected))
          return ctx.json({ code: 401, msg: '支付密码错误' }, 401);
      }
      attempts.delete(key);
      const token = crypto.randomBytes(32).toString('hex');
      sessions.set(token, { scope, profile, expires: now + 30 * 60 * 1000 });
      setCookie(ctx.res, '__Host-shujie', token, 1800);
      return ctx.json({ code: 200, msg: 'ok' });
    } catch (_) {
      return ctx.json({ code: 503, msg: '支付密码服务暂不可用' }, 503);
    } finally { active--; }
  }
  function owner(ctx, cfg, uid, sid, orderSn = '') {
    if (!cfg.enabled || !secure(ctx.req, cfg)) return '';
    const token = cookie(ctx.req, '__Host-shujie'), s = sessions.get(token);
    if (!s || s.expires < Date.now() || s.scope !== scopeOf(uid, sid) || s.profile !== profileOf(ctx.req) || (s.orderSn || '') !== orderSn) return '';
    return s.profile;
  }
  function bindOrder(ctx, cfg, uid, sid, orderSn) {
    const profile = owner(ctx, cfg, uid, sid);
    if (!profile || !orderSn) return '';
    sessions.get(cookie(ctx.req, '__Host-shujie')).orderSn = orderSn;
    return profile;
  }
  function profileScope(ctx, cfg, uid, sid) {
    if (!cfg.enabled || !secure(ctx.req, cfg)) return '';
    const profile = profileOf(ctx.req), scope = scopeOf(uid, sid);
    if (!profile || !scope) return '';
    try { return load()[recordKey(profile, scope)] ? recordKey(profile, scope) : ''; }
    catch (_) { return ''; }
  }
  function exportProfile(ctx, cfg) {
    const b = ctx.body || {};
    if (!owner(ctx, cfg, b.accountId, b.serverId)) return ctx.json({ code: 403, msg: '请先验证支付密码' }, 403);
    ctx.res.setHeader('Cache-Control', 'no-store');
    return ctx.json({ code: 200, recoveryCode: cookie(ctx.req, '__Host-pay-profile') });
  }
  async function restoreProfile(ctx, cfg) {
    if (!cfg.enabled || !secure(ctx.req, cfg)) return ctx.json({ code: 403, msg: '请使用安全支付页面' }, 403);
    const b = ctx.body || {}, scope = scopeOf(b.accountId, b.serverId);
    const token = String(b.recoveryCode || '').trim().toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    if (!scope || !/^[a-f0-9]{64}$/.test(token) || password.length < 6 || password.length > 64)
      return ctx.json({ code: 400, msg: '找回码或支付密码格式错误' }, 400);
    const key = recordKey(digest(token), scope), now = Date.now();
    for (const [k, v] of attempts) if (v.until < now) attempts.delete(k);
    const a = attempts.get(key) || { count: 0, until: now + 900000 };
    if (a.count >= 10 || active >= 4) return ctx.json({ code: 429, msg: '尝试次数过多，请稍后重试' }, 429);
    a.count++; attempts.set(key, a); active++;
    try {
      const old = load()[key];
      if (!old) return ctx.json({ code: 401, msg: '找回码或支付密码错误' }, 401);
      const actual = await derive(password, old.salt), expected = Buffer.from(old.hash, 'hex');
      if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected))
        return ctx.json({ code: 401, msg: '找回码或支付密码错误' }, 401);
      attempts.delete(key);
      setCookie(ctx.res, '__Host-pay-profile', token, 31536000);
      return ctx.json({ code: 200, msg: '支付档案已恢复' });
    } catch (_) { return ctx.json({ code: 503, msg: '支付密码服务暂不可用' }, 503); }
    finally { active--; }
  }
  return { status, authenticate, owner, bindOrder, profileScope, exportProfile, restoreProfile };
}
module.exports = { transportSecure, secure, createPayAuth, ...createPayAuth() };
