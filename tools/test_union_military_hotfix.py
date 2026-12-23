"""Exercise the client bridge without a running game."""
import sys
import types
from pathlib import Path

calls = []
class Strategy:
    def requestStrategyStart(self, *args):
        return ('original', args)
class Net:
    @classmethod
    def getInstance(cls):
        return cls()
    def send(self, *args):
        calls.append(args)
def module(name, **attrs):
    m = types.ModuleType(name)
    m.__dict__.update(attrs)
    sys.modules[name] = m
module('game3d', delay_exec=lambda delay, callback: callback())
module('military_strategy')
module('military_strategy.military_strategy_data', MilitaryStrategyData=Strategy)
module('core_framework')
module('core_framework.network')
module('core_framework.network.net_mgr', NetMgr=Net)
scope = {'_stzb_report': lambda *args: None}
exec(compile(Path('data/hotfix_union_military.py').read_text(), '<hotfix>', 'exec'), scope)
s = Strategy()
for i in range(10, 15):
    s.requestStrategyStart(i, 5000500, '测试', 0)
    assert calls[-1] == (3631, ['__stzb_union_military_v1__', i, 5000500, '测试', 0])
assert s.requestStrategyStart(19, 1, '', 0)[0] == 'original'
scope['_stzb_install_union_military']()
assert len(calls) == 5
print('Union military client bridge checks passed')
