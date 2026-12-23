import sys, types
from pathlib import Path
from unittest.mock import patch
class HeroData:
    has_frame=False
    @classmethod
    def getFrameList(cls, uid): return [(0,1),(101260,3)]
    @classmethod
    def getHeroInfo(cls, uid): return types.SimpleNamespace(heroid=100013,card_border=0)
    @classmethod
    def hasGotFacadeByCfgId(cls, fid, judge): return cls.has_frame
    @classmethod
    def _getBorderOpType(cls, *args): return 1
    @classmethod
    def getHeroArmyID(cls, uid): return 0
class HeroCfgData:
    @staticmethod
    def getHeroCfgInfo(uid): return types.SimpleNamespace(quality=4)
    @staticmethod
    def getBorderJudgeCfgId(uid): return uid
class BorderScrollList:
    def _onOpClick(self, index): return 'original'
    def _updateSelectedInfo(self): return 'updated'
class NetMgr:
    sent=[]
    @classmethod
    def getInstance(cls): return cls
    @classmethod
    def send(cls,*args): cls.sent.append(args)
class Commands:
    SEASON_HONOR_USE_CARD_BORDER=123
def mod(**kwargs):
    x=types.ModuleType('mock')
    for k,v in kwargs.items():setattr(x,k,v)
    return x
mods={'db_data.hero_data':mod(HeroData=HeroData),
      'db_data.hero_cfg_data':mod(HeroCfgData=HeroCfgData),
      'card_display.border_scroll_list':mod(BorderScrollList=BorderScrollList),
      'core_framework.network.net_mgr':mod(NetMgr=NetMgr),
      'network.net_command_def':mod(NetCommandDef=Commands)}
class Timer:
    daemon=False
    def __init__(self,*args): pass
    def start(self): pass
with patch.dict(sys.modules,mods),patch('threading.Timer',Timer):
    scope={}
    exec(Path('data/hotfix_card_border.py').read_text(),scope)
    scope['_stzb_border_shop_install']()
    assert HeroData.getFrameList(9)==[(0,1),(101260,3)]
    ui=BorderScrollList()
    ui.m_borderInfoList=HeroData.getFrameList(9)
    ui.m_owner=types.SimpleNamespace(m_parent=types.SimpleNamespace(heroUid=9))
    ui._onOpClick(1)
    assert NetMgr.sent==[(123,[9,101260])]
    assert ui._onOpClick(0)=='original'
    HeroData.has_frame=True
    assert HeroData.getFrameList(9)==[(0,1),(101260,1)]
print('PASS 御龙商城入口、解锁请求及已拥有状态')
