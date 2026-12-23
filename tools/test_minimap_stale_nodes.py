import runpy
from pathlib import Path
import unittest

mod = runpy.run_path(str(Path(__file__).resolve().parents[1] / 'data' / 'hotfix_minimap_stale_nodes.py'))
class Panel:
    def __init__(self, error=None): self.error = error
    def getParent(self):
        if self.error: raise RuntimeError(self.error)
        return None
class Cell:
    def __init__(self, panel): self.panel = panel
    def getWidgetItemPanel(self): return self.panel
class Content:
    def __init__(self, cells): self.m_tableViewItemsCache = {1: cells}; self.calls = []
    def _refreshAllCell(self, arg): self.calls.append('refresh'); return arg
    def _onReceiveBigMapData(self): self.calls.append('receive')
class Test(unittest.TestCase):
    def test_cleanup_and_preserve_callbacks(self):
        live, dead = Cell(Panel()), Cell(Panel('self == NULL'))
        cells = [live, dead, Cell(None)]
        mod['_stzb_minimap_install_class'](Content)
        mod['_stzb_minimap_install_class'](Content)
        c = Content(cells)
        self.assertEqual(c._refreshAllCell(42), 42)
        self.assertEqual(cells, [live])
        c._onReceiveBigMapData()
        self.assertEqual(c.calls, ['refresh', 'receive'])
    def test_unrelated_errors_are_visible(self):
        with self.assertRaises(RuntimeError):
            mod['_stzb_minimap_prune'](Content([Cell(Panel('other error'))]))
if __name__ == '__main__': unittest.main()
