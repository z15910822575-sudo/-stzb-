# -*- coding: utf-8 -*-
# 2026-12-21 抽卡音效探针 v1
# 目标：1) 记录 se_general_* 音效事件对应的 bank、bank 是否加载、是否在下载队列
#       2) 记录 playSoundNew / loadBnk 参数；记录 SoundMgr 开关状态
#       3) 热更加载 12s 后自测播一次 se_general_card_level_5_02（听得到=bank 正常）
_sndp_state = {'play': 0, 'load': 0, 'selftest': 0}

def _sndp_report(tag, text):
    try:
        _stzb_report(tag, str(text)[:900])
    except Exception:
        pass

def _sndp_list(x, n=16):
    try:
        if x is None:
            return None
        if isinstance(x, dict):
            return list(x.keys())[:n]
        if isinstance(x, (list, tuple, set)):
            return list(x)[:n]
        if hasattr(x, 'keys'):
            return list(x.keys())[:n]
        if hasattr(x, '__iter__'):
            return list(x)[:n]
        return repr(x)[:200]
    except Exception as e:
        return 'err:%r' % (e,)

def _sndp_hook_cls(cls, label):
    # playSoundNew -> 记录事件名 + bank 映射 + 加载状态
    try:
        if cls is not None and not getattr(cls, '_sndp_hooked_play', False):
            _orig_play = cls.playSoundNew
            def _play(self, *a, **kw):
                try:
                    ev_name = a[0] if a else kw.get('event_name')
                    nm = str(ev_name)
                    if _sndp_state['play'] < 40:
                        _sndp_state['play'] += 1
                        ev = None
                        try:
                            from sound.cfg_wwise import WwiseEventDict as _W
                            ev = _W.get(ev_name) if hasattr(_W, 'get') else None
                        except Exception as e2:
                            ev = 'ev-err:%r' % (e2,)
                        _sndp_report('SNDP.play', '[%s] name=%s ev=%r loaded=%r downloading=%r miss=%r all=%r' % (
                            label, nm, ev,
                            _sndp_list(getattr(self, 'm_loadAllBnks', None)),
                            _sndp_list(getattr(self, 'm_downloadingBnk', None), 8),
                            _sndp_list(getattr(self, 'm_missResDict', None), 24),
                            _sndp_list(getattr(self, 'm_loadSoundBnks', None), 16)))
                except Exception as e:
                    _sndp_report('SNDP.playerr', repr(e))
                return _orig_play(self, *a, **kw)
            cls.playSoundNew = _play
            cls._sndp_hooked_play = True
            _sndp_report('SNDP.hook', '[%s] playSoundNew ok' % label)
    except Exception as e:
        _sndp_report('SNDP.failplay', '[%s] %r' % (label, e))

    # loadBnk -> 记录 bnk 名
    try:
        if cls is not None and not getattr(cls, '_sndp_hooked_load', False):
            _orig_load = cls.loadBnk
            def _load(self, *a, **kw):
                try:
                    if _sndp_state['load'] < 40:
                        _sndp_state['load'] += 1
                        bn = a[0] if a else kw.get('bnkName')
                        _sndp_report('SNDP.load', '[%s] bnk=%s args=%r' % (label, bn, repr(a[1:3])[:150]))
                except Exception:
                    pass
                return _orig_load(self, *a, **kw)
            cls.loadBnk = _load
            cls._sndp_hooked_load = True
    except Exception as e:
        _sndp_report('SNDP.failload', '[%s] %r' % (label, e))

    # _checkBnkResAndDownload -> 缺资源记录
    try:
        if cls is not None and hasattr(cls, '_checkBnkResAndDownload') and not getattr(cls, '_sndp_hooked_chk', False):
            _orig_chk = cls._checkBnkResAndDownload
            def _chk(self, *a, **kw):
                try:
                    _sndp_report('SNDP.missbnk', '[%s] args=%r miss=%r' % (
                        label, repr(a[:2])[:200], _sndp_list(getattr(self, 'm_missResDict', None), 24)))
                except Exception:
                    pass
                return _orig_chk(self, *a, **kw)
            cls._checkBnkResAndDownload = _chk
            cls._sndp_hooked_chk = True
    except Exception as e:
        _sndp_report('SNDP.failchk', '[%s] %r' % (label, e))

def _sndp_install(attempt=0):
    # 两个实现版本都尝试挂（老引擎/新引擎）
    try:
        from sound import sound_mgr_wwise as _m1
        _sndp_hook_cls(getattr(_m1, 'SoundMgrWwise', None), 'wwise')
    except Exception as e:
        _sndp_report('SNDP.failimport1', repr(e))
    try:
        from sound import sound_mgr_wwise_new as _m2
        _sndp_hook_cls(getattr(_m2, 'SoundMgrWwise', None), 'wwise_new')
    except Exception as e:
        _sndp_report('SNDP.failimport2', repr(e))

    # 门面 SoundMgr：记录开关与转发结果
    try:
        from sound import sound_mgr as _sm3
        fac = getattr(_sm3, 'SoundMgr', None)
        if fac is not None and not getattr(fac, '_sndp_hooked_fac', False):
            _orig_fac = fac.playSoundNew
            def _fac_play(self, *a, **kw):
                try:
                    nm = str(a[0] if a else kw.get('event_name'))
                    if ('card' in nm) or ('general' in nm):
                        _sndp_report('SNDP.facade', 'name=%s isSoundOpen=%r isHeroVoiceOpen=%r helper=%r' % (
                            nm, getattr(self, 'm_isSoundOpen', '?'), getattr(self, 'm_isHeroVoiceOpen', '?'),
                            type(getattr(self, 'm_sound_helper', None)).__name__))
                except Exception:
                    pass
                return _orig_fac(self, *a, **kw)
            fac.playSoundNew = _fac_play
            fac._sndp_hooked_fac = True
            _sndp_report('SNDP.hookfac', 'SoundMgr facade ok')
    except Exception as e:
        _sndp_report('SNDP.failfac', repr(e))

    # 大卡展示入口
    try:
        from ui import rare_card_get_anim as _rg
        rc = getattr(_rg, 'RareCardGetAnim', None)
        if rc is not None and not getattr(rc, '_sndp_hooked_anim', False):
            _orig_first = rc._playFirstAnim
            def _first(self, *a, **kw):
                try:
                    _sndp_report('SNDP.firstanim', 'isNew=%r realNew=%r heroes=%r' % (
                        getattr(self, 'm_isNewEffect', '?'), getattr(self, 'm_isRealNewEffect', '?'),
                        _sndp_list(getattr(self, 'm_heroList', None), 5)))
                except Exception:
                    pass
                return _orig_first(self, *a, **kw)
            rc._playFirstAnim = _first
            rc._sndp_hooked_anim = True
            _sndp_report('SNDP.hookanim', 'RareCardGetAnim ok')
    except Exception as e:
        _sndp_report('SNDP.failanim', repr(e))

    # 12s 后自测播一次五星开卡音效
    try:
        def _selftest(tries=None):
            try:
                if tries is None:
                    tries = [0]
                if _sndp_state.get('selftest'):
                    return
                from sound import sound_mgr as _sm4
                fac = getattr(_sm4, 'SoundMgr', None)
                mgr = None
                try:
                    mgr = fac.getInstance()
                except Exception:
                    pass
                if mgr is None or not getattr(mgr, 'm_isSoundOpen', True):
                    if tries[0] < 11:
                        tries[0] += 1
                        import threading as _th
                        _th.Timer(5.0, _selftest, args=(tries,)).start()
                    return
                _sndp_state['selftest'] = 1
                helper = getattr(mgr, 'm_sound_helper', None)
                name = 'se_general_card_level_5_02'
                try:
                    from sound.wwise_define import SoundDefWwise as _SD
                    name = getattr(_SD, 'se_general_card_level_5_02', name)
                except Exception:
                    pass
                _sndp_report('SNDP.selftest', 'soundOpen=%r heroVoiceOpen=%r call playSoundNew(%s) helper=%r all=%r mindo=%r miss=%r' % (
                    getattr(mgr, 'm_isSoundOpen', '?'), getattr(mgr, 'm_isHeroVoiceOpen', '?'), name,
                    type(helper).__name__,
                    _sndp_list(getattr(helper, 'm_loadAllBnks', None)),
                    _sndp_list(getattr(helper, 'm_downloadingBnk', None), 8),
                    _sndp_list(getattr(helper, 'm_missResDict', None), 24)))
                try:
                    r = mgr.playSoundNew(name)
                    _sndp_report('SNDP.selftest2', 'ret=%r' % (r,))
                except Exception as e:
                    _sndp_report('SNDP.selftesterr', repr(e))
            except Exception as e:
                _sndp_report('SNDP.selftestfail', repr(e))
        import threading
        threading.Timer(10.0, _selftest).start()
    except Exception:
        pass

try:
    import threading
    threading.Timer(6.0, _sndp_install).start()
except Exception:
    pass
