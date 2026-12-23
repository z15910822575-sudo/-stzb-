# -*- coding: utf-8 -*-
# Download repaired portraits after the main scene has finished entering.
# The startup minifile list remains at its original versions.
def _stzb_install_portrait_idle(attempt=0):
    try:
        import sys
        import game3d
        module = sys.modules.get('main.main_scene')
        scene_cls = getattr(module, 'MainScene', None) if module else None
        if scene_cls is None:
            if attempt < 720:
                game3d.delay_exec(5.0, lambda: _stzb_install_portrait_idle(attempt + 1))
            return
        if getattr(scene_cls, '_stzb_portrait_idle_hook', False):
            return
        original = scene_cls._finalNotification
        original_exit = scene_cls._exitMainScene
        state = {'generation': 0, 'cache': {}}
        import base64
        bits = base64.b64decode(_STZB_PORTRAIT_REPAIR_BITS)
        candidates = [(name, version + 100000000, size)
                      for i, (name, version, size) in enumerate(_PORTRAIT_ENTRIES)
                      if i // 8 < len(bits) and bits[i // 8] & (1 << (i % 8))]
        candidates.sort(key=lambda x: (0 if x[0].endswith('.jpg') else 1, x[0]))

        def tick(scene, generation, offset, failures):
            if generation != state['generation']:
                return
            try:
                if not scene.isInScene():
                    game3d.delay_exec(20.0, lambda: tick(scene, generation, offset, failures))
                    return
                if offset >= len(candidates):
                    _stzb_report('PORTRAIT_IDLE', 'finished')
                    return
                from core_framework.update.mini_game_update_manager import MiniGameUpdateManager
                from core_framework.update.patch_retail.mini_game_download_handler import MinifileInfo
                manager = MiniGameUpdateManager.getInstance()
                if not MiniGameUpdateManager.isFeatureActive() or not manager.m_inited_minifile_list_info_from_cdn:
                    game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures))
                    return
                if manager.m_current_is_downloading:
                    game3d.delay_exec(20.0, lambda: tick(scene, generation, offset, failures))
                    return
                url = 'http://' + _STZB_LOG_HOST + '/portrait-repair/{2}'
                batch = candidates[offset:offset + 4]
                cache = manager.m_minifile_list_on_cdn_cache_dict
                if not isinstance(cache, dict):
                    game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures))
                    return
                names = []
                versions = {}
                for name, version, size in batch:
                    old = cache.get(name)
                    if old is not None and getattr(old, 'svn_version', -1) > version:
                        continue
                    entry = MinifileInfo(0, version, size, name, url)
                    previous = state['cache'].get(name)
                    if previous and previous[0] is cache:
                        old = previous[1]
                    state['cache'][name] = (cache, old, entry)
                    cache[name] = entry
                    names.append(name[4:])
                    versions[name[4:]] = (version, size)
                if not names:
                    game3d.delay_exec(12.0, lambda: tick(scene, generation, offset + len(batch), 0))
                    return
                # The native idle API accepts paths relative to res/, and looks up
                # their versions and URLs in the CDN cache.
                ready, code, pending = manager.preStartIdle(names)
                if not ready:
                    if not pending:
                        game3d.delay_exec(0.3, lambda: tick(scene, generation, offset + len(batch), 0))
                    elif failures < 2:
                        game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures + 1))
                    else:
                        _stzb_report('PORTRAIT_IDLE', 'skipped unavailable batch %d' % offset)
                        game3d.delay_exec(12.0, lambda: tick(scene, generation, offset + len(batch), 0))
                    return
                finished = [False]
                def completed():
                    if finished[0]:
                        return
                    finished[0] = True
                    if generation != state['generation']:
                        return
                    try:
                        # The native idle manager calls its completion callback on success.
                        downloaded = [MinifileInfo(0, versions[name][0], versions[name][1], name, url)
                                      for name in pending]
                        manager.updateDownloadedInfo(downloaded)
                        if offset == 0 or offset % 400 == 0:
                            _stzb_report('PORTRAIT_IDLE', 'downloaded through %d of %d' %
                                         (offset + len(batch), len(candidates)))
                        ok, _, remaining = manager.preStartIdle(names)
                        if ok and remaining and failures < 2:
                            game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures + 1))
                        else:
                            game3d.delay_exec(12.0, lambda: tick(scene, generation, offset + len(batch), 0))
                    except Exception:
                        if failures < 2:
                            game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures + 1))
                def watchdog():
                    if finished[0] or generation != state['generation']:
                        return
                    if manager.m_current_is_downloading:
                        game3d.delay_exec(60.0, watchdog)
                        return
                    finished[0] = True
                    if failures < 2:
                        game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures + 1))
                    else:
                        _stzb_report('PORTRAIT_IDLE', 'skipped failed batch %d' % offset)
                        game3d.delay_exec(12.0, lambda: tick(scene, generation, offset + len(batch), 0))
                game3d.delay_exec(60.0, watchdog)
                manager.startIdle(pending, None, completed)
            except Exception as error:
                _stzb_report('PORTRAIT_IDLE_ERROR', repr(error)[:300])
                # Bound unexpected failures so a broken API cannot cause a retry storm.
                if failures < 2:
                    game3d.delay_exec(30.0, lambda: tick(scene, generation, offset, failures + 1))

        def schedule(scene):
            state['generation'] += 1
            generation = state['generation']
            game3d.delay_exec(30.0, lambda: tick(scene, generation, 0, 0))

        def entered(self, *args, **kwargs):
            result = original(self, *args, **kwargs)
            schedule(self)
            return result

        def exited(self, *args, **kwargs):
            state['generation'] += 1
            for name, (cache, old, entry) in state['cache'].items():
                if cache.get(name) is entry:
                    if old is None:
                        cache.pop(name, None)
                    else:
                        cache[name] = old
            state['cache'].clear()
            return original_exit(self, *args, **kwargs)

        scene_cls._finalNotification = entered
        scene_cls._exitMainScene = exited
        scene_cls._stzb_portrait_idle_hook = True
        _stzb_report('PORTRAIT_IDLE', 'scene hook installed')
        # The module can finish loading after the scene has already entered.
        try:
            scene = scene_cls.getInstance()
            if scene.isInScene():
                schedule(scene)
        except Exception:
            pass
    except Exception as error:
        print('[PORTRAIT_IDLE] install error', repr(error))
        if attempt < 8:
            try:
                import game3d
                game3d.delay_exec(1.0, lambda: _stzb_install_portrait_idle(attempt + 1))
            except Exception:
                pass

try:
    import game3d
    game3d.delay_exec(1.0, _stzb_install_portrait_idle)
except Exception:
    pass
