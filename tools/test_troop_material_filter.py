import runpy
import sys
import types

# uid -> hero_type（骑兵 / 轻骑兵 / 长弓兵 / 弩兵5星）
heroes = {10: 13, 11: 23, 12: 11, 13: 21}


class HeroData:
    @classmethod
    def isHeroMatchHeroTypeUnlock(cls, hero_uid, unlock_id):
        # 原生只认星级：1 张方案（xxx1）要 5 星，多张方案（xxx2）要 4 星
        if hero_uid not in heroes:
            return False
        want_five = str(unlock_id).endswith('1')
        return (hero_uid == 13) == want_five

    @staticmethod
    def getHeroInfo(hero_uid):
        return types.SimpleNamespace(hero_type=heroes[hero_uid])

    @staticmethod
    def getHeroType(hero_uid):
        return heroes.get(hero_uid, 0)

    @staticmethod
    def checkIsFiveStarHero(hero_uid):
        return hero_uid == 13


class CfgData:
    @staticmethod
    def getTbCfgHeroTypeUnlock(unlock_id):
        return types.SimpleNamespace(hero_count=1 if str(unlock_id).endswith('1') else 10)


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

# 类上调用（官方 getHeroUidListMatchHeroTypeUnlock 走这条）
assert HeroData.isHeroMatchHeroTypeUnlock(10, 1342)       # 骑兵 -> 重骑兵，同系
assert HeroData.isHeroMatchHeroTypeUnlock(11, 1342)       # 轻骑兵(23) 同属骑兵系
assert not HeroData.isHeroMatchHeroTypeUnlock(12, 1342)   # 弓兵 -> 重骑兵，不同系
assert HeroData.isHeroMatchHeroTypeUnlock(12, 2142)       # 弓兵 -> 弩兵，同系
assert HeroData.isHeroMatchHeroTypeUnlock(13, 1341)       # 1 张 5 星方案：不限兵种
assert not HeroData.isHeroMatchHeroTypeUnlock(13, 1342)   # 5 星卡不参与 10 张方案

# 实例上调用也要能用（classmethod 绑定 cls）
instance = HeroData()
assert instance.isHeroMatchHeroTypeUnlock(10, 1342)
assert not instance.isHeroMatchHeroTypeUnlock(12, 1342)

# 同系筛选要在原生数量上限之前生效
candidates = [uid for uid in (12, 10, 11)
              if HeroData.isHeroMatchHeroTypeUnlock(uid, 1342)][:2]
assert candidates == [10, 11], candidates
print('Troop unlock family filtering (classmethod, both call forms) passed')
