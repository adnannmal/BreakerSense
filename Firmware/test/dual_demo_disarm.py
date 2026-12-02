"""Send OFF-only cleanup to the supervised dual demo and verify its resulting status."""
import argparse, json, re, time
from pathlib import Path
import serial

p = argparse.ArgumentParser()
p.add_argument('--output', type=Path, required=True)
args = p.parse_args()
if args.output.exists():
    raise SystemExit('Refusing to overwrite evidence')
port = serial.Serial()
port.port = 'COM3'
port.baudrate = 9600
port.timeout = 0.1
port.write_timeout = 1
port.dtr = port.rts = False
data = ''
try:
    port.open()
    port.reset_input_buffer()
    port.write(b'DISARM\n')
    end = time.monotonic() + 2
    while time.monotonic() < end:
        data += port.read(2048).decode('ascii', errors='ignore')
    port.write(b'STATUS\nREAD\n')
    end = time.monotonic() + 5
    while time.monotonic() < end:
        data += port.read(2048).decode('ascii', errors='ignore')
finally:
    if port.is_open:
        port.close()
    args.output.write_text(data, encoding='utf-8')
checks = {
    'disarm acknowledged': '[DEMO] Both OFF; session disarmed.' in data,
    'fresh exact profile disarmed and both GPIOs LOW': bool(re.search(
        r'\[DEMO\] version=pzem-v1-dual-demo-[678] armed=0 lease_remaining_ms=0 max_on_ms=30000 cooldown_ms=5000 GPIO25=LOW GPIO23=LOW', data)),
    'both channel statuses OFF': all(re.search(r'\[CHANNEL' + str(n) + r'\] GPIO=OFF', data) for n in (1, 2)),
}
print(json.dumps(checks, indent=2))
if not all(checks.values()):
    raise SystemExit(1)
