# -*- coding: utf-8 -*-
# [RPTS] 折叠战报组定向排查探针（只打印，不改逻辑；全部 try/except 兜底）。
# 观察点：
#   1) setSeriesReportOpenState 是否被点击触发、入参、sim_data/uid/sub_list/isInCache
#   2) processReportProfile 处理哪条战报时抛异常（CMD10 回包逐条处理无 try）
#   3) 列表项 setData 渲染时是否抛异常
# 排查完直接删掉本文件在 routes-game.js 的引入即可。


def _rpts_find_cls(cands, clsname):
    import importlib
    import sys
    for mn in cands:
        try:
            m = importlib.import_module(mn)
            c = getattr(m, clsname, None)
            if isinstance(c, type):
                return c
        except Exception:
            pass
    for m in list(sys.modules.values()):
        try:
            c = getattr(m, clsname, None)
            if isinstance(c, type):
                return c
        except Exception:
            pass
    return None


def _rpts_install():
    Helper = _rpts_find_cls(['report.report_profile_helper'], 'ReportProfileHelper')
    PData = _rpts_find_cls(['report.report_profile_data'], 'ReportProfileData')
    if Helper is None or PData is None:
        return False
    if getattr(PData, '_rpts_hooked', False):
        return True

    try:
        orig_set = Helper.setSeriesReportOpenState

        def _rpts_set(self, index, is_open):
            info = {'index': index, 'is_open': is_open}
            try:
                bid = self.getBattleIdByIndex(index)
                info['bid'] = bid
                sim = self.getSimDataByBattleId(bid) if bid is not None else None
                if sim is None:
                    info['sim'] = None
                else:
                    info['uid'] = getattr(sim, 'uid', None)
                    info['isSub'] = getattr(sim, 'isSub', None)
                    info['serverSubCount'] = getattr(sim, 'serverSubCount', None)
                    sub = self.m_seriesDict.get(info['uid'])
                    info['sub'] = list(sub) if sub is not None else None
                    info['in_cache'] = PData.getInstance().isInCache(list(sub or []), self.getServerId(), self.m_reportType)
                info['group_len'] = len(getattr(self, 'm_battleIdGroup', []) or [])
                info['open_n'] = len(getattr(self, 'm_seriesOpenSet', set()) or ())
            except Exception:
                import traceback
                info['probe_err'] = traceback.format_exc().replace('\n', ' | ')[:800]
            print('[RPTS] setSeries %r' % (info,))
            try:
                r = orig_set(self, index, is_open)
            except Exception:
                import traceback
                print('[RPTS] setSeries EXC: ' + traceback.format_exc().replace('\n', ' | ')[:1500])
                raise
            try:
                print('[RPTS] setSeries DONE idx=%r is_open=%r group_len=%r open=%r' % (
                    index, is_open, len(self.m_battleIdGroup), list(getattr(self, 'm_seriesOpenSet', ()))))
            except Exception:
                pass
            return r

        Helper.setSeriesReportOpenState = _rpts_set
    except Exception as e:
        print('[RPTS] patch setSeries fail: %r' % (e,))

    try:
        orig_proc = PData.processReportProfile

        def _rpts_proc(self, v):
            try:
                return orig_proc(self, v)
            except Exception:
                import traceback
                print('[RPTS] processReportProfile EXC bid=%r' % (getattr(v, 'battle_id', None),))
                print('[RPTS] tb ' + traceback.format_exc().replace('\n', ' | ')[:2000])
                raise

        PData.processReportProfile = _rpts_proc
    except Exception as e:
        print('[RPTS] patch processReportProfile fail: %r' % (e,))

    try:
        ItemBase = _rpts_find_cls(['report.report_profile_item'], 'ReportProfileItemBase')
        ItemPersonal = _rpts_find_cls(['report.report_profile_item'], 'ReportProfileItemPersonal')
        done = set()
        for cls in (ItemBase, ItemPersonal):
            if cls is None or cls in done:
                continue
            done.add(cls)
            orig_sd = getattr(cls, 'setData', None)
            if not callable(orig_sd):
                continue

            def _mk(o, nm):
                def _sd(self, *a, **kw):
                    try:
                        return o(self, *a, **kw)
                    except Exception:
                        import traceback
                        print('[RPTS] item.setData EXC cls=%s idx=%r bid=%r' % (nm, getattr(self, 'm_index', None), getattr(self, 'm_battleId', None)))
                        print('[RPTS] tb ' + traceback.format_exc().replace('\n', ' | ')[:2000])
                        raise
                return _sd

            setattr(cls, 'setData', _mk(orig_sd, cls.__name__))
    except Exception as e:
        print('[RPTS] patch item fail: %r' % (e,))

    PData._rpts_hooked = True
    print('[RPTS] hooked')
    return True


def _rpts_try(n=0):
    try:
        if _rpts_install():
            return
    except Exception as e:
        print('[RPTS] try fail: %r' % (e,))
    if n < 45:
        try:
            import threading
            threading.Timer(2.0, _rpts_try, args=(n + 1,)).start()
        except Exception:
            pass


try:
    import threading
    threading.Timer(4.0, _rpts_try, args=(0,)).start()
except Exception as e:
    print('[RPTS] schedule fail: %r' % (e,))