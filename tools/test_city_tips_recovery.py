"""Exercise the client lookup hook with a minimal native map stand-in."""
import runpy
import sys
import types
from pathlib import Path

root = Path(__file__).resolve().parents[1]
common = types.ModuleType('map_public.map_data_common')
structure = types.ModuleType('map_public.map_data_structure')
package = types.ModuleType('map_public')
package.__path__ = []
sys.modules.update({'map_public': package, 'map_public.map_data_common': common,
                    'map_public.map_data_structure': structure})


class MapDataCommon:
    _stzb_lands_all = {}

    def getMapWidData(self, wid, *args, **kwargs):
        return self.native.get(wid)


class MapWidData:
    def __init__(self, wid, cityType=0, userID=0, force=0, name='', belongCity=0,
                 protectEndTime=0, cityParam=0, **kwargs):
        self.wid, self.city_type, self.user_id = wid, cityType, userID
        self.name, self.belong_city = name, belongCity
        self.__dict__.update(kwargs)


common.MapDataCommon = MapDataCommon
structure.MapWidData = MapWidData
import threading
timer = threading.Timer
threading.Timer = lambda *a, **kw: types.SimpleNamespace(start=lambda: None)
try:
    hooks = runpy.run_path(str(root / 'data/hotfix_city_tips.py'))
finally:
    threading.Timer = timer
hooks['_stzb_install_city_tips']()
receiver = MapDataCommon()
receiver.native = {}
receiver._stzb_lands = {
    4470178: {0: [1, 1, 123, 0, 0, '', '主城', 0], 21: [1, 800, 1600, 123]},
    4470179: {0: [2, 12, 123, 0, 0, '', '', 0]},
    4470180: {0: [5, 0, 123, 0, 0, '', '', 4470178]},
}
city = receiver.getMapWidData(4470178)
assert city.city_type == 1 and city.name == '主城' and city.user_id == 123
assert city.city_durability_cur == 800
assert receiver.getMapWidData(4470178) is city
assert receiver.getMapWidData(4470179) is None
assert receiver.getMapWidData(4470180).belong_city == 4470178
receiver._stzb_lands[4470178] = {0: [1, 1, 123, 0, 0, '', '新城', 0]}
assert receiver.getMapWidData(4470178).name == '新城'
native = MapWidData(4470178, cityType=1, name='原生')
receiver.native[4470178] = native
assert receiver.getMapWidData(4470178).user_id == 123
native.user_id = 123
assert receiver.getMapWidData(4470178) is native
print('city tips recovery tests passed')
