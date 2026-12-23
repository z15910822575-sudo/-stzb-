import ast
from pathlib import Path

source = (Path(__file__).resolve().parent.parent / 'data/hotfix_solar_login.py').read_text()
tree = ast.parse(source)
fn = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == '_stzb_wrap_solar_check')
ns = {}
exec(compile(ast.Module(body=[fn], type_ignores=[]), '<test>', 'exec'), ns)
events = []

class Base:
    @classmethod
    def showWindow(cls):
        events.append('shown')

class UI(Base):
    pass

def original(self, show=False):
    events.append('map-update')
    if show:
        UI.showWindow()
        return True
    return 'unchanged'

check = ns['_stzb_wrap_solar_check'](original, lambda: UI)
assert check(None, True) is False
assert events == ['map-update']
assert check(None) == 'unchanged'
UI.showWindow()
assert events[-1] == 'shown' and 'showWindow' not in UI.__dict__
print('Solar login suppression regression passed')
