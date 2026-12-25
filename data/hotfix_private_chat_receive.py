# -*- coding: utf-8 -*-
# 修复私聊接收消息 user_name 为空导致 getRealPeerName 返回空、消息不展示。
# 客户端运行版本 convertChatDataVoForPersonalChat 返回的 user_name 为空，
# 这里在转换结果上按协议第 5 项（package[4]，发送方名字#uid）回填。
import sys as _pcr_sys
import threading as _pcr_threading


def _pcr_patch():
    try:
        mod = _pcr_sys.modules.get('chat.chat_define')
        if mod is None:
            return False
        if getattr(mod, '_pcr_private_conv_fixed', False):
            return True
        fn = getattr(mod, 'convertChatDataVoForPersonalChat', None)
        if not callable(fn):
            return False

        def _conv(*args, **kw):
            vo = fn(*args, **kw)
            try:
                if vo is not None and not getattr(vo, 'user_name', ''):
                    pkg = args[1] if len(args) > 1 else kw.get('package')
                    name = pkg[4] if isinstance(pkg, (list, tuple)) and len(pkg) > 4 else ''
                    if name:
                        try:
                            vo['user_name'] = name
                        except Exception:
                            setattr(vo, 'user_name', name)
            except Exception:
                pass
            return vo

        try:
            _conv.__name__ = getattr(fn, '__name__', 'convertChatDataVoForPersonalChat')
        except Exception:
            pass
        setattr(mod, 'convertChatDataVoForPersonalChat', _conv)
        setattr(mod, '_pcr_private_conv_fixed', True)
        return True
    except Exception:
        return False


def _pcr_scan(n=0):
    try:
        if _pcr_patch():
            return
        if n < 600:
            _pcr_threading.Timer(1.0, _pcr_scan, args=(n + 1,)).start()
    except Exception:
        pass


try:
    if not _pcr_patch():
        _pcr_threading.Timer(2.0, _pcr_scan).start()
except Exception:
    pass
