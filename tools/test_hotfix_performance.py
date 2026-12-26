"""Run the client guards with fake Cocos nodes, timers and telemetry. No live I/O."""
from functools import cmp_to_key
from pathlib import Path
import queue
import sys
import textwrap
import threading
import traceback
from types import SimpleNamespace
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
ERROR = 'cannot resolve overload function in pycocos_cocos2dx_Node_addChild'


def source(name):
    return (ROOT / name).read_text(encoding='utf-8')


class Sprites:
    missing = True
    error = ERROR

    def popSprite(self, key):
        tmpSprite = None if self.missing else object()
        if self.error:
            raise RuntimeError(self.error)
        return tmpSprite


class Facility:
    def __init__(self):
        self.m_spriteMgr = Sprites()
        self.m_centerWidDict = {}
        self.calls = []
        self.view = 'city'

    def add(self, wid):
        self.addFacility(wid, self.view)
        return False

    def addFacility(self, wid, view):
        self.calls.append((wid, view))
        self.addFacilitySprite({'wid': wid, 'view': view})
        return view

    def addFacilitySprite(self, value):
        sprite = self.m_spriteMgr.popSprite('res/' + value['view'] + '.png')
        self.m_centerWidDict[value['wid']] = sprite


class MapTests(unittest.TestCase):
    def setUp(self):
        self.scheduled = []
        self.reports = []
        self.inside = True
        self.define = SimpleNamespace(mapArea=object(), getCoordByWid=lambda w: divmod(w, 10000),
                                      isInAreaByCoord=lambda x, y: self.inside)
        self.guard = {'_cp_send': lambda *args: self.reports.append(args)}
        exec(source('data/hotfix_task_lag_guard.py').rsplit('_stzb_task_lag_tick(0)', 1)[0], self.guard)
        self.cls = type('MapFacility', (Facility,), {})
        self.module = SimpleNamespace(MapFacility=self.cls, MapGlobalDefine=self.define)
        game = SimpleNamespace(delay_exec=lambda ms, fn: self.scheduled.append(fn))
        modules = patch.dict(sys.modules, {'game3d': game})
        modules.start()
        self.addCleanup(modules.stop)
        install = self.guard['_stzb_install_facility_guard']
        install()  # late map load
        sys.modules['map_option.map_terrain.map_facility'] = self.module
        install()
        fn = self.cls.addFacility
        install()
        self.assertIs(fn, self.cls.addFacility)
        self.f = self.cls()

    def test_batch_continues_and_retry_uses_current_view(self):
        for wid in [1, 2, 3]:
            self.f.m_spriteMgr.error = ERROR if wid == 2 else None
            self.f.m_spriteMgr.missing = wid == 2
            self.assertFalse(self.f.add(wid))
        self.assertEqual(list(self.f.m_centerWidDict), [1, 3])
        self.assertEqual(len(self.scheduled), 1)
        self.f.view = 'new'
        self.scheduled.pop()()
        self.assertEqual(self.f.calls[-1], (2, 'new'))
        self.assertIsNotNone(self.f.m_centerWidDict[2])
        self.assertIn('recovered', self.reports[-1][1])
        self.assertEqual(self.f.addFacility(wid=4, view='normal'), 'normal')

    def test_permanent_miss_no_loop_no_placeholder(self):
        for _ in range(50):
            self.f.add(2)
        self.assertEqual(len(self.scheduled), 1)
        self.scheduled.pop()()
        self.assertFalse(self.scheduled)
        self.assertFalse(self.f.m_centerWidDict)
        self.assertEqual(len(self.reports), 2)
        self.f.m_spriteMgr.missing = False
        self.f.m_spriteMgr.error = None
        self.f.add(2)
        self.assertIn(2, self.f.m_centerWidDict)

    def test_skip_offscreen_cleared_changed_or_already_drawn(self):
        for mode in ('offscreen', 'clear', 'destroyed', 'jump', 'drawn', 'no_area'):
            self.inside = mode != 'offscreen'
            f = self.cls()
            f.add(7)
            if mode == 'clear':
                f.m_centerWidDict = None
            if mode == 'destroyed':
                del f.m_centerWidDict
            if mode == 'jump':
                f.m_centerWidDict = {}
            if mode == 'drawn':
                f.m_centerWidDict[7] = object()
            if mode == 'no_area':
                self.define.mapArea = None
            self.scheduled.pop()()
            self.assertEqual(len(f.calls), 1, mode)

    def test_unrelated_errors_and_partially_added_nodes_are_preserved(self):
        self.f.m_spriteMgr.error = 'other'
        with self.assertRaisesRegex(RuntimeError, 'other'):
            self.f.add(1)
        self.f.m_spriteMgr.error = ERROR
        self.f.m_spriteMgr.missing = False
        with self.assertRaisesRegex(RuntimeError, 'Node_addChild'):
            self.f.add(2)
        self.f.m_spriteMgr.missing = True
        self.f.m_centerWidDict[3] = object()
        with self.assertRaisesRegex(RuntimeError, 'Node_addChild'):
            self.f.add(3)
        self.assertFalse(self.scheduled)

    def test_pending_bounded(self):
        for wid in range(100):
            self.f.add(wid)
        self.assertEqual(len(self.scheduled), 32)
        for fn in list(self.scheduled):
            fn()
        self.assertEqual(len(self.scheduled), 32)


class PowerCityTests(unittest.TestCase):
    def setUp(self):
        class Panel:
            rows = {1: SimpleNamespace(build_time=20), 2: SimpleNamespace(build_time=10)}
            priority = {}
            m_dataList = None

            @classmethod
            def _sortRule(cls, wid_a, wid_b):
                rank = cls.priority.get(wid_a, 0) - cls.priority.get(wid_b, 0)
                if rank:
                    return rank
                userCityDataA = cls.rows.get(wid_a)
                userCityDataB = cls.rows.get(wid_b)
                return userCityDataA.build_time - userCityDataB.build_time or wid_b - wid_a

            def reload(self):
                self.m_dataList = sorted([4, 1, 3, 2], key=cmp_to_key(self._sortRule))

            def _onHeroHpChange(self, heroList):
                return [city for city in heroList if city in self.m_dataList]

        self.panel = Panel()
        self.reports = []
        ns = {'_cp_send': lambda *args: self.reports.append(args)}
        exec(source('data/hotfix_task_lag_guard.py').rsplit('_stzb_task_lag_tick(0)', 1)[0], ns)
        self.install = ns['_stzb_install_power_city_guard']
        module = SimpleNamespace(UserPowerItemCity=Panel)
        modules = patch.dict(sys.modules, {'main.user_power.user_power_item_city': module})
        modules.start()
        self.addCleanup(modules.stop)

    def test_partial_list_then_hp_events_and_complete_reload(self):
        panel = self.panel
        with self.assertRaisesRegex(AttributeError, 'build_time'):
            panel.reload()
        with self.assertRaisesRegex(TypeError, 'not iterable'):
            panel._onHeroHpChange([1])
        self.install()
        first = panel._sortRule
        self.install()
        self.assertEqual(first, panel._sortRule)
        self.assertIsNone(panel._onHeroHpChange([1]))
        panel.reload()
        self.assertEqual(panel.m_dataList, [2, 1, 4, 3])
        self.assertEqual(panel._onHeroHpChange(heroList=[1, 4, 9]), [1, 4])
        self.assertEqual(len(self.reports), 1)
        panel.rows.update({3: SimpleNamespace(build_time=1), 4: SimpleNamespace(build_time=20)})
        panel.reload()
        self.assertEqual(panel.m_dataList, [3, 2, 4, 1])

    def test_native_priority_subclasses_and_unrelated_errors(self):
        panel = self.panel
        self.install()
        panel.priority[3] = -10
        panel.reload()
        self.assertEqual(panel.m_dataList, [3, 2, 1, 4])
        child = type('Child', (type(panel),), {'priority': {1: -8}})
        self.assertEqual(child._sortRule(1, 2), -8)
        panel.rows[1] = object()
        with self.assertRaisesRegex(AttributeError, 'build_time'):
            panel._sortRule(1, 2)
        panel.m_dataList = 1
        with self.assertRaises(TypeError):
            panel._onHeroHpChange([2])


class RecruitTests(unittest.TestCase):
    def test_refreshes_current_count_and_resources_even_when_reports_are_dropped(self):
        timers, counts, balances, results, heroes = [], [], [], [], []

        def schedule(ms, fn):
            timers.append((ms, fn))
            return fn

        class Result:
            isShowing = True

            def _doHideResultPage(self):
                pass

            def _showResultContentSpec(self):
                pass

            def onResourceUpdate(self):
                results.append(view.balance)

        class Main:
            def updateCardNumContent(self):
                counts.append(self.cards)

            def updateResourceContent(self):
                balances.append(self.balance)

            def _onHeroAddvanceUpdate(self, heroid):
                heroes.append(heroid)

        modules = {
            'game3d': SimpleNamespace(delay_exec=schedule),
            'card_summon.card_summon_main_ui': SimpleNamespace(CardSummonMainUI=Main),
            'card_summon.card_summon_result_ui': SimpleNamespace(CardSummonResultUI=Result),
            'card_summon.card_summon_tab_list': SimpleNamespace(CardSummonTabList=object),
        }
        with patch.dict(sys.modules, modules):
            exec(source('data/hotfix_recruit_no_refresh.py'), {'_cp_send': lambda *args: False})
            timers.pop()[1]()  # install
            view = Main()
            view.m_resultViewComp = Result()
            for end in (50, 100):
                for i in range(end - 49, end + 1):
                    view.cards, view.balance = i, 100 - i
                    view._onCardUpdate(None, 1, [SimpleNamespace(heroid=i)], None)
                    view._onDBResUpdate()
                    view.updateCardNumContent()
                    view.updateResourceContent()
                callbacks = [fn for ms, fn in timers if ms == 50]
                self.assertEqual(len(callbacks), 2)
                timers.clear()
                for fn in callbacks:
                    fn()
            self.assertEqual(heroes, list(range(1, 101)))
            self.assertEqual(counts, [50, 100])
            self.assertEqual(balances, [50, 0])
            self.assertEqual(results, balances)
            view.m_resultViewComp.isShowing = False
            view.cards, view.balance = 101, 20
            view.updateCardNumContent()
            view.updateResourceContent()
            self.assertEqual((counts[-1], balances[-1]), (101, 20))


class ProbeTests(unittest.TestCase):
    def setUp(self):
        self.ns = {}
        hook = patch.object(sys, 'excepthook')
        hook.start()
        self.addCleanup(hook.stop)
        threads = patch.object(threading, 'Thread')
        self.threads = threads.start()
        self.addCleanup(threads.stop)
        exec(source('data/hotfix_crash_probe.py'), self.ns)
        self.out = self.ns['_cp_outbox']
        self.assertEqual(self.out.get_nowait()[0], 'CP')
        self.out.task_done()
        self.assertEqual(self.threads.call_count, 2)  # one sender, one heartbeat

    def test_merged_remote_reports_preserve_native_hook_and_new_errors(self):
        ns = self.ns
        ns['time'] = SimpleNamespace(monotonic=lambda: self.now)
        hook = ns['_cp_hook']
        self.now = 12.0
        with patch.object(sys, '__excepthook__') as native:
            for i in range(101):
                try:
                    raise RuntimeError('same' if i < 100 else 'different')
                except RuntimeError:
                    hook(*sys.exc_info())
                    if i == 99:
                        self.now += 10
                        hook(*sys.exc_info())
            self.assertEqual(native.call_count, 102)
        self.assertEqual(self.out.qsize(), 3)
        self.assertEqual(self.out.get_nowait()[0], 'CP:EXC')
        self.assertIn('repeat=99', self.out.get_nowait()[1])
        self.assertIn('different', self.out.get_nowait()[1])
        self.assertEqual(ns['_cp_repeated'], 99)

    def test_queue_is_bounded_and_exceptions_have_reserved_capacity(self):
        src = source('data/hotfix_recruit_no_refresh.py')
        body = src[src.index('        def _rep(text):'):src.index('        # ---------- 阶段时间戳')]
        exec(textwrap.dedent(body), self.ns)
        for i in range(1000):
            self.ns['_rep']('evt=postSlow cid=90005 ms=20')
        self.assertEqual(self.out.qsize(), 56)
        self.assertTrue(self.ns['_cp_send']('CP:EXC', 'x'))
        for i in range(100):
            self.ns['_cp_report_exception'](RuntimeError, RuntimeError(str(i)), None)
        self.assertEqual(self.out.qsize(), 64)
        self.assertGreater(self.ns['_cp_dropped'], 0)
        self.assertEqual(self.threads.call_count, 2)

    def test_delivery_error_does_not_stop_next_item(self):
        self.out.put_nowait(('REC_OPT', 'one'))
        self.out.put_nowait(('CP:BEAT', 'two'))
        seen = []
        def deliver(tag, body):
            seen.append(body)
            if body == 'one':
                raise OSError('offline')
        self.ns['_cp_deliver'] = deliver
        drain = self.threads.call_args_list[0].kwargs['target']
        with patch.object(self.out, 'get', lambda: queue.Queue.get(self.out, block=False)):
            with self.assertRaises(queue.Empty):
                drain()
        self.assertEqual(seen, ['one', 'two'])
        self.assertEqual(self.out.unfinished_tasks, 0)

    def test_no_duplicate_exception_hook_and_standalone_fallback(self):
        code = source('lib/samples.js')
        exec(code[code.index('def _install_error_report():'):code.index('def _wrap_one(')], self.ns)
        for bundled in (True, False):
            original = self.ns['_cp_hook'] if bundled else lambda *a: None
            with patch.object(sys, 'excepthook', original), patch.object(sys, '_stzb_exc_hook', False, create=True), \
                    patch.object(traceback, 'print_exc'):
                self.ns['_install_error_report']()
                self.assertEqual(sys.excepthook is original, bundled)


if __name__ == '__main__':
    unittest.main()
