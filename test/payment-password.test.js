'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createPayAuth } = require('../lib/shujie-auth');
const cfg = { enabled: true, origin: 'https://pay.example.com' };
function request(body, cookies = {}, origin = cfg.origin) {
  let result, header;
  const req = { socket: { remoteAddress: '127.0.0.1' }, headers: {
    origin, 'x-forwarded-proto': 'https', cookie: Object.entries(cookies).map(([k,v]) => k+'='+v).join('; ')
  }};
  return { req, body, res: { setHeader: (_, v) => { header = v; } },
    json: (value, status = 200) => { result = { ...value, status }; },
    result: () => result, cookie: () => header && header.split(';')[0].split('=') };
}
test('支付密码设置、验证、订单绑定及持久化', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pay-password-test-'));
  try {
    const file = path.join(dir, 'profiles.json'), auth = createPayAuth(file);
    const scope = { accountId: '571286', serverId: 1 };
    const status = request(scope); auth.status(status, cfg);
    assert.equal(status.result().configured, false);
    const [profileName, profile] = status.cookie(), jar = { [profileName]: profile };
    const setup = request({ ...scope, mode: 'setup', password: 'test123456', confirm: 'test123456' }, jar);
    await auth.authenticate(setup, cfg);
    assert.equal(setup.result().code, 200);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    assert.ok(!fs.readFileSync(file, 'utf8').includes('test123456'));
    const [sessionName, session] = setup.cookie();
    const authenticated = request({}, { ...jar, [sessionName]: session });
    assert.ok(auth.owner(authenticated, cfg, scope.accountId, scope.serverId));
    assert.equal(auth.owner(authenticated, cfg, scope.accountId, 2), '');
    assert.ok(auth.bindOrder(authenticated, cfg, scope.accountId, 1, 'SN123'));
    assert.equal(auth.owner(authenticated, cfg, scope.accountId, 1), '');
    assert.ok(auth.owner(authenticated, cfg, scope.accountId, 1, 'SN123'));
    assert.equal(auth.owner(authenticated, cfg, scope.accountId, 1, 'SN456'), '');
    const overwrite = request({ ...scope, mode: 'setup', password: 'other123', confirm: 'other123' }, jar);
    await auth.authenticate(overwrite, cfg); assert.equal(overwrite.result().status, 409);
    const bad = request({ ...scope, mode: 'verify', password: 'wrong123' }, jar);
    await auth.authenticate(bad, cfg); assert.equal(bad.result().status, 401);
    const restarted = createPayAuth(file);
    const verify = request({ ...scope, mode: 'verify', password: 'test123456' }, jar);
    await restarted.authenticate(verify, cfg); assert.equal(verify.result().code, 200);
    const foreign = request(scope, {}, 'https://evil.example');
    auth.status(foreign, cfg); assert.equal(foreign.result().status, 403);
    const other = request(scope); auth.status(other, cfg); assert.equal(other.result().configured, false);
    const fresh = request({ ...scope, mode:'verify', password:'test123456' }, jar);
    await auth.authenticate(fresh, cfg);
    const [freshName, freshToken] = fresh.cookie();
    const exp = request(scope, { ...jar, [freshName]:freshToken });
    auth.exportProfile(exp, cfg);
    const recoveryCode = exp.result().recoveryCode;
    assert.equal(recoveryCode, profile);
    const restore = request({ ...scope, recoveryCode, password:'test123456' });
    await restarted.restoreProfile(restore, cfg);
    assert.equal(restore.result().code, 200);
    assert.equal(restore.cookie()[1], profile);
    const denied = request({ ...scope, recoveryCode, password:'wrong123' });
    await restarted.restoreProfile(denied, cfg);
    assert.equal(denied.result().status, 401);
    const forged = request({}, { [sessionName]: session });
    assert.equal(auth.owner(forged, cfg, scope.accountId, 1, 'SN123'), '');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});
