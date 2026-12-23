'use strict';

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { extractMember } = require('./portrait-assets');
const localCatalog = require('../data/summon_intro_assets.json');
const catalog = Object.assign({}, require('../data/game_asset_catalog.json'),
  require('../data/season_presentation_assets.json'), localCatalog);
const pending = new Map();
const cache = new Map();
let cacheBytes = 0;
const limit = 16 * 1024 * 1024;

function load(name, loadArchive, dataDir) {
  if (!Object.prototype.hasOwnProperty.call(catalog, name)) {
    return Promise.reject(Object.assign(new Error('Unknown asset'), { code: 'UNKNOWN_ASSET' }));
  }
  if (cache.has(name)) {
    const data = cache.get(name);
    cache.delete(name);
    cache.set(name, data);
    return Promise.resolve(data);
  }
  if (!pending.has(name)) {
    const info = catalog[name];
    const request = (async () => {
      let data;
      if (Object.prototype.hasOwnProperty.call(localCatalog, name)) {
        // Only this bundled intro is served from disk. Never accept a client-supplied path.
        if (name !== 'cg/zhaomu/zhaomu_shuai.mp4' || info.file !== 'summon_intro/zhaomu_shuai.mp4') {
          throw new Error('Invalid local asset');
        }
        data = await fs.promises.readFile(path.join(__dirname, '..', 'data', info.file));
        if (crypto.createHash('sha256').update(data).digest('hex') !== info.sha256) {
          throw new Error('Asset checksum mismatch');
        }
      } else {
        const dir = path.join(dataDir, 'game_asset_cache');
        const zip = await loadArchive(info.archive, path.join(dir, info.archive), dir);
        data = extractMember(zip, name);
      }
      if (data.length !== info.size) throw new Error('Asset size mismatch');
      if (data.length <= limit) {
        while (cache.size && cacheBytes + data.length > limit) {
          const oldest = cache.keys().next().value;
          cacheBytes -= cache.get(oldest).length;
          cache.delete(oldest);
        }
        cache.set(name, data);
        cacheBytes += data.length;
      }
      return data;
    })().finally(() => pending.delete(name));
    pending.set(name, request);
  }
  return pending.get(name);
}

module.exports = { load, catalog, localCatalog };
