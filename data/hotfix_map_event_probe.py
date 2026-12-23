# -*- coding: utf-8 -*-
# 大地图「事件 / 天气」面板取数探针（只读）：
#   1) 把客户端 config_data 里 EVENT_TYPE_*/EVENT_SUBTYPE_* 的数值捞出来
#   2) 看 AllTableData.junxian_weather / user_map_event 到底收没收到我们的行
#   3) 包一层 MiniMapEventData._respondEventData，记录 3807 回包原文与解析后的条数
#   4) 包一层 MapWeatherMgr.getTodayWeatherIdByJunxianId / getWindInfo，记录面板用的 junxian id
# 结果通过热更基座 _stzb_dev_report_result 回传到 /api/dev/result/<固定id>

import sys as _mep_sys
import threading as _mep_th

_MEP_DONE = [False]


def _mep_rep(tag, text):
    try:
        _stzb_dev_report_result(tag, str(text)[:3400])
    except Exception:
        pass


def _mep_modules():
    for name, mod in list(_mep_sys.modules.items()):
        if mod is None:
            continue
        yield name, mod


def _mep_dump_cfg():
    lines = []
    seen = set()
    for name, mod in _mep_modules():
        try:
            attrs = vars(mod)
        except Exception:
            continue
        keys = [k for k in list(attrs.keys()) if k.startswith('EVENT_TYPE_') or k.startswith('EVENT_SUBTYPE_')]
        if not keys:
            continue
        for k in sorted(keys):
            try:
                v = attrs[k]
            except Exception:
                continue
            if isinstance(v, (int, float, bool)) and None is not v:
                key = (name, k)
                if key in seen:
                    continue
                seen.add(key)
                lines.append('%s.%s=%s' % (name, k, v))
    return '\n'.join(lines) or '<no EVENT_* constants found>'


def _mep_find_table_holder():
    for name, mod in _mep_modules():
        try:
            attrs = vars(mod)
        except Exception:
            continue
        for k in ('AllTableData', 'all_table_data'):
            obj = attrs.get(k)
            if obj is not None and hasattr(obj, 'junxian_weather'):
                return '%s.%s' % (name, k), obj
    for name, mod in _mep_modules():
        try:
            if hasattr(mod, 'junxian_weather'):
                return name, mod
        except Exception:
            continue
    return None, None


def _mep_dump_tables():
    holder, obj = _mep_find_table_holder()
    out = ['HOLDER=%r' % (holder,)]
    if obj is None:
        return '\n'.join(out)
    for tb in ('junxian_weather', 'user_map_event', 'junxian_special_weather'):
        try:
            rows = getattr(obj, tb)
        except Exception as e:
            out.append('%s ERR %r' % (tb, e))
            continue
        try:
            n = len(rows)
        except Exception:
            n = -1
        sample = ''
        try:
            if hasattr(rows, 'items'):
                items = list(rows.items())[:3]
                sample = repr(items)[:600]
            else:
                sample = repr(rows)[:600]
        except Exception:
            pass
        out.append('%s n=%s sample=%s' % (tb, n, sample))
    return '\n'.join(out)


def _mep_hook_event():
    for name, mod in _mep_modules():
        cls = getattr(mod, 'MiniMapEventData', None)
        if cls is None:
            continue
        orig = getattr(cls, '_respondEventData', None)
        if orig is None or getattr(orig, '_mep_hooked', False):
            continue
        try:
            def patched(self, packet=None, *a, **k):
                try:
                    _mep_rep('mep-packet', 'PKT=%r' % (packet,))
                except Exception:
                    pass
                r = orig(self, packet, *a, **k)
                try:
                    d = getattr(self, 'm_miniMapEventData', None) or {}
                    _mep_rep('mep-after', 'N=%d KEYS=%r' % (len(d), list(d.keys())[:8]))
                except Exception:
                    pass
                return r
            patched._mep_hooked = True
            cls._respondEventData = patched
            return name
        except Exception as e:
            return 'hook err %r' % (e,)
    return 'no MiniMapEventData'


def _mep_hook_weather():
    info = []
    for name, mod in _mep_modules():
        cls = getattr(mod, 'MapWeatherMgr', None)
        if cls is None:
            continue
        for fn_name, tag in (('getTodayWeatherIdByJunxianId', 'mep-w-id'),
                             ('getTodayWindByJunxianId', 'mep-w-wind'),
                             ('getWindInfo', 'mep-w-info')):
            orig = getattr(cls, fn_name, None)
            if orig is None or getattr(orig, '_mep_hooked', False):
                continue
            try:
                def make(orig, tag):
                    def patched(self, *a, **k):
                        try:
                            _mep_rep(tag, 'ARGS=%r KW=%r' % (a[:3], k))
                        except Exception:
                            pass
                        r = orig(self, *a, **k)
                        try:
                            _mep_rep(tag + '-ret', 'RET=%r' % (r,))
                        except Exception:
                            pass
                        return r
                    patched._mep_hooked = True
                    return patched
                setattr(cls, fn_name, make(orig, tag))
                info.append('%s.%s hooked' % (name, fn_name))
            except Exception as e:
                info.append('%s.%s err %r' % (name, fn_name, e))
        break
    return '; '.join(info) or 'no MapWeatherMgr'


def _mep_run():
    if _MEP_DONE[0]:
        return
    _MEP_DONE[0] = True
    try:
        _mep_rep('mep-cfg', _mep_dump_cfg())
    except Exception as e:
        _mep_rep('mep-cfg', 'ERR %r' % (e,))
    try:
        _mep_rep('mep-tables', _mep_dump_tables())
    except Exception as e:
        _mep_rep('mep-tables', 'ERR %r' % (e,))
    try:
        _mep_rep('mep-hooks', 'event=%r weather=%r' % (_mep_hook_event(), _mep_hook_weather()))
    except Exception as e:
        _mep_rep('mep-hooks', 'ERR %r' % (e,))


for _delay in (10.0, 45.0, 90.0):
    try:
        _mep_th.Timer(_delay, _mep_run).start()
    except Exception:
        pass
