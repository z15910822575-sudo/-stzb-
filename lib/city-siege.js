'use strict';
// 主城、分城及其独立城区。存档跟随角色保存，所有查询均按区服隔离。
const config=require('../data/city_siege_config.json');
const garrisonCfg=require('../data/garrison_city_cfg.json');
const W=()=>require('./world'), U=()=>require('./union');
const now=()=>Math.floor(Date.now()/1000);
const n=v=>Number(v)||0;
const center=s=>n(s.wid||s.cityWid);
const coords=w=>[Math.floor(n(w)/10000),n(w)%10000];
function tiles(w) {
  const [x,y]=coords(w), out=[];
  for(let dx=-1;dx<=1;dx++)for(let dy=-1;dy<=1;dy++)if(dx||dy)out.push((x+dx)*10000+y+dy);
  return out;
}
function garrisonArea(w,id) {
  const cfg=garrisonCfg[String(id)];
  if(!cfg)return [];
  const [x,y]=coords(w);
  return cfg.area.split(';').filter(Boolean).map(pair=>{
    const [dx,dy]=pair.split(',').map(Number);
    return (x+dx)*10000+y+dy;
  });
}
function siteTiles(s) {
  if(s?.site?.site)s=s.site;
  return s.site?.garrisonConfigId ? garrisonArea(s.wid,s.site.garrisonConfigId).filter(w=>w!==s.wid) : tiles(s.wid);
}
function hallId(s) {return s.site?.garrisonConfigId ? 100 : 12;}
function sites(c) {return [{char:c,site:c,wid:n(c.cityWid),main:true},...(c.subcities||[]).map(s=>({char:c,site:s,wid:n(s.wid),main:false}))].filter(s=>s.wid);}
function at(w,sid,includeReleased=false) {
  w=n(w);
  for(const c of Object.values(W().allChars())) {
    if(n(c.serverId)!==n(sid))continue;
    for(const s of sites(c)) {
      if(s.wid===w)return {...s,district:false};
      if(siteTiles(s).includes(w)) {
        if(!includeReleased && state(s,w).released)continue;
        return {...s,district:true};
      }
    }
  }
  return null;
}
function level(c,w,id) {
  const b=(c.builds||[]).find(x=>n(x.cityWid||c.cityWid)===n(w)&&n(x.buildId)===id);
  return b ? Math.max(0,n(b.state?b.previousLevel:b.level)) : 0;
}
function cap(s,district) {
  if(district)return config.districtBase+(config.wallBonus[Math.min(5,level(s.char,s.wid,61))]||0)
    +(config.parapetBonus[Math.min(6,level(s.char,s.wid,62))]||0)
    +require('./policy-effects').cityDistrictDurabilityBonus(s.char,s.wid);
  const lv=Math.max(1,Math.min(8,level(s.char,s.wid,s.main?10:hallId(s))||1));
  return config.centerMaxByHall[lv-1];
}
function unionId(c){return n(U().unionOfChar(c)?.id);}
function affiliation(c) {
  const id=n(c?.fallen?.overlordUnionId), u=id?U().getUnion(id):null;
  return {id,name:u?.name||''};
}
function sameSide(a,b){return !!a&&!!b&&(n(a.userid)===n(b.userid)||(unionId(a)>0&&unionId(a)===unionId(b)));}
function findChar(uid,sid){return W().allChars()[String(uid)+':'+String(sid)]||null;}
function state(s,w) {
  return n(w)===s.wid ? s.site : s.site.districts?.[String(w)] || {};
}
function view(s,w,time=now()) {
  const district=n(w)!==s.wid, st=state(s,w), max=cap(s,district);
  if(district && st.released)return {ownerUid:0,durability:0,max,time:n(st.durabilityTime)||time,protectEnd:0,district:true,released:true};
  const oldMax=n(st.durabilityMax)||max;
  let cur=st.durability==null ? max : Math.max(0,n(st.durability));
  // 建筑升级增加上限和同等耐久，保留此前损伤。
  cur=Math.min(max,Math.max(0,cur+max-oldMax));
  const stamp=n(st.durabilityTime)||time;
  let end=time;
  for(const c of Object.values(W().allChars())) {
    if(n(c.serverId)!==n(s.char.serverId))continue;
    for(const m of c.marches||[]) if(n(m.targetWid)===n(w)&&n(m.marchType)!==2 && n(m.beginTime)>0)
      end=Math.min(end,n(m.beginTime));
  }
  const rate=!district && s.main ? require('./policy-effects').cityRecoveryMultiplier(s.char,w) : 1;
  cur=Math.min(max,cur+Math.max(0,end-stamp)*max*config.recoveryPerHour*rate/3600);
  return {ownerUid:district?(st.ownerUid==null?n(s.char.userid):n(st.ownerUid)):n(s.char.userid),
    durability:cur,max,time:stamp,protectEnd:n(st.protectEnd||(!district&&st.protectEndTime)),district};
}
function settleMainRecovery(c) {
  const s={char:c,site:c,wid:n(c.cityWid),main:true};
  const v=view(s,s.wid);
  c.durability=v.durability; c.durabilityMax=v.max; c.durabilityTime=now();
}
function writable(s,w) {
  if(n(w)===s.wid)return s.site;
  s.site.districts ||= {};
  return s.site.districts[String(w)] ||= {};
}
// 主城沦陷后收缩为 1 格：8 块城区全部释放为无主，主城只保留中心。
function collapseDistricts(s) {
  const out=[];
  for(const w of siteTiles(s)) {
    const v=view(s,w), st=writable(s,w);
    out.push({wid:n(w),ownerUid:v.released?0:n(v.ownerUid),durability:v.released?0:Math.floor(n(v.durability))});
    Object.assign(st,{released:true,ownerUid:0,durability:0,durabilityMax:cap(s,true),durabilityTime:now(),protectEnd:0});
  }
  return out;
}
// 城区可主动放弃。释放后按野地处理，原城池的几何记录仍保留以便重新占领。
function abandonDistrict(uid,sid,w) {
  const s=at(w,sid);
  if(!s?.district || n(s.char.userid)!==n(uid) || view(s,w).ownerUid!==n(uid))
    return {ok:false,error:'not_owner'};
  if((s.char.armies||[]).some(a=>n(a.resideWid)===n(w)))return {ok:false,error:'army_present'};
  const st=writable(s,w), max=cap(s,true);
  Object.assign(st,{released:true,ownerUid:0,durability:0,durabilityMax:max,durabilityTime:now(),protectEnd:0});
  W().saveChars();
  return {ok:true,char:s.char,wid:n(w),level:1};
}
function reclaimDistrict(s,w) {
  if(!s?.district || !state(s,w).released)return false;
  const st=writable(s,w), max=cap(s,true);
  Object.assign(st,{released:false,ownerUid:n(s.char.userid),durability:Math.min(max,config.districtReclaimDurability||100),
    durabilityMax:max,durabilityTime:now(),protectEnd:now()+config.districtProtectionSeconds});
  W().saveChars();
  return true;
}
function controlsDistrict(s,c) {
  return siteTiles(s).some(w=>sameSide(findChar(view(s,w).ownerUid,c.serverId),c));
}
function allowed(s,w,attacker) {
  // 坚守中（holding）：主城/分城/城区全部免战，攻方无法进攻
  if (holdoutStatus(s.char).state === 'holding') return {ok:false,error:'land_protected',endTime:holdoutStatus(s.char).holdEnd};
  const v=view(s,w), owner=findChar(v.ownerUid,attacker.serverId), fallen=s.char.fallen;
  if(v.protectEnd>now() && !(fallen && !v.district && unionId(attacker) && unionId(attacker)===n(fallen.originalUnionId)))return {ok:false,error:'land_protected',endTime:v.protectEnd};
  if(!v.district && fallen) {
    // 官方口径：只有主城中心耐久归零才会沦陷，也只有主城中心能被原同盟打回解救；分城不参与解救。
    if(!s.main)return {ok:false,error:'city_fallen'};
    if(!unionId(attacker)||unionId(attacker)!==n(fallen.originalUnionId)||attacker.fallen||n(attacker.userid)===n(s.char.userid))
      return {ok:false,error:'city_fallen'};
    // 沦陷后主城收缩为 1 格（8 城区已释放为无主），原同盟可直接攻打主城中心解救。
    return {ok:true,rescue:true};
  }
  if(sameSide(owner,attacker))return {ok:false,error:'friendly_land'};
  // 官方新手保护期（官网新手答疑/新手保护说明）：48小时内仅主城（中心）无法被攻击，城区属于可争夺土地；坚守才覆盖主城及对应城区。
  const _created=Number(s.char.createTime)||0;
  if(s.main && !v.district && !fallen && _created>0 && now()<_created+48*60*60)
    return {ok:false,error:'land_protected',endTime:_created+48*60*60};
  if(!v.district && !controlsDistrict(s,attacker))return {ok:false,error:'district_required'};
  if(!v.district && (!unionId(attacker)||attacker.fallen))return {ok:false,error:'union_required'};
  return {ok:true};
}
function clearFall(c) {
  const f=c.fallen;if(!f)return [];
  const changed=[];
  for(const member of Object.values(W().allChars())) {
    if(n(member.serverId)!==n(c.serverId)||!member.fallen)continue;
    if(member===c || (f.rootUid===c.userid && n(member.fallen.rootUid)===n(c.userid) && member.fallen.inherited)) {
      delete member.fallen; changed.push(member);
    }
  }
  return changed;
}
// 官方口径：分城中心耐久归零 → 分城被摧毁（拆除），九格变为普通领地：
// 已被占领的城区归占领者，其余归原主；不触发玩家沦陷，也不掠夺资源或连坐同盟成员。
function destroySubcity(c,sub) {
  const world=W(), wid=n(sub.wid), t=now(), lands=world.lands(c.serverId);
  world.tickRes(c,{persist:false});
  const removedBuildIds=(c.builds||[]).filter(x=>n(x.cityWid)===wid).map(x=>n(x.id));
  for(const w of [wid,...siteTiles({wid,site:sub})]) {
    const st=w===wid?null:sub.districts?.[String(w)];
    const owner=st&&!st.released&&st.ownerUid!=null?n(st.ownerUid):n(c.userid);
    const orig=sub.originalLands?.[String(w)], info=world.landInfo(w)||{};
    const base=orig?{...orig}:{level:Math.max(1,n(info.level)||1)};
    lands[String(w)]={...base,owner,time:t,protectEndTime:t,serverId:n(c.serverId)||1};
  }
  c.builds=(c.builds||[]).filter(x=>n(x.cityWid)!==wid);
  c.subcities=(c.subcities||[]).filter(x=>x!==sub);
  world.tickRes(c,{persist:false});
  world.saveLands();
  return {removedCity:wid,removedBuildIds};
}
function apply(s,w,attacker,siegeValue,startedAt) {
  const check=allowed(s,w,attacker);
  if(!check.ok)return {ok:false,error:check.error};
  const v=view(s,w,Math.min(now(),n(startedAt)||now()));
  const damage=Math.min(Math.ceil(v.durability),Math.max(0,Math.floor(n(siegeValue))));
  const st=writable(s,w);
  st.durability=Math.max(0,v.durability-damage);st.durabilityMax=v.max;st.durabilityTime=now();
  let captured=false,fallen=false,rescued=false,destroyed=false,changed=[],removedCity=0,removedBuildIds=[],collapsed=[];
  if(st.durability<=0 && damage>0) {
    captured=true;
    if(v.district) {
      st.ownerUid=n(attacker.userid);st.protectEnd=now()+config.districtProtectionSeconds;
      st.durability=n(attacker.userid)===n(s.char.userid)?Math.min(config.districtReclaimDurability||100,v.max):v.max;
      changed=[s.char,attacker];
    } else if(check.rescue) {
      rescued=true;st.durability=v.max;st.protectEnd=now()+config.fallProtectionSeconds;st.protectEndTime=st.protectEnd;
      changed=clearFall(s.char);
    } else if(!s.main) {
      const gone=destroySubcity(s.char,s.site);
      destroyed=true;removedCity=gone.removedCity;removedBuildIds=gone.removedBuildIds;changed=[s.char,attacker];
    } else {
      fallen=true;
      collapsed=collapseDistricts(s);
      const originalUnionId=unionId(s.char), overlordUnionId=unionId(attacker);
      const total=Math.max(1,Math.floor(Object.values(W().resRate(s.char)).reduce((a,b)=>a+n(b),0)*config.rebelProductionHours));
      const mark={rootUid:n(s.char.userid),originalUnionId,overlordUnionId,overlordUid:n(attacker.userid),
        originalUnionName:U().unionOfChar(s.char)?.name||'',time:now(),rebelTotal:total,rebelPaid:0,inherited:false};
      s.char.fallen=mark;changed.push(s.char);
      const union=U().unionOfChar(s.char);
      if(union && n(union.leaderUid)===n(s.char.userid))try {
        require('./map-event-history').recordUnionFallen({
          sid:Number(s.char.serverId), unionId:Number(union.id), unionName:String(union.name||''),
          leaderUid:n(s.char.userid), leaderName:String(s.char.name||''),
          attackerUid:n(attacker.userid), attackerName:String(attacker.name||''),
          joinedUnionId:n(overlordUnionId), wid:n(w), time:now(),
        });
      } catch(_) {}
      if(union && n(union.leaderUid)===n(s.char.userid))for(const c of Object.values(W().allChars())) {
        if(c!==s.char && n(c.serverId)===n(s.char.serverId) && unionId(c)===originalUnionId && !c.fallen) {
          c.fallen={...mark,inherited:true};changed.push(c);
        }
      }
      W().tickRes(s.char,{persist:false});W().tickRes(attacker,{persist:false});
      const victim=W().ensureRes(s.char), winner=W().ensureRes(attacker);
      for(const key of ['wood','stone','iron','food']) {
        const loss=Math.floor(Math.max(0,n(victim[key]))*config.lootRatio);
        const take=Math.min(loss,Math.max(0,(n(winner[key+'Max'])||Infinity)-n(winner[key])));
        victim[key]=n(victim[key])-take;winner[key]=n(winner[key])+take;
      }
      st.durability=v.max;st.protectEnd=now()+config.fallProtectionSeconds;st.protectEndTime=st.protectEnd;
    }
  }
  W().saveChars();
  return {ok:true,wid:n(w),damage,captured,fallen,rescued,destroyed,removedCity,removedBuildIds,collapsed,district:v.district,ownerUid:v.ownerUid,
    newOwnerUid:v.district&&captured?n(attacker.userid):v.ownerUid,durability:destroyed?0:st.durability,changed};
}
// 太师势力攻打玩家主城：只结算主城中心耐久（不走玩家攻城 allowed：太师没有同盟与城区控制关系）。
// 耐久归零按主城沦陷处理（沦陷方为太师军团，玩家可纳贡脱沦）；不掠夺资源，不连坐同盟成员。
function taishiHit(w, sid, taishi, siegeValue) {
  const s=at(w,sid);
  if(!s || s.district || !s.main) return {ok:false,error:'not_main_city'};
  const _created=Number(s.char.createTime)||0;
  if(s.main && !s.char.fallen && _created>0 && now()<_created+48*60*60)
    return {ok:false,error:'land_protected',endTime:_created+48*60*60};
  // 官方口径：进攻主城中心前需成功占领主城周围至少一块城区；太师阵营任意营地占领即可。
  let held=false;
  for(const dw of siteTiles(s)) {
    const dv=view(s,dw);
    if(dv.released) continue;
    const owner=Number(dv.ownerUid)||0;
    if(owner && require('./taishi-camp').byUid(owner,sid)) { held=true; break; }
  }
  if(!held) return {ok:false,error:'district_required'};
  const v=view(s,w);
  const damage=Math.min(Math.ceil(v.durability),Math.max(0,Math.floor(n(siegeValue))));
  if(!damage) return {ok:true,wid:n(w),damage:0,durability:v.durability,max:v.max,captured:false,fallen:false,ownerUid:n(s.char.userid),changed:[]};
  const st=writable(s,w);
  st.durability=Math.max(0,v.durability-damage);st.durabilityMax=v.max;st.durabilityTime=now();
  let fallen=false,collapsed=[];const changed=[];
  if(st.durability<=0){
    fallen=true;
    collapsed=collapseDistricts(s);
    const originalUnionId=unionId(s.char);
    const total=Math.max(1,Math.floor(Object.values(W().resRate(s.char)).reduce((a,b)=>a+n(b),0)*config.rebelProductionHours));
    s.char.fallen={rootUid:n(s.char.userid),originalUnionId,overlordUnionId:n(taishi.unionId),overlordUid:n(taishi.uid),
      originalUnionName:U().unionOfChar(s.char)?.name||'',time:now(),rebelTotal:total,rebelPaid:0,inherited:false,taishi:true};
    changed.push(s.char);
    st.durability=v.max;st.protectEnd=now()+config.fallProtectionSeconds;st.protectEndTime=st.protectEnd;
  }
  W().saveChars();
  return {ok:true,wid:n(w),damage,captured:fallen,fallen,durability:st.durability,max:v.max,ownerUid:n(s.char.userid),changed,collapsed};
}
function rebel(uid,sid,amounts) {
  const c=W().getCharacter(uid,sid), f=c?.fallen;
  if(!f)return {ok:false,error:'not_fallen'};
  if(require('./policy-effects').cityMoveRestricted(c))return {ok:false,error:'policy_restricted'};
  const keys=['wood','stone','iron','food'], pay=Object.fromEntries(keys.map(k=>[k,Math.max(0,Math.floor(n(amounts?.[k])))]));
  let total=keys.reduce((a,k)=>a+pay[k],0), remain=Math.max(0,n(f.rebelTotal)-n(f.rebelPaid));
  if(!total||total>remain)return {ok:false,error:'invalid_payment',remaining:remain};
  W().tickRes(c,{persist:false});const res=W().ensureRes(c);
  if(keys.some(k=>n(res[k])<pay[k]))return {ok:false,error:'resources'};
  for(const k of keys)res[k]=n(res[k])-pay[k];
  f.rebelPaid=n(f.rebelPaid)+total;
  const changed=f.rebelPaid>=f.rebelTotal?clearFall(c):[];
  W().saveChars();return {ok:true,char:c,changed,remaining:Math.max(0,n(f.rebelTotal)-n(f.rebelPaid))};
}
// 戍城按配置锚点占用 2×2 四格，每个朝向都有独立的配置编号。
function createGarrison(c,w,configId,name) {
  w=n(w); configId=n(configId);
  const cfg=garrisonCfg[String(configId)], world=W();
  if(!cfg)return {ok:false,error:'unknown_fort'};
  if(c.fallen)return {ok:false,error:'city_fallen'};
  if(!require('./policy').systemPolicies(c)[300003])return {ok:false,error:'policy_required'};
  const area=garrisonArea(w,configId), [x,y]=coords(w);
  const layers=require('./map-layers');
  if(area.length!==4 || area.some(t=>{
    const [tx,ty]=coords(t), land=world.getLand(t,c.serverId);
    return tx<1||ty<1||tx>=layers.W||ty>=layers.H||!land||n(land.owner)!==n(c.userid)||
      (n(land.serverId)&&n(land.serverId)!==n(c.serverId))||land.abandonEndTime||
      at(t,c.serverId,true)||require('./fort').at(t,c.serverId)||world.npcCityAt(t)||
      (layers.isWater&&layers.isWater(tx,ty))||[1,19,32,255].includes(layers.terrainId(tx,ty))||
      !cfg.land_condition.includes(world.landConfigId(t,land.level));
  }))return {ok:false,error:'four_owned_land_required'};
  if(require('./fort').used(c)+n(cfg.require_build_point)>require('./fort').buildPointTotal(c))
    return {ok:false,error:'build_point'};
  const title=String(name||'戍城').trim();
  if(!title||[...title].length>12)return {ok:false,error:'invalid_name'};
  const keys={1:'wood',2:'stone',3:'iron',4:'food'};
  const mod=require('./policy-effects').buildModifiers(c,{wid:w,targetWid:w,external:true,upgrade:false});
  const cost=Object.fromEntries(cfg.res_cost.map(([k,v])=>[keys[k],Math.ceil(v*(mod.costs[keys[k]]??1))]));
  world.tickRes(c,{persist:false}); const res=world.ensureRes(c);
  if(Object.entries(cost).some(([k,v])=>n(res[k])<v))return {ok:false,error:'resources'};
  const county=world.junxianAt(x,y), union=unionId(c);
  const countyCities=county&&union ? world.mapCities().filter(city=>{
    if(n(city.city_type)!==8)return false;
    const [cx,cy]=coords(city.wid);
    return n(world.junxianAt(cx,cy)?.junxian_id)===n(county.junxian_id);
  }) : [];
  const owned=union ? require('./npc-siege').owned(c.serverId).filter(s=>n(s.unionId)===union) : [];
  const countyOwned=countyCities.length>0&&countyCities.every(city=>owned.some(s=>n(s.wid)===n(city.wid)));
  const duration=require('./nation-protection').buildSecondsFor(c,w,countyOwned?cfg.occupy_junxian_time_cost:cfg.time_cost);
  for(const [k,v] of Object.entries(cost))res[k]=n(res[k])-v;
  const beginTime=now(), id=Math.max(0,...(c.builds||[]).map(b=>n(b.id)))+1;
  const build={id,buildId:100,cityWid:w,cityType:29,level:1,previousLevel:0,state:1,beginTime,endTime:beginTime+duration,paidCost:cost};
  (c.builds||=[]).push(build);
  let next=id+1;
  for(const bid of Object.keys(world.cityBuildLevelCap(29)).map(Number))if(bid!==100)
    c.builds.push({id:next++,buildId:bid,cityWid:w,cityType:29,level:0,state:0,endTime:0});
  (c.subcities||=[]).push({wid:w,name:title,cityParam:configId,garrisonConfigId:configId,paidCost:cost,
    durability:100,durabilityMax:100,durabilityTime:beginTime,
    originalLands:Object.fromEntries(area.map(t=>[String(t),{...world.getLand(t,c.serverId)}]))});
  for(const t of area)delete world.lands(c.serverId)[String(t)];
  world.saveLands();world.saveChars();
  return {ok:true,char:c,build,createdCity:w,cost,res,durationSeconds:duration};
}
function createSubcity(c,w,name) {
  w=n(w);if(c.fallen)return {ok:false,error:'city_fallen'};const world=W(), all=Object.values(world.allChars()).filter(x=>n(x.serverId)===n(c.serverId));
  if(!world.isValidCityArea(w,{subcity:true})||all.some(x=>sites(x).some(s=>tiles(s.wid).concat(s.wid).some(t=>tiles(w).concat(w).includes(t)))))
    return {ok:false,error:'invalid_city_area'};
  const area=[w,...tiles(w)];
  if(area.some(t=>{const l=world.getLand(t,c.serverId);return !l||n(l.owner)!==n(c.userid)||(l.serverId&&n(l.serverId)!==n(c.serverId))||l.abandonEndTime||require('./fort').at(t,c.serverId);}))
    return {ok:false,error:'nine_owned_land_required'};
  world.tickRes(c,{persist:false});const res=world.ensureRes(c);
  if(Object.entries(config.subcityCost).some(([k,v])=>n(res[k])<v))return {ok:false,error:'resources'};
  if(!require('./farm').spendDecree(c,config.subcityDecrees))return {ok:false,error:'decrees'};
  for(const [k,v] of Object.entries(config.subcityCost))res[k]=n(res[k])-v;
  const id=Math.max(0,...(c.builds||[]).map(b=>n(b.id)))+1;
  // 分城开工使用独立工期，不能借用都督府升到一级的建筑配置。
  const duration=Math.max(1,n(config.subcityBuildSeconds)||16200);
  const protection=require('./nation-protection');
  const buildSeconds=protection.factionBuildSeconds(c,w,protection.buildSecondsFor(c,w,duration));
  const beginTime=now();
  const build={id,buildId:12,cityWid:w,cityType:3,level:1,previousLevel:0,state:1,beginTime,endTime:beginTime+buildSeconds};
  (c.builds||=[]).push(build);
  let nextId=id+1;
  for(const bid of Object.keys(world.cityBuildLevelCap(3)).map(Number))if(bid!==12)
    c.builds.push({id:nextId++,buildId:bid,cityWid:w,cityType:3,level:0,state:0,endTime:0});
  const centerLevel = Number((world.getLand(w,c.serverId)||{}).level) || Number((world.landInfo(w)||{}).level) || 1;
  const cityParam = world.landConfigId(w,centerLevel) || 1;
  (c.subcities||=[]).push({wid:w,name:String(name||'').trim().slice(0,16),cityParam,centerLevel,durability:100,durabilityMax:100,durabilityTime:now(),
    originalLands:Object.fromEntries(area.map(t=>[String(t),{...world.getLand(t,c.serverId)}]))});
  for(const t of area)delete world.lands(c.serverId)[String(t)];
  world.saveLands();world.saveChars();
  return {ok:true,char:c,build,isNew:true,createdCity:w,cost:config.subcityCost,res,resBefore:res,durationSeconds:buildSeconds};
}
function cancelSubcity(c,b) {
  const sub=(c.subcities||[]).find(s=>n(s.wid)===n(b.cityWid));
  if(!sub||!n(b.state)||n(b.previousLevel)!==0||n(b.buildId)!==(sub.garrisonConfigId?100:12))return null;
  if(c.fallen||Object.keys(sub.districts||{}).length||n(sub.durability)!==n(sub.durabilityMax))
    return {ok:false,error:'city_under_attack'};
  const world=W(), res=world.ensureRes(c), removed=(c.builds||[]).filter(x=>n(x.cityWid)===n(sub.wid)).map(x=>n(x.id));
  for(const [k,v] of Object.entries(sub.paidCost||config.subcityCost))res[k]=Math.min(n(res[k+'Max'])||Infinity,n(res[k])+v);
  if(!sub.garrisonConfigId)require('./farm').grantDecree(c,config.subcityDecrees);
  for(const [wid,land] of Object.entries(sub.originalLands||{}))world.lands(c.serverId)[wid]=land;
  c.builds=c.builds.filter(x=>n(x.cityWid)!==n(sub.wid));
  c.subcities=c.subcities.filter(x=>x!==sub);
  world.saveLands();world.saveChars();
  return {ok:true,char:c,build:b,removedCity:sub.wid,removedTiles:siteTiles({wid:sub.wid,site:sub}),removedBuildIds:removed};
}
function move(uid,sid,target) {
  const world=W(), c=world.getCharacter(uid,sid);target=n(target);
  if(c && require('./policy-effects').cityMoveRestricted(c))return {ok:false,error:'policy_restricted'};
  const sub=c&&(c.subcities||[]).find(x=>n(x.wid)===target);
  if(!c||!sub||sub.garrisonConfigId)return {ok:false,error:'subcity_not_found'};
  if(!(c.builds||[]).some(b=>n(b.cityWid)===target&&n(b.buildId)===12&&!n(b.state)&&n(b.level)>0))
    return {ok:false,error:'city_busy'};
  if(c.fallen)return {ok:false,error:'city_fallen'};
  if(n(c.moveCityTime)+config.moveCooldownSeconds>now())return {ok:false,error:'move_cooldown'};
  if((c.builds||[]).some(b=>n(b.state)) || (c.marches||[]).length ||
    (c.heroes||[]).some(h=>h.recruitment) || (c.armies||[]).some(a=>n(a.state)!==0||n(a.resideWid)!==n(c.cityWid)))
    return {ok:false,error:'city_busy'};
  const [x,y]=coords(target), county=world.junxianAt(x,y);
  if(county && !require('./nation-protection').moveAllowed(c,target))return {ok:false,error:'nation_protected'};
  if(county?.center) {
    const countyWid=n(county.center[0])*10000+n(county.center[1]);
    const countyOwner=n(world.mapCityState(sid)[String(countyWid)]?.union_id);
    if(countyOwner && countyOwner!==unionId(c))return {ok:false,error:'foreign_county'};
  }
  const old=n(c.cityWid);
  if(Object.values(world.allChars()).some(x=>n(x.serverId)===n(sid)&&(x.marches||[]).some(m=>
    [old,...tiles(old),target,...tiles(target)].includes(n(m.targetWid)))))return {ok:false,error:'city_under_attack'};
  const res=world.ensureRes(c);if(n(res[config.moveCurrency])<config.moveCost)return {ok:false,error:'currency'};
  // 分城中心及城区存在敌方占领时保留其实际归属。
  res[config.moveCurrency]=n(res[config.moveCurrency])-config.moveCost;
  const map=new Map();
  for(const a of c.armies||[]) {
    const oldId=n(a.armyId), id=target*10+(oldId-old*10);map.set(oldId,id);a.armyId=id;
    for(const k of ['resideWid','lastResideWid','targetWid','stayWid'])if(n(a[k])===old)a[k]=target;
  }
  for(const h of c.heroes||[])if(map.has(n(h.armyId)))h.armyId=map.get(n(h.armyId));
  const removedBuildIds=(c.builds||[]).filter(b=>n(b.cityWid)===target).map(b=>n(b.id));
  c.builds=(c.builds||[]).filter(b=>n(b.cityWid)!==target);
  for(const b of c.builds)if(!n(b.cityWid)||n(b.cityWid)===old)b.cityWid=target;
  if(c.marchCosmeticBindings){for(const [oid,nid] of map)if(oid!==nid&&c.marchCosmeticBindings[String(oid)]){c.marchCosmeticBindings[String(nid)]=c.marchCosmeticBindings[String(oid)];delete c.marchCosmeticBindings[String(oid)];}}
  c.subcities=c.subcities.filter(x=>x!==sub);
  c.cityWid=target;c.moveCityTime=now();c.districts=sub.districts||{};
  c.durabilityTime=now();c.durabilityMax=cap({char:c,wid:target,main:true},false);c.durability=c.durabilityMax;
  c.extendedWids=[];
  for(const t of tiles(target))if(c.districts[String(t)]?.ownerUid===uid)delete c.districts[String(t)];
  world.saveChars();return {ok:true,char:c,oldWid:old,wid:target,oldArmyIds:[...map.keys()],removedBuildIds};
}

/* ---------- 坚守（内政·政务）：3 小时准备（可取消）→ 5 小时坚守免战 → 5 小时冷却 ---------- */
// 状态惰性推进（时间到自动转移），返回当前状态快照。
// 状态惰性推进，预约先进入准备，所有截止时间以原定时刻为基准。
function holdoutStatus(c) {
  const h = c && c.holdout ? c.holdout : {};
  const t = now();
  let st = h.state || 'none', changed = false;
  if (st === 'booked' && t >= n(h.bookingTime)) {
    st = h.state = 'preparing';
    h.bookingTime = 0; h.cooldownEnd = 0; h.previousCooldownEnd = 0;
    changed = true;
  }
  if (st === 'preparing' && t >= n(h.prepareEnd)) {
    st = h.state = 'holding';
    h.holdEnd = n(h.prepareEnd) + n(h.durationSecs || config.holdoutDurationSeconds);
    h.prepareEnd = 0; changed = true;
  }
  if (st === 'holding' && t >= n(h.holdEnd)) {
    st = h.state = 'cooldown';
    h.cooldownEnd = n(h.holdEnd) + n(config.holdoutCooldownSeconds);
    h.holdEnd = 0; changed = true;
  }
  if (st === 'cooldown' && t >= n(h.cooldownEnd)) {
    st = h.state = 'none'; h.cooldownEnd = 0; changed = true;
  }
  if (changed) W().saveCharsSoon(1000);
  return { state: st, bookingTime: n(h.bookingTime), prepareEnd: n(h.prepareEnd),
    holdEnd: n(h.holdEnd), cooldownEnd: n(h.cooldownEnd), durationSecs: n(h.durationSecs) };
}
function startHoldout(c) {
  if (!c) return {ok:false,error:'no_char'};
  const st=holdoutStatus(c);
  if (c.fallen) return {ok:false,error:'city_fallen',status:st};
  if (st.state!=='none') return {ok:false,error:'holdout_busy',status:st};
  const pe=require('./policy-effects');
  const prepare=Math.max(1,Math.floor(config.holdoutPrepareSeconds+pe.holdoutPrepareDelta(c)));
  const duration=Math.max(1,Math.floor(config.holdoutDurationSeconds+pe.holdoutDurationDelta(c)));
  c.holdout={state:'preparing',prepareEnd:now()+prepare,holdEnd:0,cooldownEnd:0,durationSecs:duration};
  W().saveChars();
  return {ok:true,status:holdoutStatus(c),prepareSecs:prepare,durationSecs:duration};
}
function cancelHoldout(c) {
  if (!c) return {ok:false,error:'no_char'};
  const st=holdoutStatus(c);
  if (st.state!=='preparing') return {ok:false,error:'not_preparing',status:st};
  c.holdout={state:'none',prepareEnd:0,holdEnd:0,cooldownEnd:0,durationSecs:0};
  W().saveChars();
  return {ok:true,status:holdoutStatus(c)};
}
function bookHoldout(c, timestamp, referenceTime=now()) {
  if (!c) return {ok:false,error:'no_char'};
  const st=holdoutStatus(c), t=Number(referenceTime), at=Number(timestamp);
  if (c.fallen) return {ok:false,error:'city_fallen'};
  if (!Number.isSafeInteger(at) || at<=t || at>t+28*86400) return {ok:false,error:'booking_time'};
  if (!['none','cooldown','booked'].includes(st.state)) return {ok:false,error:'holdout_busy'};
  const previousCooldownEnd=st.state==='cooldown'?st.cooldownEnd:n(c.holdout?.previousCooldownEnd);
  if (at<previousCooldownEnd) return {ok:false,error:'booking_cooldown'};
  const pe=require('./policy-effects');
  const prepare=Math.max(1,Math.floor(config.holdoutPrepareSeconds+pe.holdoutPrepareDelta(c)));
  const duration=Math.max(1,Math.floor(config.holdoutDurationSeconds+pe.holdoutDurationDelta(c)));
  c.holdout={state:'booked',bookingTime:at,prepareEnd:at+prepare,holdEnd:0,cooldownEnd:0,
    previousCooldownEnd,durationSecs:duration};
  const status=holdoutStatus(c);
  W().saveChars();
  return {ok:true,status};
}
function cancelHoldoutBooking(c) {
  if (!c) return {ok:false,error:'no_char'};
  const st=holdoutStatus(c);
  if (st.state!=='booked') return {ok:false,error:'not_booked'};
  const end=n(c.holdout.previousCooldownEnd);
  c.holdout={state:end>now()?'cooldown':'none',prepareEnd:0,holdEnd:0,
    cooldownEnd:end>now()?end:0,durationSecs:0};
  W().saveChars();
  return {ok:true,status:holdoutStatus(c)};
}
// 坚守中是否禁止出征/驻守（官方口径：坚守期间不能出征和驻守）。
function holdoutBlocksArmyAction(c) {
  return !!c && holdoutStatus(c).state === 'holding';
}

module.exports={config,affiliation,tiles,siteTiles,garrisonArea,hallId,createGarrison,sites,at,cap,view,state,settleMainRecovery,allowed,apply,taishiHit,abandonDistrict,reclaimDistrict,collapseDistricts,rebel,createSubcity,cancelSubcity,move,destroySubcity,unionId,sameSide,findChar,controlsDistrict,holdoutStatus,startHoldout,cancelHoldout,bookHoldout,cancelHoldoutBooking,holdoutBlocksArmyAction};
