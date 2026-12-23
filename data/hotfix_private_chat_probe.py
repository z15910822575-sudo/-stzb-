# Report only protocol constants once per launch for private-chat compatibility.
try:
    from network.net_command_def import NetCommandDef as _private_cmd
    _private_names = ('GET_PERSONL_CHAT', 'SEND_PERSONL_CHAT', 'REQUEST_READ_PERSONAL_CHAT')
    _private_ids = [(name, getattr(_private_cmd, name, None)) for name in _private_names]
    _stzb_report('PRIVATE_PROTO', repr(_private_ids))
except Exception:
    pass
