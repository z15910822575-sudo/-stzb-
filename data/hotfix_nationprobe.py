# -*- coding: utf-8 -*-
_NPROBE_ROWS = [[17978651640940, 0, 9, 0, '系统公告', '[39,"战丨牛掰","国家","天下第一","不韦",767,103,"国号29"]', 1797865164, 0, '天下第一', 1001, [None, []], 0, 1, 0, 0, '', 0, 0, '', 0, 0, '0', 0, 0, '', 0, 0, 0, 0, '', 0, '', 0, 0, 0, 0, '', '', '', 0, '系统公告', 0, 0, 0, 0, '', 0], [17978650773220, 0, 9, 0, '系统公告', '[37,"战丨牛掰","国家","天下第一","不韦",767,103,"国号29",1]', 1797865077, 0, '天下第一', 1001, [None, []], 0, 1, 0, 0, '', 0, 0, '', 0, 0, '0', 0, 0, '', 0, 0, 0, 0, '', 0, '', 0, 0, 0, 0, '', '', '', 0, '系统公告', 0, 0, 0, 0, '', 0]]
def _stzb_nationprobe_run():
    lines = []
    try:
        import main.rolling_notice_manager as rnm
        M = rnm.RollingNoticeManager.getInstance()
        g = rnm.RollingNoticeManager._onSendNotice.__globals__
        L = g.get('Language')
        for i in [0, 1, 2, 3, 5, 27, 28, 29, 30]:
            try:
                lines.append('LANG %d=%r' % (i, getattr(L, 'USER_GAME_INFO_TIPS_%d' % i, '<missing>')))
            except Exception as e:
                lines.append('LANGERR %d %r' % (i, e))
        if M is not None:
            orig = M._checkItemToShow
            M._checkItemToShow = lambda *a, **k: None
            tests = [[0, '测试玩家'], [1, '测试玩家', 7], [2, '测试玩家', '关羽'],
                [5, '国家', '天下第一', '首次占领', '城池', '不韦 (Lv.5)', 11],
                [28, '国家', '天下第一', '首次占领', '不韦', 5, 11],
                [29, '国家', '天下第一', '首次占领', '不韦', 5]]
            for p in tests:
                try:
                    before = len(M.m_noticesItems)
                    M._onSendNotice(p)
                    new = M.m_noticesItems[before:]
                    if new:
                        it = new[0]
                        lines.append('PAY %r => %r' % (p, getattr(it, 'm_content', None)))
                    else:
                        lines.append('PAY %r => <no item>' % (p,))
                    del M.m_noticesItems[before:]
                except Exception as e:
                    lines.append('PAYERR %r => %r' % (p, e))
            M._checkItemToShow = orig
        try:
            import chat.chat_define as cd
            for r in _NPROBE_ROWS:
                for st in [0, 8, 9, 10]:
                    rr = list(r); rr[2] = st
                    try:
                        vo = cd.convertChatDataVo(1, rr)
                        lines.append('CHAT st=%d => %r' % (st, (vo.get('content') if isinstance(vo, dict) else repr(vo))[:220]))
                    except Exception as e:
                        lines.append('CHATERR st=%d %r' % (st, e))
        except Exception as e:
            lines.append('CHATIMPORT %r' % (e,))
        _stzb_dev_report_result('nationprobe', '\n'.join(lines)[:3600])
    except Exception as e:
        try: _stzb_dev_report_result('nationprobeerr', repr(e))
        except Exception: pass
try:
    import threading as _npth
    _npth.Timer(30.0, _stzb_nationprobe_run).start()
except Exception:
    pass
