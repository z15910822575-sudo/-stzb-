"""Extract compact troop-type rules from the unpacked client scripts."""
import argparse
import json
from pathlib import Path
import client_marshal as marshal

parser = argparse.ArgumentParser()
parser.add_argument("scripts", type=Path)
args = parser.parse_args()

def rows(n):
    reader = marshal.Reader((args.scripts / f"script_{n:05d}.bin").read_bytes())
    try:
        code = reader.obj()
    except Exception:
        code = next(x for x in reader.refs if isinstance(x, marshal.Code) and x.name == "<module>")
    result, row, extended = [], None, 0
    for i in range(0, len(code.code), 2):
        op, arg = code.code[i:i + 2]
        arg += extended
        extended = arg << 8 if op == 204 else 0
        if op == 164 and arg == 1:
            row = []
        elif op == 219 and row is not None:
            row.append(code.consts[arg])
        elif op == 207 and row is not None:
            result.append(row)
            row = None
    return result

types = rows(6276)
unlocks = rows(6274)
assert len(types) == 49 and len(unlocks) == 184
result = {
    "unlockLevel": 30,
    "types": {str(r[0]): {"name": r[1], "cost": r[22]} for r in types},
    "unlocks": {str(r[0]): {"stars": r[1], "forces": r[2], "heroes": r[3], "count": r[4]} for r in unlocks},
}
target = Path(__file__).resolve().parent.parent / "data" / "hero_type_cfg.json"
target.write_text(json.dumps(result, ensure_ascii=False, separators=(",", ":")) + "\n")
print(target)
