#!/usr/bin/env python3
import sys
import types
from pathlib import Path

for name in ('core_framework', 'core_framework.update', 'core_framework.update.mini_game_update_manager',
             'core_framework.update.patch_retail', 'core_framework.update.patch_retail.mini_game_download_handler',
             'core_framework.update.mini_game_engine_fetch_file_manager', 'game3d'):
    sys.modules[name] = types.ModuleType(name)

class Info:
    def __init__(self, main, version, size, name, fmt):
        self.relative_path, self.svn_version = name, version

class Manager:
    instance = None
    @classmethod
    def getInstance(cls):
        return cls.instance
    def __init__(self):
        self.ready = False
        self.m_minifile_list_on_cdn_cache_dict = {}
    def isInited(self):
        return self.ready
    def _processMinifileListContent(self, files, *args):
        return files

class Fetch:
    def addFetchFileList(self, fileList, **kwargs):
        return fileList
    def _engineFetchFileCall(self, filePath):
        return filePath

manager = Manager.instance = Manager()
sys.modules['core_framework.update.mini_game_update_manager'].MiniGameUpdateManager = Manager
sys.modules['core_framework.update.patch_retail.mini_game_download_handler'].MinifileInfo = Info
sys.modules['core_framework.update.mini_game_engine_fetch_file_manager'].MiniGameEngineFetchFileManger = Fetch
pending = []
sys.modules['game3d'].delay_exec = lambda delay, cb: pending.append(cb)
name = 'res/card/card_picture/pic_card_100814.png'
scope = {'_PORTRAIT_ENTRIES': [(name, 65000814, 100)], '_STZB_LOG_HOST': 'example.test',
         '_stzb_report': lambda *args: None}
source = (Path(__file__).resolve().parent.parent / 'data/hotfix_portrait.py').read_text()
exec(compile(source, 'hotfix_portrait.py', 'exec'), scope)
pending.pop(0)()
assert pending and not manager.m_minifile_list_on_cdn_cache_dict
manager.ready = True
pending.pop(0)()
assert manager.m_minifile_list_on_cdn_cache_dict[name].svn_version == 65000814
manager.m_minifile_list_on_cdn_cache_dict.clear()
fetch = Fetch()
assert fetch._engineFetchFileCall(name[4:]) == name[4:]
assert name in manager.m_minifile_list_on_cdn_cache_dict
manager.m_minifile_list_on_cdn_cache_dict.clear()
fetch.addFetchFileList(fileList=[name])
assert name in manager.m_minifile_list_on_cdn_cache_dict
print('Portrait fetch guard checks passed')
