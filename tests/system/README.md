# Local full-system tests

Run from the BreakerSense repository root with Node 20+ and the existing Backend
and Frontend dependencies installed. These tools use a fresh temporary
PostgreSQL-compatible database, the real Express routes, the real ML code, and
the current frontend. No Railway credentials or ESP32 connection are used.

```powershell
.\tests\system\run.ps1
```

The runner checks the complete backend suite, frontend lint/build, the actual
frontend API client against the local backend, a production-preview API proxy,
recording/training/export/evaluation, model persistence, and live guesses and
command/fault scenarios. Every temporary service closes after an automated run.
Results and HTML confusion matrices are in `tests/system/results/` (Git-ignored).

To include the actual shared firmware policy and V1 encoder/backend contract:

```powershell
.\tests\system\run.ps1 -FirmwareCompiler 'C:\path\to\zig.exe'
```

That option requires the existing Firmware PlatformIO dependencies; it compiles
native checks and does not flash or control an ESP32. The prior physical fixture
results remain in `Firmware/TEST_RESULTS.md`.

## Interactive system

```powershell
node tests/system/serve.cjs
```

- Control/ML page: <http://127.0.0.1:5181>
- Current frontend: <http://127.0.0.1:5180>
- Disposable demo login: `local-system-test@example.test` / `correct-horse-battery`

The fixed password belongs only to a fake account created inside the temporary
local database. The server binds localhost. The frontend API proxy points only
to that database's Express server; a connection policy blocks browser API calls
to Railway. The existing frontend's design/files are not rewritten by this tool.
It therefore also works as an integration target while a new frontend is built.
Stop with Ctrl+C or the control page's Stop button. Its temporary data disappear.

Choose lamp, charger, fan, kettle, heater, microwave, or an unseen 330 W load.
Watch `WAITING` become `PREDICTED` or `UNKNOWN` after enough samples. Queue OFF
from either frontend/control page to exercise real command delivery and ACKs
through a simulated controller. Sensor/link failures stop the simulated output;
paused backend traffic expires its simulated lease. Recover, wait for a fresh
heartbeat, then reset the simulated latch. Recovery never automatically turns on.

This simulator demonstrates application behavior, not ESP32 electrical behavior.
The real firmware policy, protocol tests, and prior hardware checks are separate.

## Accuracy: synthetic versus real

The demo explicitly trains on 42 simulated recording sessions: six each for six
known labels plus six recordings of a label excluded from training. The known
36 recordings are split by **session**, with held-out accuracy, macro F1,
leave-one-session-out, a wattage-only baseline, and unknown-load rejection.
Synthetic results are code checks and must not be presented as real accuracy.
The classifier includes recordings tied at its nearest-neighbor cutoff so a
balanced set of indistinguishable appliances returns Unknown rather than an
arbitrary 100% match based on recording order. Confidence is still an agreement
heuristic, not a calibrated probability. Power-only baseline scores are shown
alongside ML scores; easy synthetic profiles may score equally well on both.

If the saved measured bulb log is present, its measured values are replayed
locally and should be guessed as lamp. That is one real bulb trace against a
synthetic-trained model, not a multi-appliance accuracy experiment.

For actual accuracy, supply your own authenticated `/api/ml/dataset/export`
JSON file containing labeled independent real recordings (`is_simulated:false`):

```powershell
.\tests\system\run.ps1 -Dataset 'C:\data\real-recordings.json' -UnknownLabels 'microwave'
# Or evaluate a dataset without rerunning the whole suite:
node tests/system/evaluate_ml.cjs --dataset 'C:\data\real-recordings.json' --unknown-labels microwave
```

At least two known appliances need two usable independent sessions each; five
or more per appliance is the target. An excluded appliance supplies an open-set
test for Unknown. Use sessions from separate runs; never split neighboring
readings from one run between training and testing. Capture roughly 15 seconds
idle, turn on one appliance for about 60 seconds, then capture turn-off.
Use an already protected fixture; this is a recording protocol, not mains wiring
guidance. Different appliances switching together are outside this model's scope.

Synthetic and unmarked recordings are rejected from real evaluation by default.
The runner checks that safeguard explicitly. Datasets and generated results stay
in ignored folders. No real account model is retrained by these scripts.

The current frontend has no dedicated learning/prediction screen; ML behavior is
visible in this separate control page and in ML-enriched power-alert text. Password
reset remains an explicit backend 501 until email delivery is implemented.

## Real fixture recording

`record_fixture.py` is a separate physical-hardware tool, never called by the
automated runner or simulator. It requires pyserial and the previously verified
30-second, armed fixture-test firmware. The normal ON-disabled firmware is
deliberately refused. Upload/reset operations require both external supplies OFF.
Only an already protected fixture with operator-confirmed coil protection is used.

```powershell
python tests/system/record_fixture.py --mode load --capture-label lamp --capture-state '60 W bulb' --dataset tests/system/datasets/real-recordings.json --output tests/system/datasets/raw/lamp-01.log
```

Each run verifies the idle controller, holds an idle baseline for at least 15 s,
arms exactly one capped 30 s output window, records at least 15 s after OFF,
and finally requests OFF. It saves raw serial evidence, UTC host-receipt times,
operator ground truth and a SHA-256 provenance hash. Only captures passing the
controller checks and the actual backend feature-quality rules count as usable;
failed runs remain DISCARDED. Every run gets its own ID. Do not split readings
from a run into independent accuracy trials. Use the same fixed speed/mode for
the first fan/purifier benchmark and connect a phone that is actually charging.
Ctrl+C requests OFF through cleanup. An operator can also create a file with the
raw log's basename and `.stop` extension; the recording loop detects it and
requests OFF without waiting for the timer. The 30-second firmware cutoff remains
the fallback. The simulator page's Stop button does not control this real recorder.
Communication failures are retained in the error report even if the final OFF or
STATUS write also fails. The recorder closes the port without reconnecting or
resetting; an interrupted run cannot count as usable training data. Run the
hardware-free cleanup regressions with `python tests/system/serial_cleanup_test.py`,
or pass `-RecorderPython <python executable>` to `run.ps1`.
Start/end confirmations require complete serial lines. A missing complete start
record aborts within 3 s; missing fresh fixture status during an active run aborts
after 8 s and requests OFF. Cached pre-test LOW status cannot prove final OFF.
These host checks do not guarantee delivery through a failed USB link; firmware
cutoff and the operator's protected external supply switch remain necessary.
Run all hardware-free serial regressions with
`python -m unittest discover -s tests/system -p "serial_*_test.py"`.

For a separately confirmed diagnostic with PZEM AC ON and the coil isolated
(24 V OFF/unplugged, or the coil disconnected with MOSFET OUT+/OUT− empty),
`--mode signal` exercises one capped GPIO window while the contactor and load
stay unpowered. Disconnect coil wires only with all power removed; keep mains
protection closed. The diagnostic requires the normal sensor/network
health gates, expects no load, aborts if power exceeds 1.5 W, and cannot write
an ML dataset. It holds at least 15 s of idle baseline and recovery, rejects a
non-idle baseline before arming, and isolates GPIO/logging from energized switching.

The fixture image allows five windows per boot and never automatically turns on
after a fault. Restore normal ON-disabled firmware after a physical session.
This recorder is unsuitable for timed power cuts to an Xbox or other equipment
needing orderly shutdown. Plan those as separate passive recordings instead.

After collecting five usable real recordings per known appliance, also run:

```powershell
node tests/system/real_api_replay.cjs --dataset tests/system/datasets/real-recordings.json
```

This imports only the training side of the frozen session split into an isolated
local backend, trains through the real API, verifies model persistence/export,
and replays held-out measurement values through telemetry, prediction and
current-guess APIs. Held-out sessions never become labeled training sessions.
Use `--unknown-labels "air purifier"` to additionally test an untrained appliance.
The report counts abstentions on known appliances as unsuccessful guesses and
does not count a not-ready API response as a successful unknown rejection.
Values are replayed rapidly; this test does not verify physical sampling timing.
It does not contact Railway or control hardware. Results are saved as
`results/ml-real-api-report.json` and `.html`.

If a recording helped diagnose a fix, use `--development-data` when replaying it
again. For fresh validation, pass `--split-plan <frozen-plan.json>`: the tool checks
the frozen ML source hashes, fixed training IDs, disjoint validation IDs, and that
validation captures started after the freeze. The plan must be created before
those new captures, and its test IDs assigned before examining predictions.
