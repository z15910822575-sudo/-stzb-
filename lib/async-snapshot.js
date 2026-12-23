'use strict';

const fs = require('fs');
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
    try { fs.renameSync(backup, file + '.prev'); } catch (_) {}
    fs.renameSync(temp, file);
    return true;
  } finally {
    await remove(temp);
    await remove(backup);
  }
}

// Clone the snapshot at dispatch time. JSON encoding and disk writing run
// outside the request thread. Publication still obeys the generation guard.
async function writeObject(file, object, current, options = {}) {
  const { Worker } = require('worker_threads');
  const temp = file + '.async-' + process.pid + '-' + (++sequence);
  const backup = temp + '.prev';
  const remove = async name => { try { await fs.promises.unlink(name); } catch (_) {} };
  try {
    await new Promise((resolve, reject) => {
      const worker = new Worker(`
        const { parentPort, workerData } = require('worker_threads');
        let object=workerData.object;
        if(workerData.format==='lands'){
          const out=Object.create(null);
          for(const [sid,bucket] of Object.entries(object.buckets))
            for(const [wid,land] of Object.entries(bucket))
              out[Number(sid)===object.primary?wid:sid+':'+wid]={...land,serverId:Number(sid)};
          object=out;
        }
        require('fs').writeFileSync(workerData.file, JSON.stringify(object), 'utf8');
        parentPort.postMessage('done');
      `, { eval: true, workerData: { file: temp, object, format: options.format } });
      worker.once('message', resolve);
      worker.once('error', reject);
      worker.once('exit', code => { if (code !== 0) reject(new Error('Snapshot worker exit ' + code)); });
    });
    if (!current()) return false;
    try { await fs.promises.copyFile(file, backup); } catch (_) {}
    if (!current()) return false;
    try { fs.renameSync(backup, file + '.prev'); } catch (_) {}
    fs.renameSync(temp, file);
    return true;
  } finally {
    await remove(temp);
    await remove(backup);
  }
}

module.exports = { write, writeObject };
