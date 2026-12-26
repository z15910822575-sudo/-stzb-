# 武将卡框使用客户端原生命令号，附带命令名称供服务器识别版本。
def _stzb_card_border_install(attempt=0):
    try:
        from network.net_command_def import NetCommandDef
        from core_framework.network.net_mgr import NetMgr
        names = ('SEASON_HONOR_USE_CARD_BORDER', 'SEASON_HONOR_ACTIVE_CARD_BORDER',
                 'ROTATE_CARD_BORDER_ADD', 'ROTATE_CARD_BORDER_REMOVE',
                 'UNLOCK_HERO_ACHIEVE', 'HERO_ACHIEVE_FINISH_REWARD')
        commands = {}
        for name in names:
            cmd = getattr(NetCommandDef, name, None)
            if isinstance(cmd, int):
                commands[cmd] = name
        if len(commands) != len(names):
            raise RuntimeError('card border commands unavailable')
        if getattr(NetMgr, '_stzb_card_border_installed', False):
            return
        original = NetMgr.send
        def send(self, cmd, data, *args, **kwargs):
            if cmd in commands and isinstance(data, (list, tuple)):
                name = commands[cmd]
                achievement = name in ('UNLOCK_HERO_ACHIEVE', 'HERO_ACHIEVE_FINISH_REWARD')
                if len(data) == (3 if achievement else 2):
                    marker = '__stzb_hero_achieve_v1__' if achievement else '__stzb_card_border_v1__'
                    data = list(data) + [marker, name]
            return original(self, cmd, data, *args, **kwargs)
        from user.sys_param_data import SysParamData
        SysParamData.hero_achievement_active_status = classmethod(lambda cls: True)
        NetMgr.send = send
        NetMgr._stzb_card_border_installed = True
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_card_border_install, (attempt + 1,))
            timer.daemon = True
            timer.start()
try:
    import threading
    _stzb_card_border_timer = threading.Timer(2.0, _stzb_card_border_install)
    _stzb_card_border_timer.daemon = True
    _stzb_card_border_timer.start()
except Exception:
    pass

# 御龙卡框可从商城领取，也可从卡框页的商城解锁入口领取。
def _stzb_border_shop_install(attempt=0):
    try:
        from db_data.hero_data import HeroData
        from db_data.hero_cfg_data import HeroCfgData
        from card_display.border_scroll_list import BorderScrollList
        from core_framework.network.net_mgr import NetMgr
        from network.net_command_def import NetCommandDef
        if getattr(HeroData, '_stzb_border_shop_installed', False):
            return
        original_list = HeroData.getFrameList
        original_click = BorderScrollList._onOpClick
        original_update = BorderScrollList._updateSelectedInfo
        def frame_list(cls, hero_uid):
            frames = original_list(hero_uid)
            try:
                hero_pair = cls.getHeroInfo(hero_uid)
                info = hero_pair[0] if isinstance(hero_pair, tuple) else hero_pair
                cfg = HeroCfgData.getHeroCfgInfo(info.heroid) if info else None
                if not info or not cfg or cfg.quality != 4 or not isinstance(frames, list):
                    return frames
                judge = HeroCfgData.getBorderJudgeCfgId(info.heroid)
                owned = cls.hasGotFacadeByCfgId(101260, judge)
                in_army = bool(cls.getHeroArmyID(hero_uid))
                cur_border = info.card_border or 0
                if not owned:
                    state = 3
                elif in_army and (cls.isBorderInRotatePool(101260, judge) or cls.isFacadeInRotatePool(101260, judge)):
                    state = 8
                elif cur_border == 101260:
                    state = 1 if in_army else 0
                else:
                    state = 1
                frames = [x for x in frames if x[0] != 101260]
                frames.append((101260, state))
                # 蟠龙三个变体各自独立记录；官方列表按赛季可能显示未开放，
                # 已有对应卡框记录时应显示为可使用，不能按变体互相顶替。
                panlong_ids = (110997, 110998, 110999)
                panlong_states = {}
                for fid in panlong_ids:
                    if not cls.hasGotFacadeByCfgId(fid, judge):
                        continue
                    if in_army and (cls.isBorderInRotatePool(fid, judge) or cls.isFacadeInRotatePool(fid, judge)):
                        panlong_states[fid] = 8
                    elif cur_border == fid:
                        panlong_states[fid] = 1 if in_army else 0
                    else:
                        panlong_states[fid] = 1
                if panlong_states:
                    patched = []
                    seen = set()
                    for item in frames:
                        fid = item[0]
                        if fid in panlong_states:
                            patched.append((fid, panlong_states[fid]))
                            seen.add(fid)
                        else:
                            patched.append(item)
                    for fid in panlong_ids:
                        if fid in panlong_states and fid not in seen:
                            patched.append((fid, panlong_states[fid]))
                    frames = patched
            except Exception:
                pass
            return frames
        def click(self, index):
            try:
                entry = self.m_borderInfoList[index]
                if entry[0] == 101260 and entry[1] in (3, 5):
                    uid = self.m_owner.m_parent.heroUid
                    NetMgr.getInstance().send(NetCommandDef.SEASON_HONOR_USE_CARD_BORDER, [uid, 101260])
                    return
            except Exception:
                pass
            return original_click(self, index)
        def update(self, *args, **kwargs):
            result = original_update(self, *args, **kwargs)
            try:
                entry = self.m_borderInfoList[self.m_seleceIndx]
                if self.m_seleceIndx >= 0 and entry[0] == 101260 and entry[1] in (3, 5):
                    panel = self.m_scrollContainer.getParent().getChildByName('panel_state').getChildByName('panel_experience')
                    button = panel.getChildByName('btn_use')
                    button.setVisible(True)
                    button.setTitleText('商城解锁')
                    panel.getChildByName('lb_used').setVisible(False)
                    panel.getChildByName('lb_time').setVisible(False)
            except Exception:
                pass
            return result
        HeroData.getFrameList = classmethod(frame_list)
        BorderScrollList._onOpClick = click
        BorderScrollList._updateSelectedInfo = update
        HeroData._stzb_border_shop_installed = True
    except Exception:
        if attempt < 120:
            import threading
            timer = threading.Timer(2.0, _stzb_border_shop_install, (attempt + 1,))
            timer.daemon = True
            timer.start()
try:
    import threading
    _stzb_border_shop_timer = threading.Timer(2.0, _stzb_border_shop_install)
    _stzb_border_shop_timer.daemon = True
    _stzb_border_shop_timer.start()
except Exception:
    pass
