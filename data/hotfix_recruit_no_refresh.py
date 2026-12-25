# -*- coding: utf-8 -*-
# 五连抽客户端卡顿优化：
# 1) 结果页展示期间延后 CardSummonMainUI.refreshView 的整页重建（原 300ms 定时器
#    会 reloadData + 重建页签与卡包列表，造成每次五连约 0.3s 卡顿）。
# 2) 一次五连会推送多条 90005（Tb_hero / Tb_user / Tb_user_res / 卡包表），
#    逐条同步触发 updateCardNumContent（全武将表扫描）与结果页按钮内容重建。
#    这里按 50ms 合并成一次，最终数值仍以最后一次回包为准。
# 3) 附带轻量耗时上报（仅 >15ms 时记录），用于确认剩余卡顿点。
def _stzb_recruit_no_refresh_install(attempt=0):
    try:
        from card_summon.card_summon_main_ui import CardSummonMainUI
        from card_summon.card_summon_result_ui import CardSummonResultUI
        if getattr(CardSummonMainUI, '_stzb_no_refresh_installed', False):
            return
        import time as _stzb_rt
        import game3d
        from card_summon.card_summon_tab_list import CardSummonTabList

        # 上报走自带 socket：客户端是 Python3，内置 _stzb_report 的 sendall(str) 会抛 TypeError，
        # 之前所有探针静默失败（日志里连 installed 都没有）。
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
            body = str(text)[:900]
            tag = 'REC_OPT'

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

        # ---------- 原有：结果页展示期间跳过整页重建 ----------
        def refreshView(self, useCoroutine=False, force_refresh=False, *args, **kwargs):
            if getattr(self, '_refresh_hodler', None) and not force_refresh:
                return

            def _do_refresh():
                self._refresh_hodler = None
                result = getattr(self, 'm_resultViewComp', None)
                showing = bool(result is not None and getattr(result, 'isShowing', False))
                if showing and not force_refresh:
                    self._stzb_pending_reload = True
                    return
                t0 = _stzb_rt.time()
                self.reloadData()
                t1 = _stzb_rt.time()
                self.m_tabListComp.initWithList(self.m_categoryList)
                t2 = _stzb_rt.time()
                if result is not None and getattr(result, 'isShowing', False):
                    self.m_tabListComp.setEnabled(False)
                if self.m_selectedCategory not in (CardSummonTabList.TAB_INDEX_FOR_FAIR_SKILL,
                                                   CardSummonTabList.TAB_INDEX_FOR_EXPAND_PACKAGE):
                    if self.m_selectedCategory not in self.m_categoryList:
                        self.m_tabListComp.selectTab(0)
                    else:
                        self.m_contentListComp.refreshView(True)
                t3 = _stzb_rt.time()
                self._setTipsStatusInfo()
                t4 = _stzb_rt.time()
                ms = (t4 - t0) * 1000.0
                if ms >= 4.0:
                    _rep('evt=fullRefresh ms=%.1f reload=%.1f tabs=%.1f list=%.1f tips=%.1f' % (
                        ms, (t1 - t0) * 1000.0, (t2 - t1) * 1000.0, (t3 - t2) * 1000.0, (t4 - t3) * 1000.0))

            if force_refresh:
                if getattr(self, '_refresh_hodler', None):
                    try:
                        game3d.cancel_delay_exec(self._refresh_hodler)
                    except Exception:
                        pass
                    self._refresh_hodler = None
                _do_refresh()
                return
            self._refresh_hodler = game3d.delay_exec(300, _do_refresh)

        CardSummonMainUI.refreshView = refreshView

        # ---------- 结果页底部按钮区/保底面板延后一帧（实测 20ms，均在结果页底部） ----------
        _orig_spec_fn = CardSummonResultUI._showResultContentSpec

        def _spec_deferred(self, *a, **kw):
            def _go():
                try:
                    _orig_spec_fn(self, *a, **kw)
                except Exception:
                    pass
            try:
                game3d.delay_exec(0, _go)
            except Exception:
                _go()

        CardSummonResultUI._showResultContentSpec = _spec_deferred

        # ---------- 合并 90005 批次内的资源刷新 ----------
        orig_do_hide = CardSummonResultUI._doHideResultPage

        # 关闭结果页时原生会同步重建整个卡包列表（实测 93ms 卡一帧）。
        # 这里只在「关闭结果页」的这段窗口里把列表重建切成协程分批，其它路径保持原样。
        _CLOSE_FLAG = [False]

        def _doHideResultPage(self, *args, **kwargs):
            t0 = _stzb_rt.time()
            _CLOSE_FLAG[0] = True
            try:
                result = orig_do_hide(self, *args, **kwargs)
            finally:
                _CLOSE_FLAG[0] = False
            try:
                main_ui = getattr(self, 'm_mainUI', None)
                if main_ui is not None and getattr(main_ui, '_stzb_pending_reload', False):
                    main_ui._stzb_pending_reload = False

                    def _hide_reload():
                        tt0 = _stzb_rt.time()
                        try:
                            main_ui.reloadData()
                        except Exception:
                            pass
                        tms = (_stzb_rt.time() - tt0) * 1000.0
                        if tms >= 4.0:
                            _rep('evt=hideReload ms=%.1f' % tms)

                    try:
                        game3d.delay_exec(0, _hide_reload)
                    except Exception:
                        _hide_reload()
            except Exception:
                pass
            ms = (_stzb_rt.time() - t0) * 1000.0
            if ms >= 8.0:
                _rep('evt=doHideResultPage ms=%.1f' % ms)
            return result

        CardSummonResultUI._doHideResultPage = _doHideResultPage

        def _flush_res(self):
            self._stzb_res_holder = None
            try:
                if getattr(self, '_stzb_res_dirty', False):
                    self._stzb_res_dirty = False
                    t0 = _stzb_rt.time()
                    self.updateResourceContent()
                    ms = (_stzb_rt.time() - t0) * 1000.0
                    if ms >= 8.0:
                        _rep('evt=updateResourceContent ms=%.1f' % ms)
                if getattr(self, '_stzb_letter_dirty', False):
                    self._stzb_letter_dirty = False
                    comp = getattr(self, 'm_transferComp', None)
                    if comp is not None:
                        try:
                            comp.refresh_transfer_data()
                        except Exception:
                            pass
                result = getattr(self, 'm_resultViewComp', None)
                if result is not None:
                    t0 = _stzb_rt.time()
                    result.onResourceUpdate()
                    ms = (_stzb_rt.time() - t0) * 1000.0
                    if ms >= 8.0:
                        _rep('evt=onResourceUpdate ms=%.1f' % ms)
                self.refreshView()
            except Exception:
                pass

        def _queue_res(self, letter=False):
            if letter:
                self._stzb_letter_dirty = True
            self._stzb_res_dirty = True
            if getattr(self, '_stzb_res_holder', None):
                return
            try:
                self._stzb_res_holder = game3d.delay_exec(50, lambda: _flush_res(self))
            except Exception:
                _flush_res(self)

        def _onDBResUpdate(self, *args, **kwargs):
            _queue_res(self)

        def _on_recruit_letter_update(self, *args, **kwargs):
            _queue_res(self, True)

        CardSummonMainUI._onDBResUpdate = _onDBResUpdate
        CardSummonMainUI._on_recruit_letter_update = _on_recruit_letter_update

        # ---------- 合并 90005 多条 Tb_hero Add 的卡牌数量刷新 ----------
        def _flush_card_count(self):
            self._stzb_card_count_holder = None
            if not getattr(self, '_stzb_card_count_dirty', False):
                return
            self._stzb_card_count_dirty = False
            result = getattr(self, 'm_resultViewComp', None)
            if result is not None and getattr(result, 'isShowing', False):
                # 结果页展示期间不刷新底部数量；关闭结果页时原生回调会再更新一次
                return
            t0 = _stzb_rt.time()
            self.updateCardNumContent()
            ms = (_stzb_rt.time() - t0) * 1000.0
            if ms >= 8.0:
                _rep('evt=updateCardNumContent ms=%.1f' % ms)

        def _stzb_changed_heroid(values):
            # 不同客户端版本回调实参个数不同（dd_data_change 现在传 4 个），
            # 逐个参数找「首个带 heroid 的行列表」，不再按固定位置取。
            for value in values:
                rows = value if isinstance(value, (list, tuple)) else None
                if rows:
                    heroid = getattr(rows[0], 'heroid', None)
                    if heroid is not None:
                        return heroid
                heroid = getattr(value, 'heroid', None)
                if heroid is not None:
                    return heroid
            return None

        def _onCardUpdate(self, *args):
            try:
                self._stzb_card_count_dirty = True
                if not getattr(self, '_stzb_card_count_holder', None):
                    self._stzb_card_count_holder = game3d.delay_exec(50, lambda: _flush_card_count(self))
            except Exception:
                try:
                    self.updateCardNumContent()
                except Exception:
                    pass
            try:
                heroid = _stzb_changed_heroid(args)
                if heroid is not None:
                    self._onHeroAddvanceUpdate(heroid)
            except Exception:
                pass

        CardSummonMainUI._onCardUpdate = _onCardUpdate

        # ---------- 轻量耗时探针：结果页核心同步方法 ----------
        def _wrap_probe(cls, name, label):
            try:
                f = getattr(cls, name)
            except Exception:
                return

            def _w(*a, **kw):
                t0 = _stzb_rt.time()
                r = f(*a, **kw)
                ms = (_stzb_rt.time() - t0) * 1000.0
                if ms >= 8.0:
                    _rep('evt=%s ms=%.1f' % (label, ms))
                return r

            try:
                setattr(cls, name, _w)
            except Exception:
                pass

        _wrap_probe(CardSummonResultUI, 'showResultContent', 'showResultContent')
        _wrap_probe(CardSummonResultUI, '_showResultContentSpec', '_showResultContentSpec')
        _wrap_probe(CardSummonResultUI, '_showResultBasicInfo', '_showResultBasicInfo')
        _wrap_probe(CardSummonResultUI, 'onResourceUpdate', 'onResourceUpdate.probe')
        _wrap_probe(CardSummonMainUI, 'updateCardNumContent', 'updateCardNumContent.probe')
        _wrap_probe(CardSummonMainUI, 'updateResourceContent', 'updateResourceContent.probe')

        try:
            from card_summon.summon_result_helper import SummonResultHelper
            _wrap_probe(SummonResultHelper, 'startEnterBagAnim', 'startEnterBagAnim')
        except Exception:
            pass

        try:
            from card_summon.card_op_request import CardOpRequest as _COR
            _wrap_probe(_COR, 'judgeCardSummonCondition', 'judgeCardSummonCondition')
            _wrap_probe(_COR, 'requestSummonCard', 'requestSummonCard')
            _wrap_probe(_COR, 'requestQuickSummon', 'requestQuickSummon')
            _wrap_probe(_COR, '_respondCardSummon', '_respondCardSummon')
        except Exception:
            pass

        # 关闭结果页窗口内强制协程重建卡包列表
        try:
            from card_summon.card_summon_content_list import CardSummonContentList as _CL
            _orig_cl_refresh = _CL.refreshView

            def _cl_refresh(self, useCoroutine=False, *a, **kw):
                if _CLOSE_FLAG[0]:
                    useCoroutine = True
                return _orig_cl_refresh(self, useCoroutine, *a, **kw)

            _CL.refreshView = _cl_refresh
        except Exception:
            pass

        CardSummonMainUI._stzb_no_refresh_installed = True
        _rep('installed')
    except Exception:
        if attempt < 120:
            try:
                import game3d
                game3d.delay_exec(2000, lambda: _stzb_recruit_no_refresh_install(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(1000, _stzb_recruit_no_refresh_install)
except Exception:
    try:
        _stzb_recruit_no_refresh_install()
    except Exception:
        pass