'use strict';
const { performance } = require('perf_hooks');

// Opt-in, bounded aggregates only. No player IDs, payloads or file paths.
const enabled = process.env.STZB_BATTLE_PROFILE === '1';
const bounds = [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100, 250, 500, 1000, 2500, 5000, 10000, Infinity];
const values = new Map();
function start() { return enabled ? performance.now() : 0; }
function record(name, ms) {
  if (!enabled || !Number.isFinite(ms) || ms < 0) return;
  let v = values.get(name);
  if (!v) { v = { count: 0, sum: 0, max: 0, bins: bounds.map(() => 0) }; values.set(name, v); }
  v.count++; v.sum += ms; v.max = Math.max(v.max, ms);
  const i = bounds.findIndex(b => ms <= b);
  v.bins[i < 0 ? bounds.length - 1 : i]++;
}
function end(name, at) { if (enabled) record(name, performance.now() - at); }
function snapshot(reset = false) {
  const out = {};
  for (const [name, v] of values) {
    function percentile(p) {
      let n = 0;
      for (let i = 0; i < bounds.length; i++) {
        n += v.bins[i];
        if (n >= Math.ceil(v.count * p)) return Number.isFinite(bounds[i]) ? bounds[i] : v.max;
      }
      return v.max;
    }
    const round = n => +n.toFixed(3);
    out[name] = { count: v.count, totalMs: round(v.sum), meanMs: round(v.sum/v.count),
      p95UpperMs: round(percentile(.95)), maxMs: round(v.max) };
  }
  if (reset) values.clear();
  return out;
}
function startReporter() {
  if (!enabled) return;
  const interval = Math.max(10000, Number(process.env.STZB_BATTLE_PROFILE_INTERVAL_MS) || 60000);
  setInterval(() => {
    const metrics = snapshot(true);
    if (Object.keys(metrics).length) console.log('[BATTLE_PROFILE] ' + JSON.stringify(metrics));
  }, interval).unref();
}
module.exports = { enabled, start, end, record, snapshot, startReporter };
