'use strict';

// 2101 的两组名单分别来自该城的杀敌和拆迁贡献。
function rankings(contributions, findCharacter) {
  const entries = Object.values(contributions || {}).map(x => {
    const c = findCharacter(Number(x.uid));
    return c && {uid:Number(x.uid), name:c.name || '', avatar:Number(c.headIcon || c.head_icon) || 301,
      kills:Math.max(0, Number(x.kills) || 0), siege:Math.max(0, Number(x.siege) || 0)};
  }).filter(Boolean);
  const list = key => entries.filter(x => x[key] > 0)
    .sort((a,b) => b[key]-a[key] || a.uid-b.uid)
    .map(x => [x.name,x.avatar,'0,0',Math.floor(x[key]),x.uid]);
  return {attack:list('kills'), siege:list('siege')};
}

function occupation(city, state, capturer, union, level, findCharacter) {
  if (!state.capturedAt || !capturer || !union) return null;
  const ranks = rankings(state.contributions, findCharacter);
  const lists = JSON.stringify(ranks.attack)+';'+JSON.stringify(ranks.siege)+';';
  const avatar = Number(capturer.headIcon || capturer.head_icon) || 301;
  return [Number(union.id),Number(city.wid),0,0,'',0,capturer.name || '',
    Number(capturer.userid)+','+avatar,'0,0',
    [lists,'国家',union.name || '',city.name || '',Number(level)||1,0]];
}

function fightRecord(city, state, capturer, damage) {
  if (!capturer || !(Number(damage)>0)) return null;
  return [4,Math.floor(Number(damage)),0,3,capturer.name || '',Number(state.time)||Math.floor(Date.now()/1000),
    Number(capturer.headIcon || capturer.head_icon)||301,'0,0',Number(city.wid)];
}

module.exports={rankings,occupation,fightRecord};

// 城池详情 21 的第八列由客户端作为 first_occupy 使用。
function firstOccupation(state,serverId) {
  if(state.firstOccupy)return state.firstOccupy;
  if(!state.capturedAt||!state.unionId)return null;
  const union=require('./union').getUnion(state.unionId);
  if(!union||Number(union.serverId)!==Number(serverId))return null;
  const world=require('./world');
  const leader=world.peekCharacter(union.leaderUid,serverId);
  const contributions=Object.fromEntries(Object.entries(state.contributions||{})
    .filter(([,x])=>Number(x.unionId)===Number(state.unionId)));
  const ranks=rankings(contributions,uid=>world.peekCharacter(uid,serverId));
  const list=rows=>JSON.stringify(rows.slice(0,3).map((r,i)=>[i+1,r[4],r[0],r[3]]));
  return {union_id:Number(union.id),union_name:String(union.name||''),leader_name:String(leader?.name||''),
    force:0,kill_rank:list(ranks.attack),duribility_rank:list(ranks.siege)};
}
module.exports.firstOccupation=firstOccupation;
