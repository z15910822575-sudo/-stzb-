# Register verified native UI textures and sound banks missing from the retail index.
def _stzb_register_game_assets(attempt=0):
    try:
        from core_framework.update.mini_game_update_manager import MiniGameUpdateManager
        from core_framework.update.patch_retail.mini_game_download_handler import MinifileInfo
        cls = MiniGameUpdateManager
        if getattr(cls, '_stzb_game_assets_hook', False):
            return
        fmt = 'http://' + _STZB_LOG_HOST + '/game-assets/{2}'
        entries = dict(('res/' + name, MinifileInfo(0, version, size, 'res/' + name, fmt))
                       for name, version, size in _STZB_GAME_ASSETS)
        entries.update(('res/' + name, MinifileInfo(0, version, size, 'res/' + name, fmt))
                       for name, version, size in _STZB_SEASON_ASSETS)
        original = cls._processMinifileListContent
        def process(self, files, *args, **kwargs):
            files = list(files)
            positions = dict((getattr(item, 'relative_path', None), i)
                             for i, item in enumerate(files))
            for name, entry in entries.items():
                pos = positions.get(name)
                if pos is None:
                    files.append(entry)
                elif getattr(files[pos], 'svn_version', -1) <= getattr(entry, 'svn_version', 0):
                    files[pos] = entry
            return original(self, files, *args, **kwargs)
        cls._processMinifileListContent = process
        cls._stzb_game_assets_hook = True
        print('[STZB ASSETS] registered CDN hook with %d entries' % len(entries))
        def refresh(n=0):
            try:
                manager = cls.getInstance()
                cache = getattr(manager, 'm_minifile_list_on_cdn_cache_dict', None)
                if manager.isInited() and isinstance(cache, dict):
                    for name, entry in entries.items():
                        old = cache.get(name)
                        if old is None or getattr(old, 'svn_version', -1) <= getattr(entry, 'svn_version', 0):
                            cache[name] = entry
                    print('[STZB ASSETS] cache ready with %d settlement resources' %
                          len(_STZB_SEASON_ASSETS))
                    return
            except Exception:
                pass
            if n < 12:
                try:
                    import game3d
                    game3d.delay_exec(2.0, lambda: refresh(n + 1))
                except Exception:
                    pass
        try:
            import game3d
            game3d.delay_exec(3.0, refresh)
        except Exception:
            pass
    except Exception:
        if attempt < 8:
            try:
                import game3d
                game3d.delay_exec(0.25, lambda: _stzb_register_game_assets(attempt + 1))
            except Exception:
                pass

_stzb_register_game_assets()
