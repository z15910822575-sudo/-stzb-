'use strict';
/**
 * 日志总线：环形缓冲 + 订阅推送（SSE 用）
 * 所有 HTTP 请求、TCP 帧都从这里进，前端日志面板从 /api/logs/stream 实时拉。
 */

const fs = require('fs');
const path = require('path');
const MAX_ENTRIES = 3000;
const TRACE_FILE = path.join(__dirname, '..', 'data', 'login_trace.log');
const TRACE_MAX_BYTES = 20 * 1024 * 1024;
let traceStream = null;
let traceBytes = 0;
function openTraceStream() {
  try { traceBytes = fs.statSync(TRACE_FILE).size || 0; } catch (_) { traceBytes = 0; }
  const stream = fs.createWriteStream(TRACE_FILE, { flags: 'a' });
  traceStream = stream;
  stream.on('error', () => { if (traceStream === stream) traceStream = null; });
}
function rotateTrace() {
  const old = traceStream;
  traceStream = null;
  try { if (old) old.end(); } catch (_) {}
  try { if (fs.existsSync(TRACE_FILE + '.1')) fs.unlinkSync(TRACE_FILE + '.1'); } catch (_) {}
  try { fs.renameSync(TRACE_FILE, TRACE_FILE + '.1'); } catch (_) {}
  traceBytes = 0;
  openTraceStream();
}
function writeLoginTrace(line) {
  if (!traceStream) openTraceStream();
  const bytes = Buffer.byteLength(line);
  // Bound diagnostic file growth: keep one rolled file (login_trace.log.1), at most 20MB active.
  if (traceStream && traceBytes > 0 && traceBytes + bytes > TRACE_MAX_BYTES) rotateTrace();
  // Bound diagnostic buffering if the disk is slow.
  if (traceStream && traceStream.writableLength < 1024 * 1024) {
    traceStream.write(line);
    traceBytes += bytes;
  }
}

class Logger {
  constructor() {
    this.entries = [];
    this.head = 0;
    this.seq = 0;
    this.subs = new Set();
    this.stats = {
      http: 0,
      tcp: 0,
      tcpIn: 0,
      tcpOut: 0,
      errors: 0,
      startedAt: Date.now(),
    };
  }

  /**
   * @param {object} e 日志条目
   *   channel: 'http' | 'tcp' | 'system'
   */
  add(e) {
    const entry = {
      id: ++this.seq,
      ts: Date.now(),
      channel: e.channel || 'system',
      level: e.level || 'info',
      ...e,
    };
    if (this.entries.length < MAX_ENTRIES) {
      this.entries.push(entry);
    } else {
      this.entries[this.head] = entry;
      this.head = (this.head + 1) % MAX_ENTRIES;
    }
    if (entry.channel === 'http') this.stats.http++;
    else if (entry.channel === 'tcp') {
      this.stats.tcp++;
      if (entry.direction === 'in') this.stats.tcpIn++;
      else if (entry.direction === 'out') this.stats.tcpOut++;
    }
    if (entry.level === 'error') this.stats.errors++;

    this.broadcast(entry);
    return entry;
  }

  http(fields) {
    return this.add({ channel: 'http', ...fields });
  }

  tcp(fields) {
    return this.add({ channel: 'tcp', ...fields });
  }

  system(message, extra = {}) {
    return this.add({ channel: 'system', message, ...extra });
  }

  broadcast(entry) {
    if (!this.subs.size) return;
    const line = `data: ${JSON.stringify(entry)}\n\n`;
    for (const res of this.subs) {
      try {
        res.write(line);
      } catch (_) {
        this.subs.delete(res);
      }
    }
  }

  subscribe(res) {
    this.subs.add(res);
    return () => this.subs.delete(res);
  }

  recent(limit = 300) {
    const count = Math.min(this.entries.length, Math.max(0, Math.trunc(limit) || 0));
    if (!count) return [];
    const start = (this.head + this.entries.length - count) % this.entries.length;
    if (start + count <= this.entries.length) return this.entries.slice(start, start + count);
    return this.entries.slice(start).concat(this.entries.slice(0, (start + count) % this.entries.length));
  }

  clear() {
    this.entries.length = 0;
    this.head = 0;
    this.stats.http = 0;
    this.stats.tcp = 0;
    this.stats.tcpIn = 0;
    this.stats.tcpOut = 0;
    this.stats.errors = 0;
  }

  snapshotStats() {
    return { ...this.stats, uptime: Date.now() - this.stats.startedAt };
  }

  /** 登录链路持久化追踪：追加写入 data/login_trace.log（排查“第一次登录失败”用） */
  trace(tag, data) {
    try {
      const line = `${new Date().toISOString()} [${tag}] ${typeof data === 'string' ? data : JSON.stringify(data)}\n`;
      writeLoginTrace(line);
    } catch (_) {}
  }
}

module.exports = new Logger();
