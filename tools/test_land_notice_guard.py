import pathlib
import sys
import types

class MapNewbieOccupiedData:
    def _onReportAdd(self, change_type, row):
        return (change_type, row.result)

module = types.ModuleType('map_public.map_newbie_occupied_data')
module.MapNewbieOccupiedData = MapNewbieOccupiedData
sys.modules[module.__name__] = module
root = pathlib.Path(__file__).resolve().parents[1]
ns = {}
exec(compile((root / 'data/hotfix_land_notice.py').read_text(), 'land_notice', 'exec'), ns)
ns['_stzb_install_land_notice_guard']()
wrapped = MapNewbieOccupiedData._onReportAdd
ns['_stzb_install_land_notice_guard']()
assert MapNewbieOccupiedData._onReportAdd is wrapped
for result in (2, 3):
    row = types.SimpleNamespace(result=result, is_pvp=0)
    assert MapNewbieOccupiedData()._onReportAdd(1, row) is None
    assert row.result == result
for result, pvp in ((0, 0), (1, 0), (6, 0), (12, 0), (2, 1)):
    row = types.SimpleNamespace(result=result, is_pvp=pvp)
    assert MapNewbieOccupiedData()._onReportAdd(1, row) == (1, result)
print('Land notice guard tests passed')
