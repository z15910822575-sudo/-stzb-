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


def _cp_deliver(tag, body):
    import socket as _sk
    s = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
    try:
        s.settimeout(6)
        s.connect((_CP_HOST, _CP_PORT))
        req = ('GET /api/client_log?tag=' + _cp_q(tag) + '&msg=' + _cp_q(body) +
               ' HTTP/1.0\r\nHost: ' + _CP_HOST + ':' + str(_CP_PORT) +
               '\r\nConnection: close\r\n\r\n').encode('utf-8')
        s.sendall(req)
        s.recv(64)
    finally:
        s.close()


def _cp_start_sender():
    # Keep socket I/O off the game thread. A slow network must not spawn
    # more threads or accumulate an unlimited backlog of probe messages.
    import queue
    outbox = queue.Queue(maxsize=64)

    def drain():
        while True:
            item = outbox.get()
            try:
                _cp_deliver(*item)
            except Exception:
                pass
            finally:
                outbox.task_done()

    worker = threading.Thread(target=drain)
    worker.daemon = True
    worker.start()
    return outbox


try:
    if globals().get('_cp_outbox') is None:
        _cp_outbox = _cp_start_sender()
except Exception:
    _cp_outbox = None

_cp_dropped = 0
_cp_repeated = 0
_cp_seen = {}


def _cp_send(tag, text):
    global _cp_dropped
    try:
        # Reserve the last eight slots for exceptions, heartbeat and startup.
        if _cp_outbox is not None and (tag != 'REC_OPT' or _cp_outbox.qsize() < 56):
            _cp_outbox.put_nowait((tag, str(text)[:1400]))
            return True
    except Exception:
        pass
    _cp_dropped += 1
    return False


_cp_send('CP', 'probe loaded at hotfix head')


def _cp_report_exception(t, v, tb):
    global _cp_repeated
    # Store only a bounded signature. Keeping traceback objects would pin
    # whole scenes. Every exception still reaches the native hook below.
    frames = []
    cur = tb
    while cur is not None:
        code = cur.tb_frame.f_code
        frames.append((code.co_filename, code.co_name, cur.tb_lineno))
        cur = cur.tb_next
    key = (t, str(v)[:256], tuple(frames[-8:]))
    now = time.monotonic()
    last, repeats = _cp_seen.get(key, (None, 0))
    if last is not None and now - last < 10:
        _cp_seen[key] = (last, repeats + 1)
        _cp_repeated += 1
        return
    body = ''.join(traceback.format_exception(t, v, tb))
    prefix = 'repeat=%d ' % repeats if repeats else ''
    if _cp_send('CP:EXC', prefix + body[-(1400 - len(prefix)):]):
        if len(_cp_seen) >= 64 and key not in _cp_seen:
            del _cp_seen[next(iter(_cp_seen))]
        _cp_seen[key] = (now, 0)


def _cp_hook(t, v, tb):
    try:
        _cp_report_exception(t, v, tb)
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
            info = ['n=%d' % n, 'merged=%d' % _cp_repeated, 'dropped=%d' % _cp_dropped]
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
