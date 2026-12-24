#!/usr/bin/env python3
"""Exercise the client patch with minimal stand-ins for game modules."""
import json
import subprocess
import runpy
import sys
import types
from unittest.mock import patch


def module(name, **attrs):
    obj = types.ModuleType(name)
    obj.__dict__.update(attrs)
    return obj


class Tile:
    city_type, user_id, city_param = 19, 1900000001, 3
    npc_army_count, npc_army_count_max = 2, 5
    city_durability_cur, city_durability_max = 500, 500


class MapData:
    @classmethod
    def getInstance(cls):
        return cls()

    def getMapWidData(self, wid):
        return Tile() if wid == 4980498 else None


class Detail:
    @classmethod
    def getDetailInfo(cls, x, y):
        return types.SimpleNamespace(land_id=x * 10000 + y, is_npc_city=False,
                                     durability_cur=0, durability_max=0,
                                     durability_rate=0, is_durability_visible=False)

    @classmethod
    def _getLandDurabilityVisible(cls, detailInfo):
        detailInfo.is_durability_visible = False


class Land:
    @classmethod
    def getLandCfgDefenderArmyCount(cls, wid):
        return 9

    @classmethod
    def getLandCfgDefenderSoldierCount(cls, wid):
        return 99


class Widget:
    def setVisible(self, flag):
        self.visible = flag

    def getChildByName(self, name):
        if not hasattr(self, 'children'):
            self.children = {}
        return self.children.setdefault(name, Widget())

    def setString(self, value):
        self.text = value

    def setTouchEnabled(self, flag):
        pass

    def addTouchEventListener(self, callback):
        self.callback = callback


class Panel:
    def __init__(self, info):
        self.m_detailInfo = info
        self.m_widgets = {'land_type_b_shoujun': Widget(), 'land_type_b_shoujun_troops': Widget(),
                          'land_type_b_shoujun_info': Widget()}
        self.clicked = False

    def refreshDefenderInfo(self):
        assert self.m_detailInfo.is_npc_city

    def refreshDefenderArmyInfo(self):
        self.m_widgets['land_type_b_shoujun_info'].getChildByName('lb_content_2').setString('0')

    def showArmyDetail(self):
        self.clicked = True


class Config:
    @staticmethod
    def getTbCfgArmy(i):
        if i == 301201:
            return types.SimpleNamespace(armyid=i, base_heroid_u=11, middle_heroid_u=12, front_heroid_u=13)
        return None

    @staticmethod
    def getTbCfgHeroU(i):
        return types.SimpleNamespace(heroid_u=i, heroid=100657, level=30, hp=3000,
                                     skill='200942,7;200171,7;', hero_type=33, hero_feature=0,
                                     hero_type_feature='', gearid_u=0)


table = {4980498: types.SimpleNamespace(wid=4980498, army='101,102')}
mods = {
    'map_public.map_data': module('map_public.map_data', MapData=MapData),
    'db_data.land_data': module('db_data.land_data', LandData=Land),
    'land_detail_info.land_detail_helper': module('land_detail_info.land_detail_helper', LandDetailHelper=Detail),
    'land_tips_com.land_tips_item.land_tips_item_defender': module('defender', LandTipsItemDefender=Panel),
    'db_data.cfg_data': module('db_data.cfg_data', CfgData=Config),
    'db_data.db_data_change': module('db_data.db_data_change', AllTableData=types.SimpleNamespace(user_npc_army=table)),
}
with patch.dict(sys.modules, mods), patch('threading.Timer'):
    data = json.loads(subprocess.check_output(['node', '-e', "process.stdout.write(JSON.stringify(require('./lib/taishi-client-detail').build()))"]))
    gid = data['g']['1:3']
    pool = data['p']['1']
    seed = ((4980498 * 2654435761) & 0xffffffff) % len(pool)
    first_ids = [600000000 + gid * 1000000 + pool[(seed + i * 7) % len(pool)] for i in range(2)]
    table[4980498].army = ','.join(map(str, first_ids))
    ns = runpy.run_path('data/hotfix_taishi_camp_detail.py', init_globals={'_STZB_TAISHI_DETAIL': data})
    ns['_stzb_taishi_camp_detail_install']()
    info = Detail.getDetailInfo(498, 498)
    assert info.is_defender_visible and info.land_defender_lv == 3
    assert (info.npc_army_left, info.npc_army_total) == (2, 5)
    assert info.is_durability_visible is True
    assert (info.durability_cur, info.durability_max) == (500, 500)
    Detail._getLandDurabilityVisible(info)
    assert info.is_durability_visible is True
    assert Land.getLandCfgDefenderArmyCount(4980498) == 2
    assert Land.getLandCfgDefenderSoldierCount(4980498) == 2 * 3 * data['t'][str(gid)][1]
    table.clear()
    expected = 2 * 3 * data['t'][str(data['g']['1:3'])][1]
    army = Config.getTbCfgArmy(600000000 + gid * 1000000 + 301201)
    assert army.base_heroid_u == 1000000000 + (gid * 1000000 + 301201) * 3
    hero = Config.getTbCfgHeroU(army.base_heroid_u)
    assert (hero.level, hero.hp) == tuple(data['t'][str(gid)][:2])
    slots = 3 if hero.level >= 20 else 2 if hero.level >= 5 else 1
    expected_skills = ['200942', '200171'][:slots]
    assert hero.skill == ''.join('%s,%s;' % (s, data['t'][str(gid)][2]) for s in expected_skills)
    assert hero.hero_type == 3
    assert Config.getTbCfgHeroU(11).level == 30
    assert Land.getLandCfgDefenderSoldierCount(4980498) == expected > 0
    table[4980498] = types.SimpleNamespace(wid=4980498, army='101,102')
    assert Land.getLandCfgDefenderArmyCount(123) == 9
    assert Land.getLandCfgDefenderSoldierCount(123) == 99
    panel = Panel(info)
    panel.refreshDefenderInfo()
    assert not info.is_npc_city
    troops = panel.m_widgets['land_type_b_shoujun_troops'].getChildByName('lb_content_2')
    assert troops.text == str(expected)
    icon = panel.m_widgets['land_type_b_shoujun'].getChildByName('img_icon_3')
    assert icon.visible is False
    label = panel.m_widgets['land_type_b_shoujun'].getChildByName('lb_content_2')
    label.callback(label, 2)
    assert panel.clicked
    panel.m_detailInfo = info
    panel.refreshDefenderArmyInfo()
    army_label = panel.m_widgets['land_type_b_shoujun_info'].getChildByName('lb_content_2')
    # npc_army_count=2 -> 2 队(默认编成), 单队兵力 = 3 * hp
    assert army_label.text == '%dX2' % (3 * data['t'][str(gid)][1]), army_label.text
    ns['_stzb_taishi_camp_detail_install']()
print('PASS 太师详情热更模拟')
