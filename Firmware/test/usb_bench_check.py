"""Verify the explicitly local-only bench image. Refuses ON tests on any other image."""
import argparse
import re
import time
from pathlib import Path
import serial

parser = argparse.ArgumentParser()
parser.add_argument('--port', default='COM3')
parser.add_argument('--duration', type=float, default=45)
parser.add_argument('--log', type=Path, default=Path(__file__).with_name('usb-bench.log'))
args = parser.parse_args()
port = serial.Serial()
port.port, port.baudrate, port.timeout = args.port, 9600, 0.05
port.dtr = port.rts = False
port.open()
port.reset_input_buffer()
port.rts = True
time.sleep(0.1)
port.rts = False
started = time.monotonic()
data = ''
sent = set()
schedule = [(2, b'STATUS\n'), (7, b'ON\n'), (12, b'OFF\n'),
            (16, b'RESET\n'), (21, b'STATUS\n'),
            (26, b'X' * 80 + b'\nOFF\n'), (31, b'O'), (32, b'FF\n'),
            (35, b'ON\nSTATUS\n')]
try:
    while time.monotonic() - started < args.duration:
        chunk = port.read(2048).decode('ascii', errors='ignore')
        data += ''.join(c for c in chunk if c in '\r\n\t' or 32 <= ord(c) <= 126)
        # Never send ON based on an assumed image or stale port identification.
        verified = '[BENCH] Local tests only; Wi-Fi disabled; GPIO ON disabled.' in data and 'ON_enabled=0' in data
        for i, (at, command) in enumerate(schedule):
            if i not in sent and verified and time.monotonic() - started >= at:
                port.write(command)
                sent.add(i)
finally:
    port.close()
    args.log.write_text(data, encoding='utf-8')

intervals = [int(x) for x in re.findall(r'sample_interval=(\d+) ms', data) if int(x)]
tests = {
    'bench identity and output disabled': '[BENCH] Local tests only; Wi-Fi disabled; GPIO ON disabled.' in data and 'ON_enabled=0' in data,
    'on-device controller self-tests': 'PASS: 8233 controller assertions' in data and '[BENCH] Controller self-tests completed.' in data,
    'missing sensor reported': '[PZEM] Invalid reading; status-only heartbeat.' in data,
    'local worker exercised': '[TIMING] Local stub /telemetry=4000 ms HTTP=200 (no network)' in data,
    'fault payload contains no measurements': 'sensor_ok=0 fields=3 expected=3' in data,
    'ON rejected': data.count('ON: GPIO ON disabled in firmware') >= 2,
    'output remains commanded OFF': 'GPIO=ON' not in data and 'GPIO=OFF physical=UNKNOWN' in data,
    'long serial command discarded': '[SERIAL] Command too long; discarded.' in data,
    'no watchdog reset or panic': 'Guru Meditation' not in data and 'Task watchdog got triggered' not in data and len(re.findall(r'\[SYSTEM\] pzem-v1-reliable-\d+', data)) == 1,
    'sampling survives slow worker': len(intervals) >= 10 and min(intervals) >= 2950 and max(intervals) <= 3200,
}
for name, result in tests.items():
    print(f'{"PASS" if result else "FAIL"}: {name}')
if intervals:
    print(f'Sample intervals: n={len(intervals)}, min={min(intervals)} ms, mean={sum(intervals)/len(intervals):.1f} ms, max={max(intervals)} ms')
print(f'Log: {args.log.resolve()}')
if not all(tests.values()):
    print(data[-7000:])
    raise SystemExit(1)
