import pathlib
import sys
import types

root = pathlib.Path(__file__).resolve().parents[1]
class LoginData:
    SERVER_SEASON_1 = 1
    def getSeasonByServerId(self, sid):
        return {10: 1, 20: 2, 30: 2, 40: 3}[sid]
    def _organizeServerList(self):
        self.m_serverListToPresent = [
            {'index': 1, 'server_id_list': [10], 'combine_name': ''},
            {'index': 1, 'server_id_list': [20], 'combine_name': ''},
            {'index': 1, 'server_id_list': [30], 'combine_name': ''},
            {'index': 1, 'server_id_list': [40], 'combine_name': 'combined'},
        ]
        return 'original'
module = types.ModuleType('login.data.login_data')
module.LoginData = LoginData
sys.modules[module.__name__] = module
ns = {}
exec(compile((root / 'data/hotfix_server_season_list.py').read_text(), 'season-list', 'exec'), ns)
ns['_stzb_install_server_season_list']()
wrapped = LoginData._organizeServerList
ns['_stzb_install_server_season_list']()
assert LoginData._organizeServerList is wrapped
data = LoginData()
assert data._organizeServerList() == 'original'
assert [x['index'] for x in data.m_serverListToPresent] == [1, 2, 2, 1]
ns['_stzb_fix_server_season_rows'](data)
assert [x['index'] for x in data.m_serverListToPresent] == [1, 2, 2, 1]
print('Server season grouping tests passed')
