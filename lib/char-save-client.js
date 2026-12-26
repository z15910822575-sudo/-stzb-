'use strict';
// 主线程侧版本化角色存档客户端：
// - 调度 CharFieldSerializer 按业务字段分块序列化（8ms 预算只在两次序列化之间 setImmediate 让出主线程）；
// - 只把拼接好的 JSON 字符串和标量元信息发给存档 Worker（不传大角色对象，避免 structured clone 复制开销）；
// - 在途快照限流，Worker 回执版本与当前脏版本一致才清除脏标记。

const { Worker } = require('worker_threads');
const path = require('path');
const { CharFieldSerializer, yieldImmediate } = require('./char-field-blocks');

const FLUSH_MAX_ROWS = 16;
const MAX_INFLIGHT_CHARS = 48;

let _lastStamp = 0;
function nextStamp(minAfter = 0) {
  const now = Date.now() * 1000;
  let dbVer = 0;
  try { dbVer = Number(require('./mysql-store').getMaxDbSaveVer()) || 0; } catch (_) {}
  _lastStamp = Math.max(now, _lastStamp + 1, Number(minAfter) + 1 || 0, dbVer + 1);
  return _lastStamp;
}
function metaOf(char, serverId, saveVer) {
  const cityWid = Number(char.cityWid) || 0;
  let cityLevel = 0;
  for (const b of char.builds || []) {
    if (Number(b.buildId) !== 10) continue;
    if (b.cityWid && Number(b.cityWid) !== cityWid) continue;
    const lv = Math.max(0, Number(Number(b.state) ? b.previousLevel : b.level) || 0);
    if (lv > cityLevel) cityLevel = lv;
  }
  return {
    userid: Number(char.userid),
    server_id: Number(serverId != null ? serverId : char.serverId),
    name: String(char.name || ''),
    city_level: cityLevel,
    hufu: Number((char.res || {}).hufu) || 0,
    yufu: Number((char.res || {}).yufu) || 0,
    money: Number((char.res || {}).money) || 0,
    union_id: Number(char.unionId) || 0,
    save_ver: Number(saveVer) || nextStamp(),
  };
}

class CharSaveClient {
  constructor(creds, callbacks = {}) {
    this.creds = creds;
    this.onSaved = callbacks.onSaved || (() => {});
    this.onError = callbacks.onError || (() => {});
    this.onFallback = callbacks.onFallback || (() => {});
    this.worker = null;
    this.ready = false;
    this.fatal = false;
    this.consecutiveWriteErrors = 0;
    this.pending = new Map();     // key -> { key, char, dirtyVer, sid }
    this.inflight = new Map();    // key -> dirtyVer（已发 worker 未收到 ack 的最新版本）
    this.serializers = new Map(); // key -> CharFieldSerializer
    this.inflightStamps = new Map(); // key -> 当前已发 worker 最新快照的 stamp
    this.inflightAt = new Map(); // key -> 最近一次发出时间（超时未 ack 允许重发）
    this.pumpPromise = null;
    this.pumpAgain = false;
    this.stats = { serializedChars: 0, sentSnapshots: 0, yields: 0, acks: 0, bytesSent: 0, syncFallbacks: 0 };
  }

  _ensureWorker() {
    if (this.worker || this.fatal) return;
    const w = new Worker(path.join(__dirname, 'char-save-worker.js'));
    this.worker = w;
    w.unref();
    w.on('message', (msg) => {
      if (!msg) return;
      if (msg.type === 'ready') { this.ready = true; return; }
      if (msg.type === 'ack') {
        this.consecutiveWriteErrors = 0;
        for (const it of msg.items || []) {
          const cur = this.inflight.get(it.key);
          if (cur != null && it.ver >= cur) { this.inflight.delete(it.key); this.inflightAt.delete(it.key); }
          this.stats.acks++;
          try { this.onSaved(it.key, it.ver); } catch (_) {}
        }
        this._kick();
        return;
      }
      if (msg.type === 'writeError') {
        this.consecutiveWriteErrors = Math.max(this.consecutiveWriteErrors + 1, Number(msg.count) || 1);
        try { this.onError(new Error(msg.error), this.consecutiveWriteErrors); } catch (_) {}
        return;
      }
    });
    w.on('error', (err) => {
      this.fatal = true;
      try { this.onError(err || new Error('char-save worker error'), 99); } catch (_) {}
      this._failAllInflightAsPending();
    });
    w.on('exit', (code) => {
      if (code !== 0) {
        this.fatal = true;
        this._failAllInflightAsPending();
      }
    });
    try { w.postMessage({ type: 'init', creds: this.creds }); } catch (_) { this.fatal = true; }
  }

  retryStalled(maxWaitMs = 10000) {
    const now = Date.now();
    let n = 0;
    for (const [key, ver] of this.inflight) {
      const since = this.inflightAt.get(key) || 0;
      if (now - since >= maxWaitMs) {
        this.inflight.delete(key);
        this.inflightAt.delete(key);
        this.pending.delete(key); // 强制以最新角色状态重新生成 stamp 发送
        n++;
      }
    }
    return n;
  }
  _failAllInflightAsPending() {
    this.inflightAt.clear();
    for (const [key, ver] of this.inflight) {
      this.onError(new Error('存档Worker异常退出'), 99);
      // 触发外层立即走兜底路径，由外层按 key 提供角色对象写库或写文件
      try { this.onFallback(key, ver); } catch (_) {}
    }
    this.inflight.clear();
  }

  requestSave(key, char, dirtyVer, sid) {
    if (this.fatal || !char) return false;
    if (this.inflight.get(key) === dirtyVer && Date.now() - (this.inflightAt.get(key) || 0) < 10000) return true;
    const pendingSame = this.pending.get(key);
    if (pendingSame && pendingSame.dirtyVer === dirtyVer) { this._kick(); return true; }
    this._ensureWorker();
    if (!this.worker || this.fatal) return false;
    const prev = this.pending.get(key);
    if (!prev || dirtyVer >= prev.dirtyVer) {
      const prevStamp = (prev && prev.stamp) || (this.inflightStamps && this.inflightStamps.get(key)) || 0;
      this.pending.set(key, { key, char, dirtyVer, sid, stamp: nextStamp(prevStamp) });
    }
    // 若该 key 已有更新版本在途，不阻塞新快照发送（worker 按版本号丢弃旧包）
    this._kick();
    return true;
  }

  _kick() {
    if (this.pumpPromise) { this.pumpAgain = true; return; }
    this.pumpPromise = this._pumpLoop()
      .catch((err) => { try { this.onError(err, 50); } catch (_) {} })
      .finally(() => { this.pumpPromise = null; });
  }

  async _pumpLoop() {
    do {
      this.pumpAgain = false;
      let budgetStart = Date.now();
      while (this.pending.size) {
        if (this.fatal || !this.worker) return;
        if (this.inflight.size >= MAX_INFLIGHT_CHARS) {
          await new Promise(r => setTimeout(r, 15));
          budgetStart = Date.now();
          continue;
        }
        // 取一批角色（每次最多 16 个进入本轮序列化，序列化本身在角色字段间 8ms 让出）
        const batch = [];
        for (const item of this.pending.values()) {
          batch.push(item);
          this.pending.delete(item.key);
          if (batch.length >= FLUSH_MAX_ROWS) break;
        }
        for (const it of batch) {
          if (this.fatal || !this.worker) return;
          let ser = this.serializers.get(it.key);
          if (!ser) { ser = new CharFieldSerializer(); this.serializers.set(it.key, ser); }
          // 每次调用 serializeChar 之间（即两次角色序列化之间）若累计超 8ms 预算先让出主线程
          if (Date.now() - budgetStart >= 8) {
            await yieldImmediate();
            budgetStart = Date.now();
            this.stats.yields++;
          }
          const data = await ser.serializeChar(it.char, 8, this.stats);
          this.stats.serializedChars++;
          if (!data) continue;
          this.inflight.set(it.key, it.dirtyVer);
          this.inflightAt.set(it.key, Date.now());
          this.inflightStamps.set(it.key, it.stamp);
          try {
            this.worker.postMessage({ type: 'snapshot', key: it.key, ver: it.dirtyVer, data, meta: metaOf(it.char, it.sid, it.stamp) });
            this.stats.sentSnapshots++;
            this.stats.bytesSent += data.length;
          } catch (e) {
            this.inflight.delete(it.key);
            throw e;
          }
          // 每次完整角色序列化完成后，若超过 8ms 预算立即 setImmediate 让出主线程
          if (Date.now() - budgetStart >= 8) {
            await yieldImmediate();
            budgetStart = Date.now();
            this.stats.yields++;
          }
        }
      }
    } while (this.pumpAgain || this.pending.size);
  }

  isIdle() {
    return this.pending.size === 0 && this.inflight.size === 0 && !this.pumpPromise;
  }

  async flush(timeoutMs = 2800) {
    this._kick();
    if (this.worker && !this.fatal && this.pending.size === 0) {
      // 催促 worker 立即排空当前批次缓冲
      try { this.worker.postMessage({ type: 'flush', id: Date.now() }); } catch (_) {}
    }
    const deadline = Date.now() + Math.max(100, timeoutMs);
    while (!this.isIdle() && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 10));
      this._kick();
    }
    return this.isIdle();
  }

  // 确保某角色的本地片段缓存与重发不受异常残留影响
  hasWorker() { return !!this.worker && !this.fatal; }
  terminate() { if (this.worker) { try { this.worker.terminate(); } catch (_) {} this.worker = null; } }
}

module.exports = { CharSaveClient };
