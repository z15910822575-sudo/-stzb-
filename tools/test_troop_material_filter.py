import runpy
import sys
import types

heroes = {
    10: types.SimpleNamespace(hero_type=13),
    11: types.SimpleNamespace(hero_type=23),
    12: types.SimpleNamespace(hero_type=12),
}

class HeroData:
    # 官方 isHeroMatchHeroTypeUnlock 是实例方法 (self, heroUid, unlockID)
    def isHeroMatchHeroTypeUnlock(self, hero_uid, unlock_id):
        return hero_uid in heroes

    @staticmethod
    def getHeroInfo(hero_uid):
        return heroes[hero_uid]

class CfgData:
    @staticmethod
    def getTbCfgHeroTypeUnlock(unlock_id):
        return types.SimpleNamespace(hero_count=10 if unlock_id == 1342 else 1)

class Game3d:
    @staticmethod
    def delay_exec(delay, callback):
        callback()

package = types.ModuleType('db_data')
package.__path__ = []
hero_module = types.ModuleType('db_data.hero_data')
hero_module.HeroData = HeroData
cfg_module = types.ModuleType('db_data.cfg_data')
cfg_module.CfgData = CfgData
sys.modules.update({
    'db_data': package,
    'db_data.hero_data': hero_module,
    'db_data.cfg_data': cfg_module,
    'game3d': Game3d,
})

runpy.run_path('data/hotfix_troop_unlock.py')
hd = HeroData()
assert hd.isHeroMatchHeroTypeUnlock(10, 1342)
assert hd.isHeroMatchHeroTypeUnlock(11, 1342)  # same troop family
assert not hd.isHeroMatchHeroTypeUnlock(12, 1342)  # different family
assert hd.isHeroMatchHeroTypeUnlock(12, 1341)  # one five-star card has no family restriction

# Family filtering must happen before the native candidate-count cap.
candidates = [uid for uid in (12, 10, 11)
              if hd.isHeroMatchHeroTypeUnlock(uid, 1342)][:2]
assert candidates == [10, 11], candidates
print('Troop unlock family filtering and one-card exception passed')
