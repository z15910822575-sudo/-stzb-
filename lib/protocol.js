'use strict';
/**
 * 协议层：二进制帧 + 异或编码 + 紧凑序列化解析
 * 全部依据 游戏接口文档.md 第 ⑲ 章实现。
 *
 * 下行（服务器 → 客户端）：[len:4][cmd:4][payload]                8 字节头
 * 上行（客户端 → 服务器）：[len:4][server_id:4][auth:36][cmd:4][payload]  48 字节头
 * len = 本字段之后的剩余字节数，总帧长 = 4 + len，全部大端。
 *
 * payload = [seq:4] + body
 *   下行 body = 0x05 ‖ (明文 XOR 0x98)
 *   上行 body = [B0][B1][B2][KEY][0x05] ‖ (明文 XOR KEY)   KEY = body[3]
 */

const DOWN_KEY = 0x98;
const MAX_FRAME = 8 * 1024 * 1024;

/* ---------------- 常用消息号 → 名称 ---------------- */
const CMD_NAMES = {
  6: 'CONQUER_FIELD_CMD',
  63: 'ARMY_CALL_BACK',
  202: 'MAIL_INBOX',
  204: 'MAIL_INFO',
  220: 'MAIL_GET_CONTACTS',
  221: 'MAIL_REWARD_ONE_KEY',
  700: 'RANK_LIST',
  710: 'CHAT',
  711: 'CHAT_HISTORY',
  871: 'PROGRESS_GET_INFO',
  885: 'USER_OPEN_UI',
  694: 'SYNC_SERVER_TIME',
  2100: 'CHAT_BROADCAST',
  3400: 'SET_CLIENT_RED_DOT_DATA',
  4159: 'QUERY_ARMY_RELATED_FORT',
  4330: 'GET_LAND_NPC_ARMY',
  5025: 'GET_WORLD_SCENCE_INFO',
  5026: 'SEND_WORLD_SCENCE_FULL_INFO',
  5028: 'SEND_WORLD_SCENCE_CHANGE_INFO',
  6219: 'ARMY_REINFORCE_STAY_CHECK',
  6231: 'GET_BRIEF_BATTLE_REPORT_DETAIL',
  74: 'SKILL_TRANSFORM',
  20003: 'LOGIN_QUERY_SERVER',
  20008: 'LOGIN_ENTER_SERVER',
  98888: 'SYS_CONNECT_ACK',
  99991: 'SYS_TABLE_SCHEMA',
  99992: 'SYS_SERVER_LIST',
  90005: 'SYS_NOTIFY_DB_UPDATE',
  90006: 'SYS_PING',
};

function cmdName(cmd) {
  return CMD_NAMES[cmd] || ('CMD_' + cmd);
}

/* ---------------- 基础工具 ---------------- */
function u32(n) {
  const b = Buffer.allocUnsafe(4);
  b.writeUInt32BE(n >>> 0, 0);
  return b;
}

function xorBuf(buf, key) {
  const out = Buffer.allocUnsafe(buf.length);
  let i = 0;
  // XOR whole words when both views are aligned. The repeated byte mask is
  // independent of byte order. Unaligned buffers retain the byte-wise path.
  if (buf.length >= 32 && ((buf.byteOffset | out.byteOffset) & 3) === 0) {
    const words = buf.length >>> 2;
    const src = new Uint32Array(buf.buffer, buf.byteOffset, words);
    const dst = new Uint32Array(out.buffer, out.byteOffset, words);
    const mask = Math.imul(key & 255, 0x01010101);
    for (let j = 0; j < words; j++) dst[j] = src[j] ^ mask;
    i = words * 4;
  }
  for (; i < buf.length; i++) out[i] = buf[i] ^ key;
  return out;
}

/* ---------------- 编码 ---------------- */

/** 下行帧：服务器 → 客户端 */
function encodeDown(cmd, seq, plainBuf) {
  const body = Buffer.concat([Buffer.from([0x05]), xorBuf(plainBuf, DOWN_KEY)]);
  const payload = Buffer.concat([u32(seq), body]);
  const len = 4 + payload.length; // cmd + payload
  return Buffer.concat([u32(len), u32(cmd), payload]);
}

/** 上行帧：客户端 → 服务器（给测试工具用） */
function encodeUp(cmd, opts = {}) {
  const seq = opts.seq || 1;
  const serverId = opts.serverId || 0;
  const key = opts.key != null ? opts.key : 0x37;
  const plain = Buffer.isBuffer(opts.plain) ? opts.plain : Buffer.from(String(opts.plain || ''), 'utf8');
  const auth = Buffer.alloc(36);
  if (opts.auth) {
    const a = Buffer.from(String(opts.auth), 'utf8');
    a.copy(auth, 0, 0, Math.min(36, a.length));
  }
  const body = Buffer.concat([
    Buffer.from([0x00, 0x00, 0x00, key, 0x05]),
    xorBuf(plain, key),
  ]);
  const payload = Buffer.concat([u32(seq), body]);
  const len = 4 + 36 + 4 + payload.length; // server_id + auth + cmd + payload
  return Buffer.concat([u32(len), u32(serverId), auth, u32(cmd), payload]);
}

/* ---------------- 解码 ---------------- */

function decodePayload(payload, direction) {
  if (payload.length < 4) return { seq: 0, plain: Buffer.alloc(0), error: 'payload 不足 4 字节' };
  const seq = payload.readUInt32BE(0);
  const body = payload.subarray(4);
  try {
    if (direction === 'down') {
      if (body.length < 1) return { seq, plain: Buffer.alloc(0) };
      return { seq, plain: xorBuf(body.subarray(1), DOWN_KEY) };
    }
    // 上行
    if (body.length < 5) return { seq, plain: Buffer.alloc(0) };
    const key = body[3];
    return { seq, plain: xorBuf(body.subarray(5), key), key };
  } catch (e) {
    return { seq, plain: Buffer.alloc(0), error: e.message };
  }
}

/* ---------------- 流式拆帧 ---------------- */

class FrameParser {
  /** @param {'up'|'down'} direction */
  constructor(direction) {
    this.direction = direction;
    this.buf = Buffer.alloc(0);
  }

  /** 喂入原始字节，返回解出的帧数组 */
  push(chunk) {
    this.buf = this.buf.length ? Buffer.concat([this.buf, chunk]) : chunk;
    const frames = [];
    const headerLen = this.direction === 'up' ? 48 : 8;

    for (;;) {
      if (this.buf.length < 4) break;
      const len = this.buf.readUInt32BE(0);
      if (len < headerLen - 4 || len > MAX_FRAME) {
        // 帧头异常，无法继续同步，抛给上层断开
        throw new Error(`非法帧长度 len=${len}`);
      }
      const total = 4 + len;
      if (this.buf.length < total) break;

      const frame = this.buf.subarray(0, total);
      const f = { raw: Buffer.from(frame), len, total };
      if (this.direction === 'up') {
        f.serverId = frame.readUInt32BE(4);
        f.auth = frame.subarray(8, 44);
        f.cmd = frame.readUInt32BE(44);
        f.payload = frame.subarray(48);
      } else {
        f.cmd = frame.readUInt32BE(4);
        f.payload = frame.subarray(8);
      }
      const d = decodePayload(f.payload, this.direction);
      f.seq = d.seq;
      f.plain = d.plain;
      f.plainText = d.plain.toString('utf8');
      f.key = d.key;
      frames.push(f);

      this.buf = this.buf.subarray(total);
    }
    return frames;
  }
}

/* ---------------- 紧凑序列化解析 ---------------- */
/**
 * 文档里的明文不是 JSON：字典键不带引号，如 {33:[1107081],4:[]}
 * 这里写一个容错解析器，失败时上层回退成原始字符串。
 */
function parseLoose(text) {
  const s = String(text);
  let i = 0;

  const ws = () => {
    while (i < s.length && /\s/.test(s[i])) i++;
  };
  const fail = (msg) => {
    throw new Error(msg + ' @' + i);
  };

  function parseValue() {
    ws();
    const c = s[i];
    if (c === undefined) fail('意外结束');
    if (c === '{') return parseObject();
    if (c === '[') return parseArray();
    if (c === '(') return parseArray(true);
    if (c === '"' || c === "'") return parseString();
    // 字面量 / 数字
    let j = i;
    while (j < s.length && !/[,:\]}\)\s]/.test(s[j])) j++;
    const tok = s.slice(i, j);
    i = j;
    if (tok === 'true' || tok === 'True') return true;
    if (tok === 'false' || tok === 'False') return false;
    if (tok === 'null' || tok === 'None') return null;
    if (tok === '') fail('空 token');
    if (/^-?\d+$/.test(tok)) {
      const n = Number(tok);
      return Number.isSafeInteger(n) ? n : tok;
    }
    if (/^-?\d*\.\d+$/.test(tok)) return Number(tok);
    return tok; // 裸字符串（罕见）
  }

  function parseString() {
    const quote = s[i++];
    let out = '';
    while (i < s.length) {
      const c = s[i++];
      if (c === '\\') {
        const n = s[i++];
        if (n === 'n') out += '\n';
        else if (n === 't') out += '\t';
        else if (n === 'r') out += '\r';
        else if (n === 'u') {
          out += String.fromCharCode(parseInt(s.slice(i, i + 4), 16));
          i += 4;
        } else out += n;
      } else if (c === quote) {
        return out;
      } else out += c;
    }
    fail('字符串未闭合');
  }

  function parseObject() {
    i++; // {
    const obj = {};
    ws();
    if (s[i] === '}') {
      i++;
      return obj;
    }
    for (;;) {
      ws();
      let key;
      if (s[i] === '"' || s[i] === "'") key = parseString();
      else {
        let j = i;
        while (j < s.length && s[j] !== ':') j++;
        key = s.slice(i, j).trim();
        i = j;
      }
      ws();
      if (s[i] !== ':') fail('对象缺少冒号');
      i++;
      obj[key] = parseValue();
      ws();
      if (s[i] === ',') {
        i++;
        continue;
      }
      if (s[i] === '}') {
        i++;
        return obj;
      }
      fail('对象未闭合');
    }
  }

  function parseArray(isTuple) {
    const close = isTuple ? ')' : ']';
    i++;
    const arr = [];
    ws();
    if (s[i] === close) {
      i++;
      return arr;
    }
    for (;;) {
      arr.push(parseValue());
      ws();
      if (s[i] === ',') {
        i++;
        continue;
      }
      if (s[i] === close) {
        i++;
        return arr;
      }
      fail('数组未闭合');
    }
  }

  const v = parseValue();
  ws();
  return v;
}

/** 尽力解析，失败返回 { ok:false, raw } */
function tryParse(text) {
  if (!text || !text.trim()) return { ok: true, value: null, empty: true };
  try {
    return { ok: true, value: parseLoose(text) };
  } catch (e) {
    return { ok: false, raw: text, error: e.message };
  }
}

/** 转成给前端看的紧凑单行字符串 */
function preview(text, max = 240) {
  const t = String(text || '').replace(/\s+/g, ' ');
  return t.length > max ? t.slice(0, max) + '…' : t;
}

/**
 * 按文档格式序列化：字典键不带引号、字符串用单引号、null 写作 null
 * 例：[38704724, 3860475] / {33:[1107081],4:[]}
 */
function serializeLoose(v) {
  if (v === null || v === undefined) return 'null';
  if (typeof v === 'number') return Number.isFinite(v) ? String(v) : '0';
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (typeof v === 'string') return "'" + v.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/\n/g, '\\n') + "'";
  if (Array.isArray(v)) return '[' + v.map(serializeLoose).join(',') + ']';
  if (Buffer.isBuffer(v)) return "'" + v.toString('utf8') + "'";
  if (typeof v === 'object') {
    const parts = Object.entries(v).map(([k, val]) => {
      const key = /^[A-Za-z0-9_][A-Za-z0-9_]*$/.test(k) ? k : "'" + k + "'";
      return key + ':' + serializeLoose(val);
    });
    return '{' + parts.join(',') + '}';
  }
  return String(v);
}

const HEX_BYTES = Array.from({ length: 256 }, (_, n) => n.toString(16).padStart(2, '0') + ' ');
/** 帧的十六进制摘要 */
function hexDump(buf, max = 96) {
  if (!buf || !buf.length) return '';
  const part = buf.subarray(0, max);
  let s = '';
  for (let i = 0; i < part.length; i++) s += HEX_BYTES[part[i]];
  if (s) s = s.slice(0, -1);
  return buf.length > max ? s + ` …(+${buf.length - max}B)` : s;
}

module.exports = {
  DOWN_KEY,
  CMD_NAMES,
  cmdName,
  encodeDown,
  encodeUp,
  decodePayload,
  FrameParser,
  parseLoose,
  tryParse,
  preview,
  serializeLoose,
  hexDump,
  u32,
};
