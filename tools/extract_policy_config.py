#!/usr/bin/env python3
"""Extract policy definitions from the client's marshalled configuration."""
import argparse
import json
from pathlib import Path
import client_marshal as marshal

parser = argparse.ArgumentParser()
parser.add_argument("scripts", type=Path)
parser.add_argument("output", type=Path)
args = parser.parse_args()


def rows(number):
    reader = marshal.Reader((args.scripts / f"script_{number:05}.bin").read_bytes())
    try:
        module = reader.obj()
    except Exception:
        module = next(x for x in reader.refs if isinstance(x, marshal.Code) and x.name == "<module>")
    result, row, extended = [], None, 0
    for offset in range(0, len(module.code), 2):
        op, arg = module.code[offset:offset + 2]
        arg += extended
        extended = arg << 8 if op == 204 else 0
        if op == 164 and arg == 1:
            row = []
        elif op == 219 and row is not None:
            row.append(module.consts[arg])
        elif op == 207 and row is not None:
            result.append(row)
            row = None
    return result


policies = {str(r[0]): dict(id=r[0], name=r[1], cityTypes=r[2], details=r[4],
                           description=r[5], quality=r[6], category=r[6], qualityLevel=r[7], cost=r[8], upgradeCost=r[9])
            for r in rows(6779) if len(r) == 10}
details = {str(r[0]): dict(id=r[0], effect=r[1], calc=r[2], sign=r[3],
                          values=r[4], description=r[7], showUnit=r[5], decimal=r[6],
                          targetHeroes=r[8], rewardBegin=r[9], rewardEnd=r[10],
                          refresh=r[11], affairParam=r[12], compareType=r[13],
                          compareParam=r[14], condition=r[15], textId=r[16],
                          factors=r[17], include=r[18], resTypes=r[19])
           for r in rows(6961) if len(r) == 20}
system = {str(r[0]): dict(id=r[0], name=r[1], renown=r[2], counted=r[15], ignoreCost=r[16])
          for r in rows(7038) if len(r) == 17}
points = [dict(renown=r[1], add=r[2]) for r in rows(6674) if len(r) == 3]
args.output.write_text(json.dumps(dict(policies=policies, details=details, system=system, points=points),
                                  ensure_ascii=False, separators=(",", ":")) + "\n")
