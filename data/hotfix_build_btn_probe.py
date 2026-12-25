# -*- coding: utf-8 -*-
# 建筑/建造队列按钮点击探针：定位"右上角按钮点击无反应"
# 只记录调用与异常，不改任何逻辑；异常照旧向外抛。
import threading

_BBP_TRIES = 0


def _bbp_log(tag, text):
    try:
        _stzb_report(tag, str(text)[:1200])
    except Exception:
        pass


def _bbp_wrap(cls, name, tag):
    f = getattr(cls, name, None)
    if f is None or not callable(f) or getattr(f, '_bbp_wrapped', False):
        return False

    def _w(*a, **kw):
        _bbp_log('BBP:enter:' + tag, 'args=%d %r' % (len(a), [type(x).__name__ for x in a]))
        try:
            r = f(*a, **kw)
        except Exception:
            import traceback
            _bbp_log('BBP:EXC:' + tag, traceback.format_exc()[-1200:])
            raise
        _bbp_log('BBP:ok:' + tag, 'ret=%s' % type(r).__name__)
        return r

    _w._bbp_wrapped = True
    try:
        setattr(cls, name, _w)
        return True
    except Exception:
        return False


def _bbp_install():
    global _BBP_TRIES
    ok = []
    try:
        from main.user_power import user_build_list_pop as m1
        for n in ('__init__', 'setCityID', 'update_data'):
            if _bbp_wrap(m1.UserBuildListPop, n, 'pop.' + n):
                ok.append('pop.' + n)
    except Exception:
        pass
    try:
        from main.user_power import user_power_item_city as m2
        for n in ('_showBuildQueneDetail', '_setPanelBuildQueue', '_resetBuildQueue'):
            if _bbp_wrap(m2.UserPowerItemCity, n, 'card.' + n):
                ok.append('card.' + n)
    except Exception:
        pass
    try:
        from main import main_ui as m3
        for n in ('_onClickLandBtn',):
            if _bbp_wrap(m3.MainUI, n, 'mainui.' + n):
                ok.append('mainui.' + n)
    except Exception:
        pass
    try:
        from main import inner_main_tools as m4
        for n in ('onCenterTouchBuilding', 'onBtnCollectionClicked'):
            if _bbp_wrap(m4.InnerMainTools, n, 'inner.' + n):
                ok.append('inner.' + n)
    except Exception:
        pass
    if ok:
        _bbp_log('BBP:installed', ','.join(ok))
        return
    _BBP_TRIES += 1
    if _BBP_TRIES <= 20:
        try:
            threading.Timer(2.0, _bbp_install).start()
        except Exception:
            pass


try:
    threading.Timer(3.0, _bbp_install).start()
except Exception:
    pass
