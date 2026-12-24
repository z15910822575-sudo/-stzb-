# -*- coding: utf-8 -*-
# 五连抽回包后客户端会在 300ms 后无条件执行 CardSummonMainUI.refreshView 的
# _do_refresh：重新 reloadData + 重建整个招募页页签/列表。这个刷新发生在招募结果页
# 展示期间，玩家每次五连都会看到约 0.3 秒的卡顿。这里让非强制刷新在结果页
# 展示期间延后，只标记待刷新；关闭结果页时先 reloadData，原生的
# contentListComp.refreshView() 会紧接着用最新数据重建一次列表。
def _stzb_recruit_no_refresh_install(attempt=0):
    try:
        from card_summon.card_summon_main_ui import CardSummonMainUI
        from card_summon.card_summon_result_ui import CardSummonResultUI
        if getattr(CardSummonMainUI, '_stzb_no_refresh_installed', False):
            return
        import game3d
        from card_summon.card_summon_tab_list import CardSummonTabList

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
                self.reloadData()
                self.m_tabListComp.initWithList(self.m_categoryList)
                if result is not None and getattr(result, 'isShowing', False):
                    self.m_tabListComp.setEnabled(False)
                if self.m_selectedCategory not in (CardSummonTabList.TAB_INDEX_FOR_FAIR_SKILL,
                                                   CardSummonTabList.TAB_INDEX_FOR_EXPAND_PACKAGE):
                    if self.m_selectedCategory not in self.m_categoryList:
                        self.m_tabListComp.selectTab(0)
                    else:
                        self.m_contentListComp.refreshView(useCoroutine)
                self._setTipsStatusInfo()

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

        original_do_hide = CardSummonResultUI._doHideResultPage

        def _doHideResultPage(self, *args, **kwargs):
            result = original_do_hide(self, *args, **kwargs)
            try:
                main_ui = getattr(self, 'm_mainUI', None)
                if main_ui is not None and getattr(main_ui, '_stzb_pending_reload', False):
                    main_ui._stzb_pending_reload = False
                    main_ui.reloadData()
            except Exception:
                pass
            return result

        CardSummonResultUI._doHideResultPage = _doHideResultPage
        CardSummonMainUI._stzb_no_refresh_installed = True
    except Exception:
        if attempt < 60:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_recruit_no_refresh_install(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(1.0, _stzb_recruit_no_refresh_install)
except Exception:
    try:
        _stzb_recruit_no_refresh_install()
    except Exception:
        pass
