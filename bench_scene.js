const w=require('/www/wwwroot/stzb-mock/lib/world');
const cases=[[427,447,162,182],[410,460,149,199],[463,513,280,330],[490,570,200,280]];
for(const [x1,x2,y1,y2] of cases){
  const n=(x2-x1+1)*(y2-y1+1);
  let t0=process.hrtime.bigint();
  let p; for(let i=0;i<5;i++) p=w.scenePayload(x1,y1,x2,y2,1);
  let t1=process.hrtime.bigint();
  const ms=Number(t1-t0)/1e6/5;
  const js=JSON.stringify(p);
  console.log(`rect ${x2-x1+1}x${y2-y1+1}=${n} tiles | ${ms.toFixed(1)} ms/call | json ${(js.length/1024).toFixed(1)} KB | lands ${Object.keys(p[14]).length}`);
}
// 分项：单次 rect 覆盖循环本身
const layer=require('/www/wwwroot/stzb-mock/lib/map-layers');
let t0=Date.now(),c=0;
for(let x=410;x<=460;x++)for(let y=149;y<=199;y++){if(layer.isCity(x,y))c++;}
console.log('isCity scan 51x51 =',Date.now()-t0,'ms, hits',c);
