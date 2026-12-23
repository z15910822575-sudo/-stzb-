# The classic client assigns standalone servers to the S1 tab in
# LoginData._organizeServerList. Keep its combined-server handling intact.
def _stzb_fix_server_season_rows(data):
    rows = getattr(data, 'm_serverListToPresent', None)
    if not isinstance(rows, (list, tuple)):
        return
    for row in rows:
        try:
            def field(key, default=None):
                return row.get(key, default) if isinstance(row, dict) else getattr(row, key, default)
            ids = field('server_id_list', [])
            if field('combine_name', '') or len(ids) != 1:
                continue
            season = int(data.getSeasonByServerId(int(ids[0])))
            if season not in (2, 3) or field('index') != data.SERVER_SEASON_1:
                continue
            if isinstance(row, dict):
                row['index'] = season
            else:
                row.index = season
        except (AttributeError, KeyError, TypeError, ValueError):
            continue


def _stzb_install_server_season_list(attempt=0):
    try:
        from login.data.login_data import LoginData
        original = LoginData._organizeServerList
        if getattr(original, '_stzb_season_list', False):
            return
        def organize(self, *args, **kwargs):
            result = original(self, *args, **kwargs)
            _stzb_fix_server_season_rows(self)
            return result
        organize._stzb_season_list = True
        LoginData._organizeServerList = organize
        return
    except (ImportError, AttributeError):
        pass
    if attempt < 240:
        try:
            import game3d
            game3d.delay_exec(0.5, lambda: _stzb_install_server_season_list(attempt + 1))
        except Exception:
            pass


try:
    import game3d as _stzb_season_list_game3d
    _stzb_season_list_game3d.delay_exec(0.1, _stzb_install_server_season_list)
except Exception:
    pass
