# Discard destroyed mini-map list cells before native refresh removes their Cocos panels.
def _stzb_minimap_prune(content):
    cache = getattr(content, 'm_tableViewItemsCache', None)
    if not isinstance(cache, dict):
        return 0
    removed = 0
    for cells in list(cache.values()):
        if not isinstance(cells, list):
            continue
        keep = []
        for cell in cells:
            try:
                panel = cell.getWidgetItemPanel()
                if panel is None:
                    removed += 1
                    continue
                # Calling a native Node method detects a freed Cocos object.
                panel.getParent()
            except RuntimeError as exc:
                if 'NULL' not in str(exc) and 'null' not in str(exc):
                    raise
                removed += 1
                continue
            except AttributeError:
                # Leave unknown cell types to the native implementation.
                pass
            keep.append(cell)
        cells[:] = keep
    return removed


def _stzb_minimap_install_class(cls):
    if getattr(cls, '_stzb_stale_nodes_fixed', False):
        return True

    def wrap(original):
        def refresh(self, *args, **kwargs):
            removed = _stzb_minimap_prune(self)
            if removed:
                print('[MINIMAP] discarded destroyed cells=%d' % removed)
            return original(self, *args, **kwargs)
        return refresh

    for name in ('_refreshAllCell', '_onReceiveBigMapData'):
        setattr(cls, name, wrap(getattr(cls, name)))
    cls._stzb_stale_nodes_fixed = True
    print('[MINIMAP] stale cell cleanup installed')
    return True


def _stzb_minimap_install(attempt=0):
    try:
        from mini_map.mini_map_list_content import MiniMapListContent
        _stzb_minimap_install_class(MiniMapListContent)
    except (ImportError, AttributeError):
        if attempt < 30:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_minimap_install(attempt + 1))
            except Exception:
                pass

try:
    import game3d as _stzb_minimap_game3d
    _stzb_minimap_game3d.delay_exec(4.0, _stzb_minimap_install)
except Exception:
    pass
