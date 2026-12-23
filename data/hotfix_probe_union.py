# -*- coding: utf-8 -*-
# One-shot client probe for the nation condition. Read-only except for
# wrapping two pure getters; every wrapper always calls the original.
import sys as _p_sys
import traceback as _p_tb

_TAG = 'unionprobe'
_seen = {}


def _rep(obj, limit=9000):
    try:
        s = repr(obj)
    except Exception as e:
        s = 'repr_err:%r' % (e,)
    if len(s) > limit:
        s = s[:limit] + '...'
    return s


def _up(tag, text):
    try:
        _stzb_dev_report_result('%s-%s' % (_TAG, tag), text)
    except Exception:
        try:
            _stzb_dev_report_result('%s-%s' % (_TAG, tag), 'UPLOAD_FAIL ' + _rep(text))
        except Exception:
            pass


def _find_class(name):
    hits = []
    for mn, mod in list(_p_sys.modules.items()):
        if mod is None:
            continue
        try:
            items = list(vars(mod).items())
        except Exception:
            continue
        for k, v in items:
            if k == name and isinstance(v, type):
                hits.append((mn, v))
    return hits


def _method_info(fn):
    f = getattr(fn, '__func__', fn)
    c = getattr(f, '__code__', None) or getattr(f, 'func_code', None)
    if c is None:
        return 'NO_CODE'
    return ('names=%s\nvarnames=%s\nfreevars=%s\nconsts=%s\ncode=%s' % (
        _rep(getattr(c, 'co_names', None)), _rep(getattr(c, 'co_varnames', None)),
        _rep(getattr(c, 'co_freevars', None)), _rep(getattr(c, 'co_consts', None)),
        getattr(c, 'co_code', b'').encode('hex') if hasattr(getattr(c, 'co_code', b''), 'encode') else _rep(getattr(c, 'co_code', None))))


def _dump_class(mn, cls):
    out = ['MODULE ' + mn + ' CLASS ' + cls.__name__]
    try:
        out.append('ATTRS ' + _rep({k: v for k, v in vars(cls).items()
                                   if isinstance(v, (int, float, bool, str, type(None)))}))
    except Exception:
        pass
    try:
        inst = cls.getInstance() if hasattr(cls, 'getInstance') else None
        out.append('INSTANCE ' + _rep(getattr(inst, '__dict__', None)))
    except Exception:
        out.append('INSTANCE_ERR ' + _p_tb.format_exc())
    for mk, mv in vars(cls).items():
        if mk.startswith('__'):
            continue
        if callable(mv):
            try:
                out.append('METHOD %s %s' % (mk, _method_info(mv)))
            except Exception:
                pass
    _up('class-' + cls.__name__, '\n'.join(out))


def _wrap(cls, method):
    old = getattr(cls, method, None)
    if old is None or getattr(old, '_stzb_probe', False):
        return
    def wrapper(self, *a, **kw):
        try:
            r = old(self, *a, **kw)
        except Exception:
            _up('call-' + method + '-err', _p_tb.format_exc())
            raise
        key = method
        if key not in _seen:
            _seen[key] = 1
            _up('call-' + method, 'args=%s\nret=%s\ninst=%s' % (
                _rep(a), _rep(r), _rep(getattr(self, '__dict__', None))))
        return r
    wrapper._stzb_probe = True
    setattr(cls, method, wrapper)


def _scan():
    uls = _find_class('UnionData')
    for mn, cls in uls:
        _dump_class(mn, cls)
        for m in ('getJunxianOwnedListForNation', 'unionLeaderCheckAble2CreateNation',
                  'checkLiGuoRedTips', 'setUnionInfo'):
            if hasattr(cls, m):
                _up('method-' + m, _method_info(getattr(cls, m)))
        for m in ('getJunxianOwnedListForNation', 'unionLeaderCheckAble2CreateNation'):
            _wrap(cls, m)

    names = set()
    for mn, mod in list(_p_sys.modules.items()):
        if mod is None:
            continue
        try:
            items = list(vars(mod).items())
        except Exception:
            continue
        for k, v in items:
            if isinstance(v, type) and ('City' in k or 'Map' in k) and k not in names:
                if k in ('NpcCityData', 'WorldCityData', 'CityData', 'MapCityData', 'NpcCityInfo'):
                    names.add(k)
                    _dump_class(mn, v)
                    for m in ('getCitys', 'getCityList', 'getNpcCitys', 'getCityInfo', 'getCity'):
                        if hasattr(v, m):
                            _up('citymethod-' + k + '-' + m, _method_info(getattr(v, m)))
                            _wrap(v, m)


try:
    _scan()
    _up('alive', 'probe installed')
except Exception:
    _up('fatal', _p_tb.format_exc())
