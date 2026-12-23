
# Classic season settlement uses the client's own video and word animations.
import time as _stzb_season_time

_STZB_SEASON_VIDEOS = {
    1: 'cg/season_reward/zhengfu.mp4',
    2: 'cg/season_reward/geju.mp4',
    3: 'cg/season_reward/luanshi.mp4'
}


def _stzb_season_video_ready(rank):
    # VideoLayer closes immediately when its minifile has not been downloaded.
    try:
        from core_framework.update.mini_game_update_manager import (
            MiniGameUpdateManager, MiniGameUpdateErrorCode)
        manager = MiniGameUpdateManager.getInstance()
        path = _STZB_SEASON_VIDEOS[rank]
        cache = manager.m_minifile_list_on_cdn_cache_dict
        key = 'res/' + path
        if not manager.isInited() or not isinstance(cache, dict) or key not in cache:
            _stzb_season_diag('video-resource-wait',
                              'inited=%s cache=%s registered=%s' %
                              (manager.isInited(), isinstance(cache, dict),
                               isinstance(cache, dict) and key in cache))
            return False
        ready, code, pending = manager.preStartIdle([path])
        if ready and not pending:
            _stzb_season_diag('video-resource-ready')
            return True
        if not ready and code == MiniGameUpdateErrorCode.PRESTART_ERROR_ALL_UPDATED_NEW:
            _stzb_season_diag('video-resource-ready')
            return True
        state = _stzb_season_state
        now = _stzb_season_time.time()
        if not ready or not pending:
            _stzb_season_diag('video-download-wait',
                              'ready=%s code=%s pending=%d' %
                              (ready, code, len(pending or [])))
            return False
        if state['download_path'] == path and now - state['download_at'] < 60:
            return False
        state['download_path'], state['download_at'] = path, now
        def completed():
            try:
                keys = [name if name.startswith('res/') else 'res/' + name
                        for name in pending]
                manager.updateDownloadedInfo([cache[key] for key in keys if key in cache])
                state['download_path'] = None
                _stzb_season_diag('video-downloaded')
            except Exception:
                pass
        # Use the foreground queue so an idle portrait download cannot starve playback.
        manager.start(pending, None, completed, 0, False, pending)
        _stzb_season_diag('video-download-requested',
                          'pending=%d downloading=%s' %
                          (len(pending), manager.m_current_is_downloading))
    except Exception as exc:
        _stzb_season_diag('video-resource-error', type(exc).__name__ + ': ' + str(exc))
    return False


def _stzb_season_make_window():
    from transfer_season.transfer_reward.season_reward_ui_base import (
        SeasonRewardUIBase, RewardPackageData)

    class SettlementAnimation(SeasonRewardUIBase):
        def __init__(self):
            SeasonRewardUIBase.__init__(self)
            self._stzb_token = None
            self._stzb_started = False
            self._stzb_closing = False
            self._stzb_skipped = False
            self._stzb_play_at = 0

        def Init(self, rank, token):
            self._stzb_token = token
            self._stzb_started = False
            self._stzb_closing = False
            self.m_cgBannerType = {
                1: RewardPackageData.BANNER_ZHENGFU,
                2: RewardPackageData.BANNER_GEJU,
                3: RewardPackageData.BANNER_LUANSHI
            }[rank]
            self.m_nowSelectTab = self.Tab_Union
            self.m_cgPersonal = False
            self.m_cgIsWinlose = False
            SeasonRewardUIBase.Init(self)

        def _playFadeInAction(self):
            try:
                self._stzb_play_at = _stzb_season_time.time()
                self._playVideoContent()
                self._stzb_started = bool(self.m_cg)
                if self._stzb_started:
                    _stzb_season_diag('video-started')
                    try:
                        from utils.ui_util import UIUtil
                        button = self.widgetRoot('panel_video/Button_skip')
                        button.setVisible(True)
                        UIUtil.addWigetTouchEndListener(button, self._skipVideo)
                    except Exception:
                        pass
            except Exception as exc:
                _stzb_season_diag('video-error', type(exc).__name__ + ': ' + str(exc))
                print('[STZB SEASON] native playback failed: %r' % (exc,))
                self.oncgEnd()

        def _recordCgPlayStatus(self, bannerType):
            # The server records this particular season and character.
            pass

        def _skipVideo(self, *args):
            if self.m_cg:
                self._stzb_skipped = True
            return SeasonRewardUIBase._skipVideo(self, *args)

        def removeCg(self):
            if self.m_cg:
                try:
                    SeasonRewardUIBase.removeCg(self)
                finally:
                    self.m_cg = None

        def oncgEnd(self, *args):
            if self._stzb_closing:
                return
            self._stzb_closing = True
            self.closeWindow()

        def onClose(self):
            self._stzb_closing = True
            try:
                self.removeCg()
                SeasonRewardUIBase.onClose(self)
            finally:
                _stzb_season_state['active'] = False
                _stzb_season_state['window'] = None
                played = (self._stzb_started and
                          (self._stzb_skipped or
                           _stzb_season_time.time() - self._stzb_play_at >= 1.0))
                if played:
                    _stzb_season_state['pending'] = (
                        _stzb_season_state['uid'], self._stzb_token)
                    _stzb_season_ack(self._stzb_token)
                    try:
                        from sound.sound_mgr import SoundMgr
                        SoundMgr.getInstance().stopMusic()
                        SoundMgr.getInstance().playNormalBgm()
                    except Exception:
                        pass
                else:
                    _stzb_season_state['failed_at'] = _stzb_season_time.time()
                    _stzb_season_state['failures'] += 1
                    _stzb_season_state['shown'] = None
                    _stzb_season_diag('video-closed-early')

    return SettlementAnimation


_stzb_season_state = {'active': False, 'shown': None, 'window': None,
                      'pending': None, 'uid': 0, 'diagnostics': set(),
                      'download_path': None, 'download_at': 0, 'ack_token': None,
                      'ack_at': 0, 'failed_at': 0, 'failures': 0, 'attempt_token': None,
                      'next_check': 0, 'loop_running': False, 'armed_at': 0}


def _stzb_season_diag(stage, detail=''):
    # Report each stage once per launch. Never include the role ID or token.
    if stage in _stzb_season_state['diagnostics']:
        return
    _stzb_season_state['diagnostics'].add(stage)
    print('[STZB SEASON] ' + stage + (': ' + str(detail)[:300] if detail else ''))
    try:
        _stzb_report('SEASON_ANIM', stage + (': ' + str(detail)[:600] if detail else ''))
    except Exception:
        pass


def _stzb_season_ack(token):
    state = _stzb_season_state
    now = _stzb_season_time.time()
    if state['ack_token'] == token and now - state['ack_at'] < 5:
        return
    state['ack_token'], state['ack_at'] = token, now
    try:
        from core_framework.network.net_mgr import NetMgr
        NetMgr.getInstance().send(3758, [
            '__stzb_season_animation_ack_v1__', token])
    except Exception as exc:
        print('[STZB SEASON] acknowledgement failed: %r' % (exc,))


def _stzb_season_tick():
    try:
        now = _stzb_season_time.time()
        if now < _stzb_season_state['next_check']:
            return
        _stzb_season_state['next_check'] = now + 3
        from db_data.db_data_change import AllTableData
        from user.user_data import UserData
        from core_framework.ui.ui_manager import UIManager
        uid = int(UserData.getInstance().userID or 0)
        row = AllTableData.sys_user_config.get(2147000001)
        if not uid or not row:
            if uid:
                _stzb_season_diag('no-row')
            _stzb_season_state['pending'] = None
            return
        _stzb_season_diag('row-ready')
        if _stzb_season_state['active']:
            return
        rank = int(row.num_val)
        parts = str(row.str_val).split(':')
        if (rank not in (1, 2, 3) or len(parts) != 3 or
                not parts[0].isdigit() or parts[1] != str(uid) or
                len(parts[2]) != 32 or
                any(c not in '0123456789abcdef' for c in parts[2])):
            return
        token = parts[2]
        if _stzb_season_state['attempt_token'] != token:
            _stzb_season_state['attempt_token'] = token
            _stzb_season_state['failures'] = 0
            _stzb_season_state['failed_at'] = 0
        pending = _stzb_season_state['pending']
        if pending and pending == (uid, token):
            _stzb_season_ack(token)
            return
        if _stzb_season_state['shown'] == token:
            return
        state = _stzb_season_state
        if state['failures'] and (state['failures'] >= 3 or
                _stzb_season_time.time() - state['failed_at'] < 30):
            return
        if not _stzb_season_video_ready(rank):
            return
        import cc
        if (not cc.Director.getInstance().getRunningScene() or
                UIManager.getInstance().isExistSuspendUI()):
            return
        # UIBase.showWindow is an instance method. Init must run before it.
        window = _stzb_season_make_window()()
        window.Init(rank, token)
        _stzb_season_state['window'] = window
        _stzb_season_state['uid'] = uid
        _stzb_season_state['active'] = True
        _stzb_season_state['shown'] = token
        try:
            window.showWindow()
            _stzb_season_diag('window-opened')
        except Exception:
            _stzb_season_state['active'] = False
            _stzb_season_state['window'] = None
            raise
    except Exception as exc:
        _stzb_season_diag('presentation-error', type(exc).__name__ + ': ' + str(exc))
    finally:
        try:
            import game3d
            game3d.delay_exec(3.0, _stzb_season_tick)
        except Exception:
            _stzb_season_state['loop_running'] = False


def _stzb_season_begin():
    if _stzb_season_state['loop_running']:
        return
    _stzb_season_state['loop_running'] = True
    _stzb_season_diag('loop-started')
    _stzb_season_tick()


def _stzb_season_arm():
    state = _stzb_season_state
    now = _stzb_season_time.time()
    if state['loop_running'] or now - state['armed_at'] < 10:
        return
    try:
        import game3d
        state['armed_at'] = now
        game3d.delay_exec(2.0, _stzb_season_begin)
    except Exception:
        state['armed_at'] = 0


def _stzb_season_start(attempt=0):
    try:
        from core_framework.network.net_observer import NetObserver
        if getattr(NetObserver, '_stzb_season_hook', False):
            return
        original = NetObserver.post
        def post(self, cid, msg, *args, **kwargs):
            try:
                return original(self, cid, msg, *args, **kwargs)
            finally:
                if cid in (90005, 5026, 5028):
                    _stzb_season_arm()
        NetObserver.post = post
        NetObserver._stzb_season_hook = True
        _stzb_season_diag('network-hook-installed')
    except Exception:
        # Retry installation only until the network observer is available.
        if attempt < 60:
            try:
                import threading
                timer = threading.Timer(2.0, _stzb_season_start, args=(attempt + 1,))
                timer.daemon = True
                timer.start()
            except Exception:
                pass


_stzb_season_start()
