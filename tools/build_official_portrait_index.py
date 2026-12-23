#!/usr/bin/env python3
"""Index native five-star card resources from the game's minifile manifest.

Existing custom art takes precedence except for the explicitly repaired cards.
Use --manifest with a saved minifile_list2 to reproduce the index.
"""
import argparse
import concurrent.futures
import hashlib
import json
from pathlib import Path
import re
import subprocess
import tempfile
import time
import zipfile

ROOT = Path(__file__).resolve().parents[1]
TARGETS = {100005, 100337, 100619, 100687, 100033}
# Measured ZIP overhead excluding the two copies of the member name.
OVERHEAD = {'card_big': 444, 'card_images': 450, 'card_summon': 450,
            'card_picture': 452, 'card_report': 450, 'card_long_icon': 456, 'card_icon': 446}
PATTERN = (r'"(mf\.card@(card_big|card_images|card_summon|card_picture|card_report|'
           r'card_long_icon|card_icon)@([^@]+)@(\d+)\.mf)",(\d+)')


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--output', type=Path, default=ROOT / 'data/portrait_official_refresh')
    parser.add_argument('--cache', type=Path, default=Path(tempfile.gettempdir()) / 'stzb-native-portraits')
    args = parser.parse_args()
    cfg = json.loads((ROOT / 'data/hero_cfg.json').read_text())
    ids = {int(k) for k, v in cfg.items() if 100000 <= int(k) < 110000 and v.get('f4') == 4}
    rows = {}
    for archive, group, filename, version, total in re.findall(PATTERN, args.manifest.read_text()):
        match = re.fullmatch(r'(?:big_card_|pic_card_|card_|card_icon_)(\d{6})(?:\d{2})?\.(?:jpg|astc)', filename)
        if not match or int(match[1]) not in ids:
            continue
        name = f'card/{group}/{filename}'
        size = int(total) - OVERHEAD[group] - 2 * len(name)
        if size <= 0:
            raise ValueError(name)
        entry = {'archive': archive, 'version': 24000000 + int(version), 'size': size}
        if name not in rows or entry['version'] > rows[name]['version']:
            rows[name] = entry

    args.cache.mkdir(parents=True, exist_ok=True)

    def download(pair):
        name, entry = pair
        archive = entry['archive']
        file = args.cache / archive
        if not file.exists() or not zipfile.is_zipfile(file):
            for attempt in range(4):
                partial = file.with_suffix('.part')
                result = subprocess.run(['curl', '-fsSL', '--connect-timeout', '8', '--max-time', '25',
                                         'https://g10.gsf.netease.com/mini2/' + archive, '-o', str(partial)],
                                        capture_output=True)
                if result.returncode == 0 and zipfile.is_zipfile(partial):
                    partial.replace(file)
                    break
                time.sleep(attempt + 1)
            else:
                raise RuntimeError('Download failed: ' + archive)
        with zipfile.ZipFile(file) as source:
            data = source.read(name)
        if len(data) != entry['size']:
            raise ValueError('Unexpected size: ' + name)
        dest = args.output / 'files' / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        return name, {'file': name, 'layer': 'official', 'version': entry['version'] + 2000000,
                      'size': len(data), 'sha256': hashlib.sha256(data).hexdigest(), 'replace': True}

    selected = [(n, e) for n, e in rows.items()
                if int(re.search(r'(\d{6})(?:\d{2})?\.(?:jpg|astc)$', n)[1]) in TARGETS]
    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        rows.update(pool.map(download, selected))
    # Some client screens request the second icon slot. Native manifests may only contain slot 01.
    for hero in TARGETS:
        first = f'card/card_icon/card_icon_{hero}01.astc'
        second = f'card/card_icon/card_icon_{hero}02.astc'
        if first in rows and second not in rows:
            data = (args.output / 'files' / first).read_bytes()
            (args.output / 'files' / second).write_bytes(data)
            rows[second] = {**rows[first], 'file': second, 'source': first}
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / 'index.json').write_text(json.dumps(rows, sort_keys=True, separators=(',', ':')))
    print('Indexed', len(rows), 'native resources')


if __name__ == '__main__':
    main()
