import importlib.util
import pathlib
import sys
import types

root = pathlib.Path(__file__).resolve().parents[1]
rows = {}


class CardExtractRow:
    def __init__(self, pack_id):
        self.refresh_way_id = pack_id
        self.cost_list = [[98, 398]]
        self.native_blob = {'payment_options': [[98, 398]]}
        self.total_count = 10


class CfgData:
    @staticmethod
    def getTbCfgCardExtract(pack_id):
        return rows.get(pack_id)


class UserData:
    yuanbao = 1357

    @classmethod
    def getInstance(cls):
        return cls

    def getResCountByType(self, resType):
        return {98: 20000, 99: 0}[int(resType)]


class CardSummonUIUtil:
    @staticmethod
    def getSummonCostIcon(cost_type):
        return {98: 'native-tiger-icon'}[int(cost_type)]

    @staticmethod
    def getSummonCostName(cost_type):
        return {98: '虎符'}[int(cost_type)]

    @classmethod
    def getSummonResNums(cls, costType):
        # The native method looks up its own table; there is no module-level
        # getPlayerRes. Unknown types raise KeyError before the guard.
        return {99: 0, 5: 1000, 98: 20000, 77: 3, 177: 2}[int(costType)]


for pack_id in (518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728):
    rows[pack_id] = CardExtractRow(pack_id)
rows[801] = CardExtractRow(801)

cfg_module = types.ModuleType('db_data.cfg_data')
cfg_module.CfgData = CfgData
db_package = types.ModuleType('db_data')
db_package.__path__ = []
db_package.cfg_data = cfg_module
sys.modules['db_data'] = db_package
sys.modules['db_data.cfg_data'] = cfg_module

ui_module = types.ModuleType('card_summon.card_summon_ui_util')
ui_module.CardSummonUIUtil = CardSummonUIUtil
card_package = types.ModuleType('card_summon')
card_package.__path__ = []
card_package.card_summon_ui_util = ui_module
sys.modules['card_summon'] = card_package
sys.modules['card_summon.card_summon_ui_util'] = ui_module

user_module = types.ModuleType('user.user_data')
user_module.UserData = UserData
user_package = types.ModuleType('user')
user_package.__path__ = []
user_package.user_data = user_module
sys.modules['user'] = user_package
sys.modules['user.user_data'] = user_module

spec = importlib.util.spec_from_file_location('hotfix_hongyan', root / 'data/hotfix_hongyan.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

red_ids = (518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728)
for pack_id in red_ids:
    row = CfgData.getTbCfgCardExtract(pack_id)
    assert row.cost_list == [[96, 398]], (pack_id, row.cost_list)
    assert row.native_blob == {'payment_options': [[96, 398]]}, (pack_id, row.native_blob)
    assert row.total_count == 0
row = CfgData.getTbCfgCardExtract(801)
assert row.cost_list == [[98, 398]]
assert row.native_blob == {'payment_options': [[98, 398]]}
assert row.total_count == 10

assert CardSummonUIUtil.getSummonCostIcon(96) == 'native-tiger-icon'
assert CardSummonUIUtil.getSummonCostName(96) == '虎符'
assert CardSummonUIUtil.getSummonResNums(96) == 1357
UserData.yuanbao = 17
assert CardSummonUIUtil().getSummonResNums(costType=96) == 17
assert CardSummonUIUtil.getSummonResNums(98) == 20000
assert CardSummonUIUtil.getSummonResNums(99) == 0
assert module._stzb_hongyan_patch_summon_res(CardSummonUIUtil, UserData)
assert UserData().getResCountByType(96) == 17
assert UserData().getResCountByType(98) == 20000
print('Hongyan client Fourtong Yufu balance checks passed')
