'use strict';
/**
 * 核心状态文档存储：MySQL collections 表为权威源，data/*.json 作为本地镜像/兜底。
 *
 * 用法（各业务模块）：
 *   const dbState = require('./db-state');
 *   const doc = dbState.get(FILE);   // 启动时从 DB 预载的文档；undefined = 未登记/无数据 → 走原文件逻辑
 *   dbState.set(FILE, data);         // 更新缓存并异步落库（失败只记日志，不抛异常）
 *   dbState.setJson(FILE, json);     // 调用方已 JSON.stringify 过，直接落库，省一次序列化
 *
 * 规则：
 *   - server.js 启动时先 await dbState.init()，再加载路由/监听端口，保证模块首次读取前缓存已就绪；
 *   - 模块原有 JSON 文件写保留（镜像 + DB 故障时兜底），读优先 DB 缓存；
 *   - 未登记的文件（静态配置等）get() 返回 undefined，行为与迁移前完全一致。
 */
const fs = require('fs');
const path = require('path');
const mysql = require('./mysql-store');

const DATA_DIR = path.resolve(__dirname, '..', 'data');

// 数据文件名 → collection 名（collections 表 col_name）
const COLLECTIONS = {
  'lands.json': 'lands',
  'mail.json': 'mail',
  'accounts.json': 'accounts',
  'mall-orders.json': 'mall-orders',
  'npc_sieges.json': 'npc_sieges',
  'season_preparation.json': 'season_preparation',
  'unions.json': 'unions',
  'chat_messages.json': 'chat_messages',
  'tcp_session_state.json': 'tcp_session_state',
  'tianxia_progress.json': 'tianxia_progress',
  'city-first-rewards.json': 'city_first_rewards',
  'land-first-rewards.json': 'land_first_rewards',
  'season_settlements.json': 'season_settlements',
};

const cache = new Map(); // collection 名 → 文档对象

function collectionOf(file) {
  if (!file) return null;
  const abs = path.resolve(String(file));
  if (path.dirname(abs) !== DATA_DIR) return null; // 只认 data/ 下的登记文件（测试用临时目录不碰 DB）
  return COLLECTIONS[path.basename(abs)] || null;
}

async function init() {
  const names = Object.values(COLLECTIONS);
  let rows;
  try {
    rows = await mysql.loadCollections(names);
  } catch (e) {
    console.error('[MYSQL] 核心状态集合加载失败，沿用 JSON 文件：' + e.message);
    return false;
  }
  for (const [fileName, name] of Object.entries(COLLECTIONS)) {
    const file = path.join(DATA_DIR, fileName);
    let mtime = 0;
    try { mtime = fs.statSync(file).mtimeMs; } catch (_) { /* 文件不存在 */ }
    const row = rows[name];
    if (row && !(mtime > row.updatedAt)) {
      // 土地保护：DB 数量异常小于文件时（疑似并发测试覆盖了 DB），不能拿小状态覆盖整服土地。
      if (name === 'lands' && row.data && typeof row.data === 'object') {
        try {
          const fileObj = JSON.parse(fs.readFileSync(file, 'utf8'));
          const rc = Object.keys(row.data).length, fc = Object.keys(fileObj).length;
          if (rc > 200 && fc > rc * 2) {
            console.error('[MYSQL] 集合 lands 数据库仅 ' + rc + ' 块但文件有 ' + fc + ' 块，保留文件并回灌');
            cache.set(name, fileObj);
            try { await mysql.saveCollection(name, fileObj); } catch (e) {
              console.error('[MYSQL] 初始导入集合 ' + name + ' 失败：' + e.message);
            }
            continue;
          }
        } catch (_) {}
      }
      cache.set(name, row.data); continue;
    }
    // DB 没有该集合，或文件比 DB 新（DB 曾不可用、期间写过文件兜底）→ 以文件为准并回灌 DB
    try {
      const obj = JSON.parse(fs.readFileSync(file, 'utf8'));
      // 土地保护：文件数量异常小于 DB 时，保留 DB 完整数据，避免把整服土地洗成少量测试地。
      if (name === 'lands' && row && row.data && typeof row.data === 'object') {
        const rc = Object.keys(row.data).length, fc = Object.keys(obj).length;
        if (rc > 200 && fc < rc * 0.25) {
          console.error('[MYSQL] 集合 lands 文件仅 ' + fc + ' 块但数据库有 ' + rc + ' 块，保留数据库数据');
          cache.set(name, row.data);
          continue;
        }
      }
      cache.set(name, obj);
      try { await mysql.saveCollection(name, obj); } catch (e) {
        console.error('[MYSQL] 初始导入集合 ' + name + ' 失败：' + e.message);
      }
      console.log('[MYSQL] 集合 ' + name + (row ? ' 文件较新，已回灌' : ' 已从文件导入'));
    } catch (e) {
      if (row) { cache.set(name, row.data); continue; } // 文件读失败退回 DB 数据
      if (e.code !== 'ENOENT') console.error('[MYSQL] 读取兜底文件 ' + fileName + ' 失败：' + e.message);
    }
  }
  return true;
}

function get(file) {
  const name = collectionOf(file);
  return name ? cache.get(name) : undefined;
}

function set(file, data) {
  const name = collectionOf(file);
  if (!name) return;
  cache.set(name, data);
  mysql.queueCollectionSave(name, data);
}

// 只把发生变化的顶层 key 用 JSON_SET/JSON_REMOVE 写回 MySQL；
// sets 的 value 是文件格式的最终值，removes 是已删除的 key。
function patch(file, sets, removes, opts = {}) {
  const name = collectionOf(file);
  if (!name) return Promise.resolve();
  const root = cache.get(name);
  let has = false;
  if (root && typeof root === 'object') {
    has = true;
    for (const k of Object.keys(sets || {})) root[k] = sets[k];
    for (const k of removes || []) delete root[k];
  }
  return mysql.queueCollectionPatch(name, sets, removes, {
    fallbackFull: () => {
      const cur = cache.get(name);
      if (cur === undefined) return null;
      return JSON.stringify(cur);
    },
    onFail: opts.onFail,
  });
}

// data 可省略（缓存里已是同一对象）；json 为已序列化的字符串，避免重复 stringify
function setJson(file, json, data) {
  const name = collectionOf(file);
  if (!name) return;
  if (data !== undefined) cache.set(name, data);
  mysql.queueCollectionSave(name, json);
}

module.exports = { init, get, set, setJson, patch, collectionOf, COLLECTIONS };