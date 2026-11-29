"""Small live authentication checks; never log keys or submit measurements/commands."""
import http.client
import json
import re
import ssl
import time
from pathlib import Path
from urllib.parse import urlsplit

project = Path(__file__).resolve().parents[1]
source = project.joinpath('src/main.cpp').read_text(encoding='utf-8')
url = re.search(r'BACKEND_URL\s*=\s*"([^"]+)"', source)
if not url:
    raise SystemExit('Configured backend URL not found')
host = urlsplit(url.group(1))
if host.scheme != 'https' or host.hostname != 'breaker-backend-production-bb10.up.railway.app':
    raise SystemExit('Unexpected credential destination; refusing request')
secrets = project.joinpath('include/secrets.h').read_text(encoding='utf-8')
def value(name):
    match = re.search(r'^\s*#define\s+' + re.escape(name) + r'\s+"([^"\r\n]+)"', secrets, re.M)
    if not match:
        match = re.search(r'\b' + re.escape(name) + r'\s*(?:\[\s*\])?\s*=\s*"([^"\r\n]+)"', secrets)
    if not match:
        raise SystemExit(f'Cannot parse {name}; no credential values were printed')
    return match.group(1)
device, key = value('DEVICE_ID'), value('DEVICE_API_KEY')
results = []
cases = [('configured device credentials', device, key, 200),
         ('missing API key rejected', device, None, 401),
         ('invalid API key rejected', device, 'deliberately-invalid-local-test-key', 401),
         ('key cannot impersonate another controller', device + '-not-this-controller', key, 401)]
for name, controller, credential, expected in cases:
    connection = http.client.HTTPSConnection(host.hostname, timeout=20, context=ssl.create_default_context())
    headers = {'Content-Type': 'application/json'}
    if credential is not None:
        headers['X-API-Key'] = credential
    started = time.monotonic()
    try:
        connection.request('POST', '/api/device/v1/commands/poll', json.dumps({'controller_id': controller}), headers)
        reply = connection.getresponse()
        status = reply.status
        raw = reply.read(8193)
        valid = status == expected
        if status == 200:
            payload = json.loads(raw)
            valid = valid and payload.get('controller_id') == device and isinstance(payload.get('commands'), list)
        row = {'check': name, 'passed': valid, 'http_status': status, 'duration_ms': round((time.monotonic() - started)*1000)}
        results.append(row)
        print(f'{"PASS" if valid else "FAIL"}: {name}; HTTP {status}; {row["duration_ms"]} ms', flush=True)
    finally:
        connection.close()
Path(__file__).with_name('railway-auth-summary.json').write_text(json.dumps(results, indent=2), encoding='utf-8')
if not all(row['passed'] for row in results):
    raise SystemExit(1)
