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
