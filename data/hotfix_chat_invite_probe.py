# -*- coding: utf-8 -*-
# 招募邀请(subtype 62)诊断 v5：只记录异常现场并反汇编出错行附近，不重试，避免卡住聊天窗口
import threading

_REP0 = globals().get('_stzb_dev_report_result')

def _inv_report(tag, text):
    try:
        if _REP0:
            _REP0(tag, str(text)[:3400])
    except Exception:
        pass

def _inv_install():
    try:
        import time
        from chat.chat_cell.chat_cell_item.chat_cell_item_recruit_invite import ChatCellItemRecruitInvite
    except Exception:
        # 启动早期可能有循环导入，稍后重试
        try:
            _INV_TRIES = globals().get('_INV_TRIES', 0) + 1
            globals()['_INV_TRIES'] = _INV_TRIES
            if _INV_TRIES <= 12:
                threading.Timer(1.5, _inv_install).start()
            else:
                import traceback
                _inv_report('invwrap5-err-%d' % int(time.time()*1000), traceback.format_exc()[-1200:])
        except Exception:
            pass
        return
    try:
        _orig = ChatCellItemRecruitInvite.set_cell_content

        def _wrapped(self, chat_info, *args, **kwargs):
            try:
                return _orig(self, chat_info, *args, **kwargs)
            except Exception:
                import sys, traceback
                try:
                    tb = sys.exc_info()[2]
                    info = {}
                    line = '?'
                    while tb is not None:
                        f = tb.tb_frame
                        if f.f_code.co_name == 'set_cell_content':
                            line = str(tb.tb_lineno)
                            for k, v in f.f_locals.items():
                                if k in ('self', '__class__'):
                                    continue
                                try:
                                    if isinstance(v, (int, float, bool, str, list, tuple, dict, type(None))):
                                        info[k] = repr(v)[:180]
                                    else:
                                        info[k] = '<%s>' % type(v).__name__
                                except Exception:
                                    info[k] = '<?>'
                        tb = tb.tb_next
                    _inv_report('invcell5-err-%d' % int(time.time()*1000),
                                'line=%s\nlocs=%r\ncontent=%r' % (line, info, getattr(chat_info, 'content', None)))
                except Exception:
                    _inv_report('invcell5-locerr-%d' % int(time.time()*1000), traceback.format_exc()[-1200:])
                # 尝试反汇编出错行附近
                try:
                    import dis, io
                    buf = io.StringIO()
                    code = getattr(_orig, '__code__', None)
                    if code is not None:
                        for ins in dis.get_instructions(_orig):
                            ln = getattr(ins, 'starts_line', None)
                            pos = getattr(ins, 'positions', None)
                            lno = getattr(pos, 'lineno', None) if pos is not None else None
                            if lno is None:
                                lno = ln
                            if lno is not None and 55 <= lno <= 70:
                                buf.write('%s %s %r\n' % (lno, ins.opname, ins.argval))
                    _inv_report('invcell5-dis-%d' % int(time.time()*1000), buf.getvalue()[:3200])
                except Exception:
                    _inv_report('invcell5-dierr-%d' % int(time.time()*1000), traceback.format_exc()[-1200:])
                return None

        ChatCellItemRecruitInvite.set_cell_content = _wrapped
        _inv_report('invwrap5-ok-%d' % int(time.time()*1000), 'installed')
    except Exception:
        import traceback
        _inv_report('invwrap5-err-%d' % int(time.time()*1000), traceback.format_exc()[-1500:])

threading.Timer(1.5, _inv_install).start()