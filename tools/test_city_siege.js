'use strict';
// 在临时副本运行，避免修改真实角色和地图。
const fs=require('fs'),path=require('path'),os=require('os'),cp=require('child_process'),assert=require('assert');
if(!process.env.CITY_TEST_CHILD) {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'stzb-city-test-'));
  try {
    for(const name of ['lib','data','config','tools'])fs.cpSync(path.join(__dirname,'..',name),path.join(dir,name),{recursive:true});
    for(const name of ['lands','characters','nations'])fs.writeFileSync(path.join(dir,'data',name+'.json'),'{}');
    fs.writeFileSync(path.join(dir,'data','servers.json'),JSON.stringify([{id:1,name:'test',status:'smooth'}]));
    const r=cp.spawnSync(process.execPath,[path.join(dir,'tools','test_city_siege.js')],{stdio:'inherit',env:{...process.env,CITY_TEST_CHILD:'1'}});
    process.exitCode=r.status??1;
  } finally {fs.rmSync(dir,{recursive:true,force:true});}
} else {
  process.env.STZB_DISABLE_DB='1';
  const w=require('../lib/world'), cs=require('../lib/city-siege'), schema=require('../lib/schema99991');
  const chars=w.allChars(); for(const k of Object.keys(chars))delete chars[k];
  const lands=w.lands(); for(const k of Object.keys(lands))delete lands[k];
  fs.writeFileSync(path.join(__dirname,'../data/unions.json'),JSON.stringify({seq:1002,unions:{
    1001:{id:1001,serverId:1,leaderUid:101,name:'甲'},1002:{id:1002,serverId:1,leaderUid:103,name:'乙'}}}));
  require('../lib/union').resetCacheForTest();
  const make=(uid,wid,unionId)=>({userid:uid,serverId:1,cityWid:wid,unionId,name:'角色'+uid,
    createTime:Math.floor(Date.now()/1000)-3*86400,resTime:Math.floor(Date.now()/1000),
    res:{wood:1000000,stone:1000000,iron:1000000,food:1000000,woodMax:2000000,stoneMax:2000000,ironMax:2000000,foodMax:2000000,yufu:1000},
    builds:[{id:1,buildId:10,cityWid:wid,level:6,state:0},{id:2,buildId:61,cityWid:wid,level:5,state:0},{id:3,buildId:62,cityWid:wid,level:6,state:0}],
    armies:[],heroes:[],marches:[]});
  const a=make(101,3000400,1001), b=make(102,3100400,1001), e=make(103,3200400,1002);
  for(const c of [a,b,e])chars[c.userid+':1']=c;
  // 主城首次加载和增量刷新均须包含建筑槽位布局。
  const x=Math.floor(a.cityWid/10000), y=a.cityWid%10000;
  const initial=w.scenePayload(x-1,y-1,x+1,y+1,1)[14][a.cityWid];
  const update=w.sceneChange(a.cityWid,101,1,{serverId:1})[14][a.cityWid];
  for(const row of [initial,update]) {
    assert.equal(row[0][0],1);
    assert.equal(row[0].length,21);
    assert(row[0][13].includes('10,'));
    assert(/\d+,\d+;/.test(row[4][0]),'主城缺少建筑槽位布局');
  }
  assert.equal(initial[4][0],update[4][0]);
  const tile=cs.tiles(a.cityWid)[0], site=cs.at(tile,1);
  const district=w.sceneChange(tile,101,1,{serverId:1})[14][tile];
  assert.equal(district[0].length,21);
  assert.equal(district[0][7],a.cityWid);
  assert.equal(district[0][13],'');

  assert.equal(cs.view(site,tile).max,2050);
  assert.equal(cs.allowed(site,a.cityWid,e).error,'district_required');
  assert.equal(cs.at(tile,2),null);
  // 主动放弃后变为野地，其他玩家可占领，原城主重新占领恢复城区。
  const released=cs.tiles(a.cityWid)[1];
  assert.equal(cs.abandonDistrict(103,1,released).error,'not_owner');
  a.armies.push({resideWid:released});
  assert.equal(cs.abandonDistrict(101,1,released).error,'army_present');
  a.armies.pop();
  assert(cs.abandonDistrict(101,1,released).ok);
  assert.equal(cs.at(released,1),null);
  assert.equal(cs.view(cs.at(released,1,true),released).released,true);
  assert(!w.worldCityRows(a).some(row=>Number(row[0])===released));
  w.conquerLand(released,103,1,1);
  assert.equal(w.getLand(released).owner,103);
  assert.equal(cs.at(released,1),null);
  assert(w.conquerLand(released,101,1,1).reclaimedDistrict);
  assert(!w.getLand(released));
  const restored=cs.view(cs.at(released,1),released);
  assert.equal(restored.ownerUid,101);
  assert.equal(Math.floor(restored.durability),100);
  assert(w.sceneChange(released,101,1,{serverId:1})[14][released]);
  const hit=cs.apply(site,tile,e,100,0);
  assert.equal(hit.damage,100);assert.equal(hit.captured,false);
  const hit2=cs.apply(site,tile,e,99999,0);
  assert.equal(hit2.captured,true);assert.equal(cs.view(cs.at(tile,1),tile).ownerUid,103);
  assert.equal(cs.allowed(cs.at(tile,1),tile,a).error,'land_protected');
  assert.equal(cs.allowed(cs.at(a.cityWid,1),a.cityWid,e).ok,true);
  const fall=cs.apply(cs.at(a.cityWid,1),a.cityWid,e,99999,0);
  assert.equal(fall.fallen,true);assert(a.fallen);assert(b.fallen.inherited);
  assert.equal(fall.collapsed.length,8);
  for(const w of cs.tiles(a.cityWid)) assert.equal(cs.view(cs.at(w,1,true),w).released,true);
  assert(!w.worldCityRows(a).some(row=>cs.tiles(a.cityWid).includes(Number(row[0]))));
  const userCols=schema.tableColumns('Tb_user');
  for(const c of [a,b]) {
    const row=w.userRow(c);
    assert.equal(row[userCols.indexOf('state')],2);
    assert.equal(row[userCols.indexOf('affiliated_union_id')],1002);
    assert.equal(row[userCols.indexOf('affiliated_union_name')],'乙');
    assert.equal(w.sceneChange(c.cityWid,c.userid,1,{serverId:1})[1][c.userid][3],1002);
  }
  const remain=a.fallen.rebelTotal;
  assert.equal(cs.rebel(101,1,{wood:remain+1}).ok,false);
  a.res.woodMax=Math.max(a.res.woodMax,remain+1000000);a.res.wood=remain+1000000;
  assert.equal(cs.rebel(101,1,{wood:remain}).ok,true);assert(!a.fallen);assert(!b.fallen);
  assert.equal(w.sceneChange(a.cityWid,a.userid,1,{serverId:1})[1][a.userid][3],0);
  assert.equal(w.userRow(a)[userCols.indexOf('state')],1);
  // 非盟主沦陷后可由原盟友夺回中心救援。
  const bTile=cs.tiles(b.cityWid)[0];
  assert(cs.apply(cs.at(bTile,1),bTile,e,99999,0).captured);
  assert(cs.apply(cs.at(b.cityWid,1),b.cityWid,e,99999,0).fallen);
  for(const w of cs.tiles(b.cityWid)) assert.equal(cs.view(cs.at(w,1,true),w).released,true);
  assert(!w.worldCityRows(b).some(row=>cs.tiles(b.cityWid).includes(Number(row[0]))));
  assert(cs.apply(cs.at(b.cityWid,1),b.cityWid,a,99999,0).rescued);
  assert(!b.fallen);
  // 取消施工恢复原来的九格和资源。
  const cancelTarget=3500400;
  for(const t of [cancelTarget,...cs.tiles(cancelTarget)])lands[t]={owner:101,serverId:1,level:1,time:1};
  w.isValidCityArea=()=>true;
  const pending=cs.createSubcity(a,cancelTarget);assert(pending.ok);
  assert(w.cancelBuild(101,1,pending.build.id,cancelTarget).removedCity===cancelTarget);
  assert.equal(cs.at(cancelTarget,1),null);assert.equal(lands[cancelTarget].owner,101);
  // 分城建立、施工完成、迁城和费用
  const target=3400400;
  for(const t of [target,...cs.tiles(target)])lands[t]={owner:101,serverId:1,level:1,time:1};
  w.isValidCityArea=()=>true;
  const sub=cs.createSubcity(a,target);assert.equal(sub.ok,true,JSON.stringify(sub));
  assert.equal(cs.move(101,1,target).error,'city_busy');
  const constructionNow=Math.floor(Date.now()/1000);
  assert.equal(sub.durationSeconds,16200);
  assert.equal(sub.build.endTime-sub.build.beginTime,sub.durationSeconds);
  // 旧主城建筑可能没有 cityWid，不能混入分城展示。
  const legacy={id:99999,buildId:20,level:2,state:0};
  a.builds.push(legacy);
  const scene=w.sceneChange(target,101,1,{serverId:1})[14][target];
  assert.equal(scene[0][8],1);assert.equal(scene[0][10],sub.build.beginTime);
  assert.equal(scene[0][11],sub.build.endTime);
  // 初建未完成时不发送成品外观和都督府等级。
  assert.equal(scene[0][5],'');assert.equal(scene[0][13],'');
  assert.equal(sub.build.previousLevel,0);
  const pendingWorld=w.siegeWorldRow(cs.at(target,1),target);
  assert.equal(pendingWorld[3],'');assert.equal(pendingWorld[4],'');


  assert.equal(w.settleDueBuilds(constructionNow+20).length,0);
  w.settleDueBuilds(sub.build.endTime);
  const subRow=w.sceneChange(target,101,1,{serverId:1})[14][target];
  assert.equal(subRow[0].length,21);
  assert.equal(subRow[0][0],3);
  assert(subRow[0][13].includes('12,'));
  assert(/\d+,\d+;/.test(subRow[4][0]));
  assert.equal(subRow[0][8],0);assert(subRow[0][5]);assert.equal(subRow[0][13],'12,1');
  assert.equal(subRow[0][10],0);assert.equal(subRow[0][11],0);
  const finishedWorld=w.siegeWorldRow(cs.at(target,1),target);
  assert(finishedWorld[3]);assert.equal(finishedWorld[4],'12,1');
  const previewDistrict=cs.at(cs.tiles(target)[0],1);
  assert.equal(w.siegeWorldRow(previewDistrict,cs.tiles(target)[0])[4],'');
  a.builds.splice(a.builds.indexOf(legacy),1);

  w.junxianAt=()=>null;
  const moved=cs.move(101,1,target);assert.equal(moved.ok,true,JSON.stringify(moved));
  assert.equal(a.cityWid,target);assert.equal(a.res.yufu,500);
  assert.equal(cs.at(3000400,1),null);assert.equal(cs.at(target,1).main,true);
  assert.equal(cs.move(101,1,target).error,'subcity_not_found');
  assert(w.sceneChange(target,101,1,{serverId:1})[14][target]);
  assert(w.worldCityRows(a).length>=9);
  assert(schema.tableIndex(a).Tb_user_city.length>=1);
  // 分城中心耐久归零（官方口径）：分城被摧毁/拆除、九格变普通领地，不触发玩家沦陷；被占城区归占领者。
  const bSubWid=3600400;
  for(const t of [bSubWid,...cs.tiles(bSubWid)])lands[t]={owner:102,serverId:1,level:1,time:1};
  const bSub=cs.createSubcity(b,bSubWid,'乙分城');assert.equal(bSub.ok,true,JSON.stringify(bSub));
  w.settleDueBuilds(bSub.build.endTime);
  assert.equal(b.subcities.length,1);
  const bSubTile=cs.tiles(bSubWid)[0];
  assert.equal(cs.apply(cs.at(bSubTile,1),bSubTile,e,99999,0).captured,true);
  const bDestroyed=cs.apply(cs.at(bSubWid,1),bSubWid,e,99999,0);
  assert.equal(bDestroyed.captured,true);
  assert.equal(bDestroyed.destroyed,true);
  assert.equal(bDestroyed.fallen,false);
  assert.equal(bDestroyed.removedCity,bSubWid);
  assert(!b.fallen,'分城被打穿不应导致沦陷');
  assert.equal(b.subcities.length,0);
  assert(!(b.builds||[]).some(x=>Number(x.cityWid)===bSubWid));
  assert.equal(cs.at(bSubWid,1),null);
  assert.equal(w.getLand(bSubWid).owner,102);
  assert.equal(w.getLand(bSubTile).owner,103);
  assert.equal(w.getLand(cs.tiles(bSubWid)[1]).owner,102);
  assert.equal(w.sceneChange(bSubWid,102,1,{serverId:1})[14][bSubWid][0][0],2);
  // 戍城各朝向占四格，开工扣费、倒计时、取消与完成。
  b.renownCur=10000000;
  const layers=require('../lib/map-layers'), terrain=layers.terrainId, water=layers.isWater;
  layers.terrainId=()=>4; layers.isWater=()=>false; w.landConfigId=()=>12; w.npcCityAt=()=>null; w.junxianAt=()=>null;
  for(const id of [108,109,110,111]) {
    const wid=(370+3*(id-108))*10000+400, area=cs.garrisonArea(wid,id);
    assert.equal(new Set(area).size,4); assert(area.includes(wid));
    for(const t of area)lands[t]={owner:102,serverId:1,level:1,time:1};
    const before={...b.res}, g=cs.createGarrison(b,wid,id,'戍城测试');
    assert(g.ok,JSON.stringify(g)); assert.equal(g.durationSeconds,9000);
    assert.equal(g.build.buildId,100); assert.equal(g.build.endTime-g.build.beginTime,9000);
    assert.equal(b.res.wood,before.wood-30000);
    for(const t of area)assert(cs.at(t,1));
    assert.equal(w.sceneChange(wid,102,1,{serverId:1})[14][wid][0][0],29);
    assert.equal(cs.move(102,1,wid).ok,false);
    if(id===108) {
      const cancel=w.cancelBuild(102,1,g.build.id,wid);
      assert(cancel.ok); assert.equal(cancel.removedTiles.length,3);
      for(const t of area)assert.equal(w.getLand(t).owner,102);
    } else {
      w.settleDueBuilds(g.build.endTime);
      assert.equal(g.build.state,0);
      assert.equal(cs.at(wid,1).site.garrisonConfigId,id);
    }
  }
  layers.terrainId=terrain; layers.isWater=water;
  console.log('城池耐久、攻占、沦陷、反抗、分城摧毁与迁城测试通过');
}
