# -*- coding: utf-8 -*-
# 嬴政热更探针 v3：等配置表加载完成后再探测（行对象结构/底层 ck 表/可写可 copy/字符串表/技能表）。
import sys as _yz_sys


def _yz_http(tag, text):
    try:
        import socket, threading
        full = str(text)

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

        def _send(part, idx):
            try:
                path = '/api/client_log?tag=' + _q((str(tag) + '-' + str(idx))[:40]) + '&msg=' + _q(part[:1300])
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

        for i in range(0, max(len(full), 1), 1250):
            th = threading.Thread(target=_send, args=(full[i:i + 1250], i // 1250))
            th.daemon = True
            th.start()
    except Exception:
        pass


def _yz_safe(fn):
    try:
        return fn()
    except Exception as e:
        return 'ERR %r' % (e,)


def _yz_row(tag, obj):
    def _desc():
        out = ['type=%s.%s' % (type(obj).__module__, type(obj).__name__)]
        if hasattr(obj, '_fields'):
            out.append('namedtuple fields=%s' % (list(obj._fields)[:60],))
        try:
            v = getattr(obj, '__dict__', None)
            if isinstance(v, dict):
                out.append('dictkeys=%s' % (list(v.keys())[:60],))
        except Exception:
            pass
        try:
            attrs = []
            for k in dir(obj):
                if k.startswith('_'):
                    continue
                v = getattr(obj, k)
                if callable(v):
                    continue
                attrs.append('%s=%r' % (k, v))
            out.append('attrs=' + '; '.join(attrs))
        except Exception as e:
            out.append('attrsERR=%r' % (e,))
        return ' '.join(out)
    _yz_http(tag, _yz_safe(_desc))


def _yz_fninfo(cls, name):
    def _d():
        fn = getattr(cls, name, None)
        if fn is None:
            return 'missing'
        f = getattr(fn, '__func__', fn)
        code = getattr(f, '__code__', None)
        if code is None:
            return 'type=%s not-python' % (type(fn),)
        return 'names=%s consts=%s defaults=%r line=%s' % (
            list(code.co_names)[:30], [str(c)[:60] for c in (code.co_consts or ())][:20],
            getattr(f, '__defaults__', None), getattr(code, 'co_firstlineno', '?'))
    return _yz_safe(_d)


def _yz_run_once():
    if globals().get('_STZB_YZP_ONCE'):
        return
    globals()['_STZB_YZP_ONCE'] = True
    _yz_http('YZP3-BOOT', 'cfg-ready-run-once')
    mod = _yz_sys.modules.get('db_data.cfg_data')
    CfgData = getattr(mod, 'CfgData', None)
    hmod = _yz_sys.modules.get('db_data.hero_cfg_data')
    HCD = getattr(hmod, 'HeroCfgData', None)

    # A: 行对象
    _yz_row('YZP3-HERO771', _yz_safe(lambda: CfgData.getTbCfgHero(100771)))
    _yz_row('YZP3-HERO999', _yz_safe(lambda: CfgData.getTbCfgHero(100999)))
    _yz_row('YZP3-SKILL246', _yz_safe(lambda: CfgData.getTbCfgSkill(200246)))
    _yz_row('YZP3-SKILL999', _yz_safe(lambda: CfgData.getTbCfgSkill(599999)))
    _yz_row('YZP3-RECT771', _yz_safe(lambda: CfgData.getTbCfgHeroRect(100771)))
    _yz_row('YZP3-HCDINFO', _yz_safe(lambda: HCD.getHeroCfgInfo(100771)))
    _yz_row('YZP3-HCDINFO999', _yz_safe(lambda: HCD.getHeroCfgInfo(100999)))
    _yz_http('YZP3-BORDER', _yz_safe(lambda: 'border=%r' % (HCD.getBorderJudgeCfgId(100771),)))

    # B: 访问器源码线索
    for mn in ('getTbCfgHero', 'getTbCfgHeroRect', 'getTbCfgSkill', 'getTbCfgSkillDetail'):
        _yz_http('YZP3-FN-' + mn, _yz_fninfo(CfgData, mn))
    for mn in ('getHeroCfgInfo', 'getBorderJudgeCfgId'):
        _yz_http('YZP3-FN-' + mn, _yz_fninfo(HCD, mn))

    # C: copy / setattr
    def _copy():
        import copy
        r = CfgData.getTbCfgHero(100771)
        c = copy.copy(r)
        try:
            c.name = 'C'
            w = 'setattr-ok name=' + repr(getattr(c, 'name', None))
        except Exception as e:
            w = 'setattr-ERR %r' % (e,)
        try:
            c.raw = c.raw if hasattr(c, 'raw') else None
        except Exception:
            pass
        return 'copytype=%s %s orig=%r new=%r' % (type(c).__name__, w, getattr(r, 'name', None), getattr(c, 'name', None))
    _yz_http('YZP3-COPY', _yz_safe(_copy))

    # D: 底层表发现
    def _tables():
        out = []
        try:
            out.append('CfgData.__dict__=' + ','.join([k for k in CfgData.__dict__.keys() if not k.startswith('__')])[:600])
        except Exception as e:
            out.append('cdictERR %r' % (e,))
        try:
            ci = _yz_sys.modules.get('db_data.cfg.cfg_index')
            out.append('cfg_index attrs=' + ','.join([a for a in dir(ci) if not a.startswith('_')])[:500])
        except Exception as e:
            out.append('ciERR %r' % (e,))
        return ' | '.join(out)
    _yz_http('YZP3-TABLES', _yz_safe(_tables))

    # E: 直接 import tb_cfg_hero / mlt
    def _imports():
        import importlib
        out = []
        for nm in ('db_data.cfg.tb_cfg_hero', 'db_data.cfg.tb_cfg_skill', 'db_data.cfg.tb_cfg_hero_rect',
                   'sea.multi_string.cn.mlt_cfgs.tb_cfg_hero', 'sea.multi_string.cn.mlt_cfgs.tb_cfg_skill'):
            try:
                m = importlib.import_module(nm)
                d = getattr(m, 'data', None)
                if d is None:
                    d = getattr(m, 'G_MLT_STRING_TB', None)
                out.append('%s: %s len=%s' % (nm.split('.')[-2] + '.' + nm.split('.')[-1], type(d).__name__, len(d) if hasattr(d, '__len__') else '?'))
                if d is not None and hasattr(d, '__contains__'):
                    out.append('  has771=%s' % ((100771 in d) if nm.endswith('tb_cfg_hero') else 'na',))
            except Exception as e:
                out.append('%s ERR %r' % (nm, e))
        return ' | '.join(out)[:1300]
    _yz_http('YZP3-IMPORTS', _yz_safe(_imports))

    # F: mlt modules in sys.modules
    def _mlt():
        names = [n for n in _yz_sys.modules.keys() if ('mlt' in n.lower() or 'multi_string' in n.lower())]
        return ','.join(names[:40])
    _yz_http('YZP3-MLT', _yz_safe(_mlt))

    # G: 临时注入验证（往 tb_cfg_hero.data 插入 100998，调用后删除）
    def _insert():
        import importlib
        try:
            m = importlib.import_module('db_data.cfg.tb_cfg_hero')
        except Exception as e:
            return 'import ERR %r' % (e,)
        d = getattr(m, 'data', None)
        if not isinstance(d, dict):
            return 'data not dict type=%s' % (type(d).__name__,)
        if 100771 not in d:
            return 'no 100771 len=%s' % (len(d),)
        src = d[100771]
        row = list(src)
        row[0] = 100998
        row[1] = u'探针甲'
        d[100998] = tuple(row)
        res = []
        try:
            res.append('getTbCfgHero=%r' % (_yz_safe(lambda: CfgData.getTbCfgHero(100998)),))
            res.append('getHeroCfgInfo=%r' % (_yz_safe(lambda: HCD.getHeroCfgInfo(100998)),))
        finally:
            try:
                del d[100998]
            except Exception:
                pass
        return ' | '.join(res)
    _yz_http('YZP3-INSERT', _yz_safe(_insert))


def _yz_poll(attempt=0):
    if globals().get('_STZB_YZP_ONCE'):
        return
    try:
        ok = False
        try:
            m = _yz_sys.modules.get('db_data.cfg_data')
            C = getattr(m, 'CfgData', None) if m else None
            if C is not None:
                r = C.getTbCfgHero(100771)
                ok = r is not None
        except Exception:
            ok = False
        if ok:
            _yz_run_once()
            return
    except Exception:
        pass
    if attempt in (5, 20, 45):
        _yz_http('YZP3-WAIT', 'attempt=%d still-not-ready' % (attempt,))
    if attempt >= 90:
        _yz_http('YZP3-TIMEOUT', 'cfg never became ready after %d polls' % (attempt,))
        return
    try:
        import threading
        t = threading.Timer(2.0, _yz_poll, args=(attempt + 1,))
        t.start()
    except Exception:
        pass


_yz_http('YZP3-BOOT', 'probe-v3-script-loaded')
_yz_poll(0)