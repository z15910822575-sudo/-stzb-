'use strict';

// 常规地图的视野与行军预警。半径以地图格为单位，覆盖正方形。
const CITY_RADIUS=Object.freeze({3:3,4:3,5:4,6:4,7:5,8:6,9:7,10:8});
const BASE_WARNING=600;
const xy=w=>[Math.floor(Number(w)/10000),Number(w)%10000];
const covers=(s,w)=>{
  if(!Number(w))return false;
  const [x,y]=xy(w),[sx,sy]=xy(s.wid);
  return Math.max(Math.abs(x-sx),Math.abs(y-sy))<=s.radius;
};
const unionId=c=>Number(require('./union').unionOfChar(c)?.id)||0;
function friendly(a,b){
  return !!a&&!!b&&Number(a.serverId)===Number(b.serverId)&&
    (Number(a.userid)===Number(b.userid)||(unionId(a)>0&&unionId(a)===unionId(b)));
}
// 主城属于敌方建造建筑：拥有视野才能看到；自己与同同盟始终可见。
function mainCityVisible(viewer,c,time){
  if(!viewer||!c||!Number(viewer.userid)||!Number(c.userid))return false;
  if(Number(viewer.userid)===Number(c.userid))return true;
  return friendly(viewer,c)||sees(viewer,Number(c.cityWid),time);
}
// 每个区服每秒生成一次快照，盟友共用视野来源和模型索引。
let snapshots=new Map(),cacheSecond=0;
function makeGrid(items,points){
  const cells=new Map(),broad=[];
  for(const item of items){
    const coords=points(item).map(xy);
    const xs=coords.map(p=>Math.floor(p[0]/16)),ys=coords.map(p=>Math.floor(p[1]/16));
    const lx=Math.min(...xs),hx=Math.max(...xs),ly=Math.min(...ys),hy=Math.max(...ys);
    // 跨区长路线保留在单独列表，避免为一条行军分配大量格索引。
    if(!Number.isFinite(lx)||(hx-lx+1)*(hy-ly+1)>64){broad.push(item);continue;}
    for(let x=lx;x<=hx;x++)for(let y=ly;y<=hy;y++){
      const key=x+':'+y;
      if(!cells.has(key))cells.set(key,[]);
      cells.get(key).push(item);
    }
  }
  return {cells,broad,items};
}
function gridCandidates(grid,rect,padding=0){
  const [x1,x2,y1,y2]=rect;
  const lx=Math.floor((Math.min(x1,x2)-padding)/16),hx=Math.floor((Math.max(x1,x2)+padding)/16);
  const ly=Math.floor((Math.min(y1,y2)-padding)/16),hy=Math.floor((Math.max(y1,y2)+padding)/16);
  if(!Number.isFinite(lx)||(hx-lx+1)*(hy-ly+1)>=grid.cells.size)return grid.items;
  const found=new Set(grid.broad);
  for(let x=lx;x<=hx;x++)for(let y=ly;y<=hy;y++)
    for(const item of grid.cells.get(x+':'+y)||[])found.add(item);
  return found;
}

function snapshot(sid,time=Math.floor(Date.now()/1000)){
  if(time!==cacheSecond){snapshots.clear();cacheSecond=time;}
  sid=Number(sid);
  if(snapshots.has(sid))return snapshots.get(sid);
  const world=require('./world'), buildings=require('./city-buildings');
  const chars=world.listCharacters(sid), groups=new Map(), groupByUid=new Map();
  const armies=[],forts=[],sites=[],siteByCell=new Map();
  const add=(group,source)=>{
    if(!group||!source.wid)return;
    if(!groups.has(group))groups.set(group,new Map());
    const old=groups.get(group).get(source.wid);
    if(!old||source.radius>old.radius)groups.get(group).set(source.wid,source);
  };
  for(const c of chars){
    const uid=Number(c.userid), u=unionId(c), group=u?'u'+u:'p'+uid;
    groupByUid.set(uid,group);
    const policies=require('./policy-effects');
    // 与补给据点共用完工判定，施工中的分城不会提前提供视野。
    for(const st of world.structuresOf(c)){
      const city=st.type==='主城'||st.type==='分城'||st.type==='戍城';
      add(group,{wid:Number(st.wid),radius:(st.type==='主城'?5:st.type==='分城'||st.type==='戍城'?4:2)+
        (city?buildings.towerVisionAdd(c,st.wid):0)+
        (city&&buildings.towerVisionAdd(c,st.wid)>0?require('./qunxiong-zhulu').towerBonus(c):0)+policies.visionBonus(c,st.type,st.wid),
        warning:(city?buildings.beaconSeconds(c,st.wid):0)+policies.warningBonus(c,st.type,st.wid)});
    }
    for(const f of c.forts||[])forts.push({char:c,fort:f});
    for(const site of require('./city-siege').sites(c))if(!site.main){
      sites.push(site);
      for(const w of [site.wid,...require('./city-siege').siteTiles(site)])siteByCell.set(w,site);
    }
    const marches=new Map((c.marches||[]).map(m=>[Number(m.armyId),m]));
    for(const a of c.armies||[]){
      const wid=Number(a.resideWid)||Number(c.cityWid), m=marches.get(Number(a.armyId));
      if(!wid||Number(a.state)===world.ARMY_STATE.IDLE&&wid===Number(c.cityWid))continue;
      const sig=m?[m.id,m.lastWid,m.targetWid,m.beginTime,m.endTime,a.state].join(':'):
        [wid,a.state,a.beginTime,a.endTime].join(':');
      armies.push({char:c,army:a,march:m,wid,sig});
    }
  }
  for(const st of require('./npc-siege').owned(sid)){
    const city=world.npcCityAt(st.wid);
    if(!city||Number(city.city_type)===7)continue;
    const radius=city.wildFort?2:CITY_RADIUS[world.cityLevelByDurability(city)];
    if(!radius)continue;
    const source={wid:Number(st.wid),radius,warning:0};
    if(require('./npc-siege').allianceOwned(city)){
      if(Number(st.unionId)>0)add('u'+Number(st.unionId),source);
    }else add(groupByUid.get(Number(st.ownerUid)),source);
  }
  // 按 16 格区块索引，查询某格时只检查覆盖该区块的据点。
  const indexes=new Map();
  for(const [group,values] of groups){
    const index=new Map();
    for(const source of values.values()){
      const [x,y]=xy(source.wid), r=source.radius;
      for(let i=Math.floor((x-r)/16);i<=Math.floor((x+r)/16);i++)
        for(let j=Math.floor((y-r)/16);j<=Math.floor((y+r)/16);j++){
          const key=i+':'+j;
          if(!index.has(key))index.set(key,[]);
          index.get(key).push(source);
        }
    }
    indexes.set(group,index);
  }
  const armyGrid=makeGrid(armies,v=>v.march?[v.march.lastWid,v.march.targetWid]:[v.wid]);
  const fortGrid=makeGrid(forts,v=>[v.fort.wid]);
  const siteGrid=makeGrid(sites,v=>[v.wid]);
  const cityGrid=makeGrid(chars.filter(c=>Number(c.cityWid)),v=>[Number(v.cityWid)]);
  const result={groupByUid,groups,indexes,armies,forts,sites,siteByCell,armyGrid,fortGrid,siteGrid,cityGrid};
  snapshots.set(sid,result);
  return result;
}
function sources(viewer,time=Math.floor(Date.now()/1000)){
  if(!viewer||!Number(viewer.userid))return [];
  const snap=snapshot(viewer.serverId,time), group=snap.groupByUid.get(Number(viewer.userid));
  return Array.from(snap.groups.get(group)?.values()||[]);
}
function subcityReady(site){
  return !!site.main||require('./city-buildings').level(site.char,site.wid,require('./city-siege').hallId(site))>0||
    !(site.char.builds||[]).some(b=>Number(b.cityWid)===Number(site.wid)&&Number(b.buildId)===require('./city-siege').hallId(site));
}
function subcityVisible(viewer,site,time){
  return subcityReady(site)||friendly(viewer,site.char)||sees(viewer,site.wid,time);
}
function hiddenSubcityLand(site,w,world){
  const original=site.site.originalLands?.[String(w)];
  return world.landMapRow(Number(w),original||{owner:Number(site.char.userid),level:Number(site.site.centerLevel)||1});
}
function hiddenMainCityLand(w,viewer,sid,world){
  return require('./land-scope').run(sid,()=>{
    const land=world.getLand(w,sid);
    return world.landMapRow(w,land&&(!land.serverId||Number(land.serverId)===sid)?land:{level:1},sid);
  });
}
function nearbySources(viewer,w,time){
  if(!viewer||!Number(viewer.userid)||!Number(w))return [];
  const snap=snapshot(viewer.serverId,time), group=snap.groupByUid.get(Number(viewer.userid));
  const [x,y]=xy(w);
  return snap.indexes.get(group)?.get(Math.floor(x/16)+':'+Math.floor(y/16))||[];
}
function sees(viewer,w,time){return nearbySources(viewer,w,time).some(s=>covers(s,w));}
function seesMarch(viewer,owner,m,time=Math.floor(Date.now()/1000)){
  if(!viewer||!owner||!m)return false;
  if(friendly(viewer,owner))return true;
  const src=Number(m.lastWid), dst=Number(m.targetWid);
  if(src===dst)return sees(viewer,dst,time);
  if(nearbySources(viewer,src,time).some(s=>covers(s,src)))return true;
  const atTarget=nearbySources(viewer,dst,time).filter(s=>covers(s,dst));
  if(!atTarget.length)return false;
  const warning=BASE_WARNING+Math.max(0,...atTarget.map(s=>s.warning||0));
  return Number(m.endTime)>0&&Number(m.endTime)-time<=warning;
}
function seesArmy(viewer,owner,army,m,time){
  if(friendly(viewer,owner))return true;
  if(m)return seesMarch(viewer,owner,m,time);
  return sees(viewer,Number(army?.resideWid)||Number(owner?.cityWid),time);
}
function fortVisible(viewer,c,f,time){
  return friendly(viewer,c)||sees(viewer,f.wid,time);
}
// 5028 可能由全服广播产生，逐连接清理视野外的模型。
function filterChange(payload,viewer,world){
  if(!viewer||!Array.isArray(payload))return payload;
  const out=payload.slice(), sid=Number(viewer.serverId), now=Math.floor(Date.now()/1000);
  if(out[6]&&typeof out[6]==='object'){
    const armies={};
    for(const [id,row] of Object.entries(out[6])){
      if(!Array.isArray(row))continue;
      if(!Number(row[0])){armies[id]=row;continue;}
      const camp=require('./taishi-camp');
      if(camp.byUid(row[1],sid)){armies[id]=row;continue;}
      const owner=world.allChars()[Number(row[1]) + ':' + sid];
      if(!owner)continue;
      const m={lastWid:row[2],targetWid:row[3],endTime:row[5]};
      if(seesMarch(viewer,owner,m,now))armies[id]=row;
    }
    out[6]=armies;
  }
  if(out[14]&&typeof out[14]==='object'){
    const lands={...out[14]};
    for(const [w,row] of Object.entries(lands)){
      const kind=Number(row?.[0]?.[0]);
      const numW=Number(w);
      if(kind===1){
        const owner=world.allChars()[Number(row?.[0]?.[2])+':'+sid];
        if(owner&&!mainCityVisible(viewer,owner,now)){
          lands[w]=hiddenMainCityLand(numW,viewer,sid,world);
          continue;
        }
      }
      if(kind===3||kind===5){
        const site=snapshot(sid,now).siteByCell.get(numW)||require('./city-siege').at(numW,sid);
        if(site&&site.main){
          if(!mainCityVisible(viewer,site.char,now)){
            lands[w]=hiddenMainCityLand(numW,viewer,sid,world);
            continue;
          }
        }else if(site&&!site.main&&!subcityVisible(viewer,site,now)){
          lands[w]=hiddenSubcityLand(site,w,world);
          continue;
        }
      }
      if(!row?.[1])continue;
      const owner=world.allChars()[Number(row?.[0]?.[2]) + ':' + sid];
      const f=owner&&(owner.forts||[]).find(x=>Number(x.wid)===Number(w));
      if(f&&!fortVisible(viewer,owner,f,now)){
        const land=world.getLand(w,sid);
        lands[w]=world.landMapRow(Number(w),land&&(!land.serverId||Number(land.serverId)===sid)?land:{level:1});
      }
    }
    out[14]=lands;
  }
  return out;
}
function inViewport(w,rect){
  const [x,y]=xy(w),[x1,x2,y1,y2]=rect;
  return x>=Math.min(x1,x2)&&x<=Math.max(x1,x2)&&y>=Math.min(y1,y2)&&y<=Math.max(y1,y2);
}
// 把一段行军裁剪到视野矩形内：只把可见那一段的起点/终点与时间交给客户端，
// 视野外看不到出发地和目的地。完全不可见返回 null。
function clipMarch(m,rect,now){
  if(!m)return null;
  const x1=Math.min(rect[0],rect[1]),x2=Math.max(rect[0],rect[1]),
    y1=Math.min(rect[2],rect[3]),y2=Math.max(rect[2],rect[3]);
  if(inViewport(m.lastWid,rect)&&inViewport(m.targetWid,rect))return m;
  const [ax,ay]=xy(m.lastWid),[bx,by]=xy(m.targetWid),dx=bx-ax,dy=by-ay;
  const p=[-dx,dx,-dy,dy],q=[ax-x1,x2-ax,ay-y1,y2-ay];
  let t0=0,t1=1;
  for(let i=0;i<4;i++){
    if(!p[i]){if(q[i]<0)return null;continue;}
    const r=q[i]/p[i];
    if(p[i]<0){if(r>t1)return null;if(r>t0)t0=r;}
    else{if(r<t0)return null;if(r<t1)t1=r;}
  }
  if(t0>=t1)return null;
  const bt=Number(m.beginTime)||0,et=Number(m.endTime)||0,span=et-bt;
  const stamp=Math.round(bt+span*t1);
  const tsNow=Number(now)||Math.floor(Date.now()/1000);
  // 可见段已经完全走完（部队此刻已在视野外）就不下发。
  if(stamp<=tsNow)return null;
  const at=t=>[Math.round(ax+dx*t),Math.round(ay+dy*t)];
  const [sx,sy]=at(t0),[ex,ey]=at(t1);
  return {...m,lastWid:sx*10000+sy,targetWid:ex*10000+ey,
    beginTime:Math.round(bt+span*t0),endTime:stamp,clipped:true};
}
function routeInViewport(m,rect){
  if(inViewport(m.lastWid,rect)||inViewport(m.targetWid,rect))return true;
  const [a,b]=xy(m.lastWid),[c,d]=xy(m.targetWid),[x1,x2,y1,y2]=rect;
  return Math.max(a,c)>=Math.min(x1,x2)&&Math.min(a,c)<=Math.max(x1,x2)&&
    Math.max(b,d)>=Math.min(y1,y2)&&Math.min(b,d)<=Math.max(y1,y2);
}
module.exports={CITY_RADIUS,BASE_WARNING,sources,sees,friendly,mainCityVisible,seesMarch,seesArmy,fortVisible,filterChange,inViewport,routeInViewport,clipMarch,subcityVisible,hiddenSubcityLand};

// 记录每个连接已收到的敌方及盟友模型，视野变化时补发或清除。
function scan(viewer,rect,time=Math.floor(Date.now()/1000)){
  const armies=new Map(),forts=new Map(),sites=new Map(),cities=new Map();
  if(!viewer||!Number(viewer.userid)||!Array.isArray(rect))return {armies,forts,sites,cities};
  const world=require('./world'), snap=snapshot(viewer.serverId,time);
  for(const v of gridCandidates(snap.fortGrid,rect)){
    if(Number(v.char.userid)===Number(viewer.userid))continue;
    if(inViewport(v.fort.wid,rect)&&fortVisible(viewer,v.char,v.fort,time))
      forts.set(Number(v.fort.wid),{...v,sig:[v.char.userid,v.fort.endTime,v.fort.configId,v.fort.name].join(':')});
  }
  for(const v of gridCandidates(snap.armyGrid,rect)){
    if(Number(v.char.userid)===Number(viewer.userid))continue;
    if(v.march?!routeInViewport(v.march,rect):!inViewport(v.wid,rect))continue;
    if(seesArmy(viewer,v.char,v.army,v.march,time))armies.set(Number(v.army.armyId),v);
  }
  for(const site of gridCandidates(snap.siteGrid,rect,1)){
    if(Number(site.char.userid)===Number(viewer.userid))continue;
    if(!inViewport(site.wid,rect)&&!require('./city-siege').siteTiles(site).some(w=>inViewport(w,rect)))continue;
    if(subcityVisible(viewer,site,time))sites.set(Number(site.wid),{site,sig:[site.char.userid,subcityReady(site)?'ready':'building'].join(':')});
  }
  for(const c of gridCandidates(snap.cityGrid,rect)){
    if(Number(c.userid)===Number(viewer.userid)||!c.cityWid)continue;
    if(!inViewport(c.cityWid,rect))continue;
    if(!mainCityVisible(viewer,c,time))continue;
    cities.set(Number(c.cityWid),{char:c,sig:[Number(c.userid),unionId(c),c.name||'',c.facade||''].join(':')});
  }
  return {armies,forts,sites,cities};
}
module.exports.scan=scan;
