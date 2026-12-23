'use strict';
function cities(world,serverId,unionId) {
  const union=require('./union'),siege=require('./npc-siege');
  const counts={}, rows=[];
  const u=union.getUnion(Number(unionId));
  if (!u || Number(u.serverId)!==Number(serverId)) return [rows,{},{},{},counts];
  const members=new Map(union.membersOf(u.id).map(c=>[Number(c.userid),c]));
  for(const original of world.mapCities()) {
    const city=require('./season-map-rules').cityFor(original,serverId);
    if(Number(city.city_type)!==8 || !city.name || Number(city.param)>=70000 || city.wildFort)continue;
    const level=Number(city.param)%100;
    if(level<3||level>10)continue;
    const state=siege.view(city,serverId);
    if (Number(state.unionId)!==Number(u.id)) continue;
    const chief=members.get(Number(u.cityChiefs?.[String(city.wid)]));
    const x=Math.floor(city.wid/10000), y=city.wid%10000;
    const region=world.regionAt(x,y).id;
    const jx=world.junxianAt(x,y);
    rows.push([city.name,level,region,city.wid,city.city_type,Number(chief?.userid)||0,
      chief?.name||'', jx?.name||'', Number(jx?.junxian_id)||0]);
    counts[level]=(counts[level]||0)+1;
  }
  return [rows,{},{},{},counts];
}
function detail(world,serverId,wid) {
  const city=world.npcCityAt(wid,serverId);
  if(!city)return [Number(wid),0,0,0,0,0,0,0,0,'','',0,0,[],0];
  const state=require('./npc-siege').view(city,serverId);
  const level=require('./city-defenders').defender(city).level;
  return [Number(wid),Math.floor(state.durability),Number(city.durability_max),0,0,level,0,0,0,'','',0,level,[],0];
}
module.exports={cities,detail};
