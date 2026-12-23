'use strict';
const { Worker } = require('worker_threads');
const path = require('path');

const requested = Number(process.env.STZB_BATTLE_WORKERS || 1);
const size = Number.isInteger(requested) ? Math.max(0, Math.min(6, requested)) : 1;
const slots = new Set(), queue = [];
let nextId = 0;
const counters = { submitted: 0, completed: 0, failed: 0, reused: 0, applied: 0, stale: 0 };

function remove(slot) {
  if (!slots.delete(slot)) return;
  if (slot.active) {
    clearTimeout(slot.active.timer);
    counters.failed++;
    slot.active.resolve(null);
    slot.active = null;
  }
}
function create() {
  const worker = new Worker(path.join(__dirname, 'battle-worker.js'));
  const slot = { worker, active: null, used: false };
  slots.add(slot);
  worker.on('message', msg => {
    if (!slot.active || msg.id !== slot.active.id) return;
    const task = slot.active;
    clearTimeout(task.timer);
    slot.active = null;
    worker.unref();
    if (msg.error || !Array.isArray(msg.results)) {
      counters.failed++;
      task.resolve(null);
    } else {
      counters.completed++;
      task.resolve(msg.results);
    }
    dispatch();
  });
  worker.on('error', () => { remove(slot); dispatch(); });
  worker.on('exit', () => { remove(slot); dispatch(); });
  worker.unref();
  return slot;
}
function dispatch() {
  while (queue.length) {
    let slot = [...slots].find(s => !s.active);
    if (!slot && slots.size < size) {
      try { slot = create(); } catch (_) {
        counters.failed += queue.length;
        for (const task of queue.splice(0)) task.resolve(null);
        return;
      }
    }
    if (!slot) return;
    const task = queue.shift();
    if (slot.used) counters.reused++;
    slot.used = true;
    slot.active = task;
    slot.worker.ref();
    task.timer = setTimeout(() => {
      remove(slot);
      slot.worker.terminate().catch(() => {});
      dispatch();
    }, 60000);
    try { slot.worker.postMessage({ id: task.id, job: task.job }); }
    catch (_) { remove(slot); slot.worker.terminate().catch(() => {}); }
  }
}
function compute(job) {
  if (!size) return Promise.resolve(null);
  counters.submitted++;
  return new Promise(resolve => {
    queue.push({ id: ++nextId, job, resolve, timer: null });
    dispatch();
  });
}
function recordUse(ok) { counters[ok ? 'applied' : 'stale']++; }
function stats() { return { size, workers: slots.size, queued: queue.length, ...counters }; }
module.exports = { compute, recordUse, stats };
