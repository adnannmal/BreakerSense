> Historical v8 checklist. Use [Firmware/PUBLIC_DEMO.md](Firmware/PUBLIC_DEMO.md)
> for the current v11 loads, local protection limits and public rehearsal.

# BreakerSense demo startup and shutdown

Final fixture: one ESP32, three OLEDs, two PZEMs, two MOSFET/contactors; breaker 1 has no appliance and breaker 2 has the bulb. Existing Railway account/model. Code changes remain local.

## 1. Start the controller with external supplies OFF

- [ ] Keep PZEM AC and the 24 V coil supply OFF; leave the enclosed wiring unchanged.
- [ ] Connect controller USB/PowerBoost power. A reset must start both outputs OFF and DISARMED.
- [ ] Check all three OLEDs. PZEM UNAVAILABLE is expected until meter AC is ON.
- [ ] For the same recorded restart check used in rehearsal, run the following from PowerShell only while the external supplies are OFF:

```powershell
$breakerRoot = 'C:/Users/thisi/Desktop/Personal Projects/BreakerSense'
$breakerPython = "$env:USERPROFILE/.platformio/penv/Scripts/python.exe"
& $breakerPython "$breakerRoot/Firmware/test/dual_demo_serial.py" --reset-board --duration 60 --meters error --status-interval 15 --read-interval 30 --output "$breakerRoot/Firmware/test/demo-start-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"
```

`--reset-board` is an intentional EN restart, not a firmware upload. The normal observer never resets the board unless that flag is supplied. Close other serial monitors before using these scripts.

## 2. Open the local dashboard and verify the account

- [ ] If the local server is not already running, open a separate PowerShell window and run:

```powershell
Set-Location 'C:/Users/thisi/Desktop/Personal Projects/BreakerSense/Frontend'
node node_modules/vite/bin/vite.js --mode demo --host 127.0.0.1 --port 5183 --strictPort
```

- [ ] Open **http://127.0.0.1:5183/**. Use the existing Railway account; an already-valid sign-in can be reused.
- [ ] Select **Demo Panel**. Breaker 1 is `esp32-1`, channel 1; breaker 2 is `esp32-1-ch2`, channel 2. Both belong to controller `esp32-1`.
- [ ] Leave the separate unassigned controller entry unchanged.

## 3. Power the meters and prepare to arm

- [ ] Turn ON the enclosed PZEM AC feed and the 24 V DC supply. Both outputs and the bulb must remain OFF.
- [ ] Wait for fresh voltage/frequency on both meters and healthy sensor status. Current/power should be zero while both contactors are OFF.
- [ ] Confirm firmware `pzem-v1-dual-demo-8`, healthy backend communication and both outputs OFF.

## 4. Arm locally, then operate through Railway

**Computer-free arming:** after normal startup and healthy meter/backend readings, hold the ESP32 **BOOT** button for at least **3 seconds**, then release. OLED 3 changes from `DISARMED: hold BOOT` to `ARMED <seconds>s`. Arming alone leaves both outputs OFF. A short BOOT press disarms and turns both outputs OFF; pressing BOOT while already armed only disarms. Never hold BOOT while powering on or pressing EN/RESET, because GPIO0 is the download-mode strap.

Keep computer USB connected for now: the current PowerBoost-only fixture failed its USB-removal connection check. The v8 Wi-Fi fallback update does not establish a fix for that power-path failure. The local dashboard still needs its Vite host computer running, or use a deployed compatible dashboard.

Optional serial arming when USB is connected, after both meters/backend are healthy:

```powershell
$breakerRoot = 'C:/Users/thisi/Desktop/Personal Projects/BreakerSense'
$breakerPython = "$env:USERPROFILE/.platformio/penv/Scripts/python.exe"
& $breakerPython "$breakerRoot/Firmware/test/dual_demo_serial.py" --arm --duration 15 --meters ok --status-interval 20 --read-interval 30 --output "$breakerRoot/Firmware/test/demo-arm-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"
```

- [ ] Verify **ARM confirmed; both outputs remain OFF**. Arming alone does not energize anything.
- [ ] The session lasts **5 minutes**. Each new ON is limited to **30 seconds**. Repeated ON does not extend that timer. Allow **5 seconds OFF** before another ON on that channel.
- [ ] Select breaker 1, click **Turn on**, confirm, and wait for the firmware **Applied** acknowledgment. With no appliance, approximately 0 A/0 W is expected. Click **Turn off** and verify OFF; breaker 2 must stay OFF.
- [ ] Select breaker 2 and click **Turn on**. The bulb should light and its own meter/dashboard should show roughly 0.51 A / 63 W in the latest fixture check. Breaker 1 must remain OFF/zero.
- [ ] Click **Turn off** or demonstrate the 30-second automatic OFF. Verify the bulb goes out and current/power return to zero. A queued request alone is not proof of switching.

If the controller reports ON but the bulb stays dark and the meter remains at zero, the physical load check has failed. Disarm both outputs, switch the external supplies OFF and check the fixture before another demonstration. An APPLIED acknowledgment reports GPIO state; it does not establish coil voltage, closed main contacts or a working bulb.

The final rehearsal only succeeded after the operator tightened wiring. Before powering the fixture, check the existing low-voltage connections are secure. Keep UART status dumps occasional: a 3307 ms sampling interval was observed during the supervised capture, exceeding its 3300 ms check limit. A separate passive idle capture without serial requests recorded 3000–3002 ms. The successful ON/OFF demonstration and idle check do not remove the energized-run timing limitation.

If the lease expires, both outputs are OFF. Short-press BOOT, restore healthy conditions, then hold BOOT for 3 seconds and release to arm a new session. A latched fault requires its cause to be resolved before the firmware can be reset/rearmed. Do not keep retrying ON against a fault.

ML remains experimental: the current unchanged model has mislabeled the purifier as phone charger and the second bulb as fan. Its 100% vote-share is not general accuracy. Electrical readings and control are checked independently of those labels.

## 5. Shutdown to safe idle

Short-press **BOOT** to disarm both outputs. OLED 3 must say DISARMED and the bulb must be OFF. With USB connected, optional recorded cleanup is:

```powershell
$breakerRoot = 'C:/Users/thisi/Desktop/Personal Projects/BreakerSense'
$breakerPython = "$env:USERPROFILE/.platformio/penv/Scripts/python.exe"
& $breakerPython "$breakerRoot/Firmware/test/dual_demo_disarm.py" --output "$breakerRoot/Firmware/test/demo-disarm-$(Get-Date -Format 'yyyyMMdd-HHmmss').log"
```

- [ ] Verify both GPIOs LOW, DISARMED, both appliances/contactors OFF.
- [ ] Switch PZEM AC and 24 V OFF. Leave power connected only if continued monitoring is wanted.
- [ ] USB unplugging alone does not power off the controller while PowerBoost/battery is connected. Use the existing power-path switch or disconnect its low-voltage power connectors if full power-off is wanted.
- [ ] Stop the local frontend with Ctrl+C in its terminal when finished. Saved test reports remain under `Firmware/test`.

## Wi-Fi test scope

The rehearsal uses an OFF-only instrumented copy derived from the current dual source to force a real station disconnect for 35 seconds and verify automatic reconnection, continued sampling attempts and OFF outputs. The exact original normal v6 image was restored before the earlier operating rehearsal. The standalone v7 update adds local button arming; it has not undergone an unmodified-image router outage test. This is not an unmodified-image AP outage, RF interference test or energized-load Wi-Fi trip qualification. No router settings are changed.

After the operator confirmed the wiring secured and requested a simulated disconnect because router controls were unavailable, this test was repeated successfully: 35.031 seconds of observed station loss, 12 sampling attempts, automatic reconnection and three successful recovered telemetry uploads plus three command polls. Both outputs stayed LOW/disarmed. The exact original normal image was restored afterward; its 30-second post-restore check passed with 19/19 HTTP 200 responses and both outputs still OFF/disarmed. Full evidence: `Firmware/test/wifi-simulation-02-result.md`. The earlier timing miss remains documented; the operator requested no further investigation.


## Manual publication after local verification

Local main has been advanced to the fetched GitHub main, `85f315f`, with local work
preserved. No commit, push or Railway deployment has been made by this preparation.

- Review and publish the firmware source/headers, explicit PlatformIO profile,
  physical button tests and startup instructions together.
- Include frontend controller-capability support and its tests: the hosted main
  frontend must recognize v7 to enable this dual-demo ON workflow.
- Include the complete backend reference change: migration index, **010_appliance_references.js**,
  `data/appliance-reference-tracebase.json`, `data/tracebase-selection.json`, the
  attribution/licence file, ML/import/reference code, routes and tests. Migration
  8 belongs to main's alerts and 9 to panels; the old reference migration 008 was
  replaced locally by 010 before publication.
- Publish the small source catalogue, not a database dump. Normal backend startup
  runs migration 10 and seeds the 58 reference signatures once. Existing Railway
  users, recordings and trained models are preserved by the migration.
- Keep `secrets.h`, `.env` files, `.pio` builds, `node_modules`, raw CSV downloads,
  private backups and `.local-data` databases out of Git. Their existing ignore
  rules were checked. The previous local migration-8 prototype was preserved;
  the current local CLI uses `.local-data/appliance-reference-v2`.
- The public catalogue provides ambiguous power-reference candidates through the
  backend API. It does not change the existing trained model or add a frontend
  reference display. No new real-appliance accuracy claim follows from deploying it.

A private source/index backup is retained in the Codex workspace under
`private-backups/before-standalone-v7-main-sync`. Regression results and the
physical-test status are in `Firmware/test/standalone-v7-local-validation.json`.


## Saved Wi-Fi networks (v8)

Before the demo, set `WIFI_SSID`/`WIFI_PASSWORD` and optional
`WIFI_BACKUP_SSID`/`WIFI_BACKUP_PASSWORD` in ignored `Firmware/include/secrets.h`,
then build/upload `esp32dev_dual_demo` once. Home gets the first 20-second attempt,
then hotspot gets 20 seconds; alternate until connected. Keep the phone's 2.4 GHz
hotspot enabled when it is needed. A healthy hotspot is retained. Both saved
credentials travel with the installed image; no computer reflash is needed at the
venue. Internet access, NTP and Railway connectivity still need verification.
Publish the frontend's explicit v8 capability support with this firmware source.
