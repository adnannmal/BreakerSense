"""One explicitly armed, bounded V4 fixture test; finally request OFF.

Requires the exact temporary fixture profile and healthy, output-OFF baseline.
Fault modes inject a known failure into the running firmware, not an actual
Railway outage, broken UART wire or physical RF outage. No firmware upload/reset.
"""
import argparse
import json
import re
import time
import hashlib
import subprocess
import uuid
from datetime import datetime, timezone, timedelta
from pathlib import Path
import serial
from serial_cleanup import finish_serial
from serial_feedback import complete_start, complete_end, status_is_fresh, require_fresh_status

p = argparse.ArgumentParser()
p.add_argument('--mode', choices=['inspect', 'signal', 'load', 'remote-off', 'sensor', 'backend', 'wifi'], default='inspect')
p.add_argument('--clear-latch', action='store_true')
p.add_argument('--port', default='COM3')
p.add_argument('--timeout', type=float, default=150)
p.add_argument('--output', type=Path, required=True)
p.add_argument('--dataset', type=Path)
p.add_argument('--capture-label')
p.add_argument('--capture-state', default='')
p.add_argument('--baseline-seconds', type=float, default=0)
p.add_argument('--recovery-seconds', type=float, default=12)
args = p.parse_args()
if args.dataset:
    if args.mode != 'load' or not args.capture_label:
        p.error('Real dataset capture requires --mode load and --capture-label; fault-injected runs cannot be training data.')
    args.capture_label = ' '.join(args.capture_label.lower().split())
    if not re.fullmatch(r'[a-z0-9][a-z0-9 _-]{0,39}', args.capture_label) or args.capture_label in ['unknown', 'none', 'off', 'no load', 'no_load']:
        p.error('Use a real appliance label of 1-40 letters/numbers/spaces/-/_')
    if 'xbox' in args.capture_label:
        p.error('This mode cuts power automatically. Use a separately planned passive recording for the Xbox.')
    if args.output.exists():
        p.error('Raw capture already exists. Use a new filename for each independent run.')
    args.baseline_seconds = max(args.baseline_seconds, 15)
    args.recovery_seconds = max(args.recovery_seconds, 15)
if args.mode == 'signal':
    args.baseline_seconds = max(args.baseline_seconds, 15)
    args.recovery_seconds = max(args.recovery_seconds, 15)
args.output.parent.mkdir(parents=True, exist_ok=True)
state_path = args.output.with_name(args.output.stem + '-state.json')
summary_path = args.output.with_name(args.output.stem + '-summary.json')
stop_path = args.output.with_suffix('.stop')
start = time.monotonic()
started_utc = datetime.now(timezone.utc)
data = pending = ''
lines = []
events = []
phase = 'identifying'
started_at = injected_at = ended_at = None
last_status_at = -10
last_saved_at = -10
error = None
requested = False
high_seen = False
complete = False
snapshot = None
snapshot_at = None
load_requested_at = None
baseline_ready_at = None

def observed_rows():
    rows = []
    for at, line in lines:
        m = re.search(r'\[PZEM\] V=([\d.]+) A=([\d.]+) W=([\d.]+) kWh=([\d.]+) Hz=([\d.]+) PF=([\d.]+) GPIO=(ON|OFF)', line)
        if m:
            rows.append({'recorded_at': (started_utc + timedelta(seconds=at)).isoformat(),
                'voltage': float(m[1]), 'current': float(m[2]), 'power': float(m[3]),
                'energy_kwh': float(m[4]), 'frequency': float(m[5]), 'power_factor': float(m[6]),
                'reported_gpio': m[7]})
    return rows

def elapsed():
    return time.monotonic() - start

def check_stop():
    if stop_path.exists():
        raise RuntimeError('Operator stop requested; the output will be commanded OFF.')

def event(name):
    events.append({'event': name, 'at_s': round(elapsed(), 3)})
    print(name, flush=True)

def save():
    args.output.write_text(data, encoding='utf-8')
    state_path.write_text(json.dumps({'mode': args.mode, 'phase': phase, 'elapsed_s': round(elapsed(), 2),
        'events': events, 'latest_fixture_status': snapshot,
        'latest_fixture_status_age_s': round(elapsed() - snapshot_at, 3) if snapshot_at is not None else None,
        'error': error}, indent=2), encoding='utf-8')

s = serial.Serial()
s.port, s.baudrate, s.timeout = args.port, 9600, .08
s.write_timeout = 1
s.dtr = s.rts = False

def send(command):
    s.write((command + '\n').encode('ascii'))

def collect(seconds):
    global data, pending, snapshot, snapshot_at
    until = time.monotonic() + seconds
    while time.monotonic() < until:
        chunk = ''.join(c for c in s.read(2048).decode('ascii', errors='ignore')
                        if c in '\r\n\t' or 32 <= ord(c) <= 126)
        data += chunk
        pending += chunk
        while '\n' in pending:
            line, pending = pending.split('\n', 1)
            lines.append((elapsed(), line.strip()))
            m = re.search(r'\[FIXTURE\] ready=(\d) active=(\d) armed=(\d) tests=(\d+) max_ms=(\d+) pin=(\d) health=(.*?) wifi=(\d) sensor_hold=(\d) backend_hold=(\d)', line)
            if m:
                snapshot = dict(zip(['ready', 'active', 'armed', 'tests', 'max_ms', 'pin', 'health', 'wifi', 'sensor_hold', 'backend_hold'], m.groups()))
                snapshot_at = elapsed()

try:
    s.open()
    s.reset_input_buffer()
    send('STATUS')
    identification_end = elapsed() + 10
    while elapsed() < identification_end and snapshot is None:
        collect(1)
        if snapshot is None:
            send('STATUS')
    if not snapshot or snapshot['max_ms'] != '30000' or snapshot['ready'] != '1':
        raise RuntimeError('Exact ready bounded fixture profile not identified; no arming requested.')
    if snapshot['active'] != '0' or snapshot['pin'] != '0' or snapshot['armed'] != '0':
        raise RuntimeError('Expected idle output LOW and unarmed; no test requested.')
    event('BOUNDED_PROFILE_IDENTIFIED: ready, unarmed, output LOW.')
    if args.mode == 'inspect':
        phase = 'complete'
        complete = True
    else:
        phase = 'waiting_for_health'
        while elapsed() < args.timeout:
            check_stop()
            send('STATUS')
            collect(2)
            recent = [(t, line) for t, line in lines if t >= elapsed() - 12]
            ready = snapshot and status_is_fresh(elapsed(), snapshot_at) and snapshot['health'] == 'OK' and snapshot['pin'] == '0' and snapshot['active'] == '0'
            stored = sum('[API] V1 telemetry STORED' in line for _, line in recent)
            polls = sum('/commands/poll=' in line and 'HTTP=200' in line for _, line in recent)
            if ready and stored >= 2 and polls >= 2:
                if baseline_ready_at is None:
                    baseline_ready_at = elapsed()
                    event('BASELINE_HOLD_STARTED: keep the selected appliance OFF.')
                if args.dataset or args.mode == 'signal':
                    zeros = [x for x in observed_rows() if x['reported_gpio'] == 'OFF'][-4:]
                    if zeros and any(x['power'] > 1.5 for x in zeros):
                        raise RuntimeError('Baseline is not an idle circuit; no output window requested.')
                if elapsed() - baseline_ready_at >= args.baseline_seconds:
                    break
            else:
                baseline_ready_at = None
            save()
        else:
            raise RuntimeError('Healthy live meter/telemetry/poll baseline not established; no test requested.')
        if args.clear_latch:
            send('RESET')
            collect(1)
            if '[FAULT] Cleared; output remains OFF.' not in data:
                raise RuntimeError('Local fault clear did not confirm; no test requested.')
            event('LOCAL_RESET_CLEARED_LATCH: output remains OFF.')
        if args.dataset and elapsed() + 30 + args.recovery_seconds + 5 >= args.timeout:
            raise RuntimeError('Not enough capture time remains for a full on/off recording; no arming requested.')
        check_stop()
        send('ARMLOAD')
        collect(.45)
        if '[FIXTURE] ARMED: one LOADTEST; expires in 3000 ms.' not in data:
            raise RuntimeError('ARMLOAD did not confirm; no LOADTEST requested.')
        phase = 'active'
        requested = True
        load_requested_at = elapsed()
        send('LOADTEST')
        confirmation_deadline = elapsed() + 3
        while elapsed() < confirmation_deadline:
            check_stop()
            collect(.1)
            if complete_start(lines):
                break
        else:
            raise RuntimeError('LOADTEST did not confirm with a complete start record within 3 seconds.')
        started_at = elapsed()
        event('TEST_STARTED: one bounded output window requested.')
        save()
        while elapsed() < args.timeout:
            check_stop()
            if elapsed() - last_status_at >= 2:
                send('STATUS')
                last_status_at = elapsed()
            collect(.25)
            require_fresh_status(elapsed(), snapshot_at)
            if args.mode == 'signal' and any(x['power'] > 1.5 for x in observed_rows()):
                raise RuntimeError('Unexpected load during signal-only diagnostic; requesting OFF.')
            if re.search(r'\[FIXTURE\] ready=1 active=1 .* pin=1 ', data):
                high_seen = True
            if injected_at is None and started_at is not None and elapsed() - started_at >= 6:
                command = {'sensor': 'SENSORFAULT', 'backend': 'BACKENDSTALL', 'wifi': 'NETTEST'}.get(args.mode)
                if command:
                    send(command)
                    injected_at = elapsed()
                    event('INJECTION_SENT: ' + command)
                    save()
            if ended_at is None and complete_end(lines):
                ended_at = elapsed()
                phase = 'observing_off_recovery'
                event('OUTPUT_WINDOW_ENDED: inspecting final OFF and recovery.')
                save()
            if ended_at is not None:
                recovered = [line for t, line in lines if t >= ended_at + 3]
                stored = sum('[API] V1 telemetry STORED ' in line for line in recovered)
                polls = sum('/commands/poll=' in line and 'HTTP=200' in line for line in recovered)
                holding = snapshot and (snapshot['sensor_hold'] == '1' or snapshot['backend_hold'] == '1' or snapshot['wifi'] == '0')
                if elapsed() - ended_at >= args.recovery_seconds and not holding and stored >= 2 and polls >= 2 and snapshot['health'] == 'OK' and snapshot['pin'] == '0':
                    complete = True
                    phase = 'complete'
                    event('OFF_AND_RECOVERY_CONFIRMED')
                    break
            if elapsed() - last_saved_at >= 10:
                print(f'Observed {int(elapsed())}s; phase={phase}; status={snapshot}', flush=True)
                save()
                last_saved_at = elapsed()
        if not complete:
            raise RuntimeError('Final OFF/recovery checks did not complete before timeout.')
except (Exception, KeyboardInterrupt) as exc:
    error = str(exc) or type(exc).__name__
    phase = 'failed'
    print('TEST ERROR: ' + error, flush=True)
finally:
    cleanup_errors = finish_serial(s, send, collect, requested)
    if cleanup_errors:
        complete = False
        phase = 'failed'
        cleanup_error = 'Serial cleanup failed: ' + '; '.join(cleanup_errors)
        error = (error + '; ' if error else '') + cleanup_error
        print(cleanup_error, flush=True)
    save()

intervals = [int(x) for x in re.findall(r'sample_interval=(\d+) ms', data) if int(x)]
initial_boots = [(t, line) for t, line in lines if '[SYSTEM]' in line]
allowed_initial_boot = args.mode == 'inspect' and len(initial_boots) == 1 and initial_boots[0][0] <= 3
fault_lines = [line for _, line in lines if re.search(r'Brownout|Guru Meditation|watchdog got triggered|rst:', line)]
if initial_boots and not allowed_initial_boot:
    fault_lines.extend(line for _, line in initial_boots)
ended = re.findall(r'\[FIXTURE\] TEST_ENDED reason=(\S+) elapsed_ms=(\d+) pin=(\d) latched=(\d) fault=([^\r\n]*)', data)
readings = [{'voltage_v': float(m[1]), 'current_a': float(m[2]), 'power_w': float(m[3]), 'gpio': m[4]}
            for m in re.finditer(r'\[PZEM\] V=([\d.]+) A=([\d.]+) W=([\d.]+)[^\r\n]* GPIO=(ON|OFF)', data)]
loaded = [x for x in readings if x['gpio'] == 'ON' and x['power_w'] >= 2 and x['current_a'] >= .005]
off_readings = [line for t, line in lines if ended_at is not None and t >= ended_at + 6 and '[PZEM]' in line and 'GPIO=OFF' in line]
commands = re.findall(r'\[COMMAND\] ([a-f0-9-]+) OFF: APPLIED GPIO=OFF', data)
acknowledged = [cid for cid in commands if re.search(r'/commands/' + re.escape(cid) + r'/ack=\d+ ms HTTP=200', data)]
checks = {'exact bounded profile identified': snapshot is not None and snapshot['max_ms'] == '30000',
          'no script error or observed reset': error is None and not fault_lines,
          'final GPIO readback LOW': snapshot is not None and snapshot['pin'] == '0' and status_is_fresh(elapsed(), snapshot_at)
              and (load_requested_at is None or snapshot_at >= load_requested_at)}
if args.mode != 'inspect':
    checks.update({'one bounded test requested': data.count('[FIXTURE] TEST_STARTED ') == 1,
                   'GPIO HIGH observed': high_seen,
                   'output returned LOW within configured window': bool(ended) and int(ended[-1][1]) <= 31000 and ended[-1][2] == '0',
                   'loaded readings obtained': bool(loaded) if args.mode != 'signal' else bool(readings) and all(x['power_w'] <= 1.5 for x in readings),
                   'healthy OFF recovery completed': complete,
                   'sampling near 3 seconds': bool(intervals) and min(intervals) >= 2950 and max(intervals) <= 3300,
                   'OFF readings resumed': len(off_readings) >= 2})
    if args.mode == 'signal':
        checks['signal-only no-load readings confirmed'] = checks.pop('loaded readings obtained')
    if args.mode in ['sensor', 'backend', 'wifi']:
        expected_fault = {'sensor': 'Sensor unavailable or stale', 'backend': 'Backend heartbeat or poll stale', 'wifi': 'Wi-Fi unavailable'}[args.mode]
        checks['controller fault stopped output before timer'] = bool(ended) and ended[-1][0] == 'controller-fault' and int(ended[-1][1]) < 30000 and expected_fault in ended[-1][4]
        checks['fault remains latched after health recovery'] = bool(re.search(r'\[STATUS\] GPIO=OFF physical=UNKNOWN sensor=OK [^\r\n]*latched=1', data[ data.rfind('[FIXTURE] TEST_ENDED '):]))
    if args.mode == 'remote-off':
        checks['real remote OFF applied and acknowledged'] = bool(acknowledged) and bool(ended) and ended[-1][0] == 'OFF-command'
summary = {'mode': args.mode, 'checks': checks, 'error': error, 'events': events,
           'cleanup_errors': cleanup_errors,
           'end_records': ended, 'final_fixture_status': snapshot,
           'loaded_sample_count': len(loaded), 'loaded_power_w': [min(x['power_w'] for x in loaded), max(x['power_w'] for x in loaded)] if loaded else None,
           'loaded_current_a': [min(x['current_a'] for x in loaded), max(x['current_a'] for x in loaded)] if loaded else None,
           'interval_ms': {'count': len(intervals), 'min': min(intervals) if intervals else None, 'max': max(intervals) if intervals else None},
           'acknowledged_off_command_ids': acknowledged, 'reset_diagnostics': fault_lines,
           'allowed_expected_initial_boot': allowed_initial_boot,
           'fault_injection': args.mode if args.mode in ['sensor', 'backend', 'wifi'] else None,
           'scope': 'Temporary V4 profile. Software-observed GPIO/serial times; UNKNOWN physical feedback. No reference-meter calibration.'}
summary_path.write_text(json.dumps(summary, indent=2), encoding='utf-8')
if args.dataset:
    rows = observed_rows()
    capture = {'session_id': str(uuid.uuid4()), 'breaker_id': 'physical-esp32-bench',
        'appliance_label': args.capture_label, 'status': 'COMPLETE', 'is_simulated': False,
        'started_at': started_utc.isoformat(), 'ended_at': datetime.now(timezone.utc).isoformat(),
        'sample_count': len(rows), 'operating_state': args.capture_state,
        'readings': rows, 'capture_checks': checks, 'end_records': ended,
        'provenance': {'source': 'Live ESP32 UART observations', 'port': args.port,
            'ground_truth': 'Operator-selected physical appliance; not a model prediction',
            'raw_log': str(args.output.resolve()), 'raw_sha256': hashlib.sha256(args.output.read_bytes()).hexdigest(),
            'timestamp_basis': 'UTC host receipt time; not millisecond inrush measurements',
            'meter_calibration': 'Not independently verified'}}
    candidate = args.output.with_name(args.output.stem + '-capture.json')
    candidate.write_text(json.dumps(capture, indent=2), encoding='utf-8')
    validation = subprocess.run(['node', str(Path(__file__).with_name('capture_quality.cjs')), str(candidate)],
        text=True, capture_output=True, check=False)
    if validation.returncode:
        print(validation.stderr.strip() or validation.stdout.strip(), flush=True)
        raise SystemExit('Real recording was not added: quality validation could not complete.')
    quality = json.loads(validation.stdout)
    capture.update(quality=quality['quality'], quality_details=quality['details'])
    if capture['quality'] != 'OK':
        capture['status'] = 'DISCARDED'
    candidate.write_text(json.dumps(capture, indent=2), encoding='utf-8')
    args.dataset.parent.mkdir(parents=True, exist_ok=True)
    dataset = json.loads(args.dataset.read_text(encoding='utf-8-sig')) if args.dataset.exists() else {
        'feature_version': 'appliance-features-v1', 'scope': 'Fresh real, operator-labeled ESP32/PZEM sessions; no synthetic readings', 'sessions': []}
    existing = dataset['sessions']
    if any(x.get('provenance', {}).get('raw_sha256') == capture['provenance']['raw_sha256'] for x in existing):
        raise SystemExit('Duplicate capture refused; the dataset was not changed.')
    existing.append(capture)
    dataset['exported_at'] = datetime.now(timezone.utc).isoformat()
    temporary = args.dataset.with_suffix(args.dataset.suffix + '.tmp')
    temporary.write_text(json.dumps(dataset, indent=2), encoding='utf-8')
    temporary.replace(args.dataset)
    counts = {}
    for session in existing:
        if session.get('quality') == 'OK' and session.get('status') == 'COMPLETE' and session.get('is_simulated') is False:
            label = session['appliance_label']; counts[label] = counts.get(label, 0) + 1
    summary['real_capture'] = {'session_id': capture['session_id'], 'label': args.capture_label,
        'quality': capture['quality'], 'dataset': str(args.dataset.resolve()), 'usable_sessions_per_appliance': counts}
    summary_path.write_text(json.dumps(summary, indent=2), encoding='utf-8')
    print('REAL_CAPTURE: ' + json.dumps(summary['real_capture']), flush=True)
    if capture['quality'] != 'OK':
        raise SystemExit('Recording saved as DISCARDED; no usable training session added.')
print(json.dumps(summary, indent=2), flush=True)
if not all(checks.values()):
    raise SystemExit(1)
