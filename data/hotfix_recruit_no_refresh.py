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

        # ---------- 阶段时间戳（卡顿定位：点击→回包→动画→卡出现） ----------
        _STAGE = {}
        _click_ts = [0.0]
        _NET = {'send301': 0.0, 'push_n': 0, 'push_ms': 0.0}

        def _mark(name):
            try:
                _STAGE[name] = _stzb_rt.time()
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
                try:
                    if not showing and not _warmed[0] and not _warm_pending[0]:
                        _warm_pending[0] = True

                        def _warm_later():
                            _warm_pending[0] = False
                            _warm_anim_assets()

                        game3d.delay_exec(600, _warm_later)
                except Exception:
                    pass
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
                _mark('spec_go')
                _t0 = _stzb_rt.time()
                try:
                    _orig_spec_fn(self, *a, **kw)
                except Exception:
                    pass
                _ms = (_stzb_rt.time() - _t0) * 1000.0
                if _ms >= 8.0:
                    _rep('evt=specExec ms=%.1f' % _ms)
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
                if main_ui is not None and getattr(main_ui, '_stzb_res_dirty', False):
                    main_ui._stzb_res_dirty = False

                    def _hide_res():
                        tt0 = _stzb_rt.time()
                        try:
                            main_ui.updateResourceContent()
                        except Exception:
                            pass
                        tms = (_stzb_rt.time() - tt0) * 1000.0
                        if tms >= 4.0:
                            _rep('evt=hideRes ms=%.1f' % tms)

                    try:
                        game3d.delay_exec(40, _hide_res)
                    except Exception:
                        _hide_res()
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
            t0 = _stzb_rt.time()
            try:
                _orig_card_num(self)
            except Exception:
                return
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
                _mark(label)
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

        # ---------- 预热结果页动画资源（错开点击→卡出现窗口） ----------
        _warmed = [False]
        _warm_pending = [False]

        def _warm_anim_assets():
            if _warmed[0]:
                return
            _warmed[0] = True
            _t0 = _stzb_rt.time()
            try:
                import cc as _ccmod
                from animation.animation_const_new import AnimationConst as _ACN
                from animation.animation_mgr_new import AnimationMgr as _AMN2
                _cs = _ccmod.CSLoader.getInstance()
                _am = _AMN2.getInstance()
                for _nm in ('Ka_Kuang_Light_Blue', 'Ka_Kuang_Light_Red', 'Chou_Ka'):
                    try:
                        _path = _am.getAnimationFilePath(getattr(_ACN, _nm))
                        _cs.createNodeWithFlatBuffersFile(_path)
                        _cs.createTimeline(_path)
                    except Exception:
                        pass
                try:
                    _cs.createTimeline('ui/3d_recruit_card_summon_result.csb')
                except Exception:
                    pass
                try:
                    _wp = _ccmod.Node()
                    for _nm2 in ('Ka_Kuang_Light_Blue', 'Ka_Kuang_Light_Red', 'Chou_Ka'):
                        try:
                            _am.playAnimationLoop(getattr(_ACN, _nm2), _wp, 0, 0, 0.5, 0.5, 1.0, 0, False, 0, False, None, None, None, 1.0, False, True)
                        except Exception:
                            pass
                except Exception:
                    pass
                _ms = (_stzb_rt.time() - _t0) * 1000.0
                if _ms >= 8.0:
                    _rep('evt=warmAnim ms=%.1f' % _ms)
            except Exception:
                pass

        # ---------- 动画链路分段探针 ----------
        try:
            from card_summon.summon_result_helper import SummonResultHelper as _SRH
            for _nm in ('_playBgAnim', 'playCardFlyAnim', 'playHighQualityAnim', 'playStarAnim',
                        '_playRefreshAnim2', '_playRefreshAnim3', 'startRefreshAnim',
                        '_onCardAnimFinish', 'startEnterBagAnim'):
                _wrap_probe(_SRH, _nm, 'srh.' + _nm)
        except Exception:
            pass
        try:
            from animation.animation_mgr_new import AnimationMgr as _AMN3
            _wrap_probe(_AMN3, 'playAnimationLoop', 'anim.loop')
            _wrap_probe(_AMN3, 'playAnimationOnce', 'anim.once')
        except Exception:
            pass
        try:
            from ui.rare_card_get_anim import RareCardGetAnim as _RCG
            _wrap_probe(_RCG, 'playGetCardAnim', 'rare.getCard')
            _wrap_probe(_RCG, '_playFirstAnim', 'rare.first')
        except Exception:
            pass
        try:
            from card_summon.card_summon_result_ui import CardSummonResultUI as _CRU
            _wrap_probe(_CRU, 'showShareBtnContent', 'res.showShare')
            _wrap_probe(_CRU, 'hideResultPage', 'res.hide')
        except Exception:
            pass
        try:
            from card_summon.card_summon_main_ui import CardSummonMainUI as _CMU
            _wrap_probe(_CMU, '_playCardAnim', 'main.playCardAnim')
            _wrap_probe(_CMU, '_playFadeInAnim', 'main.playFadeIn')
            _wrap_probe(_CMU, 'onShowingResult', 'main.onShowingResult')
        except Exception:
            pass
        try:
            from card_summon.summon_result_helper import SummonResultHelper as _SRH2
            _wrap_probe(_SRH2, 'setShowCardNums', 'srh.setShowCardNums')
        except Exception:
            pass

        # ---------- 点击→回包耗时 ----------
        try:
            from card_summon.card_op_request import CardOpRequest as _COR2
            _orig_req = _COR2.requestSummonCard
            _orig_resp = _COR2._respondCardSummon

            def requestSummonCard(self, *a, **kw):
                _click_ts[0] = _stzb_rt.time()
                _mark('req')
                return _orig_req(self, *a, **kw)

            def _respondCardSummon(self, *a, **kw):
                _mark('resp')
                _t0 = _stzb_rt.time()
                _r = _orig_resp(self, *a, **kw)
                _ms = (_stzb_rt.time() - _t0) * 1000.0
                _ct = ((_stzb_rt.time() - _click_ts[0]) * 1000.0) if _click_ts[0] else -1.0
                if _ms >= 6.0 or _ct >= 80.0:
                    _rep('evt=respondCardSummon ms=%.1f clickToResp=%.1f' % (_ms, _ct))
                _click_ts[0] = 0.0
                return _r

            _COR2.requestSummonCard = requestSummonCard
            _COR2._respondCardSummon = _respondCardSummon
        except Exception:
            pass

        # ---------- 网络收发耗时（点击发送 301 → 90005 推送处理 → 301 回包） ----------
        try:
            from core_framework.network.net_mgr import NetMgr as _NM
            from core_framework.network.net_observer import NetObserver as _NO
            _orig_send = _NM.send
            _orig_post = _NO.post

            def _send(self, iCmd, *a, **kw):
                if iCmd == 301:
                    _NET['send301'] = _stzb_rt.time()
                    _NET['push_n'] = 0
                    _NET['push_ms'] = 0.0
                    _NET['apply_ms'] = 0.0
                    _mark('send301')
                return _orig_send(self, iCmd, *a, **kw)

            def _post(self, cid, msg, *a, **kw):
                _t0 = _stzb_rt.time()
                _r = _orig_post(self, cid, msg, *a, **kw)
                _dt = (_stzb_rt.time() - _t0) * 1000.0
                if cid == 90005 and _NET['send301']:
                    _NET['push_n'] += 1
                    _NET['push_ms'] += _dt
                    _mark('post90005')
                    if _dt >= 6.0:
                        _rep('evt=post90005 ms=%.1f n=%d' % (_dt, _NET['push_n']))
                elif cid == 301 and _NET['send301']:
                    _mark('post301')
                    _tot = (_stzb_rt.time() - _NET['send301']) * 1000.0
                    _rep('evt=net301 sendToRecv=%.1f postMs=%.1f pushN=%d pushMs=%.1f apply=%.1f' % (_tot, _dt, _NET['push_n'], _NET['push_ms'], _NET.get('apply_ms', 0.0)))
                    _NET['send301'] = 0.0
                elif _dt >= 20.0:
                    _rep('evt=postSlow cid=%s ms=%.1f' % (cid, _dt))
                return _r

            _NM.send = _send
            _NO.post = _post
        except Exception:
            pass

        # ---------- 90005（DB 行更新）逐表/逐监听器耗时分析 ----------
        try:
            from db_data.db_data_change import DbDataChange as _DDC
            _orig_dwt = _DDC._dealwithTableUpdate
            _orig_cdn = _DDC.changeDataNew

            def _lname(fn):
                try:
                    sf = getattr(fn, '__self__', None)
                    nm = getattr(fn, '__name__', '') or 'fn'
                    if sf is not None:
                        return (sf.__class__.__name__ + '.' + nm)[:44]
                    return nm[:44]
                except Exception:
                    return 'fn'

            def _changeDataNew(self, newPacket, *a, **kw):
                _t0 = _stzb_rt.time()
                _r = _orig_cdn(self, newPacket, *a, **kw)
                if _NET['send301']:
                    _NET['apply_ms'] = _NET.get('apply_ms', 0.0) + (_stzb_rt.time() - _t0) * 1000.0
                return _r

            def _dealwithTableUpdate(self, packet, needConvertTableName, *a, **kw):
                if (not _NET['send301']) or (not isinstance(packet, (list, tuple))) or (not packet):
                    return _orig_dwt(self, packet, needConvertTableName, *a, **kw)
                _all0 = _stzb_rt.time()
                _cnt = 0
                _detail = []
                for _ent in list(packet):
                    _cnt += 1
                    _r0 = _stzb_rt.time()
                    _saved = []
                    _lparts = []
                    _tname = '?'
                    try:
                        _raw = _ent[1]
                        if needConvertTableName:
                            _conv = self._convertTableName(_raw)
                            _tname = _conv[0] if isinstance(_conv, (list, tuple)) else _raw
                        else:
                            _tname = _raw
                    except Exception:
                        _tname = '?'
                    try:
                        _ct = _ent[0]
                        _mdict = getattr(self, 'm_updateTableListeners', None)
                        if _mdict:
                            for _g in list(_mdict.keys()):
                                _td = _mdict.get(_g) or {}
                                _ldct = _td.get(_tname)
                                if not _ldct:
                                    continue
                                _lds = _ldct.get(_ct)
                                if not _lds:
                                    continue
                                for _k in list(_lds.keys()):
                                    _fn = _lds.get(_k)
                                    if not callable(_fn):
                                        continue
                                    _nm = _lname(_fn)

                                    def _mk(_fn=_fn, _nm=_nm):
                                        def _w(*aa, **kk):
                                            _tt = _stzb_rt.time()
                                            try:
                                                return _fn(*aa, **kk)
                                            finally:
                                                try:
                                                    _dd = (_stzb_rt.time() - _tt) * 1000.0
                                                    if _dd >= 6.0:
                                                        _lparts.append('%s=%.0f' % (_nm, _dd))
                                                except Exception:
                                                    pass
                                        return _w

                                    _w = _mk()
                                    try:
                                        _lds[_k] = _w
                                        _saved.append((_lds, _k, _fn, _w))
                                    except Exception:
                                        pass
                        _orig_dwt(self, [_ent], needConvertTableName, *a, **kw)
                    finally:
                        for _d, _k, _fn, _w in _saved:
                            try:
                                if _k in _d and _d.get(_k) is _w:
                                    _d[_k] = _fn
                            except Exception:
                                pass
                    _dms = (_stzb_rt.time() - _r0) * 1000.0
                    if _dms >= 4.0 or _lparts:
                        _detail.append('%s:%.0f%s' % (str(_tname)[:24], _dms, ('[' + ','.join(_lparts[:6]) + ']') if _lparts else ''))
                _tot = (_stzb_rt.time() - _all0) * 1000.0
                if _tot >= 8.0:
                    _rep('evt=dbSplit total=%.0f rows=%d detail=%s' % (_tot, _cnt, ' '.join(_detail)[:700]))
                return None

            _DDC.changeDataNew = _changeDataNew
            _DDC._dealwithTableUpdate = _dealwithTableUpdate
        except Exception:
            pass

        # ---------- 结果页展示期间跳过隐藏的主界面刷新（关闭结果页时补刷） ----------
        _orig_card_num = CardSummonMainUI.updateCardNumContent
        _orig_update_res = CardSummonMainUI.updateResourceContent

        def _result_showing(self):
            _r = getattr(self, 'm_resultViewComp', None)
            try:
                return bool(_r is not None and getattr(_r, 'isShowing', False))
            except Exception:
                return False

        def updateCardNumContent(self, *a, **kw):
            if _result_showing(self):
                # 结果页展示期间不能丢弃刷新（抽卡途中右下角计数必须实时变化），
                # 但也不逐条 90005 同步全表扫描：合并成 50ms 一次，仍在结果页内生效。
                self._stzb_card_count_dirty = True
                if not getattr(self, '_stzb_card_count_holder', None):
                    try:
                        self._stzb_card_count_holder = game3d.delay_exec(50, lambda: _flush_card_count(self))
                    except Exception:
                        _flush_card_count(self)
                return
            return _orig_card_num(self, *a, **kw)

        def updateResourceContent(self, *a, **kw):
            if _result_showing(self):
                self._stzb_res_dirty = True
                return
            return _orig_update_res(self, *a, **kw)

        CardSummonMainUI.updateCardNumContent = updateCardNumContent
        CardSummonMainUI.updateResourceContent = updateResourceContent

        # ---------- 主线程卡顿看门狗（招募相关窗口内 >120ms 间隙上报） ----------
        _gap_last = [_stzb_rt.time()]

        def _gap_tick():
            try:
                _now = _stzb_rt.time()
                _gap = (_now - _gap_last[0]) * 1000.0
                _gap_last[0] = _now
                if _gap >= 120.0:
                    _recent = []
                    for _k, _v in _STAGE.items():
                        _dt = (_now - _v) * 1000.0
                        if 0.0 <= _dt <= 1500.0:
                            _recent.append('%s@%.0f' % (_k, _dt))
                    if _recent:
                        _recent.sort()
                        _rep('evt=frameGap ms=%.1f recent=%s' % (_gap, ','.join(_recent)))
                game3d.delay_exec(33, _gap_tick)
            except Exception:
                pass

        try:
            game3d.delay_exec(33, _gap_tick)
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