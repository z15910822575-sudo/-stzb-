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
