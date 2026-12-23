'use strict';
/**
 * 客户端地图图层读取
 *
 * 数据来源：客户端 map_game_data/<赛季>/common/*.mbd 解密后的原始图层
 * 网格：1001 × 1001 = 1,002,001 格（x ∈ [0,1000]，y ∈ [0,1000]）
 *
 * 期望放到 data/map/layers/ 下的文件（都是原始二进制，未压缩）：
 *   terrain.bin   1 字节/格   地形（取值 1,3,4,19,32,35,36,51,67,83,255）
 *   region.bin    4 bit/格    州划分（1~13）
 *   junxian.bin   12 bit/格   郡县（0~471）
 *   water.bin     1 bit/格    水域
 *   iscity.bin    1 bit/格    城池格
 *   road.bin      1 字节/格   道路（1~15）
 *   cityarea.bin  1 字节/格   城池区域
 *
 * 位宽解包规则（用户提供）：
 *   4 bit ：低半字节在前  v = byte & 0x0F, v2 = (byte >> 4) & 0x0F
 *   1 bit ：低位在前      v = (b[i >> 3] >> (i & 7)) & 1
 *   12 bit：bit 流每 12 位  chunk = b[i]<<16 | b[i+1]<<8 | b[i+2]; v = (chunk >> 4) & 0xFFF
 */

const fs = require('fs');
const path = require('path');

const W = 1001;
const H = 1001;
const N = W * H;

const DIR = path.join(__dirname, '..', 'data', 'map', 'layers');

/** 地形 id → 名称（可在 data/map/layers/terrain_names.json 覆盖） */
const DEFAULT_TERRAIN_NAMES = {
  // 确定（交叉统计验证）
  1: '河流',
  4: '平原',
  255: '山地',
  // 高置信
  19: '滩涂',
  // 中置信
  3: '森林',
  83: '植被',
  // 散点特征物：按所属基础地形显示
  32: '山地',
  36: '平原',
  35: '植被',
  51: '植被',
  67: '植被',
};

let namesCache = null;
function terrainNames() {
  if (namesCache) return namesCache;
  try {
    namesCache = JSON.parse(fs.readFileSync(path.join(DIR, 'terrain_names.json'), 'utf8'));
  } catch (e) {
    namesCache = DEFAULT_TERRAIN_NAMES;
  }
  return namesCache;
}

const cache = {};
let cityColumns = null;

function readRaw(file) {
  try {
    return fs.readFileSync(path.join(DIR, file));
  } catch (e) {
    return null;
  }
}

/** 1 字节/格 */
function loadBytes(file) {
  if (cache[file] !== undefined) return cache[file];
  const buf = readRaw(file);
  cache[file] = buf && buf.length >= N ? buf : null;
  return cache[file];
}

/** 4 bit/格（低半字节在前） */
function loadNibble(file) {
  if (cache[file] !== undefined) return cache[file];
  const buf = readRaw(file);
  if (!buf || buf.length < Math.ceil(N / 2)) { cache[file] = null; return null; }
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) {
    const b = buf[i >> 1];
    out[i] = (i & 1) ? ((b >> 4) & 0x0F) : (b & 0x0F);
  }
  cache[file] = out;
  return out;
}

/** 1 bit/格（低位在前） */
function loadBit(file) {
  if (cache[file] !== undefined) return cache[file];
  const buf = readRaw(file);
  if (!buf || buf.length < Math.ceil(N / 8)) { cache[file] = null; return null; }
  const out = new Uint8Array(N);
  for (let i = 0; i < N; i++) out[i] = (buf[i >> 3] >> (i & 7)) & 1;
  cache[file] = out;
  return out;
}

/** 12 bit/格（bit 流切分） */
function load12(file) {
  if (cache[file] !== undefined) return cache[file];
  const buf = readRaw(file);
  if (!buf || buf.length < Math.ceil((N * 12) / 8)) { cache[file] = null; return null; }
  const out = new Uint16Array(N);
  for (let i = 0; i < N; i++) {
    const bit = i * 12;
    const bi = bit >> 3;
    const shift = bit & 7;
    const chunk = buf[bi] | ((buf[bi + 1] || 0) << 8) | ((buf[bi + 2] || 0) << 16);
    out[i] = (chunk >> shift) & 0xFFF;
  }
  cache[file] = out;
  return out;
}

/**
 * 坐标 → 图层下标
 *   实测：index = (x - 1) * H + (y - 1)   （列优先，偏移 1）
 *   验证：2859 个城池坐标 100% 命中 iscity 图层
 */
let indexMode = null;
function idx(x, y) {
  if (indexMode === null) {
    try {
      const cfg = JSON.parse(fs.readFileSync(path.join(DIR, 'layer_index.json'), 'utf8'));
      indexMode = cfg.mode || 'col1';
    } catch (e) { indexMode = 'col1'; }
  }
  const cx = Math.max(0, Math.min(W - 1, Math.round(x)));
  const cy = Math.max(0, Math.min(H - 1, Math.round(y)));

  if (indexMode === 'row') return cy * W + cx;
  if (indexMode === 'col') return cx * H + cy;
  // col1（默认）：偏移 1
  return Math.max(0, cx - 1) * H + Math.max(0, cy - 1);
}

function hasLayers() {
  return !!loadBytes('terrain.bin');
}

/** 地形 id */
function terrainId(x, y) {
  const t = loadBytes('terrain.bin');
  if (!t) return 0;
  return t[idx(x, y)];
}

/** 地形名 */
function terrainName(x, y) {
  const id = terrainId(x, y);
  if (!id) return '';
  return terrainNames()[String(id)] || `地形${id}`;
}

/** 真正不可通行的水域地形 id：1 = 河流，19 = 滩涂（薄薄一圈河岸，全图仅 1200 格且无资源） */
const WATER_TERRAIN_IDS = new Set([1, 19]);

/**
 * 水域判定
 * ★ 2026-12-19 改以 terrain.bin 为准：
 *   water.bin 实测不是逐格水域，而是带膨胀的“水面遮罩”——
 *   河流格 100% 被它覆盖，但它另外多标了 95421 格（9.5% 全图）其实是平原/山地，
 *   用它拦出征会出现“明明是 1 级平地却提示水域”（用户 429,178 即此例，terrain=4 平原）。
 *   只有 terrain 层缺失时才退回 water.bin。
 */
function isWater(x, y) {
  const t = terrainId(x, y);
  if (t) return WATER_TERRAIN_IDS.has(t);
  const w = loadBit('water.bin');
  return w ? !!w[idx(x, y)] : false;
}

function isCity(x, y) {
  const c = loadBit('iscity.bin');
  return c ? !!c[idx(x, y)] : false;
}

// 按列索引城池格，避免每次缩放都遍历整个视野。
function cityCellsInRect(x1, y1, x2, y2) {
  if (![x1, y1, x2, y2].every(Number.isFinite)) return [];
  const left = Math.max(1, Math.ceil(x1)), right = Math.min(1000, Math.floor(x2));
  const top = Math.max(1, Math.ceil(y1)), bottom = Math.min(1000, Math.floor(y2));
  if (left > right || top > bottom) return [];
  if (!cityColumns) {
    cityColumns = Array.from({ length: 1001 }, () => []);
    if (loadBit('iscity.bin')) {
      for (let x = 1; x <= 1000; x++)
        for (let y = 1; y <= 1000; y++)
          if (isCity(x, y)) cityColumns[x].push(y);
    }
  }
  const cells = [];
  for (let x = left; x <= right; x++)
    for (const y of cityColumns[x]) {
      if (y < top) continue;
      if (y > bottom) break;
      cells.push([x, y]);
    }
  return cells;
}

/** 道路 id；0xFF = 无路，统一返回 0 */
function roadId(x, y) {
  const r = loadBytes('road.bin');
  if (!r) return 0;
  const v = r[idx(x, y)];
  return v === 0xFF ? 0 : v;
}

function regionId(x, y) {
  const r = loadNibble('region.bin');
  return r ? r[idx(x, y)] : 0;
}

function junxianId(x, y) {
  const j = load12('junxian.bin');
  return j ? j[idx(x, y)] : 0;
}

/** 城池归属区；0xFF = 无归属 */
/**
 * 资源层：值 = 等级 × 10 + 类型
 *   11 = 1级1类，22~25 = 2级，31~34 = 3级 … 91~94 = 9级
 *   12 = 无资源（占 44.7%，山地/河流上也有）
 *   132~147 = 特殊（1.3%，含义不明）
 */
const RESOURCE_TYPES = { 1: '木', 2: '石', 3: '铁', 4: '粮' };
const NO_RESOURCE = 12;

function resourceAt(x, y) {
  const r = loadBytes('resources.bin');
  if (!r) return null;
  const v = r[idx(x, y)];
  if (!v || v === NO_RESOURCE) return { level: 0, type: '无', raw: v };
  if (v >= 100) return { level: 0, type: '特殊', raw: v };
  const level = Math.floor(v / 10);
  const t = v % 10;
  // 二级地包含混合资源，开发后由原配置编号决定资源类型。
  const type = level === 2
    ? ({ 1: '木', 2: '木', 3: '石', 4: '铁', 5: '粮' }[t] || '无')
    : (RESOURCE_TYPES[t] || '无');
  return { level: Math.max(1, Math.min(9, level)), type, raw: v };
}

function cityAreaId(x, y) {
  const c = loadBytes('cityarea.bin');
  if (!c) return 0;
  const v = c[idx(x, y)];
  return v === 0xFF ? 0 : v;
}

/** 图层状态（后台展示用） */
function status() {
  const files = ['terrain.bin', 'region.bin', 'junxian.bin', 'water.bin', 'iscity.bin', 'road.bin', 'cityarea.bin'];
  const out = { dir: DIR, grid: [W, H], cells: N, layers: {} };
  for (const f of files) {
    const p = path.join(DIR, f);
    try {
      const st = fs.statSync(p);
      out.layers[f] = { ok: true, size: st.size };
    } catch (e) {
      out.layers[f] = { ok: false, size: 0 };
    }
  }
  out.ready = !!out.layers['terrain.bin'].ok;
  return out;
}

function clearCache() {
  for (const k of Object.keys(cache)) delete cache[k];
  indexMode = null;
  cityColumns = null;
}

module.exports = {
  W, H, N, DIR, DEFAULT_TERRAIN_NAMES,
  hasLayers, terrainId, terrainName, isWater, isCity, roadId, regionId, junxianId, cityAreaId, resourceAt, RESOURCE_TYPES,
  status, clearCache, terrainNames, cityCellsInRect,
};
