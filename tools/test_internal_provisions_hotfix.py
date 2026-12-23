import sys
import types
from pathlib import Path

class Commands:
    RESOURCE_MU_BING = 701
    RESOURCE_SHI_CANG = 702

class Net:
    def send(self, cmd, data=None, *args, **kwargs):
        return cmd, data, args, kwargs

for name, attr, value in [
    ('network.net_command_def', 'NetCommandDef', Commands),
    ('core_framework.network.net_mgr', 'NetMgr', Net),
]:
    mod = types.ModuleType(name)
    setattr(mod, attr, value)
    sys.modules[name] = mod

source = Path('data/hotfix_internal_provisions.py').read_text()
exec(source.split('\ntry:\n    import threading\n')[0])
_stzb_provisions_install()
n = Net()
assert n.send(701, 123, netCallback='cb') == (701, [123, '__stzb_provisions_v1__', 'recruit'], (), {'netCallback':'cb'})
assert n.send(702, netCallback='cb')[1] == ['__stzb_provisions_v1__', 'warehouse']
assert n.send(703, [1])[1] == [1]
_stzb_provisions_install()
assert n.send(701, 123)[1] == [123, '__stzb_provisions_v1__', 'recruit']
print('客户端请求与回调参数测试通过')
