# Report rows use ReportResult.SUC_OCCP (2) and UNION_OCCP (3).
# The map's report-add listener can queue a failure tip for these rows.
# Leave the report intact and let the OCCUPY_LAND scene message show the result.
def _stzb_install_land_notice_guard(attempt=0):
    try:
        from map_public.map_newbie_occupied_data import MapNewbieOccupiedData
        original = MapNewbieOccupiedData._onReportAdd
        if getattr(original, '_stzb_land_notice_guard', False):
            return
        def on_report(self, change_type, row):
            try:
                captured = int(row.result) in (2, 3) and not int(row.is_pvp)
            except (AttributeError, TypeError, ValueError):
                captured = False
            if captured:
                return
            return original(self, change_type, row)
        on_report._stzb_land_notice_guard = True
        MapNewbieOccupiedData._onReportAdd = on_report
    except (ImportError, AttributeError):
        if attempt < 30:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_install_land_notice_guard(attempt + 1))
            except Exception:
                pass

try:
    import game3d as _stzb_land_notice_game3d
    _stzb_land_notice_game3d.delay_exec(4.0, _stzb_install_land_notice_guard)
except Exception:
    pass
