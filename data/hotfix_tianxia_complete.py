# S1 天下完成后打开客户端原生完成界面。领奖仍由原生界面发送 872。
_stzb_tx_hooked = False


def _stzb_tx_field(row, key, default=0):
    if isinstance(row, dict):
        return row.get(key, default)
    return getattr(row, key, default)


def _stzb_tx_finished(data):
    rows = data.values() if isinstance(data, dict) else (data or [])
    result = {}
    for row in rows:
        try:
            if int(_stzb_tx_field(row, 'state')) == 1:
                base = int(_stzb_tx_field(row, 'progress_id')) % 1000
                if base:
                    result[base] = int(_stzb_tx_field(row, 'finish_time'))
        except (TypeError, ValueError):
            pass
    return result


def _stzb_tx_install(attempt=0):
    global _stzb_tx_hooked
    if _stzb_tx_hooked:
        return
    try:
        import game3d
        from world_progress import world_progress_mgr as mgr
        from world_progress.world_progress_complete_data import WorldProgressCompleteData
        from world_progress.world_progress_complete_ui import WorldProgressCompleteUI
        from core_framework.game_states.event_map import EventMap
        from db_data.cfg_data import CfgData
        from user.sys_param_data import SysParamData
        from user.user_data import UserData
        if not UserData.getInstance().userID:
            game3d.delay_exec(5.0, _stzb_tx_install)
            return
        if not SysParamData.isFirstSeason():
            return
        shown = set()
        autoplay = set()
        original = WorldProgressCompleteData.showWorldProgressCompleteUI
        original_window = WorldProgressCompleteUI._showWindow
        def show_window(self, *args, **kwargs):
            result = original_window(self, *args, **kwargs)
            base = int(self.m_progressId) % 1000
            if base in autoplay:
                autoplay.discard(base)
                def play():
                    try:
                        if self.isShowing():
                            self._onBoxClicked()
                    except Exception as exc:
                        print('[天下] 完成动画启动失败 %r' % (exc,))
                game3d.delay_exec(1.0, play)
            return result
        def remember_show(self, progress_id, *args, **kwargs):
            shown.add(int(progress_id) % 1000)
            return original(self, progress_id, *args, **kwargs)
        seen = [None]
        def show(base):
            try:
                if base in shown:
                    return
                cfg_id = CfgData.getValidProgressId(base)
                if cfg_id:
                    autoplay.add(base)
                    WorldProgressCompleteData.getInstance().showWorldProgressCompleteUI(cfg_id)
            except Exception as exc:
                print('[天下] 完成提示失败 %r' % (exc,))
        def updated(*args, **kwargs):
            current = _stzb_tx_finished(getattr(mgr, '_progressInfoData', None))
            if not current:
                return
            old = seen[0]
            seen[0] = current
            if old is None:
                # 最近完成但未领取的阶段可在重新登录后补显一次。
                now = UserData.getInstance().serverTime
                candidates = [b for b, t in current.items() if t and 0 <= now - t < 1800
                              and mgr.getRewardState(CfgData.getValidProgressId(b)) < 0]
                if candidates:
                    base = max(candidates, key=lambda b: current[b])
                    game3d.delay_exec(3.0, lambda: show(base))
                return
            added = [b for b in current if b not in old]
            for index, base in enumerate(sorted(added, key=lambda b: current[b])):
                game3d.delay_exec(0.7 + index * 3.0, lambda b=base: show(b))
        EventMap.getInstance().addEventListener(mgr.UPDATE_PROGRESS_INFO, updated)
        WorldProgressCompleteUI._showWindow = show_window
        WorldProgressCompleteData.showWorldProgressCompleteUI = remember_show
        _stzb_tx_hooked = True
        updated()
    except Exception as exc:
        if attempt < 30:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_tx_install(attempt + 1))
            except Exception:
                pass
        else:
            print('[天下] 完成提示初始化失败 %r' % (exc,))

try:
    import game3d
    game3d.delay_exec(2.0, _stzb_tx_install)
except Exception:
    pass
