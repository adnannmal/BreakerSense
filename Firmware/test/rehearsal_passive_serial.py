"""Read serial only: no reset, arming, command or status requests."""
import argparse
import json
import re
import time
from datetime import datetime
from pathlib import Path

import serial

parser = argparse.ArgumentParser()
parser.add_argument('--output', type=Path, required=True)
parser.add_argument('--duration', type=float, default=65)
args = parser.parse_args()
if args.output.exists():
    raise SystemExit('Refusing to overwrite evidence')
port = serial.Serial()
port.port = 'COM3'
port.baudrate = 9600
port.timeout = 0.1
port.dtr = port.rts = False
data = ''
error = None
started_at = datetime.now().astimezone().isoformat()
try:
    port.open()
    port.reset_input_buffer()
    started = time.monotonic()
    while time.monotonic() - started < args.duration:
        data += ''.join(c for c in port.read(2048).decode('ascii', errors='ignore')
                        if c in '\r\n\t' or 32 <= ord(c) <= 126)
except Exception as exc:
    error = f'{type(exc).__name__}: {exc}'
finally:
    if port.is_open:
        port.close()
    args.output.write_text(data, encoding='utf-8')
intervals = [int(x) for x in re.findall(r'sample_interval=(\d+) ms', data) if int(x)]
requests = re.findall(r'HTTPS (/\S+)=(\d+) ms HTTP=(-?\d+)', data)
checks = {
    'capture completed': error is None,
    'at least 18 sample intervals': len(intervals) >= 18,
    'sampling within unchanged 2950-3300 ms limit': bool(intervals) and min(intervals) >= 2950 and max(intervals) <= 3300,
    'no observed reset or crash': not re.search(r'\[SYSTEM\]|rst:|Guru Meditation|Brownout|watchdog got triggered', data),
    'no reported output activation': not re.search(r'GPIO=ON|GPIO[12]=ON|GPIO(?:25|23)=HIGH', data),
    'no command or arming event': '[COMMAND]' not in data and '[DEMO] ARMED' not in data,
    'observed network requests accepted': bool(requests) and all(code == '200' for _, _, code in requests),
}
summary = {
    'started_at': started_at,
    'finished_at': datetime.now().astimezone().isoformat(),
    'mode': 'passive serial read only; no serial commands, arming, reset or upload',
    'checks': checks,
    'error': error,
    'sampling': {'count': len(intervals), 'min_ms': min(intervals) if intervals else None,
                 'max_ms': max(intervals) if intervals else None, 'intervals_ms': intervals},
    'http_requests': len(requests),
    'http200': sum(code == '200' for _, _, code in requests),
    'scope': 'Idle after verified DISARM; operator may switch external supplies OFF. Not an energized-load cadence test.',
}
args.output.with_name(args.output.stem + '-summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
print(json.dumps(summary, indent=2), flush=True)
if not all(checks.values()):
    raise SystemExit(1)
