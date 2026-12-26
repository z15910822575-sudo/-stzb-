import sys
import types
from pathlib import Path
from unittest.mock import patch

names = ('SEASON_HONOR_USE_CARD_BORDER', 'SEASON_HONOR_ACTIVE_CARD_BORDER',
         'ROTATE_CARD_BORDER_ADD', 'ROTATE_CARD_BORDER_REMOVE',
         'UNLOCK_HERO_ACHIEVE', 'HERO_ACHIEVE_FINISH_REWARD')
class Commands:
    pass
for n, name in enumerate(names, 97001):
    setattr(Commands, name, n)
class NetMgr:
    def send(self, cmd, data, *args, **kwargs):
        return cmd, data, args, kwargs
cmdmod = types.ModuleType('network.net_command_def')
cmdmod.NetCommandDef = Commands
netmod = types.ModuleType('core_framework.network.net_mgr')
netmod.NetMgr = NetMgr
sysmod = types.ModuleType('user.sys_param_data')
class SysParamData: pass
sysmod.SysParamData = SysParamData
class Timer:
    daemon = False
    def __init__(self, *args): pass
    def start(self): pass
with patch.dict(sys.modules, {'network.net_command_def':cmdmod, 'core_framework.network.net_mgr':netmod, 'user.sys_param_data':sysmod}), \
     patch('threading.Timer', Timer):
    scope = {}
    exec(Path('data/hotfix_card_border.py').read_text(), scope)
    scope['_stzb_card_border_install']()
    client=NetMgr()
    for n, name in enumerate(names, 97001):
        if name in ('UNLOCK_HERO_ACHIEVE','HERO_ACHIEVE_FINISH_REWARD'):
            assert client.send(n,(0,123,1))[1] == [0,123,1,'__stzb_hero_achieve_v1__',name]
            continue
        assert client.send(n,(123456,110997),netCallback=True) == (
            n,[123456,110997,'__stzb_card_border_v1__',name],(),{'netCallback':True})
    assert SysParamData.hero_achievement_active_status() is True
    assert client.send(5,[1,2])[1] == [1,2]
    scope['_stzb_card_border_install']()
    assert client.send(97001,[1,2])[1] == [1,2,'__stzb_card_border_v1__',names[0]]
print('PASS 卡框客户端协议包装与回执参数')

# 蟠龙已有记录在卡框列表里应显示为可使用，且三个变体互不顶替。
class HeroCfgData:
    @staticmethod
    def getHeroCfgInfo(heroid):
        return types.SimpleNamespace(quality=4)
    @staticmethod
    def getBorderJudgeCfgId(heroid):
        return 100001
class HeroData:
    base_frames = [(110997, 2), (110998, 2), (110999, 2), (101260, 2)]
    owned = {110998}
    cur_border = 0
    army_id = 0
    @classmethod
    def getFrameList(cls, hero_uid):
        return list(cls.base_frames)
    @classmethod
    def getHeroInfo(cls, hero_uid):
        return types.SimpleNamespace(heroid=100001, card_border=cls.cur_border), True
    @classmethod
    def hasGotFacadeByCfgId(cls, fid, judge):
        return fid in cls.owned
    @classmethod
    def getHeroArmyID(cls, hero_uid):
        return cls.army_id
    @classmethod
    def isBorderInRotatePool(cls, fid, judge):
        return False
    @classmethod
    def isFacadeInRotatePool(cls, fid, judge):
        return False
class BorderScrollList:
    def _onOpClick(self, *args): return 'click'
    def _updateSelectedInfo(self, *args): return 'update'
hero_mod = types.ModuleType('db_data.hero_data')
hero_mod.HeroData = HeroData
cfg_mod = types.ModuleType('db_data.hero_cfg_data')
cfg_mod.HeroCfgData = HeroCfgData
border_mod = types.ModuleType('card_display.border_scroll_list')
border_mod.BorderScrollList = BorderScrollList
mods = {'network.net_command_def':cmdmod, 'core_framework.network.net_mgr':netmod,
        'user.sys_param_data':sysmod, 'db_data.hero_data':hero_mod,
        'db_data.hero_cfg_data':cfg_mod, 'card_display.border_scroll_list':border_mod}
with patch.dict(sys.modules, mods):
    scope['_stzb_border_shop_install']()
    frames = dict(HeroData.getFrameList(1))
    assert frames[110998] == 1, frames
    assert frames[110997] == 2 and frames[110999] == 2, frames
    assert frames[101260] == 3, frames
    HeroData.cur_border = 110998
    assert dict(HeroData.getFrameList(1))[110998] == 0, '当前佩戴的蟠龙变体应显示使用中'
    HeroData.cur_border = 0
    HeroData.army_id = 123
    assert dict(HeroData.getFrameList(1))[110998] == 1, '上阵时已有蟠龙卡框仍应可操作'
print('PASS 蟠龙卡框已有记录客户端列表状态')
