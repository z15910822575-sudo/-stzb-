# -*- coding: utf-8 -*-
# 定位-建筑列表过滤：隐藏非自己拥有的营地类建筑（city_type==19，如太师董军营地/其他玩家占领的营地）。
# 读取 AllTableData.world_city 的 city_type / userid（与 getEffectCityList 同源），并做列表出口双保险。
# 关键事件用 _cp_send / HTTP socket 上报（tag=LOCATE_FIX），可在服务端 /var/log/stzb-client.log 核实。
import threading as _stzb_lh_th
import time as _stzb_lh_time

_STZB_LH_FLAG = '_stzb_locate_hide_v2_installed'

def _stzb_lh_rep(msg):
    key = str(msg)[:280]
    seen = globals().setdefault('_stzb_lh_rep_seen', set())
    if key in seen or len(seen) > 60:
        return
    seen.add(key)
    sender = globals().get('_cp_send')
    if callable(sender):
        try:
            sender('LOCATE_FIX', key)
            return
        except Exception:
            pass
    def _run():
        try:
            import socket as _sk
            def _q(v):
                out = []
                for ch in str(v):
                    o = ord(ch)
                    if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
                        out.append(ch)
                    else:
                        for b in ch.encode('utf-8', 'replace'):
                            out.append('%%%02X' % b)
                return ''.join(out)
            sock = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
            try:
                sock.settimeout(4)
                sock.connect(('38.76.211.134', 11752))
                path = '/api/client_log?tag=LOCATE_FIX&msg=' + _q(key)
                sock.sendall(('GET ' + path + ' HTTP/1.0\r\nHost: 38.76.211.134:11752\r\nConnection: close\r\n\r\n').encode('utf-8'))
                try:
                    sock.recv(64)
                except Exception:
                    pass
            finally:
                try:
                    sock.close()
                except Exception:
                    pass
        except Exception:
            pass
    try:
        t = _stzb_lh_th.Thread(target=_run)
        t.daemon = True
        t.start()
    except Exception:
        pass

def _stzb_lh_my_uid():
    try:
        from user.user_data import UserData
        u = UserData.getInstance()
        for a in ('userID', 'user_id'):
            v = getattr(u, a, None)
            if v:
                return int(v)
    except Exception:
        pass
    return 0

def _stzb_lh_field(row, name):
    if row is None:
        return 0
    v = getattr(row, name, None)
    if v is None and isinstance(row, dict):
        v = row.get(name)
    try:
        return int(v or 0)
    except Exception:
        return 0

def _stzb_lh_is_enemy_camp_row(row, my_uid):
    if row is None or _stzb_lh_field(row, 'city_type') != 19:
        return False
    uid = _stzb_lh_field(row, 'userid')
    # uid==0 视为归属未知不剔除（防止误伤主城）；太师 NPC 段或未归属其它人的营地剔除
    if uid == 0:
        return False
    return my_uid <= 0 or uid != my_uid

def _stzb_lh_wc_map():
    try:
        from db_data import db_data_change
        wc = getattr(db_data_change.AllTableData, 'world_city', None)
        return wc if wc else None
    except Exception:
        return None

def _stzb_lh_filter_wids(wids):
    wc = _stzb_lh_wc_map()
    if not wc or not wids:
        return wids
    my_uid = _stzb_lh_my_uid()
    out = []
    dropped = []
    for w in wids:
        row = None
        try:
            row = wc.get(w)
            if row is None:
                row = wc.get(int(w))
            if row is None:
                row = wc.get(str(w))
        except Exception:
            row = None
        if _stzb_lh_is_enemy_camp_row(row, my_uid):
            dropped.append(w)
        else:
            out.append(w)
    if dropped:
        _stzb_lh_rep('effect drop=%d sample=%s my=%s' % (len(dropped), str(dropped[:4])[:120], my_uid))
    return out

def _stzb_lh_filter_items(items):
    if not items or not isinstance(items, list):
        return items
    my_uid = _stzb_lh_my_uid()
    if my_uid <= 0:
        return items
    wc = _stzb_lh_wc_map()
    if not wc:
        return items
    out = []
    dropped = []
    for it in items:
        w = it.get('wid') if isinstance(it, dict) else None
        row = None
        if w is not None:
            try:
                row = wc.get(w)
                if row is None:
                    row = wc.get(int(w))
                if row is None:
                    row = wc.get(str(w))
            except Exception:
                row = None
        # 定位-建筑页只显示自己的建筑：world_city 中能查到归属行且归属人非自己的一律剔除
        if row is not None and _stzb_lh_field(row, 'userid') != my_uid:
            dropped.append(w)
        else:
            out.append(it)
    if dropped:
        _stzb_lh_rep('own-only drop=%d sample=%s my=%s' % (len(dropped), str(dropped[:4])[:120], my_uid))
    return out

def _stzb_lh_install_once():
    ok1 = ok2 = False
    try:
        from db_data.user_city_data import UserCityData
        raw = UserCityData.__dict__.get('getEffectCityList')
        if raw is not None:
            is_cm = isinstance(raw, classmethod)
            fn = raw.__func__ if is_cm else raw
            if getattr(fn, '_stzb_lh_v', False):
                ok1 = True
            else:
                def _make(f):
                    def _wrapped(*a, **kw):
                        res = f(*a, **kw)
                        try:
                            return _stzb_lh_filter_wids(res)
                        except Exception as e:
                            _stzb_lh_rep('effect exc %r' % (e,))
                            return res
                    _wrapped._stzb_lh_v = True
                    return classmethod(_wrapped) if is_cm else _wrapped
                UserCityData.getEffectCityList = _make(fn)
                ok1 = True
    except Exception as e:
        _stzb_lh_rep('ucd install exc %r' % (e,))
    try:
        import sys as _sys
        _mod = _sys.modules.get('main.city_list_owned_and_marked')
        if _mod is None:
            from main.city_list_owned_and_marked import CityListOwnedAndMarked as _cls
        else:
            _cls = getattr(_mod, 'CityListOwnedAndMarked', None)
        CityListOwnedAndMarked = _cls
        raw2 = getattr(CityListOwnedAndMarked, 'getAllBuildList', None) if _cls is not None else None
        if callable(raw2) and not getattr(raw2, '_stzb_lh_v', False):
            def _wlist(self, *a, **kw):
                res = raw2(self, *a, **kw)
                try:
                    return _stzb_lh_filter_items(res)
                except Exception as e:
                    _stzb_lh_rep('list exc %r' % (e,))
                    return res
            _wlist._stzb_lh_v = True
            CityListOwnedAndMarked.getAllBuildList = _wlist
            ok2 = True
        elif callable(raw2) and getattr(raw2, '_stzb_lh_v', False):
            ok2 = True
    except Exception as e:
        _stzb_lh_rep('list import exc %r' % (e,))
    return ok1, ok2

def _stzb_lh_loop():
    for i in range(30):
        try:
            ok1, ok2 = _stzb_lh_install_once()
            if ok1 and ok2:
                _stzb_lh_rep('installed effect=1 list=1 try=%d' % (i + 1))
                return
        except Exception as e:
            _stzb_lh_rep('loop exc %r' % (e,))
        _stzb_lh_time.sleep(2)
    _stzb_lh_rep('install incomplete')

_stzb_lh_rep('script exec at chain head')
_stzb_lh_install_once()
def _stzb_lh_start():
    try:
        _stzb_lh_install_once()
    except Exception:
        pass
    t = _stzb_lh_th.Thread(target=_stzb_lh_loop)
    t.daemon = True
    t.start()

try:
    _stzb_lh_th.Timer(0.5, _stzb_lh_start).start()
except Exception:
    pass
