"""Regression test for the client wild-fort capacity hook."""
import sys
import types
from pathlib import Path
from unittest.mock import patch

def module(name, **attrs):
    m = types.ModuleType(name)
    m.__dict__.update(attrs)
    return m

class Army:
    @classmethod
    def getLeftNumInFort(cls, wid): return 99

class Map:
    tile = None
    @classmethod
    def getInstance(cls): return cls
    @classmethod
    def getMapWidData(cls, wid): return cls.tile

class Me:
    user_id = 10
    @classmethod
    def getInstance(cls): return cls

class City:
    effect = None
    @classmethod
    def getCityBuildEffectData(cls, wid): return cls.effect

class Timer:
    def __init__(self, *args): pass
    def start(self): pass

mods = {
    'army.army_data': module('army.army_data', ArmyData=Army),
    'map_public.map_data': module('map_public.map_data', MapData=Map),
    'map_public.map_frequent_table_data': module('map_public.map_frequent_table_data', MapFrequentTableData=Me),
    'db_data.user_city_data': module('db_data.user_city_data', UserCityData=City),
}
with patch.dict(sys.modules, mods), patch('threading.Timer', Timer):
    scope = {}
    exec((Path(__file__).resolve().parents[1]/'data/hotfix_wild_fort_capacity.py').read_text(), scope)
    scope['_stzb_install_wild_fort_capacity']()
    def tile(kind, param, uid):
        return types.SimpleNamespace(city_type=kind, city_param=param, user_id=uid)
    Map.tile = tile(9, 71001, 10)
    City.effect = types.SimpleNamespace(remain_reside=3)
    assert Army.getLeftNumInFort(123) == 3
    Map.tile = tile(9, 72002, 10)
    City.effect.remain_reside = 0
    assert Army.getLeftNumInFort(123) == 0
    City.effect.remain_reside = -1
    assert Army.getLeftNumInFort(123) == 0
    Map.tile = tile(9, 71001, 20)
    assert Army.getLeftNumInFort(123) == 99
    Map.tile = tile(9, 123, 10)
    assert Army.getLeftNumInFort(123) == 99
    Map.tile = tile(9, 71001, 10)
    City.effect = None
    assert Army.getLeftNumInFort(123) == 99
    scope['_stzb_install_wild_fort_capacity']()
    assert Army.getLeftNumInFort(123) == 99
print('PASS 野外要塞客户端容量检查')
