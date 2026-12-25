# -*- coding: utf-8 -*-
"""校验抽卡补丁 _onCardUpdate 的 heroid 提取：不同客户端版本实参个数（3/4 个）都能取到。"""
import textwrap

src = open("data/hotfix_recruit_no_refresh.py", encoding="utf-8").read()
start = src.index("        def _stzb_changed_heroid(")
end = src.index("        def _onCardUpdate(")
code = textwrap.dedent(src[start:end])
ns = {}
exec(code, ns)
pick = ns["_stzb_changed_heroid"]


class Row(object):
    def __init__(self, heroid):
        self.heroid = heroid


assert pick(([Row(123)], "Tb_hero", 1, None)) == 123, "老版本 3 参"
assert pick(("Tb_hero", 1, [Row(123)], "row")) == 123, "新版本 4 参"
assert pick(([Row(7)],)) == 7
assert pick(([],)) is None
assert pick(()) is None
assert pick(("Tb_hero", 1, [], "row")) is None
print("recruit _onCardUpdate heroid extraction passed")
