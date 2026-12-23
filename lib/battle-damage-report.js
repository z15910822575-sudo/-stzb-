'use strict';

// 客户端 HurtAddition 每项为 7 位 base36，依次为来源槽位、战法 ID、百分数。
// 减伤槽位加 10。将整数舍入余数分配给各项，保证详情合计与汇总一致。
function distribute(rows,total){
 if(!rows.length||total<=0)return rows.map(()=>0);
 const weight=rows.reduce((n,r)=>n+Math.abs(r.value),0);
 if(!weight)return rows.map(()=>0);
 const exact=rows.map(r=>Math.abs(r.value)/weight*total), result=exact.map(Math.floor);
 let remaining=total-result.reduce((a,b)=>a+b,0);
 const order=exact.map((v,i)=>({i,f:v-result[i]})).sort((a,b)=>b.f-a.f||a.i-b.i);
 for(let i=0;remaining>0&&i<order.length;i++,remaining--)result[order[i].i]++;
 return result;
}
function damageReport(calc,slots){
 const net=Math.round(Math.max(-90,(Number(calc.mult)||0)>0?(Number(calc.mult)-1)*100:(Number(calc.amp)||0)-(Number(calc.red)||0))*1000)/1000;
 const rounded=Math.round(net);
 if(!Array.isArray(calc.parts)||!calc.parts.length)return {net:rounded,packed:''};
 const grouped=new Map();
 for(const p of calc.parts){
  const slot=p.source==null?(p.side===0?0:p.side===1?7:undefined):slots.get(Number(p.source));
  const id=Number(p.skillId),v=Number(p.value);
  if(!Number.isFinite(v)||Math.abs(v)<1e-9)continue;
  if(slot==null||!Number.isInteger(id)||id<=0||id>=36**4)return {net:rounded,packed:''};
  const key=[slot,id,v<0?'-':'+'].join(':');
  const old=grouped.get(key);
  if(old)old.value+=v;else grouped.set(key,{slot,id,value:v});
 }
 const rows=[...grouped.values()],up=rows.filter(r=>r.value>0),down=rows.filter(r=>r.value<0);
 const positive=Math.round(up.reduce((n,r)=>n+r.value*100,0));
 const negative=Math.max(0,positive-rounded);
 const pack=(list,total,minus)=>distribute(list,total).map((v,i)=>{
  if(!v)return '';
  if(v>=36**2)return null;
  const r=list[i];return (r.slot+(minus?10:0)).toString(36)+r.id.toString(36).padStart(4,'0')+v.toString(36).padStart(2,'0');
 });
 const encoded=[...pack(down,negative,true),...pack(up,positive,false)];
 if(encoded.includes(null)||(!down.length&&negative))return {net:rounded,packed:''};
 return {net:rounded,packed:encoded.join('')};
}
module.exports={damageReport};
