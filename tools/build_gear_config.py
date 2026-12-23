#!/usr/bin/env python3
"""Extract the client gear configuration tables from the unpacked script directory."""
import argparse, json
from pathlib import Path
import client_marshal as m
ap=argparse.ArgumentParser()
ap.add_argument('scripts',type=Path)
ap.add_argument('output',type=Path)
a=ap.parse_args()
key=bytes.fromhex('8e509fe8596791fb')
def load(n):
    b=(a.scripts/f'script_{n:05d}.bin').read_bytes()
    if b[:4]==b'STZB': b=bytes(x^key[i%8] for i,x in enumerate(b[16:]))
    r=m.Reader(b)
    try: return r.obj()
    except (ValueError,IndexError,TypeError,EOFError):
        return next(x for x in r.refs if isinstance(x,m.Code) and x.name=='<module>')
def rows(n):
    c=load(n); out=[]; row=None; ext=0
    for i in range(0,len(c.code),2):
        op,arg=c.code[i:i+2]; arg+=ext; ext=arg<<8 if op==204 else 0
        if op==164 and arg==1: row=[]
        elif op==219 and row is not None: row.append(c.consts[arg])
        elif op==207 and row is not None: out.append(row);row=None
    return out
tables={'gear':6290,'enchant':6300,'feature':6292,'unique':6236,'tear':6237,'exchange':6233,'create_group':6226,'resources':6870}
result={k:rows(n) for k,n in tables.items()}
assert len(result['gear'])>200 and len(result['enchant'])>1000
a.output.write_text(json.dumps(result,ensure_ascii=False,separators=(',',':'))+'\n')
