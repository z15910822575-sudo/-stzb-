'use strict';
// A request or a scheduled operation may touch only its own world's coordinates.
const { AsyncLocalStorage } = require('async_hooks');
const context = new AsyncLocalStorage();
function primary() {
  return Number(require('./servers').list()[0]?.id) || 1;
}
function current() { return context.getStore() || primary(); }
function run(serverId, fn) {
  const sid = Number(serverId) || current();
  return context.getStore() === sid ? fn() : context.run(sid, fn);
}
module.exports = { primary, current, run };
