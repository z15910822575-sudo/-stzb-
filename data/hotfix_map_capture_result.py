# Map army animations accept Victory(1) for successful occupation results.
# Keep the original report row unchanged for the report list and details.
def _stzb_install_map_capture_result(attempt=0):
    import importlib
    installed = False
    for module_name in (
        'map_option_3d_2.options.map_army_ex.map_personal_army',
        'map_option_3d_2.options.map_march_v2.map_march_controller',
    ):
        try:
            module = importlib.import_module(module_name)
            cls = getattr(module, 'MapPersonalArmy')
            original = cls.onDBReportAttackAdd
            if getattr(original, '_stzb_capture_result', False):
                installed = True
                continue
            def wrap(method):
                class MapReportView(object):
                    def __init__(self, row):
                        self._row = row
                        self.result = 1
                    def __getattr__(self, name):
                        return getattr(self._row, name)
                def on_report(self, change_type, new_data):
                    try:
                        result = int(new_data.result)
                    except (AttributeError, TypeError, ValueError):
                        result = None
                    if result in (2, 3):
                        return method(self, change_type, MapReportView(new_data))
                    return method(self, change_type, new_data)
                on_report._stzb_capture_result = True
                return on_report
            cls.onDBReportAttackAdd = wrap(original)
            installed = True
        except (ImportError, AttributeError):
            pass
    if not installed and attempt < 30:
        try:
            import game3d
            game3d.delay_exec(2.0, lambda: _stzb_install_map_capture_result(attempt + 1))
        except Exception:
            pass

try:
    import game3d as _stzb_capture_game3d
    _stzb_capture_game3d.delay_exec(4.0, _stzb_install_map_capture_result)
except Exception:
    pass
