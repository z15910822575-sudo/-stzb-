'use strict';

const fs = require('fs');
const profile = require('./battle-profile');
let sequence = 0;

// Publish only while this snapshot is still current. Immediate saves can
// supersede an in-flight write without letting it overwrite newer data.
async function write(file, data, current) {
  const temp = file + '.async-' + process.pid + '-' + (++sequence);
  const backup = temp + '.prev';
  const remove = async name => { try { await fs.promises.unlink(name); } catch (_) {} };
  try {
    await fs.promises.writeFile(temp, data, 'utf8');
    if (!current()) return false;
    try { await fs.promises.copyFile(file, backup); } catch (_) {}
    if (!current()) return false;
    // No await between checking the generation and publishing the files.
    const publish = profile.start();
    try {
      try { fs.renameSync(backup, file + '.prev'); } catch (_) {}
      fs.renameSync(temp, file);
    } finally { profile.end('snapshot_publish', publish); }
    return true;
  } finally {
    await remove(temp);
    await remove(backup);
  }
}

// Clone the snapshot at dispatch time. JSON encoding and disk writing run
// outside the request thread. Publication still obeys the generation guard.
async function writeObject(file, object, current, options = {}) {
  const wall = profile.start();
  const { Worker } = require('worker_threads');
  const temp = file + '.async-' + process.pid + '-' + (++sequence);
  const backup = temp + '.prev';
  const remove = async name => { try { await fs.promises.unlink(name); } catch (_) {} };
  try {
    await new Promise((resolve, reject) => {
      const dispatch = profile.start();
      const worker = new Worker(`
        const { parentPort, workerData } = require('worker_threads');
        const { performance } = require('perf_hooks');
        let object=workerData.object;
        if(workerData.format==='lands'){
          const out=Object.create(null);
          for(const [sid,bucket] of Object.entries(object.buckets))
            for(const [wid,land] of Object.entries(bucket))
              out[Number(sid)===object.primary?wid:sid+':'+wid]={...land,serverId:Number(sid)};
          object=out;
        }
        const jsonStart=performance.now();
        const json=JSON.stringify(object);
        const jsonMs=performance.now()-jsonStart;
        const writeStart=performance.now();
        require('fs').writeFileSync(workerData.file, json, 'utf8');
        parentPort.postMessage({jsonMs,writeMs:performance.now()-writeStart});
      `, { eval: true, workerData: { file: temp, object, format: options.format } });
      profile.end('snapshot_worker_dispatch', dispatch);
      worker.once('message', msg => {
        if (profile.enabled && msg && typeof msg === 'object') {
          profile.record('snapshot_worker_json', msg.jsonMs);
          profile.record('snapshot_worker_write', msg.writeMs);
        }
        resolve();
      });
      worker.once('error', reject);
      worker.once('exit', code => { if (code !== 0) reject(new Error('Snapshot worker exit ' + code)); });
    });
    if (!current()) return false;
    try { await fs.promises.copyFile(file, backup); } catch (_) {}
    if (!current()) return false;
    const publish = profile.start();
    try {
      try { fs.renameSync(backup, file + '.prev'); } catch (_) {}
      fs.renameSync(temp, file);
    } finally { profile.end('snapshot_publish', publish); }
    return true;
  } finally {
    await remove(temp);
    await remove(backup);
    profile.end('snapshot_wall', wall);
  }
}

module.exports = { write, writeObject };
