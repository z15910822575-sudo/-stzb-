# -*- coding: utf-8 -*-
# FriendChatLiteUI（点头像→发送消息弹出的精简聊天窗）诊断 v2：
# 自带 socket 上报到 /api/client_log（内置 _stzb_report/_stzb_dev_report_result 在 Py3 下不可靠）。
# 1) 持续扫描 sys.modules 找到 FriendChatLiteUI 类并上报模块名/成员；
# 2) 包装类里所有函数，异常时上报完整堆栈；只读不改业务。
import sys as _fc_sys
import time as _fc_time
import traceback as _fc_tb
import threading as _fc_threading

_FC_CLS = [None]
_FC_HOST = '38.76.211.134'
_FC_PORT = 11752
_FC_FOUND = [False]


def _fc_q(value):
    out = []
    for ch in value:
        o = ord(ch)
        if (48 <= o <= 57) or (65 <= o <= 90) or (97 <= o <= 122) or ch in '-_.~':
            out.append(ch)
        else:
            for b in ch.encode('utf-8', 'replace'):
                out.append('%%%02X' % b)
    return ''.join(out)


def _fc_send(tag, text):
    def _run():
        try:
            import socket as _sk
            sock = _sk.socket(_sk.AF_INET, _sk.SOCK_STREAM)
            try:
                sock.settimeout(5)
                sock.connect((_FC_HOST, _FC_PORT))
                path = '/api/client_log?tag=' + _fc_q(str(tag)) + '&msg=' + _fc_q(str(text)[:1900])
                req = ('GET ' + path + ' HTTP/1.0\r\nHost: ' + _FC_HOST + ':' + str(_FC_PORT) +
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
        _fc_threading.Thread(target=_run).start()
    except Exception:
        pass


def _fc_rep(tag, text):
    s = str(text)
    # URL 编码后中文最多膨胀 9 倍，单包控制在 450 字以内，避免超过 Node 头大小上限被静默丢弃
    for i in range(0, min(len(s), 9000), 450):
        _fc_send('FC_' + tag, s[i:i + 450])


def _fc_find():
    hits = []
    for name, mod in list(_fc_sys.modules.items()):
        if mod is None:
            continue
        try:
            cls = getattr(mod, 'FriendChatLiteUI', None)
        except Exception:
            cls = None
        if isinstance(cls, type):
            hits.append((name, cls))
    if hits:
        return hits[0]
    # 类名不同但模块名带 friend_chat / friendchat 时，记录模块目录
    for name, mod in list(_fc_sys.modules.items()):
        low = str(name).lower()
        if ('friend_chat' in low or 'friendchat' in low) and mod is not None:
            try:
                names = [n for n in dir(mod) if 'Chat' in n or 'chat' in n or 'UI' in n]
            except Exception:
                names = []
            return ('__moduledir__:' + str(name), names)
    return None, None


def _fc_wrap(cls, key, fn):
    def _wrapped(*a, **kw):
        try:
            return fn(*a, **kw)
        except Exception:
            try:
                _fc_rep('ERR_' + str(key), _fc_tb.format_exc()[-1800:])
            except Exception:
                pass
            raise
    try:
        _wrapped.__name__ = getattr(fn, '__name__', str(key))
    except Exception:
        pass
    return _wrapped


def _fc_scan(n=0):
    try:
        name, cls = _fc_find()
        if isinstance(cls, type) and name and not str(name).startswith('__moduledir__'):
            if _FC_CLS[0] is not cls:
                _FC_CLS[0] = cls
                try:
                    _fc_rep('PATH', str(getattr(_fc_sys.modules.get(str(name)), '__file__', '?')))
                except Exception:
                    pass
                info = ['MODULE=' + str(name), 'MRO=' + repr([c.__name__ for c in cls.__mro__])]
                members = []
                for k, v in list(vars(cls).items()):
                    try:
                        if callable(v):
                            members.append(k)
                        else:
                            members.append('%s=%r' % (k, v)[:100])
                    except Exception:
                        members.append(k)
                info.append('MEMBERS=' + repr(members)[:1700])
                _fc_rep('CLS', '\n'.join(info))
                for k, v in list(vars(cls).items()):
                    if callable(v):
                        try:
                            setattr(cls, k, _fc_wrap(cls, k, v))
                        except Exception:
                            pass
            if n % 15 == 0:
                _fc_rep('FOUND', 'scan n=%d cls=%s' % (n, name))
        elif name and not _FC_FOUND[0]:
            _FC_FOUND[0] = True
            _fc_rep('MODDIR', '%s %r' % (name, cls))
        elif isinstance(cls, list):
            pass
        else:
            if n % 20 == 0:
                _fc_rep('SCANNING', 'n=%d not found yet' % n)
    except Exception:
        try:
            _fc_rep('SCANERR', _fc_tb.format_exc()[-1000:])
        except Exception:
            pass
    if n < 900:
        try:
            _fc_threading.Timer(2.0, _fc_scan, args=(n + 1,)).start()
        except Exception:
            pass


try:
    _fc_rep('BOOT', 'friend chat probe v2 head')
    _fc_threading.Timer(2.0, _fc_scan).start()
except Exception:
    pass
