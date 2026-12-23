# -*- coding: utf-8 -*-
# 2026-12-21 v5939: 折叠战报组点不开 —— 客户端运行期探针（只读观测 + 回调异常捕获）
# 观测点：
#   RPPOST10 : NetObserver.post 收到 cmd=10 回包
#   RPD.*    : ReportProfileData 的 _onReceiveReportProfile / processReportProfile / isInCache 等
#   RPH.*    : report_profile_helper 模块里的方法
#   RPX.*    : report 相关模块里名字带 click/open/series/group 的方法
# 所有输出走 _stzb_report → 服务端 /api/client_log（/var/log/stzb-client.log）

_RPX_SEEN_MODS = set()
_RPX_PATCHED = set()
_RPX_TICK_N = [0]


def _rpx_send(tag, msg):
    try:
        _stzb_report(tag, msg)
    except Exception:
        pass


def _rpx_wrap_fn(fn, tag):
    try:
        if getattr(fn, '_rpx_w', False):
            return fn

        def _w(*a, **kw):
            try:
                _rpx_send(tag + '.in', repr(a[:3])[:260])
            except Exception:
                pass
            try:
                _r = fn(*a, **kw)
            except Exception:
                try:
                    import traceback as _t
                    _rpx_send(tag + '.EXC', _t.format_exc()[-1500:])
                except Exception:
                    pass
                raise
            try:
                _rpx_send(tag + '.out', repr(_r)[:260])
            except Exception:
                pass
            return _r

        try:
            _w.__name__ = getattr(fn, '__name__', 'rpx')
        except Exception:
            pass
        _w._rpx_w = True
        return _w
    except Exception:
        return fn


def _rpx_patch_cls(cls, prefix, names=None):
    try:
        key = (id(cls), prefix)
        if key in _RPX_PATCHED:
            return
        _RPX_PATCHED.add(key)
        if names is None:
            names = [x for x in dir(cls) if not x.startswith('__')]
        hit = []
        for nm in names:
            try:
                raw = vars(cls).get(nm)
                if raw is None:
                    continue
                if isinstance(raw, staticmethod):
                    setattr(cls, nm, staticmethod(_rpx_wrap_fn(raw.__func__, prefix + '.' + nm)))
                    hit.append(nm)
                elif isinstance(raw, classmethod):
                    setattr(cls, nm, classmethod(_rpx_wrap_fn(raw.__func__, prefix + '.' + nm)))
                    hit.append(nm)
                elif callable(raw):
                    setattr(cls, nm, _rpx_wrap_fn(raw, prefix + '.' + nm))
                    hit.append(nm)
            except Exception:
                pass
        if hit:
            _rpx_send('RPXPATCH', prefix + ' <- ' + ','.join(hit)[:600])
    except Exception:
        pass


def _rpx_patch_observer():
    try:
        from core_framework.network.net_observer import NetObserver
        if getattr(NetObserver, '_rpx_obs', False):
            return
        _o = NetObserver.post

        def _p(self, cid, msg, *a, **kw):
            if cid == 10:
                try:
                    _rpx_send('RPPOST10', 'msg0=%r len1=%s' % (
                        (msg[0] if isinstance(msg, (list, tuple)) and len(msg) > 0 else None),
                        (len(msg[1]) if isinstance(msg, (list, tuple)) and len(msg) > 1 and hasattr(msg[1], '__len__') else -1)))
                except Exception:
                    pass
                try:
                    return _o(self, cid, msg, *a, **kw)
                except Exception:
                    try:
                        import traceback as _t
                        _rpx_send('RPPOST10.EXC', _t.format_exc()[-1500:])
                    except Exception:
                        pass
                    raise
            return _o(self, cid, msg, *a, **kw)

        NetObserver.post = _p
        NetObserver._rpx_obs = True
        _rpx_send('RPXPATCH', 'NetObserver.post hooked')
    except Exception:
        pass


_RPX_RPD_NAMES = ('_onReceiveReportProfile', 'processReportProfile', 'isInCache',
                  'getReportProfileData', 'requestReportDetailData', 'requestShortReportDetailData',
                  'getReportTypeName', '_initBattleIdData', 'hasUnreadReport', 'isAttackReport',
                  'setAllReportReaded', 'getServerId', '_getAllReadServerParam')


def _rpx_scan_once():
    try:
        import sys as _sys
        mods = [k for k in list(_sys.modules.keys()) if 'report' in str(k).lower()]
        new_mods = [k for k in mods if k not in _RPX_SEEN_MODS]
        if new_mods:
            for k in new_mods:
                _RPX_SEEN_MODS.add(k)
            _rpx_send('RPMODS', ','.join(new_mods)[:1200])
        # ReportProfileData
        m = _sys.modules.get('report.report_profile_data')
        if m is not None:
            C = getattr(m, 'ReportProfileData', None)
            if C is not None and C not in _RPX_PATCHED:
                _rpx_patch_cls(C, 'RPD', _RPX_RPD_NAMES)
        # 其余 report 模块：只挂名字带关键字的函数/方法
        kw = ('series', 'Series', 'click', 'Click', 'open', 'Open', 'receive', 'Receive',
              'report_detail', 'ReportDetail', 'group', 'Group', 'icon', 'Icon')
        for k in list(_RPX_SEEN_MODS):
            mod = _sys.modules.get(k)
            if mod is None:
                continue
            try:
                for nm in list(vars(mod).keys()):
                    try:
                        v = getattr(mod, nm)
                    except Exception:
                        continue
                    if isinstance(v, type):
                        if 'report' not in nm.lower() and 'Report' not in nm:
                            continue
                        sub = [x for x in dir(v) if not x.startswith('__') and any(t in x for t in kw)]
                        if sub:
                            _rpx_patch_cls(v, 'RPX:' + str(k).split('.')[-1] + '.' + nm, sub)
                    elif callable(v) and any(t in nm for t in kw) and not nm.startswith('_'):
                        try:
                            setattr(mod, nm, _rpx_wrap_fn(v, 'RPXF:' + str(k).split('.')[-1] + '.' + nm))
                        except Exception:
                            pass
            except Exception:
                pass
    except Exception:
        pass


def _rpx_tick():
    try:
        _RPX_TICK_N[0] += 1
        _rpx_patch_observer()
        _rpx_scan_once()
    except Exception:
        pass
    try:
        if _RPX_TICK_N[0] < 180:
            import threading as _th
            _th.Timer(2.0, _rpx_tick).start()
    except Exception:
        pass


try:
    _rpx_send('BOOT', 'v5939 report probe loaded')
except Exception:
    pass
try:
    import threading as _rpx_th
    _rpx_th.Timer(5.0, _rpx_tick).start()
except Exception:
    pass