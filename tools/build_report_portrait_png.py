#!/usr/bin/env python3
"""Build encrypted report PNGs from the native Android ASTC report textures."""
import argparse
import concurrent.futures
import io
import json
import re
import subprocess
import sys
import time
import urllib.request
import zipfile
from pathlib import Path

import cv2
import numpy as np
from build_portrait_updates import crypt, decode

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--manifest', type=Path, required=True)
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    cv2.setNumThreads(1)
    manifest = args.manifest.read_text()
    native = json.loads((ROOT / 'data/portrait_native_refresh/index.json').read_text())
    records = {}
    for archive, hero, version in re.findall(r'"(mf\.card@card_report@card_(\d+)\.astc@(\d+)\.mf)",\d+', manifest):
        if hero not in records or int(version) > records[hero][1]:
            records[hero] = (archive, int(version))
    if len(records) < 500:
        raise ValueError('Incomplete native report manifest')
    portraits = json.loads(subprocess.check_output([
        'node', '-e', "console.log(JSON.stringify(require('./lib/portrait-assets').getIndex()))"
    ], cwd=ROOT))
    cards = {re.search(r'\d+', name).group(): info for name, info in portraits.items()
             if re.fullmatch(r'card/card_images/card_\d+\.astc', name)}
    for hero in cards:
        records.setdefault(hero, None)

    def download(archive, member):
        for attempt in range(4):
            try:
                with urllib.request.urlopen('https://g10.gsf.netease.com/mini2/' + archive, timeout=30) as response:
                    data = response.read()
                with zipfile.ZipFile(io.BytesIO(data)) as z:
                    return z.read(member)
            except Exception:
                if attempt == 3:
                    raise
                time.sleep(attempt + 1)

    def build(item):
        hero, record = item
        archive, version = record if record else ('', 0)
        astc_name = f'card/card_report/card_{hero}.astc'
        local = native.get(astc_name)
        if local and local.get('file') and local.get('layer') == 'native':
            version = max(version, int(local['version']))
        elif not record:
            version = int(cards[hero]['version'])
        name = f'card/card_report/card_{hero}.png'
        dest = args.output / 'files' / name
        if dest.is_file() and crypt(dest.read_bytes()[:8]) == b'\x89PNG\r\n\x1a\n':
            return name, {'file': name, 'layer': 'report', 'size': dest.stat().st_size, 'version': 50000000 + version}
        if local and local.get('file') and local.get('layer') == 'native':
            raw = (ROOT / 'data/portrait_native_refresh/files' / astc_name).read_bytes()
        elif not record:
            info = cards[hero]
            card_name = f'card/card_images/card_{hero}.astc'
            if info.get('file'):
                layer = info.get('layer')
                folder = 'portrait_official_refresh' if layer == 'official' else 'portrait_native_refresh' if layer == 'native' else 'portrait_updates'
                raw = (ROOT / 'data' / folder / ('display' if layer == 'display' else 'files') / card_name).read_bytes()
            else:
                raw = download(info['archive'], card_name)
            version = int(info['version'])
        else:
            raw = download(archive, astc_name)
        image = decode(raw)
        if not record and not (local and local.get('file') and local.get('layer') == 'native'):
            image = cv2.resize(image, (470, 592), interpolation=cv2.INTER_CUBIC)[:, 57:413]
        if not (100 <= image.shape[0] <= 2048 and 100 <= image.shape[1] <= 2048):
            raise ValueError(f'Unexpected report size for {hero}: {image.shape}')
        ok, png = cv2.imencode('.png', image, [cv2.IMWRITE_PNG_COMPRESSION, 5])
        if not ok:
            raise ValueError('PNG encoding failed')
        data = crypt(png.tobytes())
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        return name, {'file': name, 'layer': 'report', 'size': len(data), 'version': 50000000 + version}

    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        index = dict(pool.map(build, records.items()))
    for variant in (1, 2):
        name = f'card/card_videos/video_110247_{variant}.mp4'
        match = re.search(r'"(mf\.card@card_videos@video_110247_' + str(variant) + r'\.mp4@(\d+)\.mf)",\d+', manifest)
        if not match:
            raise ValueError('Missing native video')
        data = download(match[1], name)
        dest = args.output / 'files' / name
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
        index[name] = {'file': name, 'layer': 'report', 'size': len(data), 'version': 50000000 + int(match[2])}
    (args.output / 'index.json').write_text(json.dumps(index, sort_keys=True, separators=(',', ':')))
    print('Prepared report resources', len(index))


if __name__ == '__main__':
    main()
