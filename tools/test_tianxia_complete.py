"""Exercise the completion hook with a simulated client event bus."""
import pathlib
import sys
import types
import unittest

HOOK = pathlib.Path(__file__).resolve().parents[1] / 'data' / 'hotfix_tianxia_complete.py'


class CompletionTest(unittest.TestCase):
    def setUp(self):
        self.saved = {}
        self.pending = []
        self.events = []
        self.shown = []
        def module(name, **values):
            if name not in self.saved:
                self.saved[name] = sys.modules.get(name)
            mod = types.ModuleType(name)
            mod.__dict__.update(values)
            sys.modules[name] = mod
            return mod
        self.mgr = types.SimpleNamespace(_progressInfoData={}, UPDATE_PROGRESS_INFO='update',
                                         getRewardState=lambda _: -1)
        class Window:
            m_progressId = 1
            def _showWindow(instance, data=None):
                return 'shown'
            def isShowing(instance):
                return True
            def _onBoxClicked(instance):
                self.played.append(1)
        self.window = Window
        self.played = []
        class Complete:
            @classmethod
            def getInstance(cls):
                return cls()
            def showWorldProgressCompleteUI(instance, cfg):
                self.shown.append(cfg)
        bus = types.SimpleNamespace(addEventListener=lambda event, fn: self.events.append((event, fn)))
        module('game3d', delay_exec=lambda delay, fn: self.pending.append(fn))
        module('world_progress', world_progress_mgr=self.mgr)
        module('world_progress.world_progress_complete_data', WorldProgressCompleteData=Complete)
        module('world_progress.world_progress_complete_ui', WorldProgressCompleteUI=Window)
        module('core_framework')
        module('core_framework.game_states')
        module('core_framework.game_states.event_map',
               EventMap=types.SimpleNamespace(getInstance=lambda: bus))
        module('db_data')
        module('db_data.cfg_data', CfgData=types.SimpleNamespace(getValidProgressId=lambda x: x))
        module('user')
        module('user.sys_param_data', SysParamData=types.SimpleNamespace(isFirstSeason=lambda: True))
        module('user.user_data', UserData=types.SimpleNamespace(
            getInstance=lambda: types.SimpleNamespace(userID=1, serverTime=10000)))
        self.ns = {}
        exec(compile(HOOK.read_text(), str(HOOK), 'exec'), self.ns)
        self.pending.pop(0)()
    def tearDown(self):
        for name, previous in self.saved.items():
            if previous is None:
                sys.modules.pop(name, None)
            else:
                sys.modules[name] = previous
    def update(self, data):
        self.mgr._progressInfoData = data
        for _, fn in self.events:
            fn()
    def flush(self):
        while self.pending:
            self.pending.pop(0)()
    def test_completion_only_once(self):
        self.update({1: dict(progress_id=1, state=0)})
        self.update({1: dict(progress_id=1, state=1, finish_time=10000)})
        self.flush()
        self.update({1: dict(progress_id=1, state=1, finish_time=10000)})
        self.flush()
        self.assertEqual(self.shown, [1])
        self.window()._showWindow()
        self.flush()
        self.assertEqual(self.played, [1])
        self.window()._showWindow()
        self.flush()
        self.assertEqual(self.played, [1])
        self.update({1: dict(progress_id=1, state=1, finish_time=10000),
                     2: dict(progress_id=2, state=1, finish_time=10001)})
        self.flush()
        self.assertEqual(self.shown, [1, 2])
    def test_recent_completion_on_login(self):
        self.update({1: dict(progress_id=1, state=1, finish_time=9990)})
        self.flush()
        self.assertEqual(self.shown, [1])


if __name__ == '__main__':
    unittest.main()
