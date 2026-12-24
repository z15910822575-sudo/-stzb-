'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const scrypt = require('util').promisify(crypto.scrypt);

const FILE = path.join(__dirname, '..', 'data', 'agent-affiliates.json');
const hash = s => crypto.createHash('sha256').update(s).digest('hex');
const random = n => crypto.randomBytes(n).toString('hex');
const equal = (a, b) => {
  const x = Buffer.from(String(a)), y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};
function passwordHash(password, salt = random(16)) {
  return salt + ':' + crypto.scryptSync(password, salt, 32).toString('hex');
}
function validPassword(p) { return typeof p === 'string' && p.length >= 10 && p.length <= 128; }
function rateToBps(value) {
  const s = String(value);
  if (!/^\d{1,3}(\.\d{1,2})?$/.test(s)) throw new Error('分成比例须为 0–100，最多两位小数');
  const [whole, fraction = ''] = s.split('.');
  const n = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (n > 10000) throw new Error('分成比例须为 0–100');
  return n;
}
function commission(amount, bps) { return Math.floor((amount * bps + 5000) / 10000); }
function normalizeInviteCode(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!/^[A-Z0-9]{3,16}$/.test(code)) throw new Error('邀请码须为 3–16 位字母或数字');
  return code;
}
function inviteCodeTaken(agents, code, exceptId = '') {
  return agents.some(a => a.id !== exceptId && (
    String(a.inviteCode || '').toUpperCase() === code ||
    (a.legacyInviteCodes || []).some(c => String(c).toUpperCase() === code)
  ));
}

function allocateInvite(agents) {
  const used = new Set();
  for (const a of agents) {
    if (a.inviteCode) used.add(String(a.inviteCode).toUpperCase());
    for (const code of a.legacyInviteCodes || []) used.add(String(code).toUpperCase());
  }
  if (used.size >= 10000) {
    // 旧的长邀请码不占用四位数字空间。
    let count = 0;
    for (const code of used) if (/^\d{4}$/.test(code)) count++;
    if (count >= 10000) throw new Error('四位邀请码已用完');
  }
  const start = crypto.randomInt(10000);
  for (let i = 0; i < 10000; i++) {
    const code = String((start + i) % 10000).padStart(4, '0');
    if (!used.has(code)) return code;
  }
  throw new Error('四位邀请码已用完');
}

class Affiliates {
  constructor(file = FILE) {
    this.file = file;
    this.sessions = new Map();
    this.attempts = new Map();
    this.cache = null;
  }
  read() {
    if (this.cache) return this.cache;
    try {
      const v = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (!v.agents || !v.orders) throw new Error('推广数据格式错误');
      // 旧版 16 位十六进制邀请码才自动迁成四位数字码；管理员自定义字母数字码（如 NB666）保持原样。
      const legacy = Object.values(v.agents).filter(a => a.inviteCode && !/^\d{4}$/.test(a.inviteCode)
        && /^[A-F0-9]{16}$/.test(String(a.inviteCode).toUpperCase()));
      if (legacy.length) {
        const backup = this.file + '.before-short-codes-' + Date.now();
        fs.copyFileSync(this.file, backup, fs.constants.COPYFILE_EXCL);
        fs.chmodSync(backup, 0o600);
        for (const a of legacy) {
          let code;
          try { code = allocateInvite(Object.values(v.agents)); }
          catch (e) { if (e.message === '四位邀请码已用完') break; throw e; }
          a.legacyInviteCodes = [...(a.legacyInviteCodes || []), a.inviteCode];
          a.inviteCode = code;
        }
        this.write(v);
      }
      this.cache = v;
      return v;
    } catch (e) {
      if (e.code === 'ENOENT') return { agents: {}, orders: {} };
      throw e;
    }
  }
  write(v) {
    const tmp = this.file + '.' + random(8) + '.tmp';
    try {
      fs.writeFileSync(tmp, JSON.stringify(v), { mode: 0o600, flag: 'wx' });
      fs.renameSync(tmp, this.file);
      this.cache = v;
    } finally { try { fs.unlinkSync(tmp); } catch (_) {} }
  }
  publicAgent(a) {
    return { id: a.id, name: a.name, username: a.username, inviteCode: a.inviteCode,
      rate: a.bps / 100, enabled: a.enabled, createdAt: a.createdAt };
  }
  create({ name, username, password, rate, inviteCode }) {
    name = String(name || '').trim();
    username = String(username || '').trim().toLowerCase();
    if (!name || name.length > 40) throw new Error('请输入不超过 40 字的代理名称');
    if (!/^[a-z0-9_]{3,32}$/.test(username)) throw new Error('登录名须为 3–32 位小写字母、数字或下划线');
    if (!validPassword(password)) throw new Error('密码须为 10–128 位');
    const bps = rateToBps(rate);
    const d = structuredClone(this.read());
    const agents = Object.values(d.agents);
    const code = inviteCode === undefined ? allocateInvite(agents) : normalizeInviteCode(inviteCode);
    if (agents.some(a => a.username === username)) throw new Error('登录名已存在');
    if (inviteCode !== undefined && inviteCodeTaken(agents, code)) throw new Error('邀请码已被其他代理使用');
    const id = random(12);
    const a = { id, name, username, passwordHash: passwordHash(password), inviteCode: code, bps,
      enabled: true, version: 1, createdAt: Date.now() };
    d.agents[id] = a; this.write(d);
    return this.publicAgent(a);
  }
  update(id, body) {
    if (!/^[a-f0-9]{24}$/.test(String(id))) throw new Error('代理不存在');
    const d = structuredClone(this.read()), a = d.agents[id];
    if (!a) throw new Error('代理不存在');
    if (body.rate !== undefined) a.bps = rateToBps(body.rate);
    if (body.name !== undefined) {
      const name = String(body.name).trim();
      if (!name || name.length > 40) throw new Error('请输入不超过 40 字的代理名称');
      a.name = name;
    }
    if (body.inviteCode !== undefined) {
      const code = normalizeInviteCode(body.inviteCode);
      if (inviteCodeTaken(Object.values(d.agents), code, id)) throw new Error('邀请码已被其他代理使用');
      const oldCode = String(a.inviteCode || '').toUpperCase();
      if (oldCode !== code) {
        const keep = new Set((a.legacyInviteCodes || []).map(c => String(c).toUpperCase()));
        if (oldCode) keep.add(oldCode); // 旧码保留为历史码，已分发的旧邀请码仍归属该代理
        keep.delete(code);
        a.legacyInviteCodes = [...keep];
        a.inviteCode = code;
        a.version++;
      }
    }
    if (body.enabled !== undefined) {
      if (typeof body.enabled !== 'boolean') throw new Error('状态无效');
      if (a.enabled !== body.enabled) a.version++;
      a.enabled = body.enabled;
    }
    if (body.password !== undefined && body.password !== '') {
      if (!validPassword(body.password)) throw new Error('密码须为 10–128 位');
      a.passwordHash = passwordHash(body.password); a.version++;
    }
    this.write(d); return this.publicAgent(a);
  }
  resolveInvite(code) {
    const s = String(code || '').trim().toUpperCase();
    // 4 位数字码、旧版 16 位十六进制码，以及管理员自定义的 3–16 位字母数字码（如 NB666）。
    if (!/^[A-Z0-9]{3,16}$/.test(s)) return null;
    return Object.values(this.read().agents).find(a => a.enabled &&
      (equal(String(a.inviteCode || '').toUpperCase(), s) ||
        (a.legacyInviteCodes || []).some(code => equal(String(code).toUpperCase(), s)))) || null;
  }
  rateLimit(key, limit = 10) {
    const now = Date.now(), old = this.attempts.get(key);
    if (!old || old.until <= now) {
      if (this.attempts.size > 10000) for (const [k,v] of this.attempts) if (v.until <= now) this.attempts.delete(k);
      this.attempts.set(key, { count: 1, until: now + 60000 }); return true;
    }
    if (old.count >= limit) return false;
    old.count++; return true;
  }
  async login(username, password, key) {
    if (!this.rateLimit('ip:' + key) || !this.rateLimit('global', 60)) return { limited: true };
    if (typeof password !== 'string' || password.length > 128) return null;
    const a = Object.values(this.read().agents).find(x => x.username === String(username || '').trim().toLowerCase());
    const [salt, expected] = (a ? a.passwordHash : '00000000000000000000000000000000:' + '0'.repeat(64)).split(':');
    const actual = (await scrypt(password, salt, 32)).toString('hex');
    if (!a || !a.enabled || !equal(actual, expected)) return null;
    if (this.sessions.size >= 10000) {
      for (const [k,v] of this.sessions) if (v.expires <= Date.now()) this.sessions.delete(k);
      if (this.sessions.size >= 10000) return { limited:true };
    }
    const token = random(32);
    this.sessions.set(hash(token), { id: a.id, version: a.version, expires: Date.now() + 12 * 3600000 });
    return { token, agent: this.publicAgent(a) };
  }
  session(token) {
    if (!/^[a-f0-9]{64}$/.test(String(token || ''))) return null;
    const key = hash(token), s = this.sessions.get(key);
    if (!s || s.expires <= Date.now()) { this.sessions.delete(key); return null; }
    const a = this.read().agents[s.id];
    return a && a.enabled && a.version === s.version ? a : null;
  }
  logout(token) { this.sessions.delete(hash(String(token || ''))); }
  record(order, user, source, transactionId) {
    if (!['verified', 'simulation'].includes(source) || !order || !order.orderSn) throw new Error('订单无效');
    const amount = Math.round(Number(order.price) * 100);
    if (!Number.isSafeInteger(amount) || amount <= 0 || amount > 100000000) throw new Error('订单金额无效');
    const d = structuredClone(this.read()), key = String(order.orderSn);
    const previous = Object.prototype.hasOwnProperty.call(d.orders, key) ? d.orders[key] : null;
    if (previous) {
      if (previous.source !== source || previous.transactionId !== transactionId || previous.amount !== amount ||
          previous.accountId !== String(order.accountId)) throw new Error('订单支付记录冲突');
      return previous;
    }
    if (source === 'verified' && Object.values(d.orders).some(o => o.source === 'verified' && o.transactionId === transactionId))
      throw new Error('支付流水号已使用');
    const agent = user && user.agentId ? d.agents[user.agentId] : null;
    const bps = agent ? agent.bps : 0;
    const row = { orderSn: key, accountId: String(order.accountId), agentId: agent ? agent.id : null,
      amount, bps, commission: commission(amount, bps), source, transactionId, createdAt: Date.now() };
    // Order numbers are server-generated, and are never used as object prototype keys.
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(key) || ['__proto__','constructor','prototype'].includes(key)) throw new Error('订单号无效');
    d.orders[key] = row; this.write(d); return row;
  }
  financeOverview() {
    const totals = { verified:{ count:0, amount:0, commission:0 }, simulation:{ count:0, amount:0, commission:0 } };
    for (const order of Object.values(this.read().orders)) {
      const t = totals[order.source];
      if (!t) continue;
      t.count++; t.amount += order.amount; t.commission += order.commission;
    }
    return { turnover:totals.verified.amount, commission:totals.verified.commission,
      revenue:totals.verified.amount - totals.verified.commission,
      confirmedOrders:totals.verified.count, simulatedAmount:totals.simulation.amount,
      simulatedOrders:totals.simulation.count };
  }
  report(users, agentId, offset = 0) {
    const d = this.read();
    const agents = Object.values(d.agents).filter(a => !agentId || a.id === agentId);
    const registrations = new Map();
    for (const u of users.values()) if (u.agentId) registrations.set(u.agentId, (registrations.get(u.agentId) || 0) + 1);
    const rows = Object.values(d.orders).filter(o => !agentId || o.agentId === agentId);
    const totals = new Map();
    for (const o of rows) {
      if (!o.agentId) continue;
      if (!totals.has(o.agentId)) totals.set(o.agentId, {
        verified:{ count:0, amount:0, commission:0 }, simulation:{ count:0, amount:0, commission:0 }
      });
      const v = totals.get(o.agentId)[o.source];
      v.count++; v.amount += o.amount; v.commission += o.commission;
    }
    const empty = () => ({ count:0, amount:0, commission:0 });
    const summary = agents.map(a => ({ ...this.publicAgent(a), registrations:registrations.get(a.id) || 0,
      verified:totals.get(a.id)?.verified || empty(), simulation:totals.get(a.id)?.simulation || empty() }));
    const orders = rows.filter(o => !agentId || o.agentId === agentId).sort((a,b) => b.createdAt - a.createdAt);
    return { agents: summary, orders: orders.slice(offset, offset + 50).map(({ transactionId, ...o }) => o), totalOrders: orders.length };
  }
}

function paymentSecret() {
  if (process.env.AGENT_PAYMENT_SECRET) return process.env.AGENT_PAYMENT_SECRET;
  try { return fs.readFileSync(path.join(__dirname, '..', 'data', 'agent-payment-secret'), 'utf8').trim(); }
  catch (_) { return ''; }
}
function verifyPayment(raw, signature, timestamp, secret, now = Date.now()) {
  if (secret.length < 32 || !/^[a-f0-9]{64}$/i.test(String(signature || '')) ||
      !Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > 300000) return false;
  return equal(crypto.createHmac('sha256', secret).update(raw).digest('hex'), String(signature).toLowerCase());
}
module.exports = { Affiliates, affiliates: new Affiliates(), rateToBps, commission, verifyPayment, paymentSecret };
