'use strict';

const path = require('path');
const fs = require('fs');
const { extractMember } = require('./portrait-assets');
const catalog = Object.assign({}, require('../data/game_asset_catalog.json'),
  require('../data/season_presentation_assets.json'));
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
      const dir = path.join(dataDir, 'game_asset_cache');
      const zip = await loadArchive(info.archive, path.join(dir, info.archive), dir);
      const data = extractMember(zip, name);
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

module.exports = { load, catalog };
