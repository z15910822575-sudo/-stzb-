# -*- coding: utf-8 -*-
# 精彩活动「势力崛起」入口 -> 点击改为打开充值中心（商城）网页
# 做法：只包装 ActivityMainUI._openActivity；命中「势力崛起」时用
#   PlatformBeforeLoad.openWebView 打开商城地址并直接返回，其余活动原样走旧逻辑。
# 不改任何 UI/服务端逻辑，任何异常都回退老逻辑；删掉本文件即回滚。
import threading

_AL_URL = 'https://pay.xiaoxiangjia.icu/mall'
_AL_TITLE = '势力崛起'
_AL_IDS = set()          # 运行时从活动列表里按标题收集到的 activity_id
_AL_TRIES = 0


def _al_log(tag, text):
    try:
        _stzb_report(tag, str(text)[:1200])
    except Exception:
        try:
            print('[STZB] ' + tag + ' ' + str(text)[:200])
        except Exception:
            pass


def _al_get(item, keys):
    for k in keys:
        try:
            v = item.get(k)
            if v not in (None, ''):
                return v
        except Exception:
            pass
        try:
            v = getattr(item, k)
            if v not in (None, ''):
                return v
        except Exception:
            pass
    return None


def _al_id_of(item):
    v = _al_get(item, ('activity_id', 'activityId', 'id', 'idu'))
    try:
        if v is not None:
            return int(v)
    except Exception:
        pass
    return None


def _al_title_of(item):
    v = _al_get(item, ('title', 'name', 'activity_name'))
    if v is None:
        return ''
    try:
        return str(v)
    except Exception:
        return ''


def _al_scan(lst):
    if not lst:
        return
    try:
        for it in lst:
            try:
                if _AL_TITLE in _al_title_of(it):
                    i = _al_id_of(it)
                    if i is not None and i not in _AL_IDS:
                        _AL_IDS.add(i)
                        _al_log('ACTL:id', '%s:%s' % (i, _AL_TITLE))
            except Exception:
                pass
    except Exception:
        pass


def _al_cfg_title(activity_id):
    try:
        from daily import daily_db_data as _m
        info = _m.DailyDbData.getActivityInfoById(activity_id)
        if info is None:
            return ''
        t = _al_title_of(info)
        if not t:
            try:
                cfg = _m.DailyDbData.getTbCfgActivity(activity_id)
                t = _al_title_of(cfg)
            except Exception:
                pass
        return t
    except Exception:
        return ''


def _al_is_target(activity_id):
    try:
        i = int(activity_id)
    except Exception:
        i = None
    if i is not None and i in _AL_IDS:
        return True
    t = _al_cfg_title(activity_id)
    if t and _AL_TITLE in t:
        if i is not None and i not in _AL_IDS:
            _AL_IDS.add(i)
            _al_log('ACTL:id', '%s:%s(cfg)' % (i, t))
        return True
    return False


def _al_open_url():
    import sys
    mod = sys.modules.get('activity.activity_main_ui')
    ori = None
    pb = None
    try:
        ori = getattr(mod, 'WEB_VIEW_ORI_L', None)
    except Exception:
        pass
    try:
        pb = getattr(mod, 'PlatformBeforeLoad', None)
    except Exception:
        pass
    if pb is None:
        try:
            import login.data.platform_before_load as _pbm
            pb = getattr(_pbm, 'PlatformBeforeLoad', None)
        except Exception:
            pb = None
    if pb is None:
        _al_log('ACTL:fail', 'no PlatformBeforeLoad')
        return False
    fns = []
    try:
        fn = getattr(pb, 'openWebView', None)
        if fn is not None:
            fns.append(('cls', fn))
    except Exception:
        pass
    try:
        gi = getattr(pb, 'getInstance', None)
        if gi is not None:
            inst = gi()
            fn = getattr(inst, 'openWebView', None)
            if fn is not None:
                fns.append(('inst', fn))
    except Exception:
        pass
    if not fns:
        _al_log('ACTL:fail', 'no openWebView')
        return False
    attempts = []
    if ori is not None:
        attempts.append((_AL_URL, ori))
    attempts.append((_AL_URL,))
    for name, fn in fns:
        for args in attempts:
            try:
                fn(*args)
                _al_log('ACTL:open', '%s args=%d' % (name, len(args)))
                return True
            except TypeError as exc:
                _al_log('ACTL:try', '%s args=%d TypeError %r' % (name, len(args), exc))
                continue
            except Exception as exc:
                _al_log('ACTL:err', '%s args=%d %r' % (name, len(args), exc))
                continue
    return False


def _al_wrap_list(cls, name):
    raw = cls.__dict__.get(name)
    if raw is None or getattr(raw, '_al_wrapped', False):
        return False
    kind = 'm'
    if isinstance(raw, classmethod):
        kind = 'cm'
        f = raw.__func__
    elif isinstance(raw, staticmethod):
        kind = 'sm'
        f = raw.__func__
    else:
        f = raw

    def _w(*a, **kw):
        r = f(*a, **kw)
        try:
            _al_scan(r)
        except Exception:
            pass
        return r

    _w._al_wrapped = True
    try:
        if kind == 'cm':
            setattr(cls, name, classmethod(_w))
        elif kind == 'sm':
            setattr(cls, name, staticmethod(_w))
        else:
            setattr(cls, name, _w)
        return True
    except Exception:
        return False


def _al_patch_main():
    try:
        from activity import activity_main_ui as mm
        cls = getattr(mm, 'ActivityMainUI', None)
    except Exception:
        return False
    if cls is None:
        return False
    raw = cls.__dict__.get('_openActivity')
    if raw is None or getattr(raw, '_al_wrapped', False):
        return False

    def _w(self, activity_id, *a, **kw):
        try:
            if _al_is_target(activity_id):
                _al_log('ACTL:hit', '%s:%s' % (activity_id, _AL_URL))
                try:
                    _al_open_url()
                except Exception as exc:
                    _al_log('ACTL:exc', repr(exc))
                return None
        except Exception:
            pass
        return raw(self, activity_id, *a, **kw)

    _w._al_wrapped = True
    try:
        cls._openActivity = _w
        return True
    except Exception:
        return False


def _al_install():
    global _AL_TRIES
    ok = []
    try:
        if _al_patch_main():
            ok.append('openActivity')
    except Exception:
        pass
    try:
        from daily import daily_db_data as m1
        for n in ('getAllNeedShowActivity', 'getAllNeedShowActivityForS1'):
            try:
                _al_wrap_list(m1.DailyDbData, n)
            except Exception:
                pass
        # 主动拉一次列表现场收集 id（万一列表接口此时还没被调用过）
        try:
            _al_scan(m1.DailyDbData.getAllNeedShowActivity())
        except Exception:
            pass
    except Exception:
        pass
    try:
        from daily import daily_data as m2
        try:
            _al_wrap_list(m2.DailyData, 'getAllNeedShowActivity')
        except Exception:
            pass
        try:
            _al_scan(m2.DailyData.getAllNeedShowActivity())
        except Exception:
            pass
    except Exception:
        pass
    if ok:
        _al_log('ACTL:installed', ','.join(ok) + ' ids=' + str(sorted(_AL_IDS)))
        return
    _AL_TRIES += 1
    if _AL_TRIES <= 30:
        try:
            threading.Timer(2.0, _al_install).start()
        except Exception:
            pass


try:
    threading.Timer(5.0, _al_install).start()
except Exception:
    pass
