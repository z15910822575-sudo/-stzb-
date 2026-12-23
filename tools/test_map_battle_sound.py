"""Test the client sound predicates with personal and alliance ownership."""
import pathlib
import sys
import types

root = pathlib.Path(__file__).resolve().parents[1]
def module(name, **attrs):
    m = types.ModuleType(name)
    m.__dict__.update(attrs)
    sys.modules[name] = m
    return m

class Conditions:
    pass
class Tile:
    def __init__(self, uid, union):
        self.user_id, self.union_id = uid, union
class Map:
    before = after = None
    @classmethod
    def getInstance(cls): return cls
    @classmethod
    def getPreMapWidData(cls, wid): return cls.before
    @classmethod
    def getMapWidData(cls, wid): return cls.after
class Me:
    user_id, union_id = 10, 0
    @classmethod
    def getInstance(cls): return cls
module('map_public.sound.map_sound_condition', MapSoundNpcArmyCondition=Conditions)
module('map_public.map_data', MapData=Map)
module('map_public.map_frequent_table_data', MapFrequentTableData=Me)
exec(compile((root/'data/hotfix_map_battle_sound.py').read_text(), 'map-sound', 'exec'), {})
def check(before, after, lost, win):
    Map.before, Map.after = before, after
    assert Conditions.is_lost_from_player(1) is lost
    assert Conditions.is_occupied_by_player(1) is win

check(Tile(0, 0), Tile(10, 0), False, True)
check(Tile(10, 0), Tile(20, 0), True, False)
check(Tile(0, 0), Tile(20, 20), False, False)
check(Tile(20, 20), Tile(10, 0), False, True)
Me.union_id = 77
check(Tile(20, 20), Tile(10, 77), False, True)
check(Tile(10, 77), Tile(20, 20), True, False)
check(Tile(10, 77), Tile(11, 77), False, False)
check(None, Tile(10, 77), False, False)
print('Map battle sound tests passed')
