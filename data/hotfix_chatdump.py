# -*- coding: utf-8 -*-
# Client-side chat module probe: scans loaded modules whose name contains
# "chat", dumps their constants/class attrs/method const strings, and uploads
# to the mock server through the existing dev-bridge result endpoint.
# Read-only: never mutates game objects.

import sys as _stzb_cd_sys
import time as _stzb_cd_time
import threading as _stzb_cd_threading


_stzb_cd_last = ['']
_stzb_cd_busy = [False]


def _stzb_cd_repr(obj, limit=1200):
    try:
        s = repr(obj)
    except Exception as e:
        s = 'repr_err:%r' % (e,)
    if len(s) > limit:
        s = s[:limit] + '...'
    return s


def _stzb_cd_module_info(name, mod):
    out = ['#### MODULE ' + name]
    try:
        out.append('DIR=' + _stzb_cd_repr(
            [x for x in dir(mod) if not x.startswith('__')], 1800))
    except Exception:
        pass
    try:
        items = list(vars(mod).items())
    except Exception:
        items = []
    for k, v in items:
        if k.startswith('__'):
            continue
        try:
            if isinstance(v, (int, float, bool)) or v is None:
                out.append('%s = %s' % (k, _stzb_cd_repr(v, 300)))
            elif isinstance(v, type):
                attrs = {}
                try:
                    for ak, av in vars(v).items():
                        if isinstance(av, (int, float, bool)) or av is None:
                            attrs[ak] = av
                except Exception:
                    pass
                if attrs:
                    out.append('CLASS %s attrs=%s' % (k, _stzb_cd_repr(attrs, 1500)))
                try:
                    for mk, mv in vars(v).items():
                        if mk.startswith('__'):
                            continue
                        fn = getattr(mv, '__func__', mv)
                        code = getattr(fn, '__code__', None) or getattr(fn, 'func_code', None)
                        if code is None:
                            continue
                        consts = [c for c in (code.co_consts or ())
                                  if isinstance(c, (str, int)) and c not in ('', 0)]
                        if consts:
                            out.append('  METHOD %s consts=%s' % (mk, _stzb_cd_repr(consts, 700)))
                except Exception:
                    pass
            elif callable(v):
                fn = getattr(v, '__func__', v)
                code = getattr(fn, '__code__', None) or getattr(fn, 'func_code', None)
                if code is not None:
                    consts = [c for c in (code.co_consts or ())
                              if isinstance(c, (str, int)) and c not in ('', 0)]
                    if consts:
                        out.append('FUNC %s consts=%s' % (k, _stzb_cd_repr(consts, 700)))
        except Exception:
            pass
    return out


def _stzb_cd_scan():
    if _stzb_cd_busy[0]:
        return
    _stzb_cd_busy[0] = True
    try:
        names = [n for n in list(_stzb_cd_sys.modules.keys()) if 'chat' in n.lower()]
        lines = []
        for n in sorted(names):
            m = _stzb_cd_sys.modules.get(n)
            if m is None:
                continue
            try:
                lines.extend(_stzb_cd_module_info(n, m))
            except Exception as e:
                lines.append('#### MODULE %s ERR %r' % (n, e))
        text = '\n'.join(lines)
        if len(text) < 80:
            return
        if text == _stzb_cd_last[0]:
            return
        _stzb_cd_last[0] = text
        stamp = int(_stzb_cd_time.time())
        step = 1600
        for i in range(0, len(text), step):
            try:
                _stzb_dev_report_result('chatdump-%d-%d' % (stamp, i // step),
                                        text[i:i + step])
            except Exception:
                pass
    finally:
        _stzb_cd_busy[0] = False


def _stzb_cd_loop(n=0):
    try:
        _stzb_cd_scan()
    except Exception:
        pass
    if n < 2:
        try:
            _stzb_cd_threading.Timer(20.0, _stzb_cd_loop, args=(n + 1,)).start()
        except Exception:
            pass


try:
    _stzb_cd_threading.Timer(20.0, _stzb_cd_loop, args=(0,)).start()
except Exception:
    pass
