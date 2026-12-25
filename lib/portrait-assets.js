'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.join(__dirname, '..', 'data', 'portrait_assets');
const updates = path.join(__dirname, '..', 'data', 'portrait_updates');
const nativeRoot = path.join(__dirname, '..', 'data', 'portrait_native_refresh');
const officialRoot = path.join(__dirname, '..', 'data', 'portrait_official_refresh');
const detailRoot = path.join(__dirname, '..', 'data', 'portrait_detail_refresh');
const reencRoot = path.join(__dirname, '..', 'data', 'portrait_reenc_astc');
const reportRoot = path.join(__dirname, '..', 'data', 'portrait_report_png');
const upstream = 'https://g10.gsf.netease.com/mini2/';
const pending = new Map();
const cache = new Map();
const CACHE_BYTES = 16 * 1024 * 1024;
let cacheBytes = 0;
function cachePortrait(name, data) {
  // Large videos stay on disk. Bound both bytes and entries for image caching.
  if (data.length > 1024 * 1024) return data;
  while (cache.size && (cacheBytes + data.length > CACHE_BYTES || cache.size >= 256)) {
    const oldest = cache.keys().next().value;
    cacheBytes -= cache.get(oldest).length;
    cache.delete(oldest);
  }
  cache.set(name, data);
  cacheBytes += data.length;
  return data;
}
let index;
let rawIndex;

function dynamicSkinResourceId(name) {
  const match = /^card\/(?:card_big\/big_card_|card_picture\/pic_card_|card_(?:images|summon|long_icon|report)\/card_|(?:card_icon|card_report)\/card_icon_|card_videos\/video_|card_videos_new\/new_video_|card_2d_videos\/big_)(\d{6})/.exec(name);
  if (match) return Number(match[1]);
  const play = /^cg\/card_play\/(?:card|card_op|card_op_p)_(\d{6})/.exec(name);
  return play ? Number(play[1]) : 0;
}

// 动态皮肤资源只下发已开放款式，其余款式不进入客户端下载清单。
function isDynamicSkinResource(name, ids) {
  if (/^card\/card_2d_videos\/facade_videos\//.test(name)) return true;
  const id = dynamicSkinResourceId(name);
  return !!id && ids.has(id);
}

function getIndex() {
  if (!index) {
    try {
      const base = JSON.parse(fs.readFileSync(path.join(root, 'index.json'), 'utf8'));
      const extra = JSON.parse(fs.readFileSync(path.join(root, 'extra-index.json'), 'utf8'));
      const latest = JSON.parse(fs.readFileSync(path.join(updates, 'index.json'), 'utf8'));
      const formation = JSON.parse(fs.readFileSync(path.join(updates, 'formation-index.json'), 'utf8'));
      const display = JSON.parse(fs.readFileSync(path.join(updates, 'display-index.json'), 'utf8'));
      const native = JSON.parse(fs.readFileSync(path.join(nativeRoot, 'index.json'), 'utf8'));
      const official = JSON.parse(fs.readFileSync(path.join(officialRoot, 'index.json'), 'utf8'));
      const detail = JSON.parse(fs.readFileSync(path.join(detailRoot, 'index.json'), 'utf8'));
      // 8x8 ASTC 重编码层：新立绘原为 12x12 block(0x93bd)，客户端不显示，统一转成 8x8(0x93b7)。
      const reenc = JSON.parse(fs.readFileSync(path.join(reencRoot, 'index.json'), 'utf8'));
      const report = JSON.parse(fs.readFileSync(path.join(reportRoot, 'index.json'), 'utf8'));
      const cosmetics = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'data', 'cosmetic-resource-index.json'), 'utf8'));
      const replacements = Object.fromEntries(Object.entries(official).filter(([, info]) => info.replace));
      const merged = { ...official, ...base, ...extra, ...latest, ...formation, ...display, ...native };
      // Refresh the affected cards before the larger background resource queue.
      const priority = {};
      for (const id of [100424, 100005, 100337, 100022, 100068, 100704]) {
        for (const name of [
          `card/card_big/big_card_${id}.jpg`,
          `card/card_summon/card_${id}.astc`,
          `card/card_images/card_${id}.astc`,
          `card/card_long_icon/card_${id}.astc`,
          `card/card_icon/card_icon_${id}01.astc`,
          `card/card_icon/card_icon_${id}02.astc`
        ]) {
          if (merged[name]) priority[name] = { ...merged[name], version: merged[name].version + 4000000 };
        }
      }
      // The remaining native-layer resources of the refreshed cards (card_picture/card_report)
      // need the same refresh bump, otherwise they keep a lower version than the official art.
      for (const [name, info] of Object.entries(native)) {
        if (!priority[name]) priority[name] = { ...info, version: info.version + 4000000 };
      }
      // Native updated art wins over the older official replacements; the refresh bump stays on top.
      index = { ...merged, ...replacements, ...native, ...priority, ...report, ...cosmetics, ...detail, ...reenc };
      rawIndex = { ...index };
      const appearance = require('./appearance-skin');
      const ids = appearance.dynamicSkinItemIds();
      const enabled = new Set();
      for (const id of ids) if (appearance.isDynamicSkinEnabled(id)) enabled.add(Number(id));
      for (const name of Object.keys(index)) {
        if (!isDynamicSkinResource(name, ids)) continue;
        if (!enabled.has(dynamicSkinResourceId(name))) delete index[name];
      }
    }
    catch (_) { return null; }
  }
  return index;
}

// Read the named member from the ZIP container used by the game's .mf files.
function extractMember(zip, name) {
  const end = zip.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06]));
  if (end < 0 || end + 22 > zip.length) throw new Error('Invalid portrait archive');
  let pos = zip.readUInt32LE(end + 16);
  const count = zip.readUInt16LE(end + 10);
  for (let i = 0; i < count; i++) {
    if (pos + 46 > zip.length || zip.readUInt32LE(pos) !== 0x02014b50) throw new Error('Invalid ZIP directory');
    const method = zip.readUInt16LE(pos + 10);
    const compressedSize = zip.readUInt32LE(pos + 20);
    const nameSize = zip.readUInt16LE(pos + 28);
    const extraSize = zip.readUInt16LE(pos + 30);
    const commentSize = zip.readUInt16LE(pos + 32);
    const offset = zip.readUInt32LE(pos + 42);
    const member = zip.toString('utf8', pos + 46, pos + 46 + nameSize);
    if (member === name) {
      if (offset + 30 > zip.length || zip.readUInt32LE(offset) !== 0x04034b50) throw new Error('Invalid ZIP member');
      const start = offset + 30 + zip.readUInt16LE(offset + 26) + zip.readUInt16LE(offset + 28);
      if (start + compressedSize > zip.length) throw new Error('Truncated ZIP member');
      const data = zip.subarray(start, start + compressedSize);
      if (method === 0) return data;
      if (method === 8) return zlib.inflateRawSync(data);
      throw new Error('Unsupported ZIP compression');
    }
    pos += 46 + nameSize + extraSize + commentSize;
  }
  throw new Error('Portrait missing from archive');
}

function valid(name, info, data) {
  if (data.length !== info.size || data.length < 8) return false;
  const key = Buffer.from('8e509fe8596791fb', 'hex');
  const header = Buffer.from(data.subarray(0, 8).map((v, i) => v ^ key[i]));
  if (name.endsWith('.png')) return header.equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  // Dynamic hero portraits use XOR-encrypted MP4 videos (ftyp box at offset 4 after XOR).
  if (name.endsWith('.mp4')) {
    const h = Buffer.from(data.subarray(0, 12).map((v, i) => v ^ key[i & 7]));
    return h.subarray(4, 8).toString('ascii') === 'ftyp';
  }
  // Some native card_big archives use PNG bytes with a .jpg filename.
  if (name.endsWith('.jpg')) {
    return header.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex')) ||
      header.equals(Buffer.from('89504e470d0a1a0a', 'hex'));
  }
  return header.equals(Buffer.from('ab4b5458203131bb', 'hex'));
}

function getResourceInfo(name) {
  const entries = getIndex();
  if (entries && Object.prototype.hasOwnProperty.call(entries, name)) return entries[name];
  // 暂停动态皮肤期间清单不下发动态皮肤资源，但旧会话/已拥有皮肤仍会按直链取静态图；静态图按需放行，视频保持禁用。
  if (rawIndex && Object.prototype.hasOwnProperty.call(rawIndex, name) && !name.endsWith('.mp4')) return rawIndex[name];
  return null;
}

async function load(name) {
  const info = getResourceInfo(name);
  if (!info) throw new Error('Unknown portrait');
  if (info.file) {
    if (info.file !== name || !/^card\/(?:card_(?:images|summon|long_icon)\/card_\d+\.(?:astc|png)|card_icon\/card_icon_\d+\.(?:astc|png)|card_picture\/pic_card_\d+\.(?:astc|png)|card_report\/card_\d+\.(?:astc|png)|card_big\/big_card_\d+\.jpg|head_frame\/frame_\d+\.astc|card_videos_new\/new_video_\d+_1\.mp4|card_videos\/video_\d+_\d+\.mp4|card_2d_videos\/(?:big_\d+_\d+|map_videos\/map_video_\d+|facade_videos\/\d+_\d+)\.mp4|cg\/card_play\/(?:card|card_op|card_op_p)_\d+_\d+\.mp4)$/.test(name)) {
      throw new Error('Invalid local portrait name');
    }
    const data = await fs.promises.readFile(info.layer === 'cosmetic' ? path.join(root, name) : path.join(info.layer === 'detail' ? detailRoot : info.layer === 'report' ? reportRoot : info.layer === 'official' ? officialRoot : info.layer === 'native' ? nativeRoot : info.layer === 'reenc' ? reencRoot : updates, info.layer === 'display' ? 'display' : 'files', name));
    if (!valid(name, info, data)) throw new Error('Local portrait size or signature mismatch');
    return data;
  }
  if (!/^mf\.(?:card|card_2d_videos|card_videos|card_videos_new|cg)@[A-Za-z0-9_@.\-]+\.(?:jpg|astc|mp4)@\d+\.mf$/.test(info.archive)) {
    throw new Error('Invalid archive name');
  }
  const file = path.join(root, name);
  try {
    const cached = await fs.promises.readFile(file);
    if (valid(name, info, cached)) return cached;
  } catch (_) {}
  const response = await fetch(upstream + info.archive, { signal: AbortSignal.timeout(25000) });
  if (!response.ok) throw new Error('Portrait upstream HTTP ' + response.status);
  const data = extractMember(Buffer.from(await response.arrayBuffer()), name);
  if (!valid(name, info, data)) throw new Error('Portrait size or signature mismatch');
  // A cache write failure should still allow the verified resource to be served.
  try {
    await fs.promises.mkdir(path.dirname(file), { recursive: true });
    const tmp = file + '.tmp';
    await fs.promises.writeFile(tmp, data);
    await fs.promises.rename(tmp, file);
  } catch (_) {}
  return data;
}

function getPortrait(name) {
  if (cache.has(name)) {
    const data = cache.get(name);
    cache.delete(name);
    cache.set(name, data);
    return Promise.resolve(data);
  }
  if (!pending.has(name)) {
    pending.set(name, load(name).then(data => cachePortrait(name, data))
      .finally(() => pending.delete(name)));
  }
  return pending.get(name);
}

module.exports = { getIndex, getResourceInfo, getPortrait, extractMember, valid, isDynamicSkinResource };
