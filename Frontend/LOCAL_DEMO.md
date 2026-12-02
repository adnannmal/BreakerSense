# Local two-breaker demo

This frontend follows James's reviewed frontend commit 31238d7, merged into
main 85f315f. Its 14 CSS files are unchanged. Functional additions are exact
firmware-version gating, independent channel control and OFF cancellation of a
pending ON request. No hosted frontend/backend code was deployed.

Run from Frontend with the installed Node executable:

    node node_modules/vite/bin/vite.js --mode demo --host 127.0.0.1 --port 5183 --strictPort

The demo mode proxies normal authenticated API calls to the existing Railway
backend. Sign in with your existing account. The current test server may still
be serving the byte-matching staging copy under the workspace .tools folder.

Build firmware explicitly with `pio run -e esp32dev_dual_demo`. It starts
DISARMED after every reset. After both meters/backend are healthy and the fixture
has been checked, local `ARMDEMO` opens a five-minute session. Each new ON lasts
at most 30 seconds; repeated ON cannot extend it; five seconds OFF is required
before another ON. Serial `OFF`/`DISARM` stops both and disarms. `OFF1`/`OFF2`
stop individual channels. Remote ON still requires normal firmware interlocks.
Each channel has its own journal and cutoff timer. Physical contact feedback is
UNKNOWN; an acknowledgment is reported GPIO state, not independent proof.

The default/read-only `esp32dev_two_pzem` profile remains available and keeps
both outputs ON-disabled. Rollback binary/source backups remain private in the
workspace. No NVS erase, credential rotation, Git commit or push was performed.

At installation the startup check passed with both outputs LOW, 30/30 HTTPS
successes, both journals/timers ready and all three OLEDs detected. Powered
dashboard switching and the live ML rehearsal are still pending.

## Live checkpoint (2026-12-02)

This supersedes the installation-time pending status above. Both selected
breakers passed real Railway disarmed rejection, armed ON, explicit OFF and
automatic OFF with correct GPIO routing. The bulb measured approximately 60 W
and Railway identified lamp. One initial sampling check failed at 3358 ms;
later runs with less serial status traffic passed. The 24 V supply was later
clarified to have remained ON during the intended unpowered-coil checks, so
those are not verified unpowered tests. Both outputs were subsequently verified
LOW/DISARMED; the operator confirmed both external supplies OFF and USB connected.
Fan/charger live predictions and untrained-appliance rejection remain pending.
See ../Firmware/test/dual-demo-live-results-2026-12-02.md for evidence and limits.

## Fan result and ML panel lifecycle fix (2026-12-02)

The live lowest-speed fan was correctly identified as fan at approximately
21 W, then automatically switched off. Both outputs were disarmed afterward.
Charger and untrained-appliance live checks remain pending. The fan capture
had one 3448 ms sample interval, retained as a failed strict timing check.

Fixed duplicate keys between the AI and learning sibling panels, which had
left old ML panels visible after switching breakers. Distinct insights/learning
key prefixes preserve one panel each across six alternating selections. All
36 tests, lint/build and byte-for-byte CSS checks passed. No design change or
hosted deployment was made. Full evidence is in ../Firmware/test/dual-demo-fan-live-01-result.md.

## Charger result (2026-12-02)

The live charger test correctly identified phone charger after its charging
ramp stabilized near 19 W. Automatic OFF logged at 30000 ms and the frontend
returned to OFF, zero load, and No active load. All 67 network requests and the
3000-3001 ms sampling check passed. Both GPIOs were disarmed/LOW afterward.
Lamp, fan and charger have now each produced the correct label in this small
live rehearsal; broader accuracy and untrained-appliance rejection remain
unverified. See ../Firmware/test/dual-demo-charger-live-01-result.md.

## Final rehearsal outcome (2026-12-02)

The known bulb, fan and phone charger produced the expected live labels. The
untrained air purifier was MISLABELED phone charger at approximately 6.9 W;
Unknown handling failed. The displayed 100% vote-share is not overall accuracy.
A likely training-data problem was reproduced locally, but the operator chose
to keep the current Railway model. No recording was discarded or model changed.
Both outputs are verified LOW/DISARMED; both external supplies are confirmed
OFF with USB connected. The 68/68 network and 3000-3002 ms sampling checks passed
for this final powered run. Full evidence, limitations and the unapplied local
candidate are in ../Firmware/test/dual-demo-live-rehearsal-final-2026-12-02.md.

## Power continuity diagnostic (2026-12-02)

The separate local development page /power-test.html uses the existing app
session to read only /api/controllers/esp32-1. It cannot arm, queue commands,
flash or train. Start monitoring, add event markers for source changes, stop,
then download JSON. It stops automatically after ten minutes. Its gap statistics
have observer/reporting-resolution limits; they are not an electrical waveform.

The measured computer-USB removal/restoration cycle passed with 247/247 cloud
checks, fresh reporting on battery, no offline observation, both outputs OFF,
and the runtime sample counter continuing. Details and limits are in
../Firmware/test/powerboost-continuity-result-01.md. The existing ML model and
its previously recorded purifier misclassification remain unchanged.

## Breaker 2 loaded test (2026-12-02)

The second bulb's electrical display/control path passed: approximately 120.5 V,
0.51 A, 61.3-61.4 W and PF 1.00 appeared on Breaker 2, while breaker 1 stayed
OFF/zero. The bulb lit and switched off automatically at the 30000 ms logged
cutoff. All 68 network requests passed. Both outputs are now OFF/disarmed.

The AI panel incorrectly called this bulb fan; its event features underestimated
added power at 13.93 W despite the 61 W meter reading. The current model and
deployed code were left unchanged. This adds another observed ML limitation to
the earlier purifier-to-charger failure; successful lamp/fan/charger runs do not
establish general accuracy. Full results: ../Firmware/test/breaker2-bulb-loaded-01-result.md.

## Standalone v7 update (2026-12-02)

Firmware v7 adds guarded BOOT hold/release arming and an OLED 3 arming indicator. After normal startup and healthy meters/backend, hold BOOT for at least 3 seconds and release; short-press to disarm. The frontend explicitly permits both known v6/v7 dual-demo profiles and still rejects unknown/probe versions for ON. The existing 5-minute lease, 30-second ON limit and 5-second cooldown remain. The reconciled main-compatible frontend passed 41 tests, lint and build. The local Vite server is serving the updated actual checkout. PowerBoost-only physical verification is tracked in ../Firmware/test/standalone-v7-local-validation.json.
