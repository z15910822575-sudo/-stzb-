#!/usr/bin/env python3
"""Build client-visible native army profiles for Taishi camps.
Usage: python3 tools/build_taishi_army_profiles.py output/npc-city-research
"""
import json, math, sys
from pathlib import Path
import client_marshal as m
ROOT=Path(__file__).resolve().parents[1]
SRC=Path(sys.argv[1])
def rows(n,k):
 r=m.Reader((SRC/('script_'+n+'.bin')).read_bytes())
 try:c=r.obj()
 except Exception:c=next(x for x in r.refs if isinstance(x,m.Code) and x.name=='<module>')
 a=None;e=0;out=[]
 for i in range(0,len(c.code),2):
  op,b=c.code[i:i+2];b+=e;e=b<<8 if op==204 else 0
  if op==164:a=[]
  elif op==219 and a is not None:a.append(c.consts[b])
  elif op==207 and a is not None:
   if len(a)==k:out.append(a)
   a=None
 return out
heroes={h[0]:h for h in rows('06725',9)}
armies={}
for a in rows('05584',7):
 hs=[heroes[v] for v in a[1:4] if v in heroes]
 if len(hs)!=3 or any(h[3]<=0 for h in hs):continue
 armies[a[0]]=[dict(heroId=h[1],level=h[2],hp=h[3],heroType=h[5],pos=pos,
  skills=[dict(id=int(s.split(',')[0]),level=int(s.split(',')[1])) for s in h[4].split(';') if s])
  for pos,h in zip(('base','middle','front'),hs)]
cfg=json.loads((ROOT/'data/taishi_s1.json').read_text())
targets={(g['hero_level'],g['hero_hp'],g['skill_level']) for g in cfg['advance']}
pools={};used={}
for lv,hp,skill in sorted(targets):
 def score(a):
  hs=armies[a]
  return sum(abs(h['level']-lv)/max(2,lv)+abs(math.log(h['hp']/hp))+
   .08*sum(abs(s['level']-skill) for s in h['skills']) for h in hs)/3
 ids=sorted(armies,key=lambda a:(score(a),a))[:64]
 pools[f'{lv}:{hp}:{skill}']=ids
 for a in ids:used[str(a)]=armies[a]
out={'source':'client tb_cfg_army / tb_cfg_hero_u','pools':pools,'armies':used}
(ROOT/'data/taishi_army_profiles.json').write_text(json.dumps(out,ensure_ascii=False,separators=(',',':'))+'\n')
print('成长档',len(pools),'原生部队',len(used))
