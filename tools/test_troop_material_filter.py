import runpy
import sys
import types

heroes = {10: 13, 11: 23, 12: 11, 13: 21}  # uid -> hero_type（骑兵/轻骑兵/长弓兵/弩兵）
five_star = {13}

class HeroData:
    @classmethod
    def isHeroMatchHeroTypeUnlock(cls, hero_uid, unlock_id):
        return hero_uid in heroes

    @staticmethod
    def getHeroInfo(hero_uid):
        return types.SimpleNamespace(hero_type=heroes[hero_uid])

    @staticmethod
    def getHeroType(hero_uid):
        return heroes.get(hero_uid, 0)

    @staticmethod
    def checkIsFiveStarHero(hero_uid):
        return hero_uid in five_star

class Game3d:
    @staticmethod
    def delay_exec(delay, callback):
        callback()

package = types.ModuleType('db_data')
package.__path__ = []
hero_module = types.ModuleType('db_data.hero_data')
hero_module.HeroData = HeroData
sys.modules.update({
    'db_data': package,
    'db_data.hero_data': hero_module,
    'game3d': Game3d,
})

runpy.run_path('data/hotfix_troop_unlock.py')

# 类上调用（官方 getHeroUidListMatchHeroTypeUnlock 走这条）
assert HeroData.isHeroMatchHeroTypeUnlock(10, 1342)       # 骑兵 -> 重骑兵，同系
assert HeroData.isHeroMatchHeroTypeUnlock(11, 1342)       # 轻骑兵(23) 同属骑兵系
assert not HeroData.isHeroMatchHeroTypeUnlock(12, 1342)   # 弓兵 -> 重骑兵，不同系
assert HeroData.isHeroMatchHeroTypeUnlock(12, 2142)       # 弓兵 -> 弩兵，同系
assert HeroData.isHeroMatchHeroTypeUnlock(13, 1342)       # 5 星材料不限兵种

# 实例上调用也要能用（classmethod 绑定 cls）
instance = HeroData()
assert instance.isHeroMatchHeroTypeUnlock(10, 1342)
assert not instance.isHeroMatchHeroTypeUnlock(12, 1342)

# 同系筛选要在原生数量上限之前生效
candidates = [uid for uid in (12, 10, 11)
              if HeroData.isHeroMatchHeroTypeUnlock(uid, 1342)][:2]
assert candidates == [10, 11], candidates
print('Troop unlock family filtering (classmethod, both call forms) passed')
