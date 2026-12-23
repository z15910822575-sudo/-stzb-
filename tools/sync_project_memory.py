#!/usr/bin/env python3
"""Synchronize shared project instructions over SSH. Requires normal SSH authentication."""
import argparse
import base64
import hashlib
import json
from pathlib import Path
import shlex
import subprocess

ROOT = Path(__file__).resolve().parents[1]
FILES = ("AGENTS.md", "docs/PROJECT_MEMORY.md")
REV = ROOT / ".project-memory-revision"
REMOTE = "/www/wwwroot/stzb-mock"

# The remote lock serializes pushes from cooperating agents.
REMOTE_CODE = r"""
import base64, fcntl, hashlib, json, os, pathlib, shutil, sys, time
root = pathlib.Path('/www/wwwroot/stzb-mock')
files = ('AGENTS.md', 'docs/PROJECT_MEMORY.md')
def read():
    return {n: (root/n).read_bytes() for n in files}
def rev(data):
    return hashlib.sha256(b''.join(n.encode()+b'\0'+data[n]+b'\0' for n in files)).hexdigest()
request = json.load(sys.stdin)
with (root/'.project-memory-lock').open('a') as lock:
    fcntl.flock(lock, fcntl.LOCK_EX)
    current = read()
    if request['action'] == 'push':
        if request.get('revision') != rev(current):
            sys.exit('Remote memory changed. Pull and merge before pushing.')
        incoming = {n: base64.b64decode(request['files'][n]) for n in files}
        backup = root/'.sync-backups'/('memory-'+str(time.time_ns()))
        for n in files:
            (backup/n).parent.mkdir(parents=True, exist_ok=True)
            shutil.copy2(root/n, backup/n)
        for n in files:
            dest = root/n
            tmp = dest.with_name(dest.name+'.memory-tmp')
            tmp.write_bytes(incoming[n])
            os.chmod(tmp, dest.stat().st_mode & 0o777)
            os.replace(tmp, dest)
        current = incoming
    print(json.dumps({'revision': rev(current), 'files': {
        n: base64.b64encode(current[n]).decode() for n in files}}))
"""

def revision(data):
    return hashlib.sha256(b''.join(n.encode()+b'\0'+data[n]+b'\0' for n in FILES)).hexdigest()

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("action", choices=("pull", "push"))
    parser.add_argument("--host", default="root@38.76.211.134")
    args = parser.parse_args()
    if args.host.startswith("-"):
        parser.error("Invalid SSH host")
    local = {n: (ROOT/n).read_bytes() for n in FILES}
    baseline = REV.read_text().strip() if REV.exists() else None
    if args.action == "push" and not baseline:
        parser.error("Pull a baseline before pushing")
    request = {"action": args.action, "revision": baseline}
    if args.action == "push":
        request["files"] = {n: base64.b64encode(v).decode() for n,v in local.items()}
    result = subprocess.run(["ssh", args.host, "python3 -c " + shlex.quote(REMOTE_CODE)],
                            input=json.dumps(request), text=True, stdout=subprocess.PIPE, check=True)
    response = json.loads(result.stdout)
    remote = {n: base64.b64decode(response["files"][n]) for n in FILES}
    if args.action == "pull":
        if revision(local) != response["revision"] and revision(local) != baseline:
            parser.error("Local memory has unmerged changes; save and merge them first")
        for n,v in remote.items():
            (ROOT/n).write_bytes(v)
    REV.write_text(response["revision"]+"\n")
    print("Shared memory", args.action, "complete")

if __name__ == "__main__":
    main()
