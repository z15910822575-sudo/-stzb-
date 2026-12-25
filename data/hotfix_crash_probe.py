# -*- coding: utf-8 -*-
# 崩溃/卡点取证探针：未捕获异常 + 5 秒心跳，socket 线程上报（内置 _stzb_report 在 Py3 下已坏）
import sys
import threading
import time
import traceback

_CP_HOST = '38.76.211.134'
_CP_PORT = 11752


def _cp_q(v):
    out = []
    for ch in v:
        o = ord(ch)
        if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
            out.append(ch)
        else:
            try:
                for b in ch.encode('utf-8', 'replace'):
                    out.append('%%%02X' % b)
            except Exception:
                pass
    return ''.join(out)


def _cp_send(tag, text):
    body = str(text)[:1400]

    def _run():
        try:
            import socket as _sk
            s = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
            try:
                s.settimeout(6)
                s.connect((_CP_HOST, _CP_PORT))
                req = ('GET /api/client_log?tag=' + _cp_q(tag) + '&msg=' + _cp_q(body) +
                       ' HTTP/1.0\r\nHost: ' + _CP_HOST + ':' + str(_CP_PORT) +
                       '\r\nConnection: close\r\n\r\n').encode('utf-8')
                s.sendall(req)
                try:
                    s.recv(64)
                except Exception:
                    pass
            finally:
                try:
                    s.close()
                except Exception:
                    pass
        except Exception:
            pass

    try:
        t = threading.Thread(target=_run)
        t.daemon = True
        t.start()
    except Exception:
        pass


_cp_send('CP', 'probe loaded at hotfix head')


def _cp_hook(t, v, tb):
    try:
        _cp_send('CP:EXC', ''.join(traceback.format_exception(t, v, tb))[-1400:])
    except Exception:
        pass
    try:
        sys.__excepthook__(t, v, tb)
    except Exception:
        pass


try:
    sys.excepthook = _cp_hook
except Exception:
    pass


def _cp_beat():
    n = 0
    while n < 150:
        n += 1
        try:
            time.sleep(5)
            info = ['n=%d' % n]
            try:
                info.append('thr=%d' % threading.active_count())
            except Exception:
                pass
            try:
                marks = []
                for m in ('main.main_ui', 'game_scene3d.map_scene.map_scene',
                          'game_scene3d.map_scene.component.component_map_input',
                          'card_summon.card_summon_main_ui'):
                    marks.append('%s=%d' % (m.split('.')[-1], 1 if m in sys.modules else 0))
                info.append(' '.join(marks))
            except Exception:
                pass
            try:
                import game3d as _g3
                for attr in ('scene', 'current_scene', 'm_scene', 'sceneName'):
                    if hasattr(_g3, attr):
                        try:
                            info.append('%s=%r' % (attr, getattr(_g3, attr)))
                        except Exception:
                            pass
            except Exception:
                pass
            _cp_send('CP:BEAT', ' '.join(info))
        except Exception:
            pass


try:
    _cp_t = threading.Thread(target=_cp_beat)
    _cp_t.daemon = True
    _cp_t.start()
except Exception:
    pass
