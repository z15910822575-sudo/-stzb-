#!/usr/bin/env python3
"""Build the hero-policy catalog from the extracted client tables."""
import argparse, json, collections, re
from pathlib import Path
root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, default=root/'docs/官方武将内政政策目录.md')
args = parser.parse_args()
p = json.loads((root/'data/policy_cfg.json').read_text())
h = json.loads((root/'data/hero_cfg.json').read_text())
groups = collections.defaultdict(list)
for hid, cfg in h.items():
    raw = cfg.get('raw', [])
    if len(raw) > 39 and raw[39] and str(raw[39]) in p['policies']:
        groups[str(raw[39])].append((int(hid), str(raw[1])))
def clean(s):
    return str(s).replace('|','／').replace('\n','；').replace('\r','').replace('$','')
def describe(policy):
    def replace(match):
        d = p['details'].get(match.group(1))
        if not d: return match.group(0)
        values = str(d['values']).split(',')
        if not values or not values[0]: return match.group(0)
        value = int(values[0]) / (int(d.get('showUnit') or 1))
        return f'{value:g}'
    return clean(re.sub(r'#[0-9]*effect_(\d+)#', replace, str(policy['description'])))
lines = ['# 官方客户端武将内政政策目录', '',
         '来源为项目中保存的客户端配置 tb_cfg_policy、tb_cfg_policy_detail、武将配置。覆盖范围以该客户端版本为准。', '',
         f'共 {sum(map(len,groups.values()))} 张带政策的武将配置，{len(groups)} 个不同政策。异画与同政策卡牌合并展示。说明文字沿用客户端，数值以详情等级表为准。', '',
         '| 政策 ID | 政策 | 武将配置 ID 与名称 | 客户端效果说明 | 详情 ID |',
         '| --- | --- | --- | --- | --- |']
for pid, cards in sorted(groups.items(), key=lambda x:int(x[0])):
    policy = p['policies'][pid]
    names = '、'.join(f'{i} {clean(n)}' for i,n in sorted(cards))
    lines.append(f"| {pid} | {clean(policy['name'])} | {names} | {describe(policy)} | {clean(policy['details'])} |")
args.output.write_text('\n'.join(lines)+'\n')
print(f'{len(groups)} policies, {sum(map(len,groups.values()))} cards -> {args.output}')
