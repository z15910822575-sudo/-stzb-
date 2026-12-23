#!/usr/bin/env python3
"""Build city defenders from unpacked official client script directory.
Usage: python3 tools/build_city_defenders.py /path/to/unpacked_scripts
"""
import sys,json,hashlib
from pathlib import Path
import client_marshal as m
src=Path(sys.argv[1]); root=Path(__file__).resolve().parents[1]
def extract(number,argc):
 r=m.Reader((src/('script_'+number+'.bin')).read_bytes())
 try:c=r.obj()
 except Exception:c=next(x for x in r.refs if isinstance(x,m.Code) and x.name=='<module>')
 args=None;ext=0;out={}
 for i in range(0,len(c.code),2):
  op,a=c.code[i:i+2];a+=ext;ext=(a<<8) if op==204 else 0
  if op==164:args=[]
  elif op==219 and args is not None:args.append(c.consts[a])
  elif op==207 and args is not None:
   if len(args)==argc:out[str(args[0])]=args
   args=None
 return out
counts=extract('05560',3); armies=extract('05584',7); heroes=extract('06725',9)
params={str(c['param']) for c in json.loads((root/'data/map/template/city.json').read_text()).values()} | {'72002'}
pools={p:[] for p in params|{str(p) for p in range(81,91)}}
for a in armies.values():
 p=str(a[0]//100)
 if p not in pools:continue
 hs=[]
 for pos,key in zip(['base','middle','front'],a[1:4]):
  if not key:continue
  h=heroes[str(key)]
  hs.append(dict(heroId=h[1],level=h[2],hp=h[3],heroType=h[5],pos=pos,skills=[dict(id=int(x.split(',')[0]),level=int(x.split(',')[1])) for x in h[4].split(';') if x]))
 pools[p].append(dict(armyId=a[0],heroes=hs))
data={}
for p in sorted(params,key=int):
 assert p in counts and pools[p],p
 data[p]=dict(count=counts[p][1],recoverSeconds=counts[p][2],lineups=sorted(pools[p],key=lambda x:x['armyId']))
result={'source':{n:hashlib.sha256((src/('script_'+n+'.bin')).read_bytes()).hexdigest() for n in ['05560','05584','06725']},'tables':['tb_cfg_army_count','tb_cfg_army','tb_cfg_hero_u'],'params':data,'guards':{str(lv):pools[str(80+lv)][0] for lv in range(1,11)}}
(root/'data/city_defenders.json').write_text(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n')
print('Generated',len(data),'NPC parameter profiles')
