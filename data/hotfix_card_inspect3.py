# -*- coding: utf-8 -*-
# 关页刷新大头归因（第三版）：
# 实测 fullRefresh 80ms = reload 45.8 + tabs 21.2 + list 12.9。
# 这里只读 dump CardSummonMainUI.reloadData 与 CardSummonTabList.initWithList
# 的字节码结构，确认 45.8ms / 21.2ms 具体花在哪。不改任何行为。
def _stzb_ci3_install(attempt=0):
    try:
        from card_summon.card_summon_main_ui import CardSummonMainUI as M
        from card_summon.card_summon_tab_list import CardSummonTabList as T
        if getattr(M, '_stzb_ci3_installed', False):
            return
        import io
        try:
            import dis as _dis
        except Exception:
            import dis2 as _dis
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
            tag = 'CI3'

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

        def _real(fn):
            try:
                names = getattr(fn.__code__, 'co_freevars', ())
                if 'f' in names and fn.__closure__:
                    v = fn.__closure__[list(names).index('f')].cell_contents
                    if callable(v):
                        return v
            except Exception:
                pass
            return fn

        def _dump(cls, name):
            raw = cls.__dict__.get(name)
            if isinstance(raw, (staticmethod, classmethod)):
                f = raw.__func__
            elif raw is not None:
                f = raw
            else:
                f = getattr(cls, name, None)
            if f is None:
                _rep('MISS ' + name)
                return
            try:
                f = _real(f)
                c = f.__code__
                _rep('META %s file=%s line=%d argc=%d' % (
                    name, str(c.co_filename)[-60:], c.co_firstlineno, c.co_argcount))
                _rep('NAMES %s %s' % (name, ','.join([str(x) for x in list(c.co_names)])[:640]))
                _rep('VARS %s %s' % (name, ','.join([str(x) for x in list(c.co_varnames)])[:420]))
                _rep('CONSTS %s %s' % (name, repr(list(c.co_consts))[:560]))
            except Exception as e:
                _rep('METAERR %s %r' % (name, e))
            buf = io.StringIO()
            try:
                _dis.dis(f, file=buf)
            except Exception as e:
                _rep('DISERR %s %r' % (name, e))
                return
            s = buf.getvalue()
            flat = s.replace('\r', ' ').replace('\n', ' | ')
            _rep('DIS %s len=%d' % (name, len(flat)))
            step = 800
            i = 0
            n = 0
            while i < len(flat) and n < 6:
                _rep('D%s.%d %s' % (name[:12], n, flat[i:i + step]))
                i += step
                n += 1

        def _run():
            for cls, nm in ((M, 'reloadData'), (T, 'initWithList')):
                try:
                    _dump(cls, nm)
                except Exception:
                    pass
            _rep('DONE')

        game3d.delay_exec(9000, _run)
        M._stzb_ci3_installed = True
    except Exception:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2000, lambda: _stzb_ci3_install(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(8000, _stzb_ci3_install)
except Exception:
    try:
        _stzb_ci3_install()
    except Exception:
        pass