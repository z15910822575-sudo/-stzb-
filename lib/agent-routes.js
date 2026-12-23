'use strict';
const fs = require('fs');
const path = require('path');
const { affiliates } = require('./agent-affiliates');
const store = require('./store');
const PUB = path.join(__dirname, '..', 'public');
const COOKIE = 'stzb_agent';
function cookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === COOKIE) return v.join('=');
  }
  return '';
}
function setCookie(ctx, token) {
  const secure = !!ctx.req.socket.encrypted || String(ctx.req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  ctx.res.setHeader('Set-Cookie', COOKIE + '=' + (token || '') + '; Path=/api/agent-portal; HttpOnly; SameSite=Strict; Max-Age=' +
    (token ? 43200 : 0) + (secure ? '; Secure' : ''));
}
function sameRequest(ctx) {
  if (ctx.req.headers['x-agent-request'] !== '1' || !/^application\/json\b/i.test(ctx.req.headers['content-type'] || '')) return false;
  if (ctx.req.headers['sec-fetch-site'] === 'cross-site') return false;
  const origin = ctx.req.headers.origin;
  if (!origin) return false;
  try { return new URL(origin).host === ctx.req.headers.host; } catch (_) { return false; }
}
function json(ctx, data, status = 200) {
  ctx.res.setHeader('Cache-Control', 'no-store');
  return ctx.json(data, status);
}
function serve(file, type) {
  return ctx => {
    ctx.res.setHeader('Cache-Control', 'no-store');
    return ctx.text(fs.readFileSync(path.join(PUB, file), 'utf8'), type);
  };
}
function mutate(ctx, fn) {
  if (!sameRequest(ctx)) return json(ctx, { ok: false, error: '请求来源无效' }, 403);
  try { return json(ctx, { ok: true, data: fn(ctx.body || {}) }); }
  catch (e) { return json(ctx, { ok: false, error: e.message }, 400); }
}
function offset(ctx) { const n = Number(ctx.query.offset || 0); return Number.isSafeInteger(n) && n >= 0 ? n : 0; }
function addAdminRoutes(r, cfg) {
  const guard = ctx => {
    if (!cfg.adminAuth) { json(ctx, { ok: false, error: '请先启用管理员鉴权' }, 503); return false; }
    return true;
  };
  r.get('/api/finance/overview', ctx => {
    if (!guard(ctx)) return;
    return json(ctx, { ok:true, data:affiliates.financeOverview() });
  });
  r.get('/api/agents', ctx => {
    if (!guard(ctx)) return;
    const report = affiliates.report(store.users, null, offset(ctx));
    return json(ctx, { ok: true, data: report, portalUrl: process.env.AGENT_PORTAL_URL || '' });
  });
  r.post('/api/agents', ctx => { if (guard(ctx)) return mutate(ctx, b => affiliates.create(b)); });
  r.post('/api/agents/:id', ctx => { if (guard(ctx)) return mutate(ctx, b => affiliates.update(ctx.params.id, b)); });
}
function addPortalRoutes(r) {
  r.get('/agent-portal', serve('agent-portal.html', 'text/html; charset=utf-8'));
  r.get('/agent-portal.js', serve('agent-portal.js', 'application/javascript; charset=utf-8'));
  r.get('/agent-portal.css', serve('agent-portal.css', 'text/css; charset=utf-8'));
  r.post('/api/agent-portal/login', async ctx => {
    if (!sameRequest(ctx)) return json(ctx, { ok: false, error: '请求来源无效' }, 403);
    const b = ctx.body || {};
    const ip = ctx.req.socket.remoteAddress || 'unknown';
    const result = await affiliates.login(b.username, b.password, ip);
    if (result && result.limited) return json(ctx, { ok: false, error: '尝试次数过多，请稍后重试' }, 429);
    if (!result) return json(ctx, { ok: false, error: '账号或密码错误，或账号已停用' }, 401);
    affiliates.logout(cookie(ctx.req));
    setCookie(ctx, result.token);
    return json(ctx, { ok: true });
  });
  r.get('/api/agent-portal/me', ctx => {
    const a = affiliates.session(cookie(ctx.req));
    if (!a) return json(ctx, { ok: false, error: '请登录代理后台' }, 401);
    return json(ctx, { ok: true, data: affiliates.report(store.users, a.id, offset(ctx)) });
  });
  r.post('/api/agent-portal/logout', ctx => {
    if (!sameRequest(ctx)) return json(ctx, { ok: false, error: '请求来源无效' }, 403);
    affiliates.logout(cookie(ctx.req)); setCookie(ctx, ''); return json(ctx, { ok: true });
  });
}
module.exports = { addAdminRoutes, addPortalRoutes };
