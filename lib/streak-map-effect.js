'use strict';

// MapArmyData.battle_effect is the JSON array consumed by LandBattleEffectMgr.
function effectArray(info, char, army) {
  const heroes = char.heroes || [];
  const slots = ['base', 'middle', 'front'].map(pos => {
    const h = heroes.find(x => Number(x.id) === Number(army[pos]) && Number(x.id) > 0);
    // 客户端按 [类型, 编号] 读取每个队位。0 表示武将，1 表示兵种卡。
    return [0, h ? Number(h.heroId) || 0 : 0];
  });
  const facade = Number(char.winningStreakFacade) || 0;
  return [
    Number(char.userid) || 0, Math.floor(Date.now() / 1000), Number(info.wid) || 0,
    String(char.name || ''), Number(char.unionId) || 0, Number(char.force) || 0,
    facade, Number(info.count) || 0,
    ...slots[0], ...slots[1], ...slots[2], [],
    Number(char.headIcon || char.head_icon) || 0, String(char.headFrame || '0,0'),
  ];
}

function mapScene(world, info, char, army) {
  const armyId = Number(army.armyId) || 0;
  const march = (char.marches || []).find(m => Number(m.armyId) === armyId);
  let row;
  if (march) row = world.marchSceneRow(march, char, army);
  else if ([5, 6, 7, 8, 9].includes(Number(army.state))) {
    row = world.staySceneRow(char, army, Number(army.resideWid) || Number(char.cityWid) || Number(info.wid));
  } else {
    const wid = Number(army.resideWid) || Number(char.cityWid) || Number(info.wid);
    row = world.marchSceneRow({ userid: char.userid, lastWid: wid, targetWid: wid,
      beginTime: 0, endTime: 0, shiqi: army.shiqi }, char, army, Number(army.state) || 0);
  }
  row[18] = JSON.stringify(effectArray(info, char, army));
  const scene = world.sceneChange(Number(info.wid), Number(char.userid), 1,
    { noLand: true, serverId: Number(info.serverId) });
  scene[6] = { [armyId]: row };
  return scene;
}

module.exports = { effectArray, mapScene };
