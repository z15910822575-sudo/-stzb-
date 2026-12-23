"""Exercise the hotfix control flow with a minimal stand-in for the native UI."""
import importlib.util
import pathlib
import sys
import types
import unittest
from unittest.mock import patch

ROOT = pathlib.Path(__file__).resolve().parents[1]


class ClientTest(unittest.TestCase):
    def test_network_arms_scheduler_once(self):
        calls = []
        class Observer:
            def post(self, cid, msg):
                calls.append(('post', cid))
                return 7
        observer = types.ModuleType('core_framework.network.net_observer')
        observer.NetObserver = Observer
        game = types.ModuleType('game3d')
        game.delay_exec = lambda delay, fn: calls.append(('schedule', fn))
        with patch.dict(sys.modules, {observer.__name__: observer, 'game3d': game}):
            spec = importlib.util.spec_from_file_location('season_hotfix', ROOT/'data/hotfix_season_animation.py')
            hot = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(hot)
            self.assertEqual(Observer().post(90005, []), 7)
            Observer().post(5026, [])
            self.assertEqual(len([x for x in calls if x[0] == 'schedule']), 1)

    def test_video_download_before_open(self):
        path = 'cg/season_reward/zhengfu.mp4'
        entry = object()
        calls = []
        manager = types.SimpleNamespace(
            m_minifile_list_on_cdn_cache_dict={'res/' + path: entry},
            m_current_is_downloading=False, isInited=lambda: True,
            preStartIdle=lambda paths: (True, 0, paths),
            start=lambda paths, progress, done, kind, updated, pending: calls.append(done),
            updateDownloadedInfo=lambda entries: calls.append(entries))
        native = types.ModuleType('core_framework.update.mini_game_update_manager')
        native.MiniGameUpdateManager = types.SimpleNamespace(getInstance=lambda: manager)
        native.MiniGameUpdateErrorCode = types.SimpleNamespace(PRESTART_ERROR_ALL_UPDATED_NEW=9)
        game = types.ModuleType('game3d')
        game.delay_exec = lambda *args: None
        with patch.dict(sys.modules, {native.__name__: native, 'game3d': game}):
            spec = importlib.util.spec_from_file_location('season_hotfix', ROOT/'data/hotfix_season_animation.py')
            hot = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(hot)
            self.assertFalse(hot._stzb_season_video_ready(1))
            self.assertFalse(hot._stzb_season_video_ready(1))
            self.assertEqual(len(calls), 1)
            calls[0]()
            self.assertEqual(calls[1], [entry])
            manager.preStartIdle = lambda paths: (True, 0, [])
            self.assertTrue(hot._stzb_season_video_ready(1))
            manager.preStartIdle = lambda paths: (False, 9, [])
            self.assertTrue(hot._stzb_season_video_ready(1))

    def test_play_ack_and_retry(self):
        calls = []
        def module(name, **attrs):
            m = types.ModuleType(name)
            m.__dict__.update(attrs)
            return m
        class Base:
            Tab_Union = 1
            def __init__(self):
                self.m_cg = None
            def Init(self):
                pass
            def _playVideoContent(self):
                self.m_cg = object()
                calls.append(('video', self.m_cgBannerType))
                self._recordCgPlayStatus(self.m_cgBannerType)
            def removeCg(self):
                calls.append(('remove',))
            def onClose(self):
                pass
            def closeWindow(self):
                self.onClose()
            def widgetRoot(self, path):
                raise KeyError(path)
            def showWindow(self):
                # UIBase.showWindow is an instance method with no arguments.
                self._playFadeInAction()
                windows.append(self)
        class Rank:
            BANNER_ZHENGFU, BANNER_GEJU, BANNER_LUANSHI = 1, 2, 3
        class Net:
            @classmethod
            def getInstance(cls):
                return cls()
            def send(self, cmd, args):
                calls.append(('send', cmd, args))
        class User:
            userID = 42
            @classmethod
            def getInstance(cls):
                return cls()
        class Manager:
            @classmethod
            def getInstance(cls):
                return cls()
            def isExistSuspendUI(self):
                return False
        windows = []
        token = 'a' * 32
        row = types.SimpleNamespace(num_val=2, str_val='1:42:' + token)
        table = types.SimpleNamespace(sys_user_config={2147000001: row})
        director = types.SimpleNamespace(getRunningScene=lambda: object())
        mods = {
            'transfer_season.transfer_reward.season_reward_ui_base':
                module('native', SeasonRewardUIBase=Base, RewardPackageData=Rank),
            'db_data.db_data_change': module('db', AllTableData=table),
            'user.user_data': module('user', UserData=User),
            'core_framework.ui.ui_manager': module('ui', UIManager=Manager),
            'core_framework.network.net_mgr': module('net', NetMgr=Net),
            'cc': module('cc', Director=types.SimpleNamespace(getInstance=lambda: director)),
            'game3d': module('game3d', delay_exec=lambda *a: None),
        }
        with patch.dict(sys.modules, mods):
            spec = importlib.util.spec_from_file_location('season_hotfix', ROOT/'data/hotfix_season_animation.py')
            hot = importlib.util.module_from_spec(spec)
            spec.loader.exec_module(hot)
            clock = [100.0]
            hot._stzb_season_time = types.SimpleNamespace(time=lambda: clock[0])
            hot._stzb_season_video_ready = lambda rank: True
            hot._stzb_season_tick()
            self.assertEqual(calls[0], ('video', 2))
            hot._stzb_season_tick()
            self.assertEqual(len(windows), 1)
            clock[0] += 2
            windows[0].oncgEnd()
            self.assertEqual(calls[-1][0:2], ('send', 3758))
            count = len(calls)
            clock[0] += 3
            hot._stzb_season_tick()
            self.assertEqual(len(calls), count)
            clock[0] += 6
            hot._stzb_season_tick()
            self.assertEqual(calls[-1][2][1], token)
            # A failed video must not reopen the same window on the next tick.
            row.str_val = '1:42:' + 'b' * 32
            def fail_video(self):
                raise RuntimeError('video unavailable')
            with patch.object(Base, '_playVideoContent', fail_video):
                clock[0] += 3
                hot._stzb_season_tick()
                count = len(windows)
                clock[0] += 3
                hot._stzb_season_tick()
                self.assertEqual(len(windows), count)
            # An immediately closed native layer must not acknowledge playback.
            row.str_val = '1:42:' + 'c' * 32
            clock[0] += 31
            hot._stzb_season_tick()
            count = len([c for c in calls if c[0] == 'send'])
            windows[-1].oncgEnd()
            self.assertEqual(len([c for c in calls if c[0] == 'send']), count)
            table.sys_user_config.clear()
            clock[0] += 3
            hot._stzb_season_tick()
            self.assertIsNone(hot._stzb_season_state['pending'])


if __name__ == '__main__':
    unittest.main()
