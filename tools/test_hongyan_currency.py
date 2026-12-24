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


for pack_id in (518, 519, 520, 527, 701, 708, 709, 711, 715, 716, 725, 728):
    rows[pack_id] = CardExtractRow(pack_id)
rows[801] = CardExtractRow(801)
sys.modules['db_data.cfg_data'] = types.SimpleNamespace(CfgData=CfgData)
spec = importlib.util.spec_from_file_location('hotfix_hongyan', root / 'data/hotfix_hongyan.py')
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
for pack_id in rows:
    row = CfgData.getTbCfgCardExtract(pack_id)
    if pack_id in module._STZB_HONGYAN_PACKS:
        assert row.cost_list == [[98, 398]], (pack_id, row.cost_list)
        assert row.native_blob == {'payment_options': [[98, 398]]}, (pack_id, row.native_blob)
        assert row.total_count == 0
    else:
        assert row.cost_list == [[98, 398]]
        assert row.native_blob == {'payment_options': [[98, 398]]}
print('Hongyan client config checks passed')
