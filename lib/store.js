'use strict';
/**
 * 业务存储：账号、会话、票据、订单。
 *
 * ★ 2026-12-14 起持久化到 data/accounts.json（原来是纯内存）。
 *   根因事故：账号/会话在内存，进程一重启就清空。用户注册新号后服务重启 →
 *   uni_sauth 拿不到 session → 旧代码硬编码兜底 571286 → 新号登录却看到老号数据。
 *   现在 users/sessions/tokens 都落盘，重启后新号、会话、票据都还在。
 *
 * 真实实现应落库；这里用单文件 JSON 已足够本服规模。
 */

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const AID = 1000001;
const DAY = 24 * 3600;

const DATA_FILE = path.join(__dirname, '..', 'data', 'accounts.json');
// ★ 2026-12-20：订单与充值回调原先只在内存，进程一重启待发货单直接消失（一刀9999 事故根因之一）
const MALL_FILE = path.join(__dirname, '..', 'data', 'mall-orders.json');

function token(n = 16) {
  return crypto.randomBytes(n).toString('hex');
}

/* 内置演示账号：手机号 → { sdkuid, password, nickname } */
const BUILTIN = [
  ['0', { sdkuid: '571286', password: '0', nickname: '玩家' }],
  ['19800002318', { sdkuid: '571286', password: '123456', nickname: '玩家' }],
  ['13800138000', { sdkuid: '571287', password: '123456', nickname: '测试主公' }],
];

/** 内置默认账号（仅当完全无法识别身份时兜底，且必须能明确区分出来） */
const DEFAULT_SDKUID = '571286';

class Store {
  constructor() {
    // 内置演示账号：手机号 → { sdkuid, password, nickname }
    // ★ 昵称只是账号名，真正的角色名以存档为准
    this.users = new Map(BUILTIN.map(([k, v]) => [k, { ...v }]));
    this.sessions = new Map(); // sessionid → { sdkuid, deviceId, createdAt, used }
    this.tokens = new Map(); // gas_token → { sdkuid, expiresAt, deviceId }
    this.payNotifies = []; // 充值回调记录（模拟 Tb_user_pay_notify）
    this.orders = new Map();
    this.nextUserId = 571288;
    this._load();
    this._loadMall();
  }

  /* ---- 持久化 ---- */
  _load() {
    let raw;
    try {
      const cached = require('./db-state').get(DATA_FILE);
      raw = cached !== undefined ? cached : JSON.parse(fs.readFileSync(DATA_FILE, 'utf8'));
    } catch (e) {
      return; // 首次运行没有文件，正常
    }
    try {
      for (const [phone, v] of Object.entries(raw.users || {})) {
        if (!v || !v.sdkuid) continue;
        this.users.set(String(phone), {
          sdkuid: String(v.sdkuid),
          password: String(v.password == null ? '' : v.password),
          nickname: String(v.nickname || '玩家'),
          agentId: typeof v.agentId === 'string' ? v.agentId : null,
        });
      }
      const now = Math.floor(Date.now() / 1000);
      for (const [sid, v] of Object.entries(raw.sessions || {})) {
        if (!v || !v.sdkuid) continue;
        // 会话只保留 7 天内的，避免文件无限增长
        if (v.createdAt && Date.now() - Number(v.createdAt) > 7 * DAY * 1000) continue;
        this.sessions.set(String(sid), v);
      }
      for (const [t, v] of Object.entries(raw.tokens || {})) {
        if (!v || !v.sdkuid) continue;
        if (!v.expiresAt || Number(v.expiresAt) < now) continue; // 过期即丢弃
        this.tokens.set(String(t), v);
      }
      if (Number(raw.nextUserId)) this.nextUserId = Number(raw.nextUserId);
      // 防止 nextUserId 落后于已有 sdkuid 造成撞号
      for (const u of this.users.values()) {
        const n = Number(u.sdkuid) || 0;
        if (n >= this.nextUserId) this.nextUserId = n + 1;
      }
    } catch (e) {
      /* 文件损坏就按内置账号启动，不阻塞启动 */
    }
  }

  _save() {
    try {
      const obj = {
        users: Object.fromEntries(this.users),
        sessions: Object.fromEntries(this.sessions),
        tokens: Object.fromEntries(this.tokens),
        nextUserId: this.nextUserId,
      };
      const tmp = DATA_FILE + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), { encoding: 'utf8', mode: 0o600 });
      fs.chmodSync(tmp, 0o600);
      fs.renameSync(tmp, DATA_FILE);
      require('./db-state').set(DATA_FILE, obj);
      return true;
    } catch (e) {
      return false;
    }
  }

  /* ---- 账号 ---- */
  findByPhone(phone) {
    return this.users.get(String(phone).trim());
  }

  /** 按 sdkuid 反查账号（新号识别、票据校验都要用） */
  findBySdkUid(sdkuid) {
    const want = String(sdkuid == null ? '' : sdkuid).trim();
    if (!want) return null;
    for (const u of this.users.values()) {
      if (String(u.sdkuid) === want) return u;
    }
    return null;
  }

  hasSdkUid(sdkuid) {
    return !!this.findBySdkUid(sdkuid);
  }

  get defaultSdkuid() {
    return DEFAULT_SDKUID;
  }

  createUser(phone, password, agentId = null) {
    const key = String(phone).trim();
    const sdkuid = String(this.nextUserId++);
    const u = { sdkuid, password, nickname: '玩家' + sdkuid, agentId };
    this.users.set(key, u);
    if (!this._save()) {
      this.users.delete(key); this.nextUserId--;
      throw new Error('账号保存失败，请稍后重试');
    }
    return u;
  }

  /** 文档 ⑦：伪造的网易邮箱 571286@ad.netease.win.163.com */
  fakeEmail(sdkuid) {
    return `${sdkuid}@ad.netease.win.163.com`;
  }

  /* ---- 会话（⑥ 登录成功 → ⑦ uni_sauth 消费） ---- */
  createSession(sdkuid, deviceId) {
    const sid = token(12) + '-' + Date.now().toString(36);
    this.sessions.set(sid, { sdkuid: String(sdkuid), deviceId, createdAt: Date.now(), used: false });
    this._save();
    return sid;
  }

  getSession(sid) {
    return this.sessions.get(String(sid || '')) || null;
  }

  /* ---- 票据（⑦ 签发 → TCP 鉴权） ---- */
  issueToken(sdkuid, deviceId, ttlSec = 7 * DAY) {
    const t = token(24); // 48 hex，跟文档里 lZ4-Ysai… 长度接近
    const now = Math.floor(Date.now() / 1000);
    this.tokens.set(t, { sdkuid: String(sdkuid), deviceId, issuedAt: now, expiresAt: now + ttlSec });
    this._save();
    return { token: t, expiresAt: now + ttlSec };
  }

  verifyToken(t) {
    const rec = this.tokens.get(String(t || '').trim());
    if (!rec) return { ok: false, reason: 'token 不存在' };
    if (rec.expiresAt < Math.floor(Date.now() / 1000)) {
      return { ok: false, reason: 'token 已过期', rec };
    }
    return { ok: true, rec };
  }

  tokenCount() {
    return this.tokens.size;
  }

  /** TCP 首帧票据只有 28 字节，按前缀匹配已签发的 token */
  findTokenByPrefix(prefix) {
    const p = String(prefix || '').replace(/\0/g, '').trim();
    if (p.length < 16) return null;
    const matches=[];
    for (const [t, rec] of this.tokens) {
      if (Number(rec.expiresAt) >= Math.floor(Date.now()/1000) && (t.startsWith(p) || p === t)) matches.push({token:t,...rec});
    }
    return matches.length===1 ? matches[0] : null;
  }

  /** 按 gas_token / sessionid 精确反查身份（99992 优先用，客户端缓存号不可信） */
  sdkuidByCredential(cred) {
    const c = String(cred || '').trim();
    if (!c) return null;
    const rec = this.tokens.get(c);
    if (rec && Number(rec.expiresAt) >= Math.floor(Date.now() / 1000)) return String(rec.sdkuid);
    const byPrefix = this.findTokenByPrefix(c);
    if (byPrefix) return String(byPrefix.sdkuid);
    const s = this.sessions.get(c);
    if (s && s.sdkuid) return String(s.sdkuid);
    return null;
  }

  /* ---- 订单 / 充值回调 持久化（★ 重启不丢单） ---- */
  _loadMall() {
    let raw;
    try {
      const cached = require('./db-state').get(MALL_FILE);
      raw = cached !== undefined ? cached : JSON.parse(fs.readFileSync(MALL_FILE, 'utf8'));
    } catch (e) {
      return; // 首次运行没有文件，正常
    }
    try {
      if (Array.isArray(raw.payNotifies)) this.payNotifies = raw.payNotifies;
      if (Array.isArray(raw.orders)) for (const o of raw.orders) if (o && o.orderSn) this.orders.set(String(o.orderSn), o);
    } catch (e) { /* 损坏就按空处理，不阻塞启动 */ }
  }

  /** 延迟合并写盘（150ms），避免高频支付时反复 IO */
  saveMall() {
    if (this._mallTimer) return;
    this._mallTimer = setTimeout(() => {
      this._mallTimer = null;
      this._writeMall();
    }, 150);
    if (this._mallTimer.unref) this._mallTimer.unref();
  }

  saveMallNow() {
    if (this._mallTimer) { clearTimeout(this._mallTimer); this._mallTimer = null; }
    this._writeMall();
  }

  saveMallStrict() {
    if (this._mallTimer) { clearTimeout(this._mallTimer); this._mallTimer = null; }
    this._writeMall(true);
  }

  _writeMall(strict = false) {
    try {
      const all = [...this.orders.values()].filter(o => o && o.orderSn);
      const finished = all.filter(o => ['delivered', 'failed', 'expired'].includes(o.status)).slice(-500);
      const orders = [...finished, ...all.filter(o => !['delivered', 'failed', 'expired'].includes(o.status))];
      const payNotifies = [...this.payNotifies.filter(r => Number(r.read) === 0),
        ...this.payNotifies.filter(r => Number(r.read) !== 0).slice(0, 200)];
      const payload = { savedAt: Date.now(), orders, payNotifies };
      const tmp = MALL_FILE + '.tmp';
      const fd = fs.openSync(tmp, 'w', 0o600);
      try { fs.writeFileSync(fd, JSON.stringify(payload)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
      fs.renameSync(tmp, MALL_FILE);
      require('./db-state').set(MALL_FILE, payload);
    } catch (e) { if (strict) throw e; }
  }

  /* ---- 充值回调（⑱） ---- */
  addPayNotify(rec) {
    this.payNotifies.unshift(rec);
    // 未发货通知必须保留，避免高峰时丢失已支付订单。
    if (this.payNotifies.length > 400) {
      const i = this.payNotifies.findLastIndex(r => Number(r.read) !== 0);
      if (i >= 0) this.payNotifies.splice(i, 1);
    }
    this.saveMall();
    return rec;
  }
}

module.exports = new Store();
module.exports.AID = AID;
module.exports.DEFAULT_SDKUID = DEFAULT_SDKUID;

// 内置演示角色使用共享账号，供商城显示登录提示。
module.exports.isBuiltinUid = uid => BUILTIN.some(([, u]) => String(u.sdkuid) === String(uid));
