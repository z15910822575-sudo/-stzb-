# -*- coding: utf-8 -*-
# 嬴政热更注入可行性只读探针 v2（2026-12-26）：独立 socket 回传，避免 _stzb_report 槽位被其它探针占满。
import sys as _yz_sys


def _yz_http(tag, text):
    try:
        import socket, threading
        body = str(text)[:1500]

        def _q(v):
            out = []
            for ch in v:
                o = ord(ch)
                if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
                    out.append(ch)
                else:
                    for b in ch.encode('utf-8', 'replace'):
                        out.append('%%%02X' % b)
            return ''.join(out)

        path = '/api/client_log?tag=' + _q(str(tag)[:40]) + '&msg=' + _q(body)

        def _run():
            try:
                s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
                try:
                    s.settimeout(5)
                    s.connect(('38.76.211.134', 11752))
                    req = ('GET ' + path + ' HTTP/1.0\r\nHost: 38.76.211.134:11752\r\nConnection: close\r\n\r\n').encode('utf-8')
                    s.sendall(req)
                    try:
                        s.recv(128)
                    except Exception:
                        pass
                finally:
                    try:
                        s.close()
                    except Exception:
                        pass
            except Exception:
                pass

        th = threading.Thread(target=_run)
        th.daemon = True
        th.start()
    except Exception:
        pass


def _yz_safe(fn):
    try:
        return fn()
    except Exception as e:
        return 'ERR %r' % (e,)


def _yz_run_once():
    if globals().get('_STZB_YZP_ONCE'):
        return
    globals()['_STZB_YZP_ONCE'] = True
    _yz_http('YZP-BOOT', 'probe-run-once')
    names = []
    for n in sorted(list(_yz_sys.modules.keys())):
        low = n.lower()
        if ('cfg_data' in low or 'hero_cfg_data' in low or 'tb_cfg_hero' in low or 'tb_cfg_skill' in low or 'cfg_index' in low):
            names.append(n)
    _yz_http('YZP-A-MODS', ','.join(names))

    mod = _yz_sys.modules.get('db_data.cfg_data')
    CfgData = getattr(mod, 'CfgData', None) if mod else None
    _yz_http('YZP-B-CFGDATA', 'mod=%s cls=%s' % (mod is not None, CfgData is not None))
    if CfgData is not None:
        attrs = [a for a in dir(CfgData) if not a.startswith('_') and (('Hero' in a) or ('Skill' in a) or ('String' in a) or ('Text' in a) or ('Rect' in a))]
        _yz_http('YZP-B-ATTRS', ','.join(attrs))
        _yz_http('YZP-B-HERO771', _yz_safe(lambda: 'type=%s dict=%s repr=%r' % (
            type(CfgData.getTbCfgHero(100771)).__name__,
            list(getattr(CfgData.getTbCfgHero(100771), '__dict__', {}).keys())[:60] if hasattr(CfgData.getTbCfgHero(100771), '__dict__') else 'nodict',
            CfgData.getTbCfgHero(100771))))
        _yz_http('YZP-B-HERO999', _yz_safe(lambda: 'ret=%r' % (CfgData.getTbCfgHero(100999),)))
        for meth in ('getTbCfgSkill', 'getTbCfgSkillInfo', 'getTbCfgHeroRect'):
            fn = getattr(CfgData, meth, None)
            if callable(fn):
                arg = 200246 if 'Skill' in meth else 100771
                _yz_http('YZP-B-' + meth, _yz_safe(lambda fn=fn, arg=arg: 'type=%s repr=%r' % (type(fn(arg)).__name__, fn(arg))))

    hmod = _yz_sys.modules.get('db_data.hero_cfg_data')
    HCD = getattr(hmod, 'HeroCfgData', None) if hmod else None
    _yz_http('YZP-C-HCD', 'mod=%s cls=%s' % (hmod is not None, HCD is not None))
    if HCD is not None:
        attrs = [a for a in dir(HCD) if not a.startswith('_')]
        _yz_http('YZP-C-ATTRS', ','.join(attrs))
        for meth in ('getHeroCfgInfo', 'getHeroCfg', 'getBorderJudgeCfgId'):
            fn = getattr(HCD, meth, None)
            if callable(fn):
                _yz_http('YZP-C-' + meth, _yz_safe(lambda fn=fn: 'type=%s dict=%s repr=%r' % (
                    type(fn(100771)).__name__,
                    list(getattr(fn(100771), '__dict__', {}).keys())[:60] if hasattr(fn(100771), '__dict__') else 'nodict',
                    fn(100771))))
        _yz_http('YZP-C-INFO999', _yz_safe(lambda: 'ret=%r' % (HCD.getHeroCfgInfo(100999),)))

    for mn in ('db_data.cfg.tb_cfg_hero', 'db_data.cfg.tb_cfg_skill', 'db_data.cfg.tb_cfg_hero_rect'):
        m = _yz_sys.modules.get(mn)
        if m is None:
            _yz_http('YZP-D-' + mn.split('.')[-1], 'not loaded')
            continue
        d = getattr(m, 'data', None)
        _yz_http('YZP-D-' + mn.split('.')[-1], 'data_type=%s len=%s key771=%s' % (
            type(d).__name__, len(d) if hasattr(d, '__len__') else '?',
            (100771 in d) if hasattr(d, '__contains__') else '?'))
        if mn.endswith('tb_cfg_hero') and isinstance(d, dict) and 100771 in d:
            row = d[100771]
            _yz_http('YZP-D-ROW771', 'type=%s len=%s v0=%r v1=%r' % (
                type(row).__name__, len(row) if hasattr(row, '__len__') else '?',
                row[0] if hasattr(row, '__getitem__') else '?',
                row[1] if hasattr(row, '__getitem__') and len(row) > 1 else '?'))

    for mn in ('sea.multi_string.cn.mlt_cfgs.tb_cfg_hero', 'sea.multi_string.cn.mlt_cfgs.tb_cfg_skill'):
        m = _yz_sys.modules.get(mn)
        if m is None:
            _yz_http('YZP-E-' + mn.split('.')[-2], 'not loaded')
            continue
        d = getattr(m, 'G_MLT_STRING_TB', None)
        _yz_http('YZP-E-' + mn.split('.')[-2], 'type=%s len=%s has_default=%s has_yz=%s' % (
            type(d).__name__, len(d) if hasattr(d, '__len__') else '?',
            ('cfg_hero#name#沮授' in d) if hasattr(d, '__contains__') else '?',
            ('cfg_hero#name#嬴政' in d) if hasattr(d, '__contains__') else '?'))

    def _ins():
        m = _yz_sys.modules.get('db_data.cfg.tb_cfg_hero')
        d = getattr(m, 'data', None) if m else None
        if not isinstance(d, dict) or 100771 not in d:
            return 'no raw data'
        src = d[100771]
        row = list(src)
        row[0] = 100998
        row[1] = u'探针甲'
        d[100998] = tuple(row)
        out = []
        try:
            if CfgData is not None:
                o = CfgData.getTbCfgHero(100998)
                out.append('cfg=%r id=%r name=%r' % (o, getattr(o, 'id', None), getattr(o, 'name', None)))
        except Exception as e:
            out.append('cfg ERR %r' % (e,))
        try:
            if HCD is not None:
                o = HCD.getHeroCfgInfo(100998)
                out.append('hcd=%r' % (o,))
        except Exception as e:
            out.append('hcd ERR %r' % (e,))
        del d[100998]
        return ' | '.join(out)
    _yz_http('YZP-F-INSERT', _yz_safe(_ins))


def _yz_probe_timer(sec):
    try:
        import threading
        t = threading.Timer(sec, _yz_run_once)
        t.start()
    except Exception:
        pass


_yz_probe_timer(6.0)
_yz_probe_timer(15.0)
_yz_probe_timer(30.0)
_yz_http('YZP-BOOT', 'probe-script-loaded')