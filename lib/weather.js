'use strict';

/**
 * 天气系统（展示级，2026-12-22）。
 *
 * 客户端有 Tb_junxian_weather（郡县今日/明日天气 + 风向）和
 * Tb_junxian_special_weather（祭坛造成的局部天气/灾害）两张表。
 * 这里只负责「按郡县生成一份稳定的天气」，不参与战斗/行军结算。
 *
 * 取值分布照抄原服抓包模板（data/table_schema_99991.txt 里 95 行真实数据）：
 *   晴(1) 43 次、2→19、3→8、5→8、8→6、6→4、4→4、10→2、9→1
 *   风向 1~5，风力 0~7，格式 "风向,风力"
 * 同一个郡县、同一天用哈希固定，跨天自动换；今日/明日各自独立。
 */

const fs = require('fs');
const path = require('path');

const MAP_FILE = path.join(__dirname, '..', 'data', 'map_junxian.json');

// 权重池：按原服 95 行样本的频次铺开（保持“多数晴、少数极端天气”的观感）
function pool(spec) {
  const out = [];
  for (const [id, n] of spec) for (let i = 0; i < n; i++) out.push(id);
  return out;
}
const WEATHER_POOL = pool([[1, 43], [2, 19], [3, 8], [5, 8], [8, 6], [6, 4], [4, 4], [10, 2], [9, 1]]);
const WIND_DIRS = [1, 2, 3, 4, 5];
const WIND_FORCES = [0, 1, 2, 3, 4, 5, 6, 7];
const WEATHER_NAMES = { 1: '晴', 2: '多云', 3: '阴', 4: '小雨', 5: '大雨', 6: '暴雨', 8: '雾', 9: '大风', 10: '雪' };

// 郡县图层（data/map/layers/junxian.bin，12bit/格）里出现的全部 id。
// 客户端大地图取天气时用的是「地块→郡县」这层解出来的 id（实测 (776,94)=363），
// 图层保存的是编码值，需先转为郡县编号再与配置中的编号合并。
let _layerIds = null;
function layerIds() {
  if (_layerIds) return _layerIds;
  try {
    const buf = fs.readFileSync(path.join(__dirname, '..', 'data', 'map', 'layers', 'junxian.bin'));
    const n = 1001 * 1001;
    const set = new Set();
    for (let i = 0; i < n; i++) {
      const bit = i * 12;
      const bi = bit >> 3;
      const shift = bit & 7;
      const chunk = buf[bi] | ((buf[bi + 1] || 0) << 8) | ((buf[bi + 2] || 0) << 16);
      const raw = (chunk >> shift) & 0xfff;
      // 与 countyAtWid 和 world.junxianAt 使用相同的郡县编号。
      const id = (raw & 15) * 100 + ((raw >> 4) & 15);
      if (id > 0) set.add(id);
    }
    _layerIds = Array.from(set);
  } catch (e) {
    _layerIds = [];
  }
  return _layerIds;
}

let _ids = null;
function junxianIds() {
  if (_ids) return _ids;
  let base = [];
  try {
    const list = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
    base = list.map((j) => Number(j.id)).filter((n) => n > 0);
  } catch (e) {
    base = [];
  }
  const all = new Set(base);
  for (const id of layerIds()) all.add(Number(id));
  _ids = Array.from(all).sort((a, b) => a - b);
  return _ids;
}

function fnv(s) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

// 北京时间日序，用于跨天换天气
function dayIndex(now = Date.now()) { return Math.floor((now + 8 * 3600000) / 86400000); }

function weatherOf(junxianId, day) {
  const jid = Number(junxianId) || 0;
  const w = WEATHER_POOL[fnv(jid + ':w:' + day) % WEATHER_POOL.length];
  const dir = WIND_DIRS[fnv(jid + ':d:' + day) % WIND_DIRS.length];
  const force = WIND_FORCES[fnv(jid + ':f:' + day) % WIND_FORCES.length];
  return { weather: w, wind: dir + ',' + force };
}

/** Tb_junxian_weather 整表： [junxian_id, today_weather, today_wind, tommorow_weather, tommorow_wind] */
function rows(now = Date.now()) {
  const day = dayIndex(now);
  return junxianIds().map((jid) => {
    const t = weatherOf(jid, day);
    const m = weatherOf(jid, day + 1);
    return [jid, t.weather, t.wind, m.weather, m.wind];
  });
}

/** 某个郡县今天的天气 id（战报 weather 字段用） */
function atJunxian(junxianId, now = Date.now()) { return weatherOf(junxianId, dayIndex(now)).weather; }

/** 从地图坐标解析郡县，wid 的高位是 x，低位是 y。 */
function countyAtWid(wid) {
  const w = Number(wid) || 0;
  const x = Math.floor(w / 10000), y = w % 10000;
  if (!Number.isSafeInteger(w) || x < 1 || x > 1000 || y < 1 || y > 1000) return 0;
  try {
    const layers = require('./map-layers');
    if (layers.hasLayers()) {
      const raw = layers.junxianId(x, y);
      return (raw & 15) * 100 + ((raw >> 4) & 15);
    }
  } catch (_e) { /* 图层不可用时回退到矩形 */ }
  try {
    const list = JSON.parse(fs.readFileSync(MAP_FILE, 'utf8'));
    for (const j of list) {
      if (x >= j.x1 && x <= j.x2 && y >= j.y1 && y <= j.y2) return Number(j.id) || 0;
    }
  } catch (_e) { /* 无可用郡县 */ }
  return 0;
}

function weatherAtWid(wid, now = Date.now()) {
  const id = countyAtWid(wid);
  return id ? atJunxian(id, now) : 0;
}

function name(id) { return WEATHER_NAMES[Number(id)] || ('#' + id); }

module.exports = { countyAtWid, rows, weatherOf, atJunxian, weatherAtWid, dayIndex, junxianIds, name, WEATHER_NAMES };
