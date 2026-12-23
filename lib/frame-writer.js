'use strict';
// Preserve frame order while pacing large initialization responses.
function createFrameWriter(socket, {chunkSize = 400, intervalMs = 2} = {}) {
  let busy = false, timer = null, queuedBytes = 0;
  const queue = [];
  function clear() {
    if (timer) clearTimeout(timer);
    timer = null; queue.length = 0; queuedBytes = 0; busy = false;
  }
  socket.once('close', clear);
  function write(frame, cmd) {
    if (socket.destroyed) return;
    if (busy) {
      queuedBytes += frame.length;
      if (queuedBytes > 32 * 1024 * 1024) {
        socket.destroy(new Error('发送队列过大'));
        return;
      }
      queue.push([frame, cmd]);
      return;
    }
    if (frame.length <= chunkSize || (cmd !== 99991 && frame.length <= 1200)) {
      socket.write(frame);
      return;
    }
    busy = true;
    let offset = 0;
    function next() {
      if (socket.destroyed) return clear();
      const end = Math.min(offset + chunkSize, frame.length);
      const part = frame.subarray(offset, end);
      offset = end;
      socket.write(part, error => {
        if (error) { socket.destroy(error); return; }
        if (socket.destroyed) return clear();
        if (offset < frame.length) { timer = setTimeout(next, intervalMs); return; }
        busy = false; timer = null;
        while (!busy && queue.length && !socket.destroyed) {
          const [pending, pendingCmd] = queue.shift();
          queuedBytes -= pending.length;
          write(pending, pendingCmd);
        }
      });
    }
    next();
  }
  return write;
}
module.exports = { createFrameWriter };
