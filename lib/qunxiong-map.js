'use strict';
// 本项目的关隘坐标按现有地图边界布置。原版坐标与完整地形未提供。
const theme = () => require('./qunxiong-zhulu');
function gates(sid) {
  if (!theme().enabled(sid)) return [];
  return theme().cfg.gates.map(g => ({
    wid:g.wid, pos:[Math.floor(g.wid/10000),g.wid%10000], city_type:8,
    param:g.param, name:g.name, facade:'', facade3d:'', durability_max:g.durability,
    description:'连接'+g.regions.map(id=>({3:'兖州',4:'豫州',7:'徐州'})[id]).join('和')+'的关隘',
    qunxiongGate:true, regions:g.regions
  }));
}
function at(wid,sid) {
  if (!theme().cfg.gates.some(g=>g.wid===Number(wid))) return null;
  return gates(sid).find(g=>g.wid===Number(wid)) || null;
}
function near(rect,sid) {
  const [x1,x2,y1,y2]=rect;
  return gates(sid).filter(g=>g.pos[0]>=x1&&g.pos[0]<=x2&&g.pos[1]>=y1&&g.pos[1]<=y2);
}
function crossing(c, from, to) {
  if (!theme().faction(c) || at(to,c.serverId)) return {ok:true};
  const sid=c.serverId, world=require('./world');
  const region=w=>world.regionAt(Math.floor(Number(w)/10000),Number(w)%10000)?.id;
  const a=region(from), b=region(to);
  if (!a || !b || a===b) return {ok:true};
  const relevant=gates(sid).filter(g=>g.regions.includes(a)&&g.regions.includes(b));
  if (!relevant.length) return {ok:true};
  const union=Number(require('./union').unionOfChar(c)?.id)||0;
  if (union && relevant.some(g=>require('./npc-siege').ownerAt(g,sid).unionId===union)) return {ok:true};
  return {ok:false,error:'qunxiong_gate_required',gates:relevant.map(g=>g.name)};
}
module.exports={gates,at,near,crossing};
