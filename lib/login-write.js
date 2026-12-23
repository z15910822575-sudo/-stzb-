'use strict';

// 将较大的登录应答分段写入，保持同一连接上的报文顺序。
function createLoginWriter(socket, chunkSize = 1348, intervalMs = 350) {
  let busy = false, timer = null;
  const pending = [];
  socket.once('close', () => { if (timer) clearTimeout(timer); pending.length = 0; });

  function write(frame, cmd) {
    if (socket.destroyed) return;
    if (busy) { pending.push([frame, cmd]); return; }
    if (cmd !== 99992 || frame.length <= chunkSize) { socket.write(frame); return; }
    busy = true;
    let offset = 0;
    function next() {
      if (socket.destroyed) return;
      const end = Math.min(offset + chunkSize, frame.length);
      const part = frame.subarray(offset, end);
      offset = end;
      try {
        socket.write(part, error => {
          if (error || socket.destroyed) return;
          if (offset < frame.length) { timer = setTimeout(next, intervalMs); return; }
          busy = false;
          try {
            while (!busy && pending.length && !socket.destroyed) write(...pending.shift());
          } catch (e) { socket.destroy(e); }
        });
      } catch (e) { socket.destroy(e); }
    }
    next();
  }
  return write;
}

module.exports = { createLoginWriter };
