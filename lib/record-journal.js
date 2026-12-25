'use strict';
// Durable per-record changes with periodic atomic snapshots. Records must have
// monotonically increasing revisions, including across a restart.
const fs = require('fs');
const snapshot = require('./async-snapshot');
function create(file, read, writeNow, delay = 1500, onCheckpoint) {
  const journal = file + '.journal';
  let revision = 0, generation = 0, dirty = false, running = false, timer = null;
  function replay(records) {
    let data;
    try { data = fs.readFileSync(journal, 'utf8'); }
    catch (e) { if (e.code === 'ENOENT') return; throw e; }
    const end = data.lastIndexOf('\n') + 1;
    // A crash can leave an incomplete final append. Never replay that tail.
    if (end !== data.length) fs.truncateSync(journal, Buffer.byteLength(data.slice(0, end)));
    for (const line of data.slice(0, end).split('\n')) {
      if (!line) continue;
      const entry = JSON.parse(line);
      if (!entry || typeof entry.key !== 'string' || !entry.value ||
          !Number.isSafeInteger(Number(entry.value.revision))) throw Error('Invalid record journal');
      const old = records[entry.key];
      if (!old || Number(entry.value.revision) >= Number(old.revision || 0))
        records[entry.key] = entry.value;
      dirty = true;
    }
    schedule();
  }
  function schedule() {
    if (!dirty || running || timer) return;
    timer = setTimeout(() => { timer = null; checkpoint(); }, delay);
    timer.unref();
  }
  async function checkpoint() {
    if (!dirty || running) return;
    running = true;
    const r = revision, g = generation;
    try {
      const written = await snapshot.writeObject(file, read(), () => generation === g);
      if (written && generation === g && revision === r) {
        fs.writeFileSync(journal, '');
        dirty = false;
        if (onCheckpoint) { try { onCheckpoint(read()); } catch (e) { console.error('[record checkpoint]', e.message); } }
      }
    } catch (e) { console.error('[record checkpoint]', e.message); }
    finally { running = false; schedule(); }
  }
  function flush() {
    ++generation;
    if (timer) { clearTimeout(timer); timer = null; }
    writeNow();
    fs.writeFileSync(journal, '');
    dirty = false;
  }
  function append(key, value) {
    ++revision;
    dirty = true;
    try { fs.appendFileSync(journal, JSON.stringify({ key, value }) + '\n', 'utf8'); }
    catch (e) {
      // The in-memory record is already updated. Preserve it with a full
      // synchronous snapshot if the append fails.
      flush();
      return;
    }
    schedule();
  }
  process.on('exit', () => { if (dirty) { try { flush(); } catch (e) { console.error('[record flush]', e.message); } } });
  return { replay, append, flush };
}
module.exports = { create };
