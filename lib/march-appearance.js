'use strict';
// March cosmetics: line and flag bind to individual idle armies, plates are selected globally.
const TYPES = { march_line: 10, march_flag: 13, march_plate: 23 };
const appearance = () => require('./appearance-skin');
const schema = () => require('./schema99991');
const world = () => require('./world');
const activePlates = c => [...new Set((Array.isArray(c.marchPlateActive) ? c.marchPlateActive : []).map(String))];
function bindings(c) { return c.marchCosmeticBindings || {}; }
function boundArmy(c, skin) {
  for (const [id, b] of Object.entries(bindings(c)))
    if (String(b[skin.type] || '') === String(skin.itemId)) return Number(id);
  return 0;
}
function using(c, skin) {
  return skin.type === 'march_plate' ? activePlates(c).includes(String(skin.itemId)) : !!boundArmy(c, skin);
}
function cardBinding(c, skin) {
  const id = boundArmy(c, skin);
  return id ? { army_facade_bind_wid: Math.floor(id / 10), army_facade_bind_wid_pos: id % 10,
    army_facade_bind_main_city: Math.floor(id / 10) === Number(c.cityWid) ? 1 : 0 } : {};
}
function mapFacades(c, a) {
  const b = bindings(c)[String(a.armyId)] || {};
  const ids = [b.march_line, b.march_flag, a.marchPlateId].filter(Boolean);
  return ids.map(id => appearance().getSkinByItem(id)).filter(s => s && TYPES[s.type])
    // 地图协议先传外观配置 ID，客户端再查配置并转换为图鉴类型。
    .map(s => [Number(s.itemId), appearance().endTimeOf(c, s)]);
}
function depart(c, a, from) {
  // A fresh selection is made on departure from a city. Existing trips retain their plate.
  const fort = require('./fort').get(c, from);
  const subcity = (c.subcities || []).some(s => Number(s.wid || s.cityWid) === Number(from));
  if (Number(from) !== Number(c.cityWid) && !subcity && !(fort && !Number(fort.endTime)) && !world().ownedWildFort(c, from)) return;
  const list = activePlates(c);
  a.marchPlateId = list.length ? list[Math.floor(Math.random() * list.length)] : 0;
}
function apply(c, skin) {
  const ap = appearance(), sc = schema();
  const owned = ap.ownsSkin(c, skin);
  // Ownership is registered by the common purchase path.
  ap.ensureOwned(c, skin);
  if (skin.type === 'march_plate') {
    c.marchPlateActive = [...new Set([...activePlates(c), String(skin.itemId)])];
  }
  world().saveChars(c);
  const row = ap.appearanceHeroRow(c, skin);
  const ops = row ? [owned ? sc.updateRow('Tb_hero', row) : [1, 'Tb_hero', row]] : [];
  return { skin, ops, frames: ops.length ? [[90005, ops, '行军外观']] : [],
    desc: skin.type === 'march_plate' ? '行军铭牌已使用' : '行军外观已拥有，请在待命部队中绑定' };
}
function togglePlate(c, skin, want) {
  const ap = appearance(), sc = schema();
  const list = activePlates(c).filter(id => id !== String(skin.itemId));
  if (want) list.push(String(skin.itemId));
  c.marchPlateActive = list;
  world().saveChars(c);
  const row = ap.appearanceHeroRow(c, skin);
  const ops = row ? [sc.updateRow('Tb_hero', row)] : [];
  return { ok: true, uid: ap.appearanceHeroUid(c, skin), state: want,
    frames: ops.length ? [[90005, ops, 0]] : [], note: want ? '行军铭牌已使用' : '行军铭牌已取消使用' };
}
function bindRequest(c, p) {
  if (!c || !Array.isArray(p) || ![3,4].includes(p.length) || ![1,2].includes(Number(p[1]))) return null;
  if (p.length === 4 && (!Number.isSafeInteger(Number(p[2])) || !Number.isInteger(Number(p[3])) || Number(p[3]) < 1 || Number(p[3]) > 9)) return null;
  const armyId = p.length === 4 ? Number(p[2]) * 10 + Number(p[3]) : Number(p[2]);
  const ap = appearance();
  const skin = ap.skins().find(s => ['march_line','march_flag'].includes(s.type) &&
    ap.ownsSkin(c,s) && ap.appearanceHeroUid(c,s) === Number(p[0]));
  return skin ? { skin, action: Number(p[1]), armyId, uid: Number(p[0]), packet: p.slice() } : null;
}
function bind(c, req, options = {}) {
  const { skin, action, armyId, uid } = req, ap = appearance(), sc = schema();
  const army = (c.armies || []).find(a => Number(a.armyId) === armyId);
  if (!army || ![0,5].includes(Number(army.state)) || (c.marches || []).some(m => Number(m.armyId) === armyId))
    return { ok:false, error:'仅待命部队可以绑定或解绑' };
  const oldArmy = boundArmy(c, skin);
  if ((action === 1 && oldArmy && oldArmy !== armyId) || (action === 2 && oldArmy !== armyId))
    return { ok:false, error:'外观绑定状态已变化' };
  const all = c.marchCosmeticBindings || (c.marchCosmeticBindings = {});
  const oldId = all[String(armyId)]?.[skin.type];
  if (action === 1) (all[String(armyId)] || (all[String(armyId)] = {}))[skin.type] = String(skin.itemId);
  else if (all[String(armyId)]) delete all[String(armyId)][skin.type];
  const changed = [skin];
  if (oldId && String(oldId) !== String(skin.itemId)) {
    const prev = ap.getSkinByItem(oldId, skin.type); if (prev) changed.push(prev);
  }
  if (options.preview) return { ok:true };
  world().saveChars(c);
  const ops = changed.map(s => ap.appearanceHeroRow(c,s)).filter(Boolean).map(row => sc.updateRow('Tb_hero',row));
  const ar = sc.armyRow(c,army);
  if (ar) ops.push(sc.updateRow('Tb_army',ar));
  return { ok:true, reply:req.packet || [uid,action,Math.floor(armyId / 10),armyId % 10], pushes:ops.length ? [[90005,ops,0]] : [] };
}
// 6264 sends a list of [facadeUid, action, cityWid, armyPosition] entries.
function bindBatch(c, payload) {
  // 部分客户端发送单条参数，部分发送绑定列表。允许外层单元素包装。
  let value = payload;
  for (let i = 0; i < 3 && Array.isArray(value) && value.length === 1 && Array.isArray(value[0]) && Array.isArray(value[0][0]); i++) value = value[0];
  const entries = Array.isArray(value) && Array.isArray(value[0]) ? value : [value];
  if (!c || !entries.length || entries.length > 100) return { ok:false, error:'外观绑定参数无效' };
  const requests = entries.map(p => bindRequest(c, p));
  if (requests.some(r => !r)) {
    // 仅记录结构和校验类别，避免记录角色或部队标识。
    const details = entries.map(p => ({
      length: Array.isArray(p) ? p.length : -1,
      actionValid: Array.isArray(p) && [1,2].includes(Number(p[1])),
      ownedMarchCard: Array.isArray(p) && !!c && appearance().skins().some(s =>
        ['march_line','march_flag'].includes(s.type) && appearance().ownsSkin(c,s) &&
        appearance().appearanceHeroUid(c,s) === Number(p[0])),
      positionValid: Array.isArray(p) && (p.length === 3 || (Number.isInteger(Number(p[3])) && Number(p[3]) >= 1 && Number(p[3]) <= 9))
    }));
    require('./logger').system('行军外观参数校验失败 ' + JSON.stringify(details.slice(0,10)), { level:'warn' });
    return { ok:false, error:'外观绑定参数无效' };
  }
  // Validate the entire batch before changing the saved character.
  const staged = { ...c, marchCosmeticBindings: JSON.parse(JSON.stringify(bindings(c))) };
  for (const req of requests) {
    const result = bind(staged, req, { preview:true });
    if (!result.ok) return result;
  }
  const pushes = [];
  for (const req of requests) {
    const result = bind(c, req);
    if (!result.ok) return result;
    pushes.push(...result.pushes);
  }
  return { ok:true, reply:requests[0].packet, pushes };
}
module.exports = { TYPES, activePlates, boundArmy, using, cardBinding, mapFacades, depart, apply, togglePlate, bindRequest, bind, bindBatch };
