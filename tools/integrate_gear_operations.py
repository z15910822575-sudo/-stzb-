#!/usr/bin/env python3
"""Update gear response and refresh timestamps on the current server tree."""
from pathlib import Path
import sys
root=Path(sys.argv[1] if len(sys.argv)>1 else '.')
def edit(name,old,new):
    p=root/name
    s=p.read_text()
    if new in s:return
    if s.count(old)!=1:raise SystemExit(f'{name}: unexpected anchor count {s.count(old)}')
    p.write_text(s.replace(old,new,1))
edit('lib/schema99991.js',
     "gear_create_group_refresh_time: Number(char.lastGearCreateTime) ? Number(char.lastGearCreateTime)+86400 : 0,",
     "gear_create_group_refresh_time: require('./gear').nextRefreshTime(char.lastGearCreateTime),")
edit('lib/tcp.js',
     "tc.indexOf('gear_create_group_refresh_time'),c.lastGearCreateTime+86400]]);",
     "tc.indexOf('gear_create_group_refresh_time'),gear.nextRefreshTime(c.lastGearCreateTime)]]);")
edit('lib/tcp.js',
     "  world.saveCharsSoon();\n  return {reply:[cmd,1],pushFirst:true,pushes:[[90005,ops,0]],note:'宝物操作成功'};",
     """  if(r.currency) {
    const i=schema99991.tableColumns('Tb_user').indexOf('hufu_cur');
    if(i>0)ops.push([2,'Tb_user',[0,Number(c.userid),i,Number(c.res?.hufu)||0]]);
  }
  world.saveCharsSoon();
  return {reply:[cmd,Number(r.genCount)||1],pushFirst:true,pushes:[[90005,ops,0]],note:'宝物操作成功'};""")
