#!/usr/bin/env python3
"""Exercise the portrait hook with the native client interfaces mocked."""
import sys
import types
from pathlib import Path

for name in (
    'core_framework', 'core_framework.update',
    'core_framework.update.mini_game_update_manager',
    'core_framework.update.patch_retail',
    'core_framework.update.patch_retail.mini_game_download_handler',
    'game3d',
):
    sys.modules[name] = types.ModuleType(name)

class Info:
    def __init__(self, main, version, size, name, url):
        self.relative_path = name
        self.svn_version = version
        self.url = url.format('', version, name)

class Manager:
    def _processMinifileListContent(self, files, *args):
        return files, args

sys.modules['core_framework.update.mini_game_update_manager'].MiniGameUpdateManager = Manager
sys.modules['core_framework.update.patch_retail.mini_game_download_handler'].MinifileInfo = Info
sys.modules['game3d'].delay_exec = lambda *args: None
reports = []
scope = {
    '_PORTRAIT_ENTRIES': [['res/card/card_big/big_card_100003.jpg', 285757, 132490]],
    '_STZB_LOG_HOST': 'example.test:11752',
    '_stzb_report': lambda *args: reports.append(args),
}
source = (Path(__file__).resolve().parent.parent / 'data/hotfix_portrait.py').read_text()
exec(compile(source, 'hotfix_portrait.py', 'exec'), scope)
other = Info(0, 1, 1, 'res/other', '')
old = Info(0, 1, 1, 'res/card/card_big/big_card_100003.jpg', '')
files, args = Manager()._processMinifileListContent([other, old], [], 'version')
assert files[0] is other and len(files) == 2 and args == ([], 'version')
assert files[1].url == 'http://example.test:11752/portrait-assets/res/card/card_big/big_card_100003.jpg'
assert files[1].svn_version == 285757
newer = Info(0, 9999999, 1, old.relative_path, '')
files, _ = Manager()._processMinifileListContent([other, newer], [])
assert files == [other, newer]
assert any('registered' in msg for _, msg in reports)
print('Portrait hotfix hook checks passed')
