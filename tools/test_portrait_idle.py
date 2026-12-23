#!/usr/bin/env python3
"""Test post-login portrait scheduling without a game client."""
import base64
import sys
import types
from pathlib import Path

for name in ('main', 'main.main_scene', 'game3d', 'core_framework', 'core_framework.update',
             'core_framework.update.mini_game_update_manager',
             'core_framework.update.patch_retail',
             'core_framework.update.patch_retail.mini_game_download_handler'):
    sys.modules[name] = types.ModuleType(name)

queue, reports = [], []
sys.modules['game3d'].delay_exec = lambda delay, fn: queue.append((delay, fn))

class Info:
    def __init__(self, main, version, size, name, url):
        self.relative_path, self.svn_version = name, version
        self.url = url.format('', version, name)

class Scene:
    active = False
    def _finalNotification(self):
        self.active = True
    def _exitMainScene(self):
        self.active = False
    def isInScene(self):
        return self.active

class Manager:
    m_inited_minifile_list_info_from_cdn = True
    m_current_is_downloading = False
    def __init__(self):
        self.downloaded = {}
        self.batches = []
        self.m_minifile_list_on_cdn_cache_dict = {}
    @classmethod
    def getInstance(cls):
        return manager
    @classmethod
    def isFeatureActive(cls):
        return True
    def preStartIdle(self, entries):
        assert all(isinstance(x, str) and not x.startswith('res/') for x in entries)
        pending = [x for x in entries if self.downloaded.get(x, 0) <
                   self.m_minifile_list_on_cdn_cache_dict['res/' + x].svn_version]
        return bool(pending), 0, pending
    def startIdle(self, entries, progress, complete):
        self.batches.append(entries)
        complete()
    def updateDownloadedInfo(self, entries):
        self.downloaded.update((x.relative_path, x.svn_version) for x in entries)

manager = Manager()
sys.modules['main.main_scene'].MainScene = Scene
sys.modules['core_framework.update.mini_game_update_manager'].MiniGameUpdateManager = Manager
sys.modules['core_framework.update.patch_retail.mini_game_download_handler'].MinifileInfo = Info
entries = [('res/card/%d.jpg' % i, 100 + i, 30) for i in range(9)]
scope = {'_PORTRAIT_ENTRIES': entries, '_STZB_PORTRAIT_REPAIR_BITS': base64.b64encode(bytes([255, 1])).decode(),
         '_STZB_LOG_HOST': 'example.test', '_stzb_report': lambda *args: reports.append(args)}
source = (Path(__file__).resolve().parents[1] / 'data/hotfix_portrait_idle.py').read_text()
exec(compile(source, 'hotfix_portrait_idle.py', 'exec'), scope)
queue.pop(0)[1]()
assert not manager.batches
scene = Scene()
scene._finalNotification()
assert not manager.batches
for _ in range(20):
    if not queue:
        break
    delay, fn = queue.pop(0)
    fn()
assert [len(b) for b in manager.batches] == [4, 4, 1]
assert all(v >= 100000100 for v in manager.downloaded.values())
assert manager.m_minifile_list_on_cdn_cache_dict['res/' + manager.batches[0][0]].url.startswith(
    'http://example.test/portrait-repair/res/')
scene._finalNotification()
scene._exitMainScene()
assert not manager.m_minifile_list_on_cdn_cache_dict
while queue:
    queue.pop(0)[1]()
assert len(manager.batches) == 3
print('Portrait idle scheduling checks passed')
