'use strict';
const assert=require('node:assert/strict');
const portraits=require('../lib/portrait-assets');
const {buildGameRouter}=require('../lib/routes-game');
(async()=>{
 const index=portraits.getIndex();assert(index);
 const reports=Object.keys(index).filter(n=>/^card\/card_report\/card_\d+\.png$/.test(n));
 assert(reports.length>=1000);
 const router=buildGameRouter({publicHost:'localhost',httpPort:11752});
 for(const name of ['card/card_report/card_100126.png','card/card_report/card_110101.png',
   'card/card_report/card_110247.png','card/card_report/card_icon_10151701.astc','card/card_videos/video_110247_1.mp4','card/card_videos/video_110247_2.mp4']){
  const info=index[name];assert(info,name);
  const data=await portraits.getPortrait(name);assert(portraits.valid(name,info,data),name);
  let body,status;
  const route=router.match('GET','/portrait-assets/resources/res/'+name);assert(route,name);
  await route.route.handler({url:new URL('/portrait-assets/resources/res/'+name,'http://localhost'),
    req:{method:'GET',headers:{}},note:()=>{},res:{writeHead:s=>{status=s;},end:b=>{body=b;}}});
  assert.equal(status,200);assert(body.equals(data),name);
 }
 console.log('PASS 战报头像与曹操动态画像视频资源',reports.length);
})().catch(e=>{console.error(e);process.exitCode=1;});
