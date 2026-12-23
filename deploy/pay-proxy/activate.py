#!/usr/bin/python3
import os
import pathlib
import socket
import subprocess
import time
import urllib.request

DOMAIN = 'pay.xiaoxiangjia.icu'
IP = '38.76.211.134'
ENV = pathlib.Path('/etc/stzb-mock/shujiepay.env')
ORIGIN = 'https://' + DOMAIN

def run(*args):
    subprocess.run(args, check=True, stdout=subprocess.DEVNULL)

def ready_dns():
    try:
        addresses = {r[4][0] for r in socket.getaddrinfo(DOMAIN, 443, type=socket.SOCK_STREAM)}
        return addresses == {IP}
    except socket.gaierror:
        return False

def ready_https():
    try:
        with urllib.request.urlopen(ORIGIN + '/favicon.ico', timeout=5) as r:
            return r.status == 204
    except Exception:
        return False

def ready_payment():
    try:
        with urllib.request.urlopen(ORIGIN + '/mall', timeout=8) as r:
            return r.status == 200 and b'"paymentEnabled":true' in r.read()
    except Exception:
        return False

def write_env(data):
    tmp = ENV.with_name(ENV.name + '.activate-tmp')
    fd = os.open(tmp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.fchmod(fd, 0o600)
        with os.fdopen(fd, 'wb') as f:
            f.write(data)
            f.flush()
            os.fsync(f.fileno())
        os.replace(tmp, ENV)
    finally:
        if tmp.exists():
            tmp.unlink()

def main():
    if not ready_dns():
        print('Payment DNS is not ready', flush=True)
        return
    run('systemctl', 'enable', '--now', 'stzb-pay-proxy.service')
    for _ in range(30):
        if ready_https():
            break
        time.sleep(3)
    else:
        print('Payment HTTPS certificate is not ready', flush=True)
        return
    original = ENV.read_bytes()
    lines = [l for l in original.splitlines() if not l.startswith(b'SHUJIE_PAY_ORIGIN=')]
    write_env(b'\n'.join(lines + [('SHUJIE_PAY_ORIGIN=' + ORIGIN).encode()]) + b'\n')
    try:
        run('systemctl', 'restart', 'stzb-mock')
        run('systemctl', 'is-active', '--quiet', 'stzb-mock')
        # systemd 的进程启动早于商城监听端口。等待代理和应用均就绪。
        for _ in range(40):
            if ready_payment():
                break
            time.sleep(2)
        else:
            raise RuntimeError('Payment health check failed after restart')
    except Exception:
        write_env(original)
        run('systemctl', 'restart', 'stzb-mock')
        raise
    run('systemctl', 'disable', '--now', 'stzb-pay-activate.timer')
    print('Payment HTTPS enabled', flush=True)

if __name__ == '__main__':
    main()
