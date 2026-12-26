
# -*- coding: utf-8 -*-
"""GuardAnim 3D 守军模型创建单点防护与现场诊断（2026-12-26）。

背景：14:53 热更后部分设备在 4330 地块守军查询回调链上出现
  GuardAnim._create_soldier (guard_anim.py:301) IndexError: list index out of range，
异常穿透 NetObserver.post 打断点地协议处理，可能导致点地卡/转圈。
策略：只包 GuardAnim._create_soldier 单点，正常返回原样透传零改动；
仅在抛异常时跳过该单个小兵模型并异步上报现场参数到 /var/log/stzb-client-slow.log，
不修改 __import__，不改动 ArmyGuardModule 数据与战斗逻辑。
"""

def _stzb_ga_send(msg):
    try:
        fn = globals().get('_cp_send')
        if callable(fn):
            fn('CP:EXC_GUARD', msg)
            return
    except Exception:
        pass
    try:
        print('[STZB] ' + str(msg)[:1200])
    except Exception:
        pass


def _stzb_ga_brief(v, limit=220):
    try:
        if isinstance(v, dict):
            items = list(v.items())[:10]
            s = '{%s}' % ', '.join('%r:%r' % (k, val) for k, val in items)
        elif isinstance(v, (list, tuple)):
            s = '%s[%s]' % (type(v).__name__, ', '.join(repr(x)[:40] for x in list(v)[:12]))
        else:
            s = repr(v)
        return s[:limit]
    except Exception:
        return '<brief-err>'


def _stzb_ga_patch_guard_anim(mod):
    cls = getattr(mod, 'GuardAnim', None)
    if cls is None or getattr(cls, '_stzb_ga_soldier_done', False):
        return False
    orig = getattr(cls, '_create_soldier', None)
    if not callable(orig):
        return False

    def _create_soldier(self, *args, **kwargs):
        try:
            return orig(self, *args, **kwargs)
        except Exception as exc:
            try:
                reported = getattr(self, '_stzb_ga_err_n', 0)
                if reported < 3:
                    try:
                        self._stzb_ga_err_n = reported + 1
                    except Exception:
                        pass
                    socket_cnt = -1
                    try:
                        sh = getattr(self, '_shell', None)
                        if sh is not None:
                            socket_cnt = sh.get_socket_count()
                    except Exception:
                        pass
                    info = {
                        'exc': repr(exc),
                        'args': [_stzb_ga_brief(a, 90) for a in args],
                        'kwargs': {str(k): _stzb_ga_brief(val, 90) for k, val in list(kwargs.items())[:6]},
                        'stype_dict': _stzb_ga_brief(getattr(self, '_stype_dict', None), 350),
                        'army_count': getattr(self, '_army_count', None),
                        'row_number': getattr(self, '_row_number', None),
                        'level': getattr(self, '_level', None),
                        'wid': getattr(self, '_wid', None),
                        'socket_count': socket_cnt,
                    }
                    _stzb_ga_send('guard_anim._create_soldier skip %r' % (info,))
            except Exception:
                pass
            return None

    cls._create_soldier = _create_soldier
    cls._stzb_ga_soldier_done = True
    _stzb_ga_send('guard_anim patch installed')
    return True


def _stzb_ga_scan():
    try:
        for key, mod in list(sys.modules.items()):
            if mod is None:
                continue
            fname = str(getattr(mod, '__file__', '') or '').replace('\\', '/')
            if key == 'map_option_3d_2.options.map_guard_ex.guard_anim' or fname.endswith('map_option_3d_2/options/map_guard_ex/guard_anim.py'):
                if _stzb_ga_patch_guard_anim(mod):
                    return True
    except Exception:
        pass
    return False


def _stzb_ga_retry(attempt=0):
    try:
        ok = _stzb_ga_scan()
    except Exception:
        ok = False
    if not ok and attempt < 90:
        try:
            import threading
            timer = threading.Timer(2.0, _stzb_ga_retry, (attempt + 1,))
            timer.daemon = True
            timer.start()
        except Exception:
            pass


try:
    import sys
    _stzb_ga_retry()
except Exception:
    pass
