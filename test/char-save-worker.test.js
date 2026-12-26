'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

// Execute the real worker module with an isolated, deterministic MySQL stub.
// No sockets, credentials, live database, wall-clock sleeps or worker threads.
const source = fs.readFileSync(path.join(__dirname, '../lib/char-save-worker.js'), 'utf8');
function deferred() {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
}
async function fixture() {
  let handler, acquireError, commitError, pause;
  const messages = [], timers = new Set(), rows = new Map();
  let commits = 0;
  const pool = {
    query: async () => [[{ ok: 1 }]],
    getConnection: async () => {
      if (acquireError) { const e = acquireError; acquireError = null; throw e; }
      const staged = [];
      return {
        beginTransaction: async () => {},
        execute: async (_sql, params) => {
          for (let i = 0; i < params.length; i += 10) {
            staged.push({ key: params[i] + ':' + params[i + 1], data: params[i + 8], stamp: params[i + 9] });
          }
          if (pause) {
            const gate = pause;
            pause = null;
            gate.started.resolve();
            await gate.release.promise;
          }
          return [{ affectedRows: staged.length }];
        },
        commit: async () => {
          for (const r of staged) {
            const old = rows.get(r.key);
            if (!old || r.stamp >= old.stamp) rows.set(r.key, r);
          }
          commits++;
          // Simulate a server commit whose reply is lost before the driver can acknowledge it.
          if (commitError) { const e = commitError; commitError = null; throw e; }
        },
        rollback: async () => {},
        release: () => {},
      };
    },
  };
  const parentPort = { on: (_event, fn) => { handler = fn; }, postMessage: msg => messages.push(msg) };
  const setTimer = (fn, delay) => {
    const handle = { fn, delay, unref() { return this; } };
    timers.add(handle);
    return handle;
  };
  vm.runInNewContext(source, {
    require: name => {
      if (name === 'worker_threads') return { parentPort };
      if (name === 'mysql2/promise') return { createPool: () => pool };
      throw Error('unexpected require: ' + name);
    },
    Buffer, Date, setTimeout: setTimer, clearTimeout: h => timers.delete(h),
  }, { filename: 'char-save-worker.js' });
  await handler({ type: 'init', creds: {} });
  const snapshot = (ver, value, key = '1:1') => {
    const [userid, server_id] = key.split(':').map(Number);
    return handler({ type: 'snapshot', key, ver, data: JSON.stringify({ value }),
      meta: { userid, server_id, save_ver: ver } });
  };
  return {
    snapshot, flush: () => handler({ type: 'flush', id: 1 }),
    ack: (ver, key = '1:1') => messages.some(m => m.type === 'ack' && m.items.some(i => i.key === key && i.ver === ver)),
    errors: () => messages.filter(m => m.type === 'writeError'),
    value: (key = '1:1') => rows.has(key) ? JSON.parse(rows.get(key).data).value : undefined,
    commits: () => commits,
    failAcquire: () => { acquireError = Error('synthetic getConnection failure'); },
    failCommitReply: () => { commitError = Error('synthetic lost COMMIT response'); },
    pauseNext: () => {
      pause = { started: deferred(), release: deferred() };
      return pause;
    },
    runRetry: async () => {
      const timer = [...timers].find(t => t.delay >= 500);
      assert.ok(timer, 'failed batch should schedule a retry');
      timers.delete(timer);
      // timer callback does not return its drain promise, so drain the microtasks before checking.
      timer.fn();
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

test('getConnection failure retains batch, reports error and retries without a new snapshot', async () => {
  const f = await fixture();
  f.failAcquire();
  await f.snapshot(1, 'A');
  await f.snapshot(2, 'C', '2:1');
  await f.flush();
  assert.equal(f.errors().length, 1);
  assert.equal(f.ack(1), false);
  assert.equal(f.ack(2, '2:1'), false);
  assert.equal(f.value(), undefined);
  await f.runRetry();
  assert.equal(f.value(), 'A');
  assert.equal(f.value('2:1'), 'C');
  assert.equal(f.ack(1), true);
  assert.equal(f.ack(2, '2:1'), true);
});

test('A → B → A while B is in flight never acknowledges A until it is saved', async () => {
  const f = await fixture();
  await f.snapshot(1, 'A');
  await f.flush();
  const gate = f.pauseNext();
  await f.snapshot(2, 'B');
  const writing = f.flush();
  await gate.started.promise;
  await f.snapshot(3, 'A');
  const prematureAck = f.ack(3);
  gate.release.resolve();
  await writing;
  assert.equal(prematureAck, false);
  assert.equal(f.value(), 'A');
  assert.equal(f.ack(3), true);
});

test('lost COMMIT response invalidates dedupe baseline and saves latest value', async () => {
  const f = await fixture();
  await f.snapshot(1, 'A');
  await f.flush();
  f.failCommitReply();
  await f.snapshot(2, 'B');
  await f.flush();
  assert.equal(f.value(), 'B');
  assert.equal(f.ack(2), false);
  assert.equal(f.errors().length, 1);
  await f.snapshot(3, 'A');
  await f.flush();
  assert.equal(f.value(), 'A');
  assert.equal(f.ack(3), true);
});

test('successful unchanged snapshots outside a transaction still deduplicate', async () => {
  const f = await fixture();
  await f.snapshot(1, 'A');
  await f.flush();
  await f.snapshot(2, 'A');
  await f.flush();
  assert.equal(f.commits(), 1);
  assert.equal(f.ack(2), true);
  assert.equal(f.value(), 'A');
});
