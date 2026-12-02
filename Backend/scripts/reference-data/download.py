"""Download selected upstream data, verify each Git blob, never execute data."""
from concurrent.futures import ThreadPoolExecutor, as_completed
from pathlib import Path
from urllib.request import Request, urlopen
import hashlib,json,time

root=Path(__file__).resolve().parents[2]
selection=json.loads((root/'data/tracebase-selection.json').read_text())
raw=root/'.local-data/tracebase/raw';raw.mkdir(exist_ok=True)
def fetch(f):
    target=raw/f['path'];target.parent.mkdir(parents=True,exist_ok=True)
    url=f"https://raw.githubusercontent.com/areinhardt/tracebase/{selection['revision']}/{f['path']}"
    def valid(data):
        return len(data)==f['size'] and hashlib.sha1(b'blob '+str(len(data)).encode()+b'\0'+data).hexdigest()==f['sha']
    if target.exists() and valid(target.read_bytes()):return f['path']
    error=None
    for attempt in range(3):
        try:
            with urlopen(Request(url,headers={'User-Agent':'BreakerSense-local-reference-evaluation'}),timeout=45) as response:
                data=response.read(f['size']+1)
            if not valid(data):raise ValueError('Pinned Git blob verification failed')
            temporary=target.with_suffix('.csv.part');temporary.write_bytes(data);temporary.replace(target)
            return f['path']
        except Exception as exc:
            error=exc;time.sleep(attempt+1)
    raise RuntimeError(f"{f['path']}: {error}")
errors=[];done=0
with ThreadPoolExecutor(max_workers=4) as executor:
    futures=[executor.submit(fetch,f) for f in selection['files']]
    for future in as_completed(futures):
        try:future.result();done+=1
        except Exception as exc:errors.append(str(exc))
        if (done+len(errors))%10==0:print(f'Verified {done}/{len(futures)} trace files; failures={len(errors)}',flush=True)
(root/'.local-data/tracebase/download-result.json').write_text(json.dumps({'revision':selection['revision'],'verified_files':done,'errors':errors},indent=2))
print(json.dumps({'verified_files':done,'errors':errors}),flush=True)
if errors:raise SystemExit(1)
