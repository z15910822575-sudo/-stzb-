# -*- coding: utf-8 -*-
# CDN cache keys use the res/ prefix. Native Wwise requests omit it.
def _stzb_sound_log(tag, detail):
    try:
        print('[STZB SOUND] %s %s' % (tag, detail))
        _stzb_report('SBNK.' + tag, detail)
    except Exception:
        pass

def _stzb_install_sound_bank():
    state = {'entry': None, 'cls': None, 'attempt': 0, 'requested': False}
    bank = 'iteration_01'
    key = 'res/wwise/iteration_01.bnk'

    def seed(mgr):
        cache = getattr(mgr, 'm_minifile_list_on_cdn_cache_dict', None)
        if isinstance(cache, dict):
            cache[key] = state['entry']
            return True
        return False

    def register():
        from core_framework.update.mini_game_update_manager import MiniGameUpdateManager
        from core_framework.update.patch_retail.mini_game_download_handler import MinifileInfo
        cls = MiniGameUpdateManager
        if getattr(cls, '_stzb_sound_bank_v2', False):
            return
        entry = MinifileInfo(0, 798834, 1855775, key,
                             'http://' + _STZB_LOG_HOST + '/sound-assets/{2}')
        state['entry'], state['cls'] = entry, cls
        original = cls._processMinifileListContent
        def process(self, *args, **kwargs):
            result = original(self, *args, **kwargs)
            seed(self)
            return result
        cls._processMinifileListContent = process
        cls._stzb_sound_bank_v2 = True
        _stzb_sound_log('hook', 'registered ' + key)

    def tick():
        state['attempt'] += 1
        try:
            if state['entry'] is None:
                register()
            mgr = state['cls'].getInstance()
            if seed(mgr) and mgr.isInited() and not state['requested']:
                from sound.sound_mgr import SoundMgr
                sound = SoundMgr.getInstance()
                helper = getattr(sound, 'm_sound_helper', None)
                if getattr(sound, 'm_isSoundOpen', False) and helper is not None:
                    from sound.wwise_util import WwiseUtil
                    if WwiseUtil.isMusicFileExist(helper._getBnkPath(bank)):
                        _stzb_sound_log('present', 'bank file exists: ' + bank)
                        return
                    state['requested'] = True
                    helper._downloadBnkRes(bank)
                    _stzb_sound_log('requested', 'native download requested: ' + key)
            if state['requested']:
                from sound.wwise_util import WwiseUtil
                from sound.sound_mgr import SoundMgr
                helper = getattr(SoundMgr.getInstance(), 'm_sound_helper', None)
                if helper is not None and WwiseUtil.isMusicFileExist(helper._getBnkPath(bank)):
                    _stzb_sound_log('present', 'bank file exists: ' + bank)
                    helper.loadBnk(bank)
                    return
        except Exception as exc:
            if state['attempt'] in (1, 10, 60):
                _stzb_sound_log('error', repr(exc))
        if state['attempt'] < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, tick)
            except Exception as exc:
                _stzb_sound_log('schedule_error', repr(exc))
        else:
            _stzb_sound_log('timeout', 'bank file not confirmed')

    try:
        register()
    except Exception as exc:
        _stzb_sound_log('install_wait', repr(exc))
    try:
        import game3d
        game3d.delay_exec(0.25, tick)
    except Exception as exc:
        _stzb_sound_log('schedule_error', repr(exc))

try:
    _stzb_install_sound_bank()
except Exception as _stzb_sound_exc:
    _stzb_sound_log('install_error', repr(_stzb_sound_exc))
