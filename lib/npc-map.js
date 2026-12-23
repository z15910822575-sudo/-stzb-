'use strict';
const layers=require('./map-layers');
let source=null,index=null,areas=null,coverage=null;
function initialize(cities){
 source=cities;index=new Map(cities.map(c=>[Number(c.wid),c]));areas=new Map();coverage=[];
 for(const center of cities){
  if(Number(center.city_type)!==8)continue;
  const template=cities.find(c=>Number(c.city_type)===7&&Number(c.belong_city)===Number(center.wid));
  if(!template)continue; // Gates and special buildings have no personal city districts.
  const cx=Math.floor(center.wid/10000),cy=center.wid%10000;
  let radius=0;
  // Find the complete native square. A touching special tile cannot enlarge it.
  for(let r=1;r<=4;r++){
   let valid=true;
   for(let x=cx-r;x<=cx+r&&valid;x++)for(let y=cy-r;y<=cy+r;y++){
    const row=index.get(x*10000+y);
    if(!layers.isCity(x,y)||(row&&row.wid!==center.wid&&!(Number(row.city_type)===7&&Number(row.belong_city)===Number(center.wid)))){valid=false;break;}
   }
   if(!valid)break;
   radius=r;
  }
  if(!radius)throw new Error('Native city district boundary missing: '+center.wid);
  let count=0;
  for(let x=cx-radius;x<=cx+radius;x++)for(let y=cy-radius;y<=cy+radius;y++){
   const wid=x*10000+y;if(wid===Number(center.wid))continue;
   if(areas.has(wid)&&areas.get(wid).belong_city!==center.wid)throw new Error('Overlapping native city districts: '+wid);
   areas.set(wid,{...template,wid,pos:[x,y],anchorWid:template.wid});count++;
  }
  coverage.push({wid:Number(center.wid),name:center.name,level:Number(center.param)%100,radius,districts:count,param:template.param});
 }
}
/** Expand all city districts from native centers, associated area templates and iscity boundaries. */
function resolve(wid,cities){
 if(source!==cities)initialize(cities);
 const w=Number(wid), explicit=index.get(w)||areas.get(w);
 if(explicit)return Number(explicit.city_type)===9&&Number(explicit.param)===71001
  ? {...explicit,wildFort:true} : explicit;
 const x=Math.floor(w/10000),y=w%10000;
 // 原生地图辅助类型 2、3 分别对应野外要塞和军营。
 const kind=layers.cityAreaId(x,y)>>4;
 if(x>=1&&x<=1000&&y>=1&&y<=1000&&layers.isCity(x,y)&&(kind===2||kind===3)){
  const camp=kind===3;
  return {wid:w,pos:[x,y],city_type:9,param:camp?72002:71001,facade:'',facade3d:'',name:camp?'军营':'要塞',
   durability_max:camp?500:200,belong_city:0,description:'个人占领，可通过调动放置5支部队',
   wildFort:true,wildType:camp?'camp':'fort',capacity:5};
 }
 return null;
}
function audit(cities){if(source!==cities)initialize(cities);return coverage.map(c=>({...c}));}
module.exports={resolve,audit};
