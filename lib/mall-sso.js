'use strict';
/**
 * 游戏 → 商城单点登录（SSO）。
 * 游戏侧 /pay/recharge 签发短时效 ticket；商城校验后换成本域持久会话 cookie。
 * 密钥落盘在 data/.mall-sso-secret（已被 .gitignore 忽略），进程重启后会话仍有效。
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const SECRET_FILE = path.join(__dirname, '..', 'data', '.mall-sso-secret');
const COOKIE_NAME = 'stzb_mall_session';
const TICKET_TTL_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
let cachedSecret = '';

function secret() {
  if (cachedSecret) return cachedSecret;
  try { cachedSecret = fs.readFileSync(SECRET_FILE, 'utf8').trim(); } catch (_) { cachedSecret = ''; }
  if (cachedSecret.length < 32) {
    cachedSecret = crypto.randomBytes(32).toString('hex');
    try {
      fs.mkdirSync(path.dirname(SECRET_FILE), { recursive: true });
      fs.writeFileSync(SECRET_FILE, cachedSecret + '\n', { mode: 0o600 });
    } catch (_) { /* 写盘失败时仍使用本次进程内密钥 */ }
  }
  return cachedSecret;
}

function sign(payload) {
  const body = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  return body + '.' + sig;
}

function verify(token) {
  if (!token || typeof token !== 'string') return null;
  const i = token.indexOf('.');
  if (i <= 0) return null;
  const body = token.slice(0, i);
  const sig = token.slice(i + 1);
  const want = crypto.createHmac('sha256', secret()).update(body).digest('base64url');
  if (sig.length !== want.length) return null;
  try {
    if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  } catch (_) { return null; }
  let p;
  try { p = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch (_) { return null; }
  if (!p || !p.t || !p.a || !p.s || !p.e || Number(p.e) < Date.now()) return null;
  return p;
}

function issueTicket({ accountId, serverId, roleId, goodId }) {
  return sign({
    t: 'ticket',
    a: String(accountId || ''),
    s: Number(serverId) || 0,
    r: Number(roleId) || 0,
    g: Number(goodId) || 0,
    e: Date.now() + TICKET_TTL_MS,
  });
}

function issueSession({ accountId, serverId, roleId }) {
  return sign({
    t: 'session',
    a: String(accountId || ''),
    s: Number(serverId) || 0,
    r: Number(roleId) || 0,
    e: Date.now() + SESSION_TTL_MS,
  });
}

function readCookie(req, name) {
  const raw = String((req && req.headers && req.headers.cookie) || '');
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    try { return decodeURIComponent(part.slice(idx + 1).trim()); } catch (_) { return part.slice(idx + 1).trim(); }
  }
  return '';
}

function ticketOf(token) {
  const p = verify(token);
  return p && p.t === 'ticket' ? p : null;
}

function sessionOf(req) {
  const p = verify(readCookie(req, COOKIE_NAME));
  return p && p.t === 'session' ? p : null;
}

function sessionCookie(token, secure) {
  return `${COOKIE_NAME}=${encodeURIComponent(token)}; Path=/; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}; HttpOnly; SameSite=Lax${secure ? '; Secure' : ''}`;
}

module.exports = { COOKIE_NAME, issueTicket, issueSession, ticketOf, sessionOf, sessionCookie, readCookie };