'use strict';
const { parentPort } = require('worker_threads');
const { computeWaves } = require('./battle-compute');

const { performance } = require('perf_hooks');
parentPort.on('message', ({ id, job, profile }) => {
  try {
    const start = profile ? performance.now() : 0;
    const timing = profile ? { computeMs: 0 } : null;
    const results = computeWaves(job, timing);
    parentPort.postMessage({ id, results, ...(timing ? {
      computeMs: timing.computeMs, workerMs: performance.now() - start,
    } : {}) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.message || error) });
  }
});
