#!/usr/bin/env python3
"""Apply narrowly scoped gear hooks to a current server tree. Fail if anchors drift."""
from pathlib import Path
import sys
root=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def edit(name, edits):
    p=root/name; s=p.read_text()
    for old,new in edits:
        if new in s or ('function gearReply(' in new and 'function gearReply(' in s): continue
        if s.count(old)!=1: raise SystemExit(f'{name}: expected one anchor, got {s.count(old)}: {old[:90]}')
        s=s.replace(old,new,1)
    p.write_text(s)
edit('lib/schema99991.js',[
 ("    userid: char.userid,\n    card_extract_801_double_count:", "    userid: char.userid,\n    gear_create_group: Number(char.gearCreateGroup)||1,\n    gear_create_group_refresh_time: Number(char.lastGearCreateTime) ? Number(char.lastGearCreateTime)+86400 : 0,\n    card_extract_801_double_count:"),

 ("    'Tb_user_stuff_temp_one',\n    'Tb_hero_identity'", "    'Tb_user_stuff_temp_one',\n    'Tb_gear', 'Tb_buy_gear',\n    'Tb_hero_identity'"),
 ("      const row = typedSingleRow('Tb_hero', {\n        heroid_u: h.id,\n        heroid: h.heroId,\n        userid: char.userid,", "      const row = typedSingleRow('Tb_hero', {\n        heroid_u: h.id,\n        heroid: h.heroId,\n        userid: char.userid,\n        gearid_u: Number(require('./gear').equipped(char,h)?.id)||0,"),
 ("        defaults.changed_name = Number(char.renameUsed) ? 1 : 0;", "        defaults.changed_name = Number(char.renameUsed) ? 1 : 0;\n        Object.assign(defaults, require('./gear').materialRow(char,name,cols[name]));"),
 ("        defaults.recruit_letter = Number(char.recruitLetters) || 0;", "        defaults.gear_feature_hammer = require('./gear').amount(char,78);\n        defaults.recruit_letter = Number(char.recruitLetters) || 0;"),
 ("      if (name === 'Tb_user_stuff_one') {", "      if (name === 'Tb_user_stuff_temp_one') {\n        defaults.gear_create_group = Number(char.gearCreateGroup)||1;\n        defaults.last_gear_create_time = Number(char.lastGearCreateTime)||0;\n      }\n      if (name === 'Tb_user_stuff_one') {"),
 ("  const emitted = new Set(ours.map((entry) => entry[0]));", "  if (char) ours.push(['Tb_gear', require('./gear').list(char).map(g=>require('./gear').row(g,tableColumns('Tb_gear')))]);\n  const emitted = new Set(ours.map((entry) => entry[0]));")
])
edit('lib/battle.js',[
 ("  abilities.push(...troopSkills);", "  abilities.push(...troopSkills);\n  for (const id of (hero.gearSkills || [])) {\n    const sk=skillById(id,1); if(sk.id) abilities.push({...sk,type:'passive',level:1,slot:10+abilities.length});\n  }")
])
edit('lib/tcp.js',[
 ("    // 虎符：邮件附件的形态是道具，落地是货币", """    const gear=require('./gear');
    if(gear.materialFields[Number(iid)]) {
      const c=world.getCharacter(userid,serverId), n=Number(cnt);
      if(c && Number.isSafeInteger(n) && n>0) {
        gear.changeAmount(c,Number(iid),n);world.saveCharsSoon();
        const key=gear.materialFields[Number(iid)], table=Number(iid)===78?'Tb_user_stuff_ex':'Tb_user_stuff';
        const col=schema99991.tableColumns(table).indexOf(key);
        if(col>0)pushes.push([90005,[[2,table,[0,Number(c.userid),col,gear.amount(c,Number(iid))]]],60]);
        got.push(`宝物材料${iid}+${n}`);
      }
      continue;
    }

    // 虎符：邮件附件的形态是道具，落地是货币"""),

 ("function heroFeatureOp(conn, cmd, fn, payload) {", """function gearReply(conn, cmd, p) {
  const c=world.getCharacter(resolveUid(conn),resolveServerId(conn));
  const gear=require('./gear');
  // Gear is available in the non-S1 equipment system.
  if(require('./card-pack-seasons').seasonFor(servers.get(resolveServerId(conn)))==='s1')
    return {reply:[cmd,null],pushes:[[90002,[cmd,'本赛季未开放宝物'],0]],note:'宝物赛季限制'};
  const before=gear.list(c).map(g=>Number(g.id));
  const r=gear.perform(c,cmd,p);
  if(r.error)return {reply:[cmd,null],pushes:[[90002,[cmd,r.error],0]],note:'宝物操作失败'};
  const ops=[], cols=schema99991.tableColumns('Tb_gear');
  for(const g of [r.gear,...(r.extra||[])].filter(Boolean)) {
    const row=gear.row(g,cols);
    ops.push(before.includes(Number(g.id))?schema99991.updateRow('Tb_gear',row):[1,'Tb_gear',row]);
  }
  if(r.removed)ops.push([3,'Tb_gear',r.removed]);
  for(const h of r.heroes||[]) {
    h.gearSkills=gear.skills(c,h);
    const hc=schema99991.tableColumns('Tb_hero').indexOf('gearid_u');
    ops.push([2,'Tb_hero',[0,Number(h.id),hc,Number(gear.equipped(c,h)?.id)||0]]);
  }
  if(r.gear && Number(r.gear.heroUid) && !(r.heroes||[]).length) {
    const h=(c.heroes||[]).find(h=>Number(h.id)===Number(r.gear.heroUid));
    if(h)h.gearSkills=gear.skills(c,h);
  }
  if(r.group) {
    const tc=schema99991.tableColumns('Tb_user_stuff_temp_one');
    ops.push([2,'Tb_user_stuff_temp_one',[0,Number(c.userid),tc.indexOf('gear_create_group'),c.gearCreateGroup,
      tc.indexOf('gear_create_group_refresh_time'),c.lastGearCreateTime+86400]]);
  }
  // Only send material columns, preserving unrelated user state.
  const sc=schema99991.tableColumns('Tb_user_stuff'), sv=[0,Number(c.userid)];
  for(const [id,key] of Object.entries(gear.materialFields)) {
    const i=sc.indexOf(key);if(i>0)sv.push(i,gear.amount(c,Number(id)));
  }
  ops.push([2,'Tb_user_stuff',sv]);
  const hc=schema99991.tableColumns('Tb_user_stuff_ex').indexOf('gear_feature_hammer');
  if(hc>0)ops.push([2,'Tb_user_stuff_ex',[0,Number(c.userid),hc,gear.amount(c,78)]]);
  ops.push(schema99991.updateRow('Tb_user_res',schema99991.resRow(c)));
  world.saveCharsSoon();
  return {reply:[cmd,1],pushFirst:true,pushes:[[90005,ops,0]],note:'宝物操作成功'};
}

function heroFeatureOp(conn, cmd, fn, payload) {"""),
 ("    616: (p) => heroFeatureOp(conn, 616, 'activate', p),", """    ...Object.fromEntries([1220,1221,1222,1223,1225,1226,1227,1229,1230,1233,1234,1235,4325,6045].map(
      cmd=>[cmd,p=>gearReply(conn,cmd,p)])),
    616: (p) => heroFeatureOp(conn, 616, 'activate', p),""")
])
