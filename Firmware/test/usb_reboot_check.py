"""Check real NVS sequence reservation and startup OFF after the local bench test."""
import re
import time
from pathlib import Path
import serial

root = Path(__file__).parent
previous = root.joinpath('usb-bench.log').read_text(encoding='utf-8')
prior_sequences = [int(x) for x in re.findall(r'Telemetry seq=(\d+)', previous)]
if not prior_sequences or '[BENCH] Local tests only;' not in previous:
    raise SystemExit('Run the full local USB bench check first')
s = serial.Serial()
s.port, s.baudrate, s.timeout = 'COM3', 9600, 0.1
s.dtr = s.rts = False
s.open()
s.reset_input_buffer()
s.rts = True
time.sleep(0.1)
s.rts = False
data = ''
end = time.monotonic() + 18
try:
    while time.monotonic() < end:
        data += ''.join(c for c in s.read(2048).decode('ascii', errors='ignore')
                        if c in '\r\n\t' or 32 <= ord(c) <= 126)
finally:
    s.close()
    root.joinpath('usb-reboot.log').write_text(data, encoding='utf-8')
new_sequences = [int(x) for x in re.findall(r'Telemetry seq=(\d+)', data)]
checks = {
    'startup output remains disabled': 'ON_enabled=0 storage=OK physical=UNKNOWN' in data,
    'real NVS sequence increases after reboot': bool(new_sequences) and min(new_sequences) > max(prior_sequences),
    'embedded self-tests pass after reboot': 'PASS: 8233 controller assertions' in data,
    'no reset loop': len(re.findall(r'\[SYSTEM\] pzem-v1-reliable-\d+', data)) == 1,
}
for name, ok in checks.items():
    print(f'{"PASS" if ok else "FAIL"}: {name}')
print(f'Previous max sequence={max(prior_sequences)}; new first sequence={min(new_sequences) if new_sequences else None}')
if not all(checks.values()):
    print(data[-6000:])
    raise SystemExit(1)
