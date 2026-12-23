"""Exercise CDN key normalization and native download ordering."""
import pathlib
import types
import sys

root = pathlib.Path(__file__).resolve().parents[1]
queue, reports, requests = [], [], []
def module(name, **attrs):
    mod = types.ModuleType(name)
    mod.__dict__.update(attrs)
    sys.modules[name] = mod

class Entry:
    def __init__(self, main, version, size, path, url):
        self.relative_path, self.file_url_format = path, url
class Manager:
    initialized = False
    def __init__(self):
        self.m_minifile_list_on_cdn_cache_dict = {}
    @classmethod
    def getInstance(cls):
        return instance
    def isInited(self):
        return self.initialized
    def _processMinifileListContent(self, files):
        self.m_minifile_list_on_cdn_cache_dict = dict(files)
instance = Manager()
class Helper:
    def _getBnkPath(self, bank):
        return 'wwise/' + bank + '.bnk'
    def _downloadBnkRes(self, bank):
        key = 'res/' + self._getBnkPath(bank)
        assert key in instance.m_minifile_list_on_cdn_cache_dict
        requests.append(bank)
    def loadBnk(self, bank):
        requests.append('load:' + bank)
class Sound:
    m_isSoundOpen = True
    m_sound_helper = Helper()
    @classmethod
    def getInstance(cls):
        return cls
class Util:
    exists = False
    @classmethod
    def isMusicFileExist(cls, path):
        return cls.exists

module('core_framework.update.mini_game_update_manager', MiniGameUpdateManager=Manager)
module('core_framework.update.patch_retail.mini_game_download_handler', MinifileInfo=Entry)
module('sound.sound_mgr', SoundMgr=Sound)
module('sound.wwise_util', WwiseUtil=Util)
module('game3d', delay_exec=lambda delay, fn: queue.append((delay, fn)))
scope = {'_STZB_LOG_HOST': 'localhost', '_stzb_report': lambda *args: reports.append(args)}
exec(compile((root/'data/hotfix_sound_bank_warmup.py').read_text(), 'sound-hook', 'exec'), scope)
instance._processMinifileListContent([])
assert 'res/wwise/iteration_01.bnk' in instance.m_minifile_list_on_cdn_cache_dict
queue.pop(0)[1]()
assert not requests
instance.initialized = True
delay, tick = queue.pop(0)
assert delay == 2.0
tick()
assert requests == ['iteration_01']
queue.pop(0)[1]()
assert requests == ['iteration_01']
Util.exists = True
queue.pop(0)[1]()
assert requests == ['iteration_01', 'load:iteration_01']
assert not queue and any(x[0] == 'SBNK.present' for x in reports)
print('Sound bank hook test passed')
