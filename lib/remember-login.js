'use strict';
// Persistent, revocable device login credentials. The browser receives only a
// random token. The file contains token digests, never the token or password.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const COOKIE = 'stzb_remember';
const TTL = 30 * 24 * 3600;
const FILE = path.join(__dirname, '..', 'data', 'remember_logins.json');
const digest = token => crypto.createHash('sha256').update(token).digest('hex');
const tag = (token, password) => crypto.createHmac('sha256', token).update(String(password)).digest('hex');

class RememberLogins {
  constructor(file = FILE, clock = () => Math.floor(Date.now() / 1000)) {
    this.file = file;
    this.clock = clock;
  }

  read() {
    try {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      return data && typeof data === 'object' && !Array.isArray(data) ? data : {};
    } catch (e) {
      if (e.code === 'ENOENT') return {};
      throw e;
    }
  }

  write(data) {
    const now = this.clock();
    for (const [key, row] of Object.entries(data)) {
      if (!row || Number(row.expiresAt) <= now) delete data[key];
    }
    const tmp = this.file + '.' + crypto.randomBytes(8).toString('hex') + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, this.file);
    } finally {
      if (fs.existsSync(tmp)) fs.unlinkSync(tmp);
    }
  }

  issue(phone, user, previousToken) {
    const data = this.read();
    if (this.validToken(previousToken)) delete data[digest(previousToken)];
    const token = crypto.randomBytes(32).toString('hex');
    data[digest(token)] = {
      phone: String(phone), sdkuid: String(user.sdkuid),
      passwordTag: tag(token, user.password), expiresAt: this.clock() + TTL,
    };
    this.write(data);
    return token;
  }

  validToken(token) { return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token); }

  resolve(token, findUser) {
    if (!this.validToken(token)) return null;
    let row;
    try { row = this.read()[digest(token)]; } catch (_) { return null; }
    if (!row || Number(row.expiresAt) <= this.clock()) return null;
    const user = findUser(row.phone);
    if (!user || String(user.sdkuid) !== String(row.sdkuid)) return null;
    const expected = Buffer.from(tag(token, user.password), 'hex');
    const actual = Buffer.from(String(row.passwordTag || ''), 'hex');
    if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return null;
    return { phone: row.phone, user };
  }

  revoke(token) {
    if (!this.validToken(token)) return;
    const data = this.read();
    if (Object.prototype.hasOwnProperty.call(data, digest(token))) {
      delete data[digest(token)];
      this.write(data);
    }
  }
}

function readCookie(req) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [name, ...value] = part.trim().split('=');
    if (name === COOKIE) return value.join('=');
  }
  return '';
}

function setCookie(res, req, token) {
  const secure = !!req.socket.encrypted || String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim() === 'https';
  const value = token || '';
  res.setHeader('Set-Cookie', COOKIE + '=' + value + '; Path=/api/auth; HttpOnly; SameSite=Lax; Max-Age=' +
    (token ? TTL : 0) + (secure ? '; Secure' : ''));
}

// Remembered login and revocation are same-origin form operations.
function sameOrigin(req) {
  if (req.headers['sec-fetch-site'] === 'cross-site') return false;
  if (!req.headers.origin) return true;
  try { return new URL(req.headers.origin).host === req.headers.host; } catch (_) { return false; }
}

module.exports = { RememberLogins, remember: new RememberLogins(), readCookie, setCookie, sameOrigin, TTL };
