'use strict';
// Compact data for the native defender panel and virtual growth profiles.
function build(){
 const cfg=require('../data/taishi_s1.json'),layout=require('../data/taishi_camps_s1.json');
 const native=require('../data/taishi_native_armies.json'),old=require('../data/taishi_army_profiles.json');
 const c={4980498:1},g={},t={},h={};
 for(const group of layout.groups)for(const camp of group.camps)c[camp.wid]=camp.ai;
 for(const a of cfg.advance){
  g[a.ai_id+':'+a.level]=a.id;
  t[a.id]=[a.hero_level,a.hero_hp,a.skill_level];
 }
 for(const [id,heroes] of Object.entries(old.armies))h[id]=heroes.reduce((n,x)=>n+x.hp,0);
 return {c,g,t,p:native.pools,h};
}
module.exports={build};
