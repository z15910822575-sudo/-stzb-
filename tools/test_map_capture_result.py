"""Verify the map animation receives a win while the report keeps its result."""
import pathlib
import sys
import types

root = pathlib.Path(__file__).resolve().parents[1]

class MapPersonalArmy:
    def onDBReportAttackAdd(self, change_type, row):
        return row.armyid, row.wid, row.result

module = types.ModuleType('map_option_3d_2.options.map_army_ex.map_personal_army')
module.MapPersonalArmy = MapPersonalArmy
sys.modules[module.__name__] = module
namespace = {}
exec(compile((root / 'data/hotfix_map_capture_result.py').read_text(), 'capture', 'exec'), namespace)
namespace['_stzb_install_map_capture_result']()
wrapped = MapPersonalArmy.onDBReportAttackAdd
namespace['_stzb_install_map_capture_result']()
assert MapPersonalArmy.onDBReportAttackAdd is wrapped
for result, expected in [(0, 0), (1, 1), (2, 1), (3, 1), (6, 6), (7, 7), (12, 12)]:
    row = types.SimpleNamespace(armyid=42, wid=123, result=result)
    assert MapPersonalArmy().onDBReportAttackAdd(1, row) == (42, 123, expected)
    assert row.result == result
print('Map capture result tests passed')

# If one map mode loads late, retry it without wrapping the first twice.
from unittest.mock import patch
import importlib
queue = []
game = types.ModuleType('game3d')
game.delay_exec = lambda delay, fn: queue.append(fn)
class FirstArmy:
    def onDBReportAttackAdd(self, change_type, row):
        return row.result
class SecondArmy:
    def onDBReportAttackAdd(self, change_type, row):
        return row.result
first = types.SimpleNamespace(MapPersonalArmy=FirstArmy)
second = types.SimpleNamespace(MapPersonalArmy=SecondArmy)
ready = False
def import_mode(name):
    if name.endswith('map_personal_army'):
        return first
    if not ready:
        raise ImportError('not loaded yet')
    return second
with patch.dict(sys.modules, {'game3d': game}), patch.object(importlib, 'import_module', side_effect=import_mode):
    ns = {}
    exec(compile((root / 'data/hotfix_map_capture_result.py').read_text(), 'capture', 'exec'), ns)
    assert len(queue) == 1
    queue.pop(0)()
    original_wrapper = FirstArmy.onDBReportAttackAdd
    assert FirstArmy().onDBReportAttackAdd(1, types.SimpleNamespace(result=2)) == 1
    assert len(queue) == 1
    ready = True
    queue.pop(0)()
    assert not queue and FirstArmy.onDBReportAttackAdd is original_wrapper
    assert SecondArmy().onDBReportAttackAdd(1, types.SimpleNamespace(result=3)) == 1
print('Deferred map mode installation verified')
