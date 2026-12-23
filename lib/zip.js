'use strict';
/**
 * 极简 ZIP 打包（STORE 不压缩），零依赖。
 * 用于 ⑮ 热更包：/{version}.zip → script/network/_hotfix.py
 *
 * 关键：客户端补丁清单里写的是「版本号,大小,地址」，可能会校验大小。
 * 所以这里支持 targetSize：把 _hotfix.py 用注释填充到刚好让整个 zip 等于目标字节数。
 */

const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0 ^ -1;
  for (let i = 0; i < buf.length; i++) c = (c >>> 8) ^ CRC_TABLE[(c ^ buf[i]) & 0xff];
  return (c ^ -1) >>> 0;
}

function dosTime(d) {
  const time = ((d.getHours() & 0x1f) << 11) | ((d.getMinutes() & 0x3f) << 5) | ((d.getSeconds() / 2) & 0x1f);
  const date = (((d.getFullYear() - 1980) & 0x7f) << 9) | (((d.getMonth() + 1) & 0xf) << 5) | (d.getDate() & 0x1f);
  return { time, date };
}

/** 单文件 STORE zip 的固定开销：本地头 30 + 中央目录 46 + EOCD 22 + 文件名 ×2 */
function overheadFor(nameLen) {
  return 30 + 46 + 22 + nameLen * 2;
}

/**
 * @param {Array<{name:string, data:Buffer|string}>} files
 * @param {number} [targetSize] 目标总字节数（会用注释填充最后一个文件）
 */
function createZip(files, targetSize) {
  const list = files.map((f) => ({
    name: f.name,
    data: Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8'),
  }));

  if (targetSize && list.length) {
    // EOCD 只有一份（22 字节），其余按文件计
    const fixed = 22 + list.reduce((s, f) => s + 30 + 46 + Buffer.byteLength(f.name) * 2, 0);
    const need = targetSize - fixed;
    const cur = list.reduce((s, f) => s + f.data.length, 0);
    if (need > cur) {
      const pad = need - cur;
      const last = list[list.length - 1];
      // 用注释行填充，保证仍是合法 Python
      let filler = '';
      while (filler.length < pad) filler += '#\n';
      const padded = Buffer.concat([last.data, Buffer.from(filler.slice(0, pad), 'utf8')]);
      last.data = padded;
    }
  }

  const now = new Date();
  const { time, date } = dosTime(now);
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const f of list) {
    const nameBuf = Buffer.from(f.name, 'utf8');
    const data = f.data;
    const crc = crc32(data);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6); // UTF-8
    local.writeUInt16LE(0, 8); // store
    local.writeUInt16LE(time, 10);
    local.writeUInt16LE(date, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt16LE(time, 12);
    central.writeUInt16LE(date, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(data.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    locals.push(local, data);
    centrals.push(central);
    offset += local.length + data.length;
  }

  const centralBuf = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(list.length, 8);
  end.writeUInt16LE(list.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);

  return Buffer.concat([...locals, centralBuf, end]);
}

module.exports = { createZip, crc32, overheadFor };
