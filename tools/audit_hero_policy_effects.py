#!/usr/bin/env python3
"""List client hero-policy effects and the server integration status."""
import collections, json
from pathlib import Path
root = Path(__file__).resolve().parents[1]
cfg = json.loads((root/'data/policy_cfg.json').read_text())
heroes = json.loads((root/'data/hero_cfg.json').read_text())
policies = {h['raw'][39] for h in heroes.values() if len(h.get('raw', [])) > 39 and h['raw'][39]}
effects = collections.defaultdict(list)
for pid in sorted(policies):
    for key in cfg['policies'][str(pid)]['details'].split(','):
        d = cfg['details'].get(key)
        if d: effects[d['effect']].append(d)
done = {2014,1011,1022,5001,5009,5019,5034,5038}
partial = {1001,1004,1005,1006,1007,1008,1009,1010,1012,1013,1014,1015,1023,1024,2001,2002,2003,2004,2005,2007,2008,2010,2011,2012,2019,2020,2021,2023,2025,2026,2027,2028,2030,2031,2032,2034,2035,2036,3001,3002,2013,3003,3004,3005,3012,2029,5023,5026,3006,3007,3010,3011,3013,3014,3015,5008,5010,5025,5029,5030,5031}
lines = ['# 武将政策效果接入核对', '',
         f'客户端目录包含 {len(policies)} 个政策、{sum(map(len,effects.values()))} 条详情、{len(effects)} 种效果类型。',
         '“已接入”表示核心效果已有服务端入口并通过对应验证；“部分接入”表示已有部分入口或条件尚未完整覆盖；“待接入”表示依赖的系统尚未实现。',
         '完整武将对应关系见[官方武将内政政策目录](官方武将内政政策目录.md)。', '',
         '| 效果类型 | 详情数 | 状态 | 客户端说明示例 |', '| --- | ---: | --- | --- |']
for kind, ds in sorted(effects.items()):
    sample = ds[0]['description'].replace('|','／').replace('\n',' ')
    lines.append(f'| {kind} | {len(ds)} | {"已接入" if kind in done else ("部分接入" if kind in partial else "待接入")} | {sample} |')
(root/'docs/武将政策效果接入核对.md').write_text('\n'.join(lines)+'\n')
print(f'{len(effects)} effect types, {len(done & effects.keys())} integrated, {len(partial & effects.keys())} partially integrated')
