
# -*- coding: utf-8 -*-
# 战报渲染探针（只读）：把名字含 report/battle/war/fight 的客户端模块里，
# 常量出现「伤害/兵力/共计/降低/提高/合计」的函数、类方法、以及像行码表
# （键里含 0v/0m/ja/1o/13 这类短码）的字典，回传到服务端 /api/client_log。
import sys as _r_sys
import threading as _r_th

_R_SEEN = set()
_R_UPLOADED = set()
_R_KW_CN = (u'伤害', u'兵力', u'共计', u'降低', u'提高', u'合计', u'损伤', u'规避')


def _r_txt(c):
    try:
        if isinstance(c, type(u'')):
            return c
        if isinstance(c, bytes):
            return c.decode('utf-8', 'ignore')
    except Exception:
        pass
    return ''


def _r_up(tag, text):
    try:
        _stzb_report(tag, str(text)[:1800])
    except Exception:
        try:
            _stzb_dev_report_result(tag, str(text)[:1800])
        except Exception:
            pass


def _r_send(key, text):
    if key in _R_UPLOADED:
        return
    _R_UPLOADED.add(key)
    try:
        n = (len(text) + 1399) // 1400
        for i in range(n):
            _r_up('rp-%s-%d/%d' % (key, i + 1, n), text[i * 1400:(i + 1) * 1400])
    except Exception:
        pass


def _r_consts(code, depth=0, out=None):
    if out is None:
        out = []
    try:
        for c in code.co_consts:
            if hasattr(c, 'co_code'):
                if depth < 2:
                    _r_consts(c, depth + 1, out)
            else:
                t = _r_txt(c)
                if t:
                    out.append(t)
    except Exception:
        pass
    return out


def _r_code(v):
    f = getattr(v, '__func__', v)
    return getattr(f, '__code__', None) or getattr(f, 'func_code', None)


def _r_meaningful(consts):
    inter = [x for x in consts if any(k in x for k in _R_KW_CN)]
    if not inter:
        return ''
    j = ' | '.join(inter)
    if (u'共计' in j) or (u'降低' in j and u'提高' in j) or (u'损失' in j) or (u'兵力' in j and u'伤害' in j):
        return j[:900]
    return ''


_R_CODES = set(['0v', '0m', 'ja', '1o', '1n', '1s', '0s', '3d', '0p', '0n', '0o', 'gi', 'hu', 'hv', '0a', '0b',
                '3b', '5x', '5y', '61', '12', '13', '14', '24', '59', '60', '113', '119', '121', '125', '104', '66', '67'])


def _r_scan_mod(mn, mod):
    hits = []
    try:
        items = list(vars(mod).items())
    except Exception:
        return
    for k, v in items:
        if k.startswith('__'):
            continue
        try:
            if isinstance(v, dict):
                ks = set()
                for x in v.keys():
                    try:
                        ks.add(x if isinstance(x, str) else str(x))
                    except Exception:
                        pass
                inter = ks.intersection(_R_CODES)
                if len(inter) >= 2 or len(v) >= 8 and len(inter) >= 1:
                    hits.append('DICT %s.%s len=%d codes=%s' % (mn, k, len(v), sorted(inter)))
                    continue
            if isinstance(v, type):
                for mk, mv in list(vars(v).items()):
                    if mk.startswith('__'):
                        continue
                    c = _r_code(mv)
                    if c is None:
                        continue
                    s = _r_meaningful(_r_consts(c))
                    if s:
                        hits.append('M %s.%s.%s :: %s' % (mn, k, mk, s))
                continue
            if callable(v):
                c = _r_code(v)
                if c is not None:
                    s = _r_meaningful(_r_consts(c))
                    if s:
                        hits.append('FN %s.%s :: %s' % (mn, k, s))
        except Exception:
            pass
    if hits:
        _r_send(mn, '\n'.join(hits)[:7000])


_R_HINT = ('report', 'battle', 'war', 'fight')


def _r_scan_once():
    names = []
    for mn in list(_r_sys.modules.keys()):
        if mn in _R_SEEN:
            continue
        mod = _r_sys.modules.get(mn)
        if mod is None:
            continue
        _R_SEEN.add(mn)
        low = mn.lower()
        if any(h in low for h in _R_HINT):
            names.append(mn)
            try:
                _r_scan_mod(mn, mod)
            except Exception:
                pass
    if names:
        _r_send('modlist', 'MODLIST: ' + ' , '.join(names))


def _r_tick(n=0):
    try:
        _r_scan_once()
    except Exception:
        pass
    if n < 90:
        try:
            _r_th.Timer(2.0, _r_tick, args=(n + 1,)).start()
        except Exception:
            pass


try:
    _r_tick(0)
except Exception:
    pass
