'use strict';

// Only plain battle inputs enter this module. It has no access to world settlement.
const battle = require('./battle');

function computeWaves(job, timing) {
  let A = job.A;
  const results = [];
  for (const B of job.Bs) {
    const input = structuredClone({ A, B, opts: job.opts });
    const start = timing ? require('perf_hooks').performance.now() : 0;
    const result = battle.simulate(A, B, job.opts);
    if (timing) timing.computeMs += require('perf_hooks').performance.now() - start;
    results.push({ input, result: structuredClone(result) });
    if (result.result !== 'win') break;
    A = result.aStats;
    A.troops = A.heroes.reduce((n, h) => n + (Number(h.troops) || 0), 0);
    A.heroes = A.heroes.map(h => ({
      ...h, troops: Number(h.troops) || 0, wounded: Number(h.wounded) || 0, dead: 0,
    }));
  }
  return results;
}

module.exports = { computeWaves };
