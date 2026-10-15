"""Offline Docker acceptance: no cloud configuration or network is permitted."""
import json
import subprocess
import sys
import time
import uuid

image = sys.argv[1] if len(sys.argv) > 1 else 'pulse-observer:ci'

def run(args, check=True):
    return subprocess.run(['docker', *args], text=True, capture_output=True, check=check, timeout=30)

production = run(['run', '--rm', '--network', 'none', image, 'node', 'src/observer.mjs', '--check'], check=False)
assert production.returncode == 1, production.stdout + production.stderr
assert json.loads(production.stdout)['ready_to_start'] is False
root_without_mount = run(['run', '--rm', '--network', 'none', '--user', '0:0', image,
                          'node', 'src/observer-launcher.mjs', '--mock'], check=False)
assert root_without_mount.returncode == 1
assert 'OBSERVER_PRIVILEGE_BOOTSTRAP_FAILED' in root_without_mount.stderr
assert 'HEALTH_LISTENING' not in root_without_mount.stdout
wallets = json.dumps([{'address': 'AArPXm8JatJiuyEffuC1un2Sc835SULa4uQqDcaGpAjV', 'category': 'B', 'enabled': True}])

def exercise(railway_root_volume=False):
    name = 'pulse-observer-smoke-' + uuid.uuid4().hex[:12]
    volume_uid = 0 if railway_root_volume else 1000
    platform_args = ['--user', '0:0', '--env', 'RAILWAY_RUN_UID=0',
                     '--env', 'RAILWAY_VOLUME_MOUNT_PATH=/app/pulse/data'] if railway_root_volume else []
    try:
        run(['run', '--detach', '--name', name, '--network', 'none', '--read-only',
         '--tmpfs', f'/app/pulse/data:uid={volume_uid},gid={volume_uid},mode=0700,size=16m',
         '--memory', '256m', '--pids-limit', '64',
         '--env', 'PULSE_WALLETS_JSON=' + wallets,
         *platform_args, image, 'node', 'src/observer-launcher.mjs', '--mock'])
        deadline = time.monotonic() + 20
        while True:
            healthy = run(['exec', name, 'node', 'src/observer-healthcheck.mjs'], check=False)
            if healthy.returncode == 0:
                break
            assert time.monotonic() < deadline, healthy.stdout + healthy.stderr
            time.sleep(0.25)
        probe = "const r=await fetch('http://127.0.0.1:8080/health/ready');const b=await r.json();if(r.status!==503||b.mode!=='MOCK'||b.capture_24h_verified!==false||b.real_orders_enabled!==false)process.exit(1);"
        run(['exec', name, 'node', '--input-type=module', '-e', probe])
        identity = "import fs from 'node:fs';const status=fs.readFileSync('/proc/1/status','utf8');for(const k of ['Uid','Gid']){const line=status.split('\\n').find(l=>l.startsWith(k+':'));if(!line||!line.split(/\\s+/).slice(1).filter(Boolean).every(v=>v==='1000'))process.exit(1);}const s=fs.statSync('/app/pulse/data');if(s.uid!==1000||s.gid!==1000)process.exit(1);"
        run(['exec', name, 'node', '--input-type=module', '-e', identity])
        records = []
        while not records:
            read = run(['exec', name, 'node', '--input-type=module', '-e',
                    "import fs from 'node:fs';process.stdout.write(fs.readFileSync('data/pulse-events.jsonl','utf8'));"])
            records = [json.loads(line) for line in read.stdout.splitlines() if line.strip()]
            assert time.monotonic() < deadline, 'No offline mock events'
            if not records:
                time.sleep(0.25)
        assert all(row['mode'] == 'MOCK' for row in records)
        assert any(row['kind'] == 'event' for row in records)
        run(['stop', '--time', '10', name])
        state = json.loads(run(['inspect', '--format', '{{json .State}}', name]).stdout)
        assert state['ExitCode'] == 0, state
        print(json.dumps({'container_smoke': 'PASSED', 'network': 'NONE', 'mock_only': True,
                      'scenario': 'RAILWAY_ROOT_VOLUME' if railway_root_volume else 'DEFAULT_NON_ROOT',
                      'observer_uid': 1000, 'observer_gid': 1000,
                      'production_without_config': 'BLOCKED', 'sigterm_exit': state['ExitCode'],
                      'capture_24h_verified': False, 'real_orders_enabled': False}))
    finally:
        logs = run(['logs', name], check=False)
        if sys.exc_info()[0]:
            print(logs.stdout + logs.stderr, file=sys.stderr)
        run(['rm', '--force', name], check=False)

exercise()
exercise(railway_root_volume=True)
