# 启动后只读取兵种命令常量，记录一次，不发送游戏操作。
def _stzb_troop_proto_probe(attempt=0):
    try:
        from network.net_command_def import NetCommandDef
        rows = sorted((name, getattr(NetCommandDef, name)) for name in dir(NetCommandDef)
                      if name.startswith('HERO_TYPE_') and isinstance(getattr(NetCommandDef, name), int))
        if not rows:
            raise RuntimeError('empty command definitions')
        print('[TROOP_PROTO] %r' % (rows,))
        _stzb_report('TROOP_PROTO', repr(rows))
    except Exception as error:
        if attempt == 0:
            print('[TROOP_PROTO] retry %r' % (error,))
        if attempt < 15:
            try:
                import game3d
                game3d.delay_exec(2.0, lambda: _stzb_troop_proto_probe(attempt + 1))
            except Exception as retry_error:
                print('[TROOP_PROTO] retry failed %r' % (retry_error,))
        else:
            print('[TROOP_PROTO] failed %r' % (error,))

try:
    import game3d
    game3d.delay_exec(2.0, _stzb_troop_proto_probe)
except Exception as error:
    print('[TROOP_PROTO] bootstrap failed %r' % (error,))
