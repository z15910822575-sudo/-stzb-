# -*- coding: utf-8 -*-
# 攻城营垒委托及驻军列表操作。
def _stzb_camp_install(attempt=0):
    try:
        import time
        from network.net_command_def import NetCommandDef
        from core_framework.network.net_mgr import NetMgr
        from legion.attack_city_camp_data import AttackCityCampData
        from legion.legion_data import LegionData
        from legion.legion_gathered_army_list_ui import LegionGatheredArmyListUI
        if getattr(LegionGatheredArmyListUI, '_stzb_camp_installed', False):
            return
        NetCommandDef.SIEGE_CAMP_SET_ATTACK_WID = 96045
        snapshots = {}
        snapshot_at = {}
        last_request_at = {}
        old_response = AttackCityCampData._respondGatherArmyList
        def response(self, packet, *args, **kwargs):
            try:
                from user.user_data import UserData
                me = int(UserData.getInstance().userID or 0)
                rows = packet[1] or []
                own_rows = [r for r in rows if me and len(r) > 2 and int(r[2] or 0) == me]
                wid = int(packet[0])
                snapshots[wid] = (rows, own_rows, packet[4] if len(packet) > 4 else 0,
                                  packet[5] if len(packet) > 5 else False,
                                  packet[6] if len(packet) > 6 else False)
                snapshot_at[wid] = time.time()
                print("[SIEGE_CAMP] roster received total=%d self=%d" % (len(rows), len(own_rows)))
            except Exception:
                pass
            return old_response(self, packet, *args, **kwargs)
        AttackCityCampData._respondGatherArmyList = response

        # 集结按钮和队伍列表通过 LegionData 查询，营垒数据则由独立缓存保存。
        old_list = LegionData.getCurrentGatherArmyListAtWid
        def camp_list(self, wid, *args, **kwargs):
            try:
                info = snapshots.get(int(wid))
            except (TypeError, ValueError):
                info = None
            if info is None:
                return old_list(self, wid, *args, **kwargs)
            rows, own = info[:2]
            ordered = own + [r for r in rows if r not in own]
            return [int(r[0]) for r in ordered if r and int(r[0] or 0)]
        LegionData.getCurrentGatherArmyListAtWid = camp_list
        old_info = LegionData.getGatherArmyInfo
        def camp_info(self, npcCityID, armyID, *args, **kwargs):
            if npcCityID in snapshots:
                info = AttackCityCampData.getInstance().getGatherArmyInfo(npcCityID, armyID)
                if info is not None:
                    return info
            return old_info(self, npcCityID, armyID, *args, **kwargs)
        LegionData.getGatherArmyInfo = camp_info

        def local_army_count(wid, self_only=False):
            try:
                from db_data.db_data_change import AllTableData
                from user.user_data import UserData
                me = int(UserData.getInstance().userID or 0)
                if self_only and not me:
                    return None
                table = getattr(AllTableData, "army", None)
                if table is None:
                    return None
                count = 0
                for row in table.values():
                    if int(getattr(row, "reside_wid", 0) or 0) != int(wid):
                        continue
                    if not int(getattr(row, "base_heroid_u", 0) or 0):
                        continue
                    if int(getattr(row, "state", 0) or 0) not in (0, 5, 25):
                        continue
                    if self_only and int(getattr(row, "userid", 0) or 0) != me:
                        continue
                    count += 1
                return count
            except Exception:
                return None

        old_self_count = getattr(AttackCityCampData, "getSelfArmyNumInNpcCity", None)
        if callable(old_self_count):
            def self_count(self, wid, *args, **kwargs):
                try:
                    info = snapshots.get(int(wid))
                    listed = len(info[1]) if info is not None else None
                    local = local_army_count(wid, True)
                    if local is not None:
                        result = max(local, listed or 0)
                    elif listed is not None:
                        result = listed
                    else:
                        return old_self_count(self, wid, *args, **kwargs)
                    print("[SIEGE_CAMP] self count local=%s list=%s result=%s" % (local, listed, result))
                    return result
                except Exception:
                    return old_self_count(self, wid, *args, **kwargs)
            AttackCityCampData.getSelfArmyNumInNpcCity = self_count
        old_all_count = getattr(AttackCityCampData, "getAllArmyNumInNpcCity", None)
        if callable(old_all_count):
            def all_count(self, wid, *args, **kwargs):
                try:
                    info = snapshots.get(int(wid))
                    listed = len(info[0]) if info is not None else None
                    local = local_army_count(wid, False)
                    if local is not None:
                        result = max(local, listed or 0)
                    elif listed is not None:
                        result = listed
                    else:
                        return old_all_count(self, wid, *args, **kwargs)
                    print("[SIEGE_CAMP] all count local=%s list=%s result=%s" % (local, listed, result))
                    return result
                except Exception:
                    return old_all_count(self, wid, *args, **kwargs)
            AttackCityCampData.getAllArmyNumInNpcCity = all_count

        def draw(self):
            try:
                import cc
                from cocosui import Button
                wid = int(self.m_wid)
                now = time.time()
                if now - snapshot_at.get(wid, 0) >= 10 and now - last_request_at.get(wid, 0) >= 5:
                    last_request_at[wid] = now
                    try:
                        AttackCityCampData.getInstance().requestGatherArmyList(wid)
                    except Exception:
                        pass
                if not getattr(self, "m_isUnionAttackCityCamp", False):
                    return
                info = snapshots.get(wid)
                if not info:
                    return
                rows, own_rows, target, active, officer = info
                own = own_rows[0] if own_rows else None
                root = self.widgetContent
                old = getattr(self, '_stzb_camp_buttons', [])
                for button in old:
                    button.removeFromParent()
                self._stzb_camp_buttons = []
                for button in getattr(self, '_stzb_camp_choices', []):
                    button.removeFromParent()
                self._stzb_camp_choices = []
                size = root.getContentSize()
                def refresh(*unused):
                    AttackCityCampData.getInstance().requestGatherArmyList(wid)
                def button_at(label, x, action, y=48):
                    b = Button.create()
                    b.setTitleText(label)
                    b.setTitleFontSize(24)
                    b.setContentSize(cc.Size(200, 48))
                    b.setPosition(cc.Vec2(x, y))
                    def touch(sender, event):
                        if event == 2:
                            action()
                    b.addTouchEventListener(touch)
                    root.addChild(b, 100)
                    self._stzb_camp_buttons.append(b)
                def send(cmd, args):
                    NetMgr.getInstance().send(cmd, args, netCallback=refresh)
                # 空营垒也提供选队入口。使用普通调动协议，服务端校验政令与营位。
                def choose_army():
                    try:
                        from db_data.db_data_change import AllTableData
                        from user.user_data import UserData
                        me = int(UserData.getInstance().userID or 0)
                        table = getattr(AllTableData, 'army', None)
                        if table is None or not me:
                            raise RuntimeError('army table unavailable')
                        candidates = []
                        for row in table.values():
                            aid = int(getattr(row, 'armyid', 0) or 0)
                            if not aid or int(getattr(row, 'userid', 0) or 0) != me:
                                continue
                            if not int(getattr(row, 'base_heroid_u', 0) or 0):
                                continue
                            if int(getattr(row, 'state', 0) or 0) not in (0, 5):
                                continue
                            if int(getattr(row, 'reside_wid', 0) or 0) == wid:
                                continue
                            candidates.append(aid)
                        candidates = sorted(set(candidates))
                        for b in getattr(self, '_stzb_camp_choices', []):
                            b.removeFromParent()
                        self._stzb_camp_choices = []
                        for i, aid in enumerate(candidates[:8]):
                            b = Button.create()
                            b.setTitleText('集结第%d队' % (aid % 10 or i + 1))
                            b.setTitleFontSize(20)
                            b.setContentSize(cc.Size(130, 42))
                            b.setPosition(cc.Vec2(size.width * (i + 1) / (min(len(candidates), 8) + 1), 160))
                            def touch(sender, event, army=aid):
                                if event == 2:
                                    NetMgr.getInstance().send(61, [wid, army], netCallback=refresh)
                            b.addTouchEventListener(touch)
                            root.addChild(b, 101)
                            self._stzb_camp_choices.append(b)
                        if not candidates:
                            print('[SIEGE_CAMP] no eligible armies')
                    except Exception as error:
                        print('[SIEGE_CAMP] army selection: %r' % (error,))
                if getattr(self, 'm_isUnionAttackCityCamp', False):
                    button_at('选择部队集结', size.width * .5, choose_army, 105)
                if own:
                    def toggle(index):
                        flags = [bool(own[43]), bool(own[44])]
                        flags[index] = not flags[index]
                        send(96046, [wid, int(own[0]), int(flags[0]), int(flags[1])])
                    button_at(('守军委托：开' if own[43] else '守军委托：关'), size.width * .25, lambda: toggle(0))
                    button_at(('攻城委托：开' if own[44] else '攻城委托：关'), size.width * .55, lambda: toggle(1))
                if officer and target:
                    button_at(('停止攻城' if active else '发起攻城'), size.width * .82,
                              lambda: send(96045, [int(target), 0 if active else 1]))
            except Exception as error:
                print('[SIEGE_CAMP] controls unavailable %r' % (error,))
        old_reload = LegionGatheredArmyListUI._reloadData
        def reload(self, *args, **kwargs):
            result = old_reload(self, *args, **kwargs)
            draw(self)
            return result
        LegionGatheredArmyListUI._reloadData = reload
        LegionGatheredArmyListUI._stzb_camp_installed = True
    except Exception as error:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_camp_install, (attempt + 1,))
            timer.daemon = True
            timer.start()
try:
    import threading
    _stzb_camp_timer = threading.Timer(2.0, _stzb_camp_install)
    _stzb_camp_timer.daemon = True
    _stzb_camp_timer.start()
except Exception:
    pass
