'use strict';
// 只生成营地坐标，不修改玩家或地图存档。运行时从当前区服排除已占用位置。
const path=require('path'),fs=require('fs');
const root=process.env.STZB_ROOT||path.resolve(__dirname,'..');
const world=require(path.join(root,'lib/world')),layers=require(path.join(root,'lib/map-layers'));
const config=require(path.join(root,'data/taishi_s1.json'));
const sid=1, blocked=new Set(), used=new Set(), groups=[];
const xy=w=>[Math.floor(w/10000),w%10000];
function block(w,r){const [x,y]=xy(w);for(let a=-r;a<=r;a++)for(let b=-r;b<=r;b++)blocked.add((x+a)*10000+y+b);}
for(const [w,l] of Object.entries(world.lands(sid)))if(Number(l.owner))block(Number(w),3);
for(const c of world.listCharacters(sid)){
 if(c.cityWid)block(Number(c.cityWid),5);
 for(const f of [...(c.forts||[]),...(c.subcities||[])])if(f.wid)block(Number(f.wid),5);
 for(const a of c.armies||[])if(a.resideWid)block(Number(a.resideWid),3);
}
block(4980498,6);used.add(4980498);
if(!layers.hasLayers())throw Error('缺少地图图层');
let seed=0x4a31bd19;
function rand(){seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;return (seed>>>0)/4294967296;}
const reserved=new Set();
function spaced(w){const [x,y]=xy(w);for(let a=-3;a<=3;a++)for(let b=-3;b<=3;b++)if(reserved.has((x+a)*10000+y+b))return false;return true;}
function reserve(w){reserved.add(w);}
reserve(4980498);
function valid(x,y,region){
 if(x<6||y<6||x>995||y>995||layers.regionId(x,y)!==region||layers.isWater(x,y)||layers.isCity(x,y)||layers.roadId(x,y))return false;
 const w=x*10000+y;if(blocked.has(w)||!spaced(w)||world.npcCityAt(w,sid))return false;
 for(let a=-2;a<=2;a++)for(let b=-2;b<=2;b++)
  if(layers.isCity(x+a,y+b)||layers.isWater(x+a,y+b)||world.npcCityAt((x+a)*10000+y+b,sid))return false;
 return true;
}
// 按军团轮流采样，避免同一州较早处理的军团占据集中位置。
for(const u of config.unions)groups.push({union:u.union_id,region:Number(u.region),camps:[]});
groups[0].camps.push({wid:4980498,ai:1});
const types=new Map(config.unions.map(u=>[u.union_id,config.users.filter(t=>t.union_id===u.union_id)]));
for(let n=0;n<200;n++)for(const g of groups){
 if(g.camps.length>n)continue;
 let found=false;
 for(let k=0;k<100000;k++){
  const x=6+Math.floor(rand()*990),y=6+Math.floor(rand()*990);
  if(!valid(x,y,g.region))continue;
  const t=types.get(g.union),total=t.reduce((s,v)=>s+v.user_cnt,0);
  let pick=rand()*total,ai=t[0].id;for(const v of t){pick-=v.user_cnt;if(pick<0){ai=v.id;break;}}
  const wid=x*10000+y;g.camps.push({wid,ai});reserve(wid);found=true;break;
 }
 if(!found)throw Error('无法生成军团 '+g.union+' 第 '+n+' 个营地');
}
const out={version:1,perUnion:200,groups};
const file=process.argv[2];if(!file)throw Error('请指定新的输出文件路径');
fs.writeFileSync(file,JSON.stringify(out),{flag:'wx'});
console.log('生成营地',groups.map(g=>[g.union,g.camps.length]));
