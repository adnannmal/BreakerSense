"""Observe the normal firmware against Railway; never send ON or fabricate measurements."""
import argparse
import json
import re
import time
from pathlib import Path
import serial

p = argparse.ArgumentParser()
p.add_argument('--port', default='COM3')
p.add_argument('--duration', type=float, default=100)
p.add_argument('--log-prefix', default='railway-live')
args = p.parse_args()
root = Path(__file__).parent
if not re.fullmatch(r'[A-Za-z0-9_-]+', args.log_prefix):
    raise SystemExit('Invalid log prefix')
s = serial.Serial()
s.port, s.baudrate, s.timeout = args.port, 9600, .1
s.dtr = s.rts = False
s.open()
s.reset_input_buffer()
s.rts = True
time.sleep(.1)
s.rts = False
data = ''
started = time.monotonic()
next_status = 10
next_progress = 20
try:
    while time.monotonic() - started < args.duration:
        data += ''.join(c for c in s.read(2048).decode('ascii', errors='ignore')
                        if c in '\r\n\t' or 32 <= ord(c) <= 126)
        elapsed = time.monotonic() - started
        if elapsed >= next_status and 'ON_enabled=0' in data:
            s.write(b'STATUS\n')
            next_status += 20
        if elapsed >= next_progress:
            root.joinpath(args.log_prefix + '.log').write_text(data, encoding='utf-8')
            matches = re.findall(r'HTTPS (/\S+)=(\d+) ms HTTP=(-?\d+)', data)
            print(f'Observed {int(elapsed)}s: HTTPS requests={len(matches)}, HTTP 200={sum(code == "200" for _, _, code in matches)}', flush=True)
            next_progress += 20
finally:
    s.close()
    root.joinpath(args.log_prefix + '.log').write_text(data, encoding='utf-8')

requests = [(path, int(ms), int(code)) for path, ms, code in re.findall(r'HTTPS (/\S+)=(\d+) ms HTTP=(-?\d+)', data)]
intervals = [int(x) for x in re.findall(r'sample_interval=(\d+) ms', data) if int(x)]
heaps = [int(x) for x in re.findall(r'heap=(\d+)', data)]
checks = {
    'normal firmware and output disabled': 'ON_enabled=0 storage=OK physical=UNKNOWN' in data and '[BENCH]' not in data,
    'real HTTPS telemetry accepted': sum(path == '/telemetry' and code == 200 for path, _, code in requests) >= 5 and '[API] Telemetry rejected or invalid:' not in data,
    'real command polls accepted': sum(path == '/commands/poll' and code == 200 for path, _, code in requests) >= 5,
    'missing sensor handled': '[PZEM] Invalid reading; status-only heartbeat.' in data,
    'GPIO remains OFF': 'GPIO=OFF physical=UNKNOWN' in data and 'GPIO=ON' not in data,
    'no repeated boot or watchdog panic': len(re.findall(r'\[SYSTEM\] pzem-v1-reliable-\d+', data)) == 1 and 'Guru Meditation' not in data and 'watchdog got triggered' not in data,
    'backend confirms status-only samples': len(re.findall(r'\[API\] V1 telemetry STATUS_ONLY seq=\d+ sensor=ERROR', data)) >= 5,
    'backend acceptance counters available': '[API STATUS] telemetry_ok=' in data,
    'sampling remains near 3 seconds': len(intervals) >= 15 and min(intervals) >= 2950 and max(intervals) <= 3200,
}
summary = {'checks': checks, 'requests': len(requests), 'http200': sum(code == 200 for _, _, code in requests),
           'sample_intervals': {'count': len(intervals), 'min_ms': min(intervals) if intervals else None,
                                'mean_ms': sum(intervals)/len(intervals) if intervals else None,
                                'max_ms': max(intervals) if intervals else None},
           'heap_min': min(heaps) if heaps else None, 'heap_max': max(heaps) if heaps else None}
for endpoint in ['/telemetry', '/commands/poll']:
    durations = [ms for path, ms, code in requests if path == endpoint and code == 200]
    summary[endpoint] = {'count': len(durations), 'min_ms': min(durations) if durations else None,
                         'mean_ms': sum(durations)/len(durations) if durations else None,
                         'max_ms': max(durations) if durations else None}
root.joinpath(args.log_prefix + '-summary.json').write_text(json.dumps(summary, indent=2), encoding='utf-8')
print(json.dumps(summary, indent=2))
if not all(checks.values()):
    print(data[-7500:])
    raise SystemExit(1)
