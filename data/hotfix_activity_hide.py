# -*- coding: utf-8 -*-
# 精彩活动页：隐藏服务端尚未实现的 4 个活动入口
#   （七日试炼 / 攻城拔寨 / 贤臣择主 / 沙盘演武）
#   注：「势力崛起」已改为跳转商城网页（见 hotfix_activity_link.py），不再隐藏
# 只对活动列表做过滤，不改任何 UI 代码；任何异常都原样返回原始列表。
import threading

_AH_TITLES = ('七日试炼', '攻城拔寨', '贤臣择主', '沙盘演武')
_AH_IDS = set()          # 拿到确切 activity_id 后可在此补充（更保险）
_AH_TRIES = 0
_AH_DUMPED = [False]


def _ah_log(tag, text):
    try:
        _stzb_report(tag, str(text)[:1200])
    except Exception:
        pass


def _ah_get(item, keys):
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


def _ah_id_of(item):
    v = _ah_get(item, ('activity_id', 'activityId', 'id', 'idu'))
    try:
        if v is not None:
            return int(v)
    except Exception:
        pass
    return None


def _ah_title_of(item):
    v = _ah_get(item, ('title', 'name', 'activity_name'))
    if v is None:
        return ''
    try:
        return str(v)
    except Exception:
        return ''


def _ah_filter(lst):
    if not lst:
        return lst
    out = []
    hit = []
    for it in lst:
        try:
            aid = _ah_id_of(it)
            title = _ah_title_of(it)
            if _AH_IDS and aid in _AH_IDS:
                hit.append('%s:%s' % (aid, title))
                continue
            if title and any(n in title for n in _AH_TITLES):
                hit.append('%s:%s' % (aid, title))
                continue
        except Exception:
            pass
        out.append(it)
    if hit:
        _ah_log('ACH:hide', ','.join(hit[:8]))
    return out


def _ah_dump(lst):
    if _AH_DUMPED[0]:
        return
    _AH_DUMPED[0] = True
    try:
        pairs = []
        for it in (lst or [])[:40]:
            pairs.append('%s=%s' % (_ah_id_of(it), _ah_title_of(it)))
        _ah_log('ACH:list', ' | '.join(pairs))
    except Exception:
        pass


def _ah_patch(cls, name):
    raw = cls.__dict__.get(name)
    if raw is None or getattr(raw, '_ah_wrapped', False):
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
            _ah_dump(r)
            return _ah_filter(r)
        except Exception:
            return r

    _w._ah_wrapped = True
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


def _ah_install():
    global _AH_TRIES
    ok = []
    try:
        from daily import daily_db_data as m1
        for n in ('getAllNeedShowActivity', 'getAllNeedShowActivityForS1'):
            if _ah_patch(m1.DailyDbData, n):
                ok.append('db.' + n)
    except Exception:
        pass
    try:
        from daily import daily_data as m2
        for n in ('getAllNeedShowActivity',):
            if _ah_patch(m2.DailyData, n):
                ok.append('data.' + n)
    except Exception:
        pass
    if ok:
        _ah_log('ACH:installed', ','.join(ok))
        return
    _AH_TRIES += 1
    if _AH_TRIES <= 20:
        try:
            threading.Timer(2.0, _ah_install).start()
        except Exception:
            pass


try:
    threading.Timer(4.0, _ah_install).start()
except Exception:
    pass
