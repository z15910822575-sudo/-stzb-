'use strict';
const { parentPort } = require('worker_threads');
const { computeWaves } = require('./battle-compute');

parentPort.on('message', ({ id, job }) => {
  try {
    parentPort.postMessage({ id, results: computeWaves(job) });
  } catch (error) {
    parentPort.postMessage({ id, error: String(error?.message || error) });
  }
});
