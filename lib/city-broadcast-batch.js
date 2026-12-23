'use strict';
// Coalesce public city refreshes within a short window. Private reports,
// notifications and ownership commits remain on their original paths.
function create(send) {
  const pending = new Map();
  let timer = null;
  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }
    const entries = [...pending.values()];
    pending.clear();
    if (entries.length) send(entries);
  }
  function add(wid, sid, captured = false, guards = false, map = false) {
    const key = Number(sid) + ':' + Number(wid), old = pending.get(key);
    if (old) {
      old.captured ||= !!captured;
      old.guards ||= !!guards;
      old.map ||= !!map;
    } else pending.set(key, { wid, sid, captured: !!captured, guards: !!guards, map: !!map });
    if (pending.size >= 256) { flush(); return; }
    if (!timer) timer = setTimeout(flush, 100);
  }
  return { add, flush };
}
// Preserve each recipient's guard row while combining database updates.
function operations(items, uid, county) {
  const ops = [];
  for (const x of items) {
    ops.push(...x.ops);
    if (x.captured || x.guards) ops.push([1, 'Tb_user_npc_army', [
      Number(x.wid), Number(uid) || 0, Number(x.wid), x.e.level,
      (x.display.left ? x.e.armyIds : []).join(','), x.display.recoverAt]]);
    if (x.captured && county) ops.push(county);
  }
  return ops;
}
module.exports = { create, operations };
