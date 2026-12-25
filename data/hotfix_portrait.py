# The portrait index is supplied by buildHotfix before this module runs.
def _install_portrait_resources(attempt=0):
    try:
        from core_framework.update.mini_game_update_manager import MiniGameUpdateManager
        from core_framework.update.patch_retail.mini_game_download_handler import MinifileInfo
        cls = MiniGameUpdateManager
        if getattr(cls, '_stzb_portrait_hook', False):
            return
        original = cls._processMinifileListContent
        url_format = 'http://' + _STZB_LOG_HOST + '/portrait-assets/{2}'
        versions = dict((name, version) for name, version, size in _PORTRAIT_ENTRIES)
        entries = [MinifileInfo(0, version, size, name, url_format)
                   for name, version, size in _PORTRAIT_ENTRIES]

        def _process(self, files, *args, **kwargs):
            try:
                files = list(files)
                positions = dict((x.relative_path, i) for i, x in enumerate(files))
                for entry in entries:
                    pos = positions.get(entry.relative_path)
                    if pos is None:
                        positions[entry.relative_path] = len(files)
                        files.append(entry)
                    elif getattr(files[pos], 'svn_version', -1) <= versions[entry.relative_path]:
                        files[pos] = entry
                _stzb_report('PORTRAIT', 'registered %d resources' % len(entries))
            except Exception:
                import traceback
                _stzb_report('PORTRAIT_EXC', traceback.format_exc()[-1200:])
            return original(self, files, *args, **kwargs)

        cls._processMinifileListContent = _process
        cls._stzb_portrait_hook = True
        _stzb_report('PORTRAIT', 'resource hook installed')
        # 资源下载到 writablePath/res/，但 FileUtils 搜索路径默认只有 ui/ 和 ''，
        # 客户端按 card/... 加载时找不到 res/ 下的文件，立绘因此空白。补上 res/ 搜索路径。
        try:
            from cocosui import cc
            _fu = cc.FileUtils.getInstance()
            _sp = list(_fu.getSearchPaths())
            if 'res/' not in _sp and 'res' not in _sp:
                _sp.append('res/')
                try:
                    _fu.setSearchPaths(_sp)
                except Exception:
                    _fu.addSearchPath('res/')
            _stzb_report('PORTRAIT', 'searchpath=%r' % (_fu.getSearchPaths(),))
        except Exception as _e:
            _stzb_report('PORTRAIT', 'searchpath err %r' % _e)
        # The client may restore its previous cache after processing the list.
        entry_by_path = dict((entry.relative_path, entry) for entry in entries)

        def _ensure_file(path):
            try:
                if not isinstance(path, str):
                    return
                key = path if path.startswith('res/') else 'res/' + path
                entry = entry_by_path.get(key)
                if entry is None:
                    return
                manager = cls.getInstance()
                cache = manager.m_minifile_list_on_cdn_cache_dict
                if manager.isInited() and isinstance(cache, dict):
                    old = cache.get(key)
                    if old is None or getattr(old, 'svn_version', -1) <= versions[key]:
                        cache[key] = entry
            except Exception:
                pass

        def _install_fetch_guard():
            try:
                from core_framework.update.mini_game_engine_fetch_file_manager import MiniGameEngineFetchFileManger
                fetch_cls = MiniGameEngineFetchFileManger
                if getattr(fetch_cls, '_stzb_portrait_fetch_guard', False):
                    return

                def guard(original, many):
                    def wrapped(self, *args, **kwargs):
                        paths = args[0] if args else kwargs.get('fileList' if many else 'filePath')
                        if many and isinstance(paths, (list, tuple)):
                            for path in paths:
                                _ensure_file(path)
                        elif not many:
                            _ensure_file(paths)
                        return original(self, *args, **kwargs)
                    return wrapped

                fetch_cls.addFetchFileList = guard(fetch_cls.addFetchFileList, True)
                fetch_cls._engineFetchFileCall = guard(fetch_cls._engineFetchFileCall, False)
                fetch_cls._stzb_portrait_fetch_guard = True
            except Exception:
                pass

        def _refresh_cache(attempt=0):
            try:
                manager = cls.getInstance()
                cache = getattr(manager, 'm_minifile_list_on_cdn_cache_dict', None)
                if manager.isInited() and isinstance(cache, dict):
                    _install_fetch_guard()
                    for entry in entries:
                        existing = cache.get(entry.relative_path)
                        if existing is None or getattr(existing, 'svn_version', -1) <= versions[entry.relative_path]:
                            cache[entry.relative_path] = entry
                    _stzb_report('PORTRAIT', 'cache ready %d' % len(entries))
                elif attempt < 60:
                    import game3d
                    game3d.delay_exec(1.0, lambda: _refresh_cache(attempt + 1))
            except Exception:
                import traceback
                _stzb_report('PORTRAIT_EXC', traceback.format_exc()[-1200:])
        _install_fetch_guard()
        try:
            import game3d
            game3d.delay_exec(3.0, _refresh_cache)
        except Exception:
            pass
    except Exception:
        if attempt < 8:
            try:
                import game3d
                game3d.delay_exec(0.25, lambda: _install_portrait_resources(attempt + 1))
                return
            except Exception:
                pass
        import traceback
        _stzb_report('PORTRAIT_EXC', traceback.format_exc()[-1200:])

_install_portrait_resources()
