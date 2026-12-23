'use strict';
const crypto = require('crypto');
function equal(a, b) {
  return crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(),
    crypto.createHash('sha256').update(String(b)).digest());
}
function sourceOf(store, uid) {
  if (store.isBuiltinUid(uid)) return null;
  const matches = [...store.users.entries()].filter(([,u]) => String(u.sdkuid) === String(uid));
  return matches.length === 1 ? { phone: matches[0][0], user: matches[0][1] } : null;
}
function authenticate(store, phone, password) {
  if (!/^[0-9]{6,20}$/.test(String(phone)) || typeof password !== 'string' || password.length < 6 || password.length > 128) return null;
  const u = store.findByPhone(phone);
  if (!u || !equal(u.password, password)) return null;
  const source = sourceOf(store, u.sdkuid);
  return source && source.phone === String(phone) ? u : null;
}
function transfer(store, uid, phone, password, deps = {}) {
  if (!/^[0-9]{6,20}$/.test(String(phone)) || typeof password !== 'string' || password.length < 8 || password.length > 128)
    throw new Error('新登录账号须为 6 至 20 位数字，密码须为 8 至 128 位');
  const source = sourceOf(store, uid);
  if (!source || store.findByPhone(phone)) throw new Error('账号无法交付或新登录账号已存在');
  const sessions = new Map(store.sessions), tokens = new Map(store.tokens);
  // 先撤销持久化的 TCP 会话，再修改游戏登录资料。
  (deps.revoke || (id => require('./tcp-session-state').revokeUid(id)))(uid);
  store.users.delete(source.phone);
  store.users.set(String(phone), { ...source.user, password, agentId: null });
  for (const [k,v] of store.sessions) if (String(v.sdkuid) === String(uid)) store.sessions.delete(k);
  for (const [k,v] of store.tokens) if (String(v.sdkuid) === String(uid)) store.tokens.delete(k);
  if (!store._save()) {
    store.users.delete(String(phone)); store.users.set(source.phone, source.user);
    store.sessions = sessions; store.tokens = tokens;
    throw new Error('游戏账号保存失败，请稍后重试');
  }
  (deps.disconnect || (id => require('./tcp').disconnectAccount(id)))(uid);
}
module.exports = { equal, sourceOf, authenticate, transfer };
