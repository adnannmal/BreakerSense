"""Identify/observe the dual demo; optional local ARM only after fresh healthy OFF checks."""
import argparse,json,re,time
from datetime import datetime
from pathlib import Path
import serial
p=argparse.ArgumentParser()
p.add_argument('--port',default='COM3');p.add_argument('--duration',type=float,default=60)
p.add_argument('--output',type=Path,required=True);p.add_argument('--allow-boot',action='store_true')
p.add_argument('--arm',action='store_true');p.add_argument('--allow-output-on',action='store_true')
p.add_argument('--reset-board',action='store_true',help='Explicit hardware EN restart; external supplies must be OFF')
p.add_argument('--meters',choices=['ok','error','either'],default='either')
p.add_argument('--status-interval',type=float,default=5)
p.add_argument('--read-interval',type=float,default=15)
args=p.parse_args()
if args.status_interval<=0 or args.read_interval<=0:p.error('Observation intervals must be positive')
if args.reset_board and (args.arm or args.allow_output_on):p.error('Hardware restart cannot be combined with arming or allowing outputs ON')
if args.output.exists():raise SystemExit('Refusing to overwrite previous evidence')
port=serial.Serial();port.port=args.port;port.baudrate=9600;port.timeout=.1;port.write_timeout=1
port.dtr=port.rts=False
data='';error=None;arm_sent=False;started=time.monotonic();next_status=next_read=0;next_progress=15
def collect(seconds):
    global data
    until=time.monotonic()+seconds
    while time.monotonic()<until:
        data+=''.join(c for c in port.read(2048).decode('ascii',errors='ignore') if c in '\r\n\t' or 32<=ord(c)<=126)
def send(command):port.write((command+'\n').encode('ascii'))
try:
    port.open()
    port.reset_input_buffer()
    if args.reset_board:
        send('DISARM');send('STATUS');collect(2)
        if not re.search(r'\[DEMO\] version=pzem-v1-dual-demo-[678] armed=0 lease_remaining_ms=0 max_on_ms=30000 cooldown_ms=5000 GPIO25=LOW GPIO23=LOW',data):
            raise RuntimeError('Exact current profile not confirmed OFF/disarmed; board restart not sent')
        import sys,site
        esptool_directory=Path.home()/'.platformio/packages/tool-esptoolpy'
        site.addsitedir(str(esptool_directory/'_contrib'))
        sys.path.insert(0,str(esptool_directory/'_contrib'))
        sys.path.insert(0,str(esptool_directory))
        from esptool.reset import HardReset
        data+='\n[HOST] One intentional EN restart requested; no flash write.\n'
        HardReset(port)();collect(2)
    if args.arm:
        send('STATUS');collect(2)
        expected=r'\[DEMO\] version=pzem-v1-dual-demo-[678] armed=0 lease_remaining_ms=0 max_on_ms=30000 cooldown_ms=5000 GPIO25=LOW GPIO23=LOW'
        if not re.search(expected,data):raise RuntimeError('Disarmed, both-LOW exact demo profile not identified; ARM not sent')
        for n in [1,2]:
            lines=re.findall(r'\[CHANNEL'+str(n)+r'\] ([^\r\n]+)',data)
            if not lines or not all(text in lines[-1] for text in ['GPIO=OFF','sensor=OK','latched=0','storage=OK','timer=OK']):
                raise RuntimeError(f'Channel {n} not freshly healthy/OFF; ARM not sent')
        arm_sent=True;send('ARMDEMO');collect(2);send('STATUS');collect(1)
        if '[DEMO] ARMED lease_ms=300000 max_on_ms=30000 cooldown_ms=5000; outputs remain OFF.' not in data:
            raise RuntimeError('Arming was not confirmed')
        args.output.write_text(data,encoding='utf-8')
        print('ARM confirmed; both outputs remain OFF. Observing authenticated dashboard commands.',flush=True)
        # STATUS was just collected; do not immediately queue another slow UART dump.
        next_status=time.monotonic()-started+args.status_interval
        next_read=time.monotonic()-started+args.read_interval
    while time.monotonic()-started<args.duration:
        elapsed=time.monotonic()-started
        if elapsed>=next_status:send('STATUS');next_status+=args.status_interval
        if elapsed>=next_read:send('READ');next_read+=args.read_interval
        collect(.25)
        if elapsed>=next_progress:
            args.output.write_text(data,encoding='utf-8')
            print(f'Observed {int(elapsed)}s; armed marker={"[DEMO] ARMED" in data}; commands={data.count("[COMMAND]")}',flush=True)
            next_progress+=15
except Exception as exc:
    error=f'{type(exc).__name__}: {exc}'
finally:
    if port.is_open:
        # Observation never changes outputs. An unsuccessful ARM is disarmed best-effort.
        if error and arm_sent:
            try:send('DISARM');collect(1)
            except Exception:pass
        port.close()
    args.output.write_text(data,encoding='utf-8')
states=re.findall(r'\[DEMO\] version=(\S+) armed=(\d) lease_remaining_ms=(\d+) max_on_ms=(\d+) cooldown_ms=(\d+) GPIO25=(HIGH|LOW) GPIO23=(HIGH|LOW)',data)
channels={str(n):re.findall(r'\[CHANNEL'+str(n)+r'\] ([^\r\n]+)',data) for n in [1,2]}
requests=re.findall(r'HTTPS (/\S+)=(\d+) ms HTTP=(-?\d+)',data)
intervals=[int(x) for x in re.findall(r'sample_interval=(\d+) ms',data) if int(x)]
checks={
    'serial capture completed':not error,
    'exact bounded profile identified':bool(states) and all(s[0] in ('pzem-v1-dual-demo-6','pzem-v1-dual-demo-7','pzem-v1-dual-demo-8') and s[3]=='30000' and s[4]=='5000' for s in states),
    'both channels answer status':all(len(lines)>=2 for lines in channels.values()),
    'storage and cutoff timers ready':all('storage=OK' in line and 'timer=OK' in line for lines in channels.values() for line in lines),
    'no crash or unexpected reset':not re.search(r'Guru Meditation|Brownout|watchdog got triggered',data) and data.count('[SYSTEM]')<=(1 if args.allow_boot or args.reset_board else 0) and len(re.findall(r'rst:',data))<=(1 if args.allow_boot or args.reset_board else 0),
}
if args.reset_board:
    checks['one intentional startup observed']=data.count('[SYSTEM]')==1 and bool(re.search(r'\[SYSTEM\] pzem-v1-dual-demo-[678] disarmed=1',data))
    checks['all three OLEDs initialized']=all(re.search(r'\[OLED\] '+str(n)+r' ready at 0x3c;',data) for n in [1,2,3])
if not args.allow_output_on:
    checks['both GPIOs remain LOW']=bool(states) and all(s[5]==s[6]=='LOW' for s in states)
if args.meters!='either':
    target='sensor='+args.meters.upper()
    checks['expected meter state']=all(lines and target in lines[-1] for lines in channels.values())
if args.duration>=50:
    checks['sampling near three seconds']=len(intervals)>=15 and min(intervals)>=2950 and max(intervals)<=3300
    checks['telemetry and polls accepted']=sum(path=='/telemetry' and code=='200' for path,_,code in requests)>=5 and sum(path=='/commands/poll' and code=='200' for path,_,code in requests)>=5
    checks['HTTP requests all succeeded']=bool(requests) and all(code=='200' for _,_,code in requests)
if args.arm:checks['arming confirmed']=arm_sent and '[DEMO] ARMED lease_ms=300000' in data
summary={'captured_at':datetime.now().astimezone().isoformat(),'mode':'STATUS/READ'+('; one explicit ARMDEMO' if args.arm else ' only')+('; one intentional EN restart' if args.reset_board else ''),
         'intentional_board_restart':args.reset_board,
         'status_interval_s':args.status_interval,'read_interval_s':args.read_interval,
         'checks':checks,'error':error,'arm_sent':arm_sent,'states':states,'channels':channels,
         'http_requests':len(requests),'http200':sum(code=='200' for _,_,code in requests),
         'intervals_ms':intervals,'oled_messages':re.findall(r'\[OLED\] [^\r\n]+',data),
         'commands':re.findall(r'\[COMMAND\] [^\r\n]+',data),
         'automatic_off_events':re.findall(r'\[AUTO_OFF\] [^\r\n]+',data)}
args.output.with_name(args.output.stem+'-summary.json').write_text(json.dumps(summary,indent=2),encoding='utf-8')
print(json.dumps({k:v for k,v in summary.items() if k not in ['states','channels','intervals_ms']},indent=2),flush=True)
if not all(checks.values()):raise SystemExit(1)
