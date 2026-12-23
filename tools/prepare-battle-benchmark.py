#!/usr/bin/env python3
"""Prepare an empty, isolated benchmark fixture. Never use a live data directory."""
import pathlib, shutil, sys, tempfile

src = pathlib.Path(__file__).resolve().parents[1]
if len(sys.argv) != 2:
    raise SystemExit("Usage: prepare-battle-benchmark.py /tmp/new-directory")
dst = pathlib.Path(sys.argv[1]).resolve()
if not dst.is_relative_to(pathlib.Path(tempfile.gettempdir()).resolve()) or dst.exists():
    raise SystemExit("Destination must be a new directory under the system temporary directory")
dst.mkdir(mode=0o700)
shutil.copytree(src / 'lib', dst / 'lib')
shutil.copytree(src / 'config', dst / 'config')
data = dst / 'data'
data.mkdir()
srcmap = src / 'data/map'
shutil.copytree(srcmap, data / 'map', ignore=shutil.ignore_patterns('instance'))
(data / 'map/instance').mkdir()
born = srcmap / 'instance/season_born_point.json'
if born.exists():
    shutil.copy2(born, data / 'map/instance' / born.name)
(data / 'map/instance/season_city_state.json').write_text('{}')
names = 'affair_cfg alliance-city-production appearance_skins army_upkeep b_class battle_report_skeleton battle_skill_rules build_cfg build_cost build_facade_cfg build_res card_pack card_pack_active city-first-rewards city_defenders city_siege_config city_skins client_item_cfg cosmetic-resource-index custom_heroes economy_market fort_config fort_levels fort_native game_config garrison_city_cfg gear_config hero_achieve_cfg hero_advance hero_cfg hero_exp_need hero_hp hero_pool hero_ref hero_skills hero_star hero_type_cfg hero_type_features hero_type_innate icon_shop_cfg item_whitelist land_defenders land_info_template land_production login_rewards map_born map_cities map_junxian march_rules market_settings nation_strategy_config orig_scrub_rules policy_cfg power-rewards power_value recruit_cost recruit_timing renown_native scenic_map season_presentation_assets season_settlement_config skill_periodic skill_protocol skill_research skill_table star_weight taishi_army_profiles taishi_camps_s1 taishi_native_armies taishi_s1 tasks tasks_native tianxia_cfg tpl5026 tpl_gl40_5026 world world_event_tags'.split()
names.append('tianxia_test_defaults')
for name in names:
    p = src / 'data' / (name + '.json')
    if p.exists():
        shutil.copy2(p, data / p.name)
for p in (src / 'data').glob('*.txt'):
    shutil.copy2(p, data / p.name)
if (src / 'data/seasons').exists():
    shutil.copytree(src / 'data/seasons', data / 'seasons')
(data / 'servers.json').write_text('[{"id":3,"season":"s1","status":"smooth","openTime":1797985839,"name":"S1 load"}]')
(data / 'unions.json').write_text('{"seq":1001,"unions":{"1001":{"id":1001,"serverId":3,"leaderUid":9000001,"name":"Load"}}}')
for name in ['characters','lands','battles','accounts','tcp_session_state','pending_battles','mail']:
    (data / (name + '.json')).write_text('{}')
(dst / '.battle-benchmark-isolated').write_text('Synthetic benchmark only\n')
print(dst)
