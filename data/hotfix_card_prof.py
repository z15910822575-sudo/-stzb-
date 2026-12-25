# -*- coding: utf-8 -*-
# _showResultBasicInfo（34ms）分段归因：只测量、不改任何行为。
# 对 triggerEvent / CardSummonData / HeroData / CfgData / m_resultHelper.setShowCardNums
# 逐个计时，>2ms 才上报，定位 34ms 的真实大头。
def _stzb_prof_install(attempt=0):
    try:
        import card_summon.card_summon_result_ui as M
        from card_summon.card_summon_result_ui import CardSummonResultUI as C
        if getattr(C, '_stzb_prof_installed', False):
            return
        import time as T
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
            tag = 'PROF'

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

        def _wrap_class(cls, name, label, min_ms=2.0):
            try:
                raw = cls.__dict__.get(name)
                if raw is None:
                    raw = getattr(cls, name)
                kind = 'm'
                if isinstance(raw, staticmethod):
                    kind = 'sm'
                    orig = raw.__func__
                elif isinstance(raw, classmethod):
                    kind = 'cm'
                    orig = raw.__func__
                else:
                    orig = raw
                if getattr(orig, '_stzb_prof_wrapped', False):
                    return False

                def _w(*a, **kw):
                    t0 = T.time()
                    r = orig(*a, **kw)
                    try:
                        ms = (T.time() - t0) * 1000.0
                        if ms >= min_ms:
                            _rep('%s %.1f' % (label, ms))
                    except Exception:
                        pass
                    return r

                _w._stzb_prof_wrapped = True
                if kind == 'sm':
                    setattr(cls, name, staticmethod(_w))
                elif kind == 'cm':
                    setattr(cls, name, classmethod(_w))
                else:
                    setattr(cls, name, _w)
                return True
            except Exception:
                return False

        # 模块级 triggerEvent（basicInfo 里是 LOAD_GLOBAL）
        try:
            _orig_tg = M.triggerEvent

            def _tg(*a, **kw):
                t0 = T.time()
                r = _orig_tg(*a, **kw)
                try:
                    ms = (T.time() - t0) * 1000.0
                    if ms >= 2.0:
                        _rep('G.triggerEvent %.1f' % ms)
                except Exception:
                    pass
                return r

            M.triggerEvent = _tg
        except Exception:
            pass

        for _cls_name, _meth in (
            ('CardSummonData', 'getExtractCardInfo'),
            ('CardSummonData', 'getExtractCardInfoByCfgId'),
            ('HeroData', 'getHeroCfgIDByUid'),
            ('CfgData', 'getTbCfgHero'),
            ('CfgData', 'getTbCfgCardExtract'),
        ):
            try:
                _cls = getattr(M, _cls_name, None)
                if _cls is not None:
                    _wrap_class(_cls, _meth, _cls_name[0:2] + '.' + _meth)
            except Exception:
                pass

        # m_resultHelper.setShowCardNums：首次拿到实例时按类型 wrap
        _seen = [False]
        _orig_src = C.showResultContent

        def showResultContent(self, *a, **kw):
            if not _seen[0]:
                try:
                    h = getattr(self, 'm_resultHelper', None)
                    if h is not None:
                        if _wrap_class(type(h), 'setShowCardNums', 'HELPER.setShowCardNums', 0.5):
                            _seen[0] = True
                except Exception:
                    pass
            return _orig_src(self, *a, **kw)

        C.showResultContent = showResultContent
        C._stzb_prof_installed = True
        _rep('installed')
    except Exception:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2000, lambda: _stzb_prof_install(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(9000, _stzb_prof_install)
except Exception:
    try:
        _stzb_prof_install()
    except Exception:
        pass
