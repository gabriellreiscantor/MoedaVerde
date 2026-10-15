"""Offline Docker acceptance: no cloud configuration or network is permitted."""
import json
import subprocess
import sys
import time
import uuid

image = sys.argv[1] if len(sys.argv) > 1 else 'pulse-observer:ci'
name = 'pulse-observer-smoke-' + uuid.uuid4().hex[:12]

def run(args, check=True):
    return subprocess.run(['docker', *args], text=True, capture_output=True, check=check, timeout=30)

production = run(['run', '--rm', '--network', 'none', image, 'node', 'src/observer.mjs', '--check'], check=False)
assert production.returncode == 1, production.stdout + production.stderr
assert json.loads(production.stdout)['ready_to_start'] is False
wallets = json.dumps([{'address': 'AArPXm8JatJiuyEffuC1un2Sc835SULa4uQqDcaGpAjV', 'category': 'B', 'enabled': True}])
try:
    run(['run', '--detach', '--name', name, '--network', 'none', '--read-only',
         '--tmpfs', '/app/pulse/data:uid=1000,gid=1000,mode=0700,size=16m',
         '--memory', '256m', '--pids-limit', '64',
         '--env', 'PULSE_WALLETS_JSON=' + wallets,
         image, 'node', 'src/observer.mjs', '--mock'])
    deadline = time.monotonic() + 20
    while True:
        healthy = run(['exec', name, 'node', 'src/observer-healthcheck.mjs'], check=False)
        if healthy.returncode == 0:
            break
        assert time.monotonic() < deadline, healthy.stdout + healthy.stderr
        time.sleep(0.25)
    probe = "const r=await fetch('http://127.0.0.1:8080/health/ready');const b=await r.json();if(r.status!==503||b.mode!=='MOCK'||b.capture_24h_verified!==false||b.real_orders_enabled!==false)process.exit(1);"
    run(['exec', name, 'node', '--input-type=module', '-e', probe])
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
                      'production_without_config': 'BLOCKED', 'sigterm_exit': state['ExitCode'],
                      'capture_24h_verified': False, 'real_orders_enabled': False}))
finally:
    logs = run(['logs', name], check=False)
    if sys.exc_info()[0]:
        print(logs.stdout + logs.stderr, file=sys.stderr)
    run(['rm', '--force', name], check=False)
