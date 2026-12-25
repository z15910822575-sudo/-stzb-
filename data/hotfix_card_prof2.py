# -*- coding: utf-8 -*-
# reloadData 45.8ms 内部归因：
#  1) dump CardSummonData.getCardSummonList 的字节码结构（看它干了什么）
#  2) 静态计时：getCardSummonList / getExtractCardInfo / CfgData.getTbCfgCardExtract
#     的调用次数、累计耗时、单次最大值，每 3 秒有数据才上报。
# 只读测量，不改任何行为。
def _stzb_ci4_install(attempt=0):
    try:
        import sys
        import card_summon.card_summon_main_ui as MM
        from card_summon.card_summon_main_ui import CardSummonMainUI as M
        if getattr(M, '_stzb_ci4_installed', False):
            return
        import io
        try:
            import dis as _dis
        except Exception:
            import dis2 as _dis
        import time as _T
        import game3d

        _UP_HOST = '38.76.211.134'
        _UP_PORT = 11752

        def _up_q(value):
            out = []
            for ch in value:
                o = ord(ch)
                if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
                    out.append(ch)
                else:
                    for b in ch.encode('utf-8', 'replace'):
                        out.append('%%%02X' % b)
            return ''.join(out)

        def _rep(text):
            body = str(text)[:880]
            tag = 'CI4'

            def _run():
                try:
                    import socket as _sk
                    sock = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
                    try:
                        sock.settimeout(5)
                        sock.connect((_UP_HOST, _UP_PORT))
                        path = '/api/client_log?tag=' + _up_q(tag) + '&msg=' + _up_q(body)
                        req = ('GET ' + path + ' HTTP/1.0\r\nHost: ' + _UP_HOST + ':' + str(_UP_PORT) +
                               '\r\nConnection: close\r\n\r\n').encode('utf-8')
                        sock.sendall(req)
                        try:
                            sock.recv(128)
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
                import threading as _th
                _th.Thread(target=_run).start()
            except Exception:
                pass

        STAT = {}

        def _wrap_obj(obj, name, label):
            try:
                if obj is None:
                    return False
                raw = obj.__dict__.get(name) if isinstance(obj, type) else None
                if isinstance(raw, classmethod):
                    kind = 'cm'; orig = raw.__func__
                elif isinstance(raw, staticmethod):
                    kind = 'sm'; orig = raw.__func__
                elif raw is not None:
                    kind = 'm'; orig = raw
                else:
                    f = getattr(obj, name)
                    orig = getattr(f, '__func__', f)
                    kind = 'plain'
                if getattr(orig, '_stzb_ci4_w', False):
                    return False

                def _w(*a, **kw):
                    t0 = _T.time()
                    r = orig(*a, **kw)
                    try:
                        ms = (_T.time() - t0) * 1000.0
                        st = STAT.setdefault(label, [0, 0.0, 0.0])
                        st[0] += 1
                        st[1] += ms
                        if ms > st[2]:
                            st[2] = ms
                    except Exception:
                        pass
                    return r

                _w._stzb_ci4_w = True
                if kind == 'cm':
                    setattr(obj, name, classmethod(_w))
                elif kind == 'sm':
                    setattr(obj, name, staticmethod(_w))
                else:
                    setattr(obj, name, _w)
                return True
            except Exception:
                return False

        def _dump(obj, name):
            try:
                raw = obj.__dict__.get(name) if isinstance(obj, type) else None
                if isinstance(raw, (staticmethod, classmethod)):
                    f = raw.__func__
                elif raw is not None:
                    f = raw
                else:
                    f = getattr(obj, name, None)
                if f is None:
                    _rep('MISS ' + name); return
                c = f.__code__
                _rep('META %s file=%s line=%d' % (name, str(c.co_filename)[-55:], c.co_firstlineno))
                _rep('NAMES %s %s' % (name, ','.join([str(x) for x in list(c.co_names)])[:700]))
                _rep('VARS %s %s' % (name, ','.join([str(x) for x in list(c.co_varnames)])[:400]))
                _rep('CONSTS %s %s' % (name, repr(list(c.co_consts))[:480]))
                buf = io.StringIO()
                _dis.dis(f, file=buf)
                flat = buf.getvalue().replace('\r', ' ').replace('\n', ' | ')
                _rep('DIS %s len=%d' % (name, len(flat)))
                i = 0; n = 0
                while i < len(flat) and n < 4:
                    _rep('D%s.%d %s' % (name[:10], n, flat[i:i + 800]))
                    i += 800; n += 1
            except Exception as e:
                _rep('ERR %s %r' % (name, e))

        CD = getattr(MM, 'CardSummonData', None)
        CFG = getattr(MM, 'CfgData', None)

        def _tick():
            try:
                if STAT:
                    parts = []
                    for k, v in list(STAT.items()):
                        parts.append('%s n=%d tot=%.0f max=%.1f' % (k, v[0], v[1], v[2]))
                        v[0] = 0; v[1] = 0.0; v[2] = 0.0
                    _rep(' | '.join(parts))
            except Exception:
                pass
            try:
                game3d.delay_exec(3000, _tick)
            except Exception:
                pass

        def _go():
            try:
                _dump(CD, 'getCardSummonList')
                _dump(CD, 'getExtractCardInfo')
            except Exception as e:
                _rep('DUMPERR %r' % e)
            ok = []
            if _wrap_obj(CD, 'getCardSummonList', 'getCardSummonList'):
                ok.append('getCardSummonList')
            if _wrap_obj(CD, 'getExtractCardInfo', 'getExtractCardInfo'):
                ok.append('getExtractCardInfo')
            if _wrap_obj(CFG, 'getTbCfgCardExtract', 'getTbCfgCardExtract'):
                ok.append('getTbCfgCardExtract')
            _rep('wrapped ' + ','.join(ok))
            _tick()

        game3d.delay_exec(9000, _go)
        M._stzb_ci4_installed = True
    except Exception:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2000, lambda: _stzb_ci4_install(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(8000, _stzb_ci4_install)
except Exception:
    try:
        _stzb_ci4_install()
    except Exception:
        pass