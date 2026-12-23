'use strict';
// Exercise the actual HTTP routes using an isolated copy of the server data.
const fs = require('fs'), os = require('os'), path = require('path');
const http = require('http'), assert = require('assert/strict');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'stzb-remember-test-'));
for (const name of ['lib', 'data']) fs.cpSync(path.join(root, name), path.join(tmp, name), { recursive: true });
fs.writeFileSync(path.join(tmp, 'data', 'accounts.json'), '{}');
const rememberFile = path.join(tmp, 'data', 'remember_logins.json');
if (fs.existsSync(rememberFile)) fs.unlinkSync(rememberFile);
const { Router, attach } = require(path.join(tmp, 'lib', 'http'));
const { buildGameRouter } = require(path.join(tmp, 'lib', 'routes-game'));
const { RememberLogins, TTL } = require(path.join(tmp, 'lib', 'remember-login'));
const store = require(path.join(tmp, 'lib', 'store'));
const logger = require(path.join(tmp, 'lib', 'logger'));
const server = http.createServer();
attach(server, buildGameRouter({}), { side: 'game', port: 0, label: 'test' });
const password = 'test-secret-7491';
function cookieOf(response) { return (response.headers.get('set-cookie') || '').split(';')[0]; }
const storage = new Map();
const localStorage = {
  getItem: key => storage.get(key) || null,
  setItem: (key, value) => storage.set(key, value),
  removeItem: key => storage.delete(key),
};
function saveFromTransition(html) {
  const script = html.match(/<script>([\s\S]*?)const SESSION_ID =/);
  assert(script, 'transition script missing');
  vm.runInNewContext(script[1], { localStorage });
}
function renderFallback(html) {
  const fields = [{ value: '' }, { value: '' }];
  const elements = {
    'stored-login': { hidden: true }, 'manual-login': { hidden: false },
    'stored-username': { textContent: '' },
  };
  const document = {
    querySelectorAll: selector => selector === '.stored-token' ? fields : [],
    getElementById: id => elements[id],
  };
  const script = html.match(/<script>([\s\S]*?)<\/script>/);
  assert(script, 'login script missing');
  vm.runInNewContext(script[1], { localStorage, document });
  return { fields, elements };
}
async function run() {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const get = (url, cookie) => fetch(base + url, { headers: cookie ? { cookie } : {} });
  const post = (url, fields, cookie, origin) => fetch(base + url, {
    method: 'POST', redirect: 'manual',
    headers: { 'content-type': 'application/x-www-form-urlencoded',
      ...(cookie ? { cookie } : {}), ...(origin ? { origin } : {}) },
    body: new URLSearchParams(fields),
  });
  let r = await get('/api/auth/login?device_id=test');
  const initialPage = await r.text();
  assert.match(initialPage, /记住登录/);
  assert.match(initialPage, /name="remember" value="1" checked/);
  r = await post('/api/auth/register', { username: '19987654321', password, device_id: 'test' });
  assert.equal(r.status, 200);
  r = await post('/api/auth/login', { username: '19987654321', password: 'wrong', remember: '1' });
  assert.equal(cookieOf(r), '');
  r = await post('/api/auth/login', { username: '19987654321', password, remember: '1', device_id: 'test' });
  assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly/);
  assert.match(r.headers.get('set-cookie'), /SameSite=Lax/);
  assert.match(r.headers.get('set-cookie'), /Max-Age=2592000/);
  let cookie = cookieOf(r);
  saveFromTransition(await r.text());
  const stored = JSON.parse(localStorage.getItem('stzb.remember.v1'));
  assert.equal(stored.token, cookie.split('=')[1]);
  assert.equal(stored.username, '19987654321');
  assert(!JSON.stringify(stored).includes(password));
  assert.match(cookie, /^stzb_remember=[a-f0-9]{64}$/);
  assert.equal(fs.statSync(rememberFile).mode & 0o777, 0o600);
  assert(!fs.readFileSync(rememberFile, 'utf8').includes(password));
  assert(!fs.readFileSync(rememberFile, 'utf8').includes(cookie.split('=')[1]));
  r = await get('/api/auth/login?device_id=test', cookie);
  assert.match(await r.text(), /使用此账号登录/);
  r = await get('/api/auth/login?device_id=test');
  const fallback = renderFallback(await r.text());
  assert.equal(fallback.elements['stored-login'].hidden, false);
  assert.equal(fallback.elements['stored-username'].textContent, stored.username);
  assert.equal(fallback.fields[0].value, stored.token);
  r = await get('/api/auth/login?device_id=test&switch=1');
  assert.equal(renderFallback(await r.text()).elements['manual-login'].hidden, false);
  r = await get('/api/auth/login?device_id=test&switch=1', cookie);
  assert.match(await r.text(), /name="password"/);
  r = await post('/api/auth/remembered', { device_id: 'test' }, cookie, 'https://evil.example');
  assert.equal(r.status, 403);
  // WebViews that discard cookies can still exchange the stored token.
  r = await post('/api/auth/remembered', { device_id: 'test', remember_token: stored.token }, null, base);
  assert.equal(r.status, 200);
  const rotated = cookieOf(r);
  assert.notEqual(rotated, cookie);
  saveFromTransition(await r.text());
  const rotatedStored = JSON.parse(localStorage.getItem('stzb.remember.v1'));
  assert.equal(rotatedStored.token, rotated.split('=')[1]);
  r = await post('/api/auth/remembered', {}, cookie, base);
  assert.match(await r.text(), /记住的登录已失效/);
  cookie = rotated;
  r = await post('/api/auth/forget', { device_id: 'test', remember_token: rotatedStored.token }, null, base);
  assert.equal(r.status, 302);
  assert.match(r.headers.get('set-cookie'), /Max-Age=0/);
  r = await get('/api/auth/login', cookie);
  assert.match(await r.text(), /记住登录/);
  r = await post('/api/auth/remembered', { remember_token: rotatedStored.token }, null, base);
  const expiredPage = await r.text();
  assert.match(expiredPage, /记住的登录已失效/);
  renderFallback(expiredPage);
  assert.equal(localStorage.getItem('stzb.remember.v1'), null);
  r = await post('/api/auth/login', { username: '19987654321', password, remember: '1' });
  saveFromTransition(await r.text());
  const optOutToken = JSON.parse(localStorage.getItem('stzb.remember.v1')).token;
  r = await post('/api/auth/login', { username: '19987654321', password, previous_remember_token: optOutToken });
  saveFromTransition(await r.text());
  assert.equal(localStorage.getItem('stzb.remember.v1'), null);
  r = await post('/api/auth/remembered', { remember_token: optOutToken }, null, base);
  assert.match(await r.text(), /记住的登录已失效/);
  // Persisted tokens survive a store instance restart and expire or invalidate
  // when the account password changes.
  let now = 1000;
  const a = new RememberLogins(rememberFile, () => now);
  const user = store.findByPhone('19987654321');
  const token = a.issue('19987654321', user);
  const b = new RememberLogins(rememberFile, () => now);
  assert.equal(b.resolve(token, p => store.findByPhone(p)).phone, '19987654321');
  user.password = 'changed';
  assert.equal(b.resolve(token, p => store.findByPhone(p)), null);
  user.password = password;
  now += TTL;
  assert.equal(b.resolve(token, p => store.findByPhone(p)), null);
  assert(!JSON.stringify(logger.recent(1000)).includes(password), 'password must not appear in logs');
  assert(!JSON.stringify(logger.recent(1000)).includes(cookie.split('=')[1]), 'token must not appear in logs');
  assert(!JSON.stringify(logger.recent(1000)).includes(rotatedStored.token), 'fallback token must not appear in logs');
  console.log('Remembered login HTTP, revocation, expiry and log-redaction checks passed');
}
run().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => {
  server.closeAllConnections();
  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
});
