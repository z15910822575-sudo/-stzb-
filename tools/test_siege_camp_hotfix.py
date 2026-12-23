"""Exercise the camp selection hook with a simulated client UI."""
import runpy
import sys
import types
from pathlib import Path
from unittest.mock import patch

root = Path(__file__).resolve().parents[1]
def module(name, **values):
    m = types.ModuleType(name)
    m.__dict__.update(values)
    sys.modules[name] = m
    return m

class Button:
    @classmethod
    def create(cls): return cls()
    def setTitleText(self, s): self.title = s
    def setTitleFontSize(self, n): pass
    def setContentSize(self, s): pass
    def setPosition(self, p): pass
    def addTouchEventListener(self, f): self.touch = f
    def removeFromParent(self): pass

class Root:
    def __init__(self): self.buttons = []
    def getContentSize(self): return types.SimpleNamespace(width=1000, height=600)
    def addChild(self, b, z): self.buttons.append(b)

class CampData:
    def _respondGatherArmyList(self, packet): pass
    @classmethod
    def getInstance(cls): return cls()
    def requestGatherArmyList(self, wid): pass

class ListUI:
    def __init__(self):
        self.m_wid = 7710102
        self.m_isUnionAttackCityCamp = True
        self.widgetContent = Root()
    def _reloadData(self): pass

class Net:
    sent = []
    @classmethod
    def getInstance(cls): return cls()
    def send(self, cmd, args, **kw): self.sent.append((cmd, args))

module('network.net_command_def', NetCommandDef=type('Defs', (), {}))
module('core_framework.network.net_mgr', NetMgr=Net)
module('legion.attack_city_camp_data', AttackCityCampData=CampData)
module('legion.legion_gathered_army_list_ui', LegionGatheredArmyListUI=ListUI)
module('cc', Size=lambda *a:a, Vec2=lambda *a:a)
module('cocosui', Button=Button)
rows = {11: types.SimpleNamespace(armyid=11, userid=7, base_heroid_u=123, state=0, reside_wid=100),
        12: types.SimpleNamespace(armyid=12, userid=8, base_heroid_u=456, state=0, reside_wid=100),
        13: types.SimpleNamespace(armyid=13, userid=7, base_heroid_u=789, state=4, reside_wid=100)}
module('db_data.db_data_change', AllTableData=types.SimpleNamespace(army=rows))
module('user.user_data', UserData=type('UserData', (), {'getInstance':classmethod(lambda cls:types.SimpleNamespace(userID=7))}))
with patch('threading.Timer'):
    ns = runpy.run_path(str(root / 'data/hotfix_siege_camp.py'))
    ns['_stzb_camp_install']()
CampData()._respondGatherArmyList([7710102, [], 200, 200, 7670103, False, True])
ui = ListUI()
ui._reloadData()
next(b for b in ui.widgetContent.buttons if b.title == '选择部队集结').touch(None, 2)
choices = ui._stzb_camp_choices
assert len(choices) == 1 and choices[0].title == '集结第1队'
choices[0].touch(None, 2)
assert Net.sent == [(61, [7710102, 11])]
print('PASS empty camp selection and transfer request')
