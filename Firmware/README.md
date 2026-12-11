# ESP32 setup

## Local fault-reporting development profile

`esp32dev_dual_protection` adds candidate local electrical-trip evaluation to the
fault-reporting profile. Its limits are intentionally unconfigured, so ARM/ON
stay blocked until calibration. See [PROTECTION_BENCH.txt](PROTECTION_BENCH.txt)
for the completed software work and the hardware readings still required.

`esp32dev_dual_fault` builds candidate firmware `pzem-v1-dual-fault-9` with
persistent per-channel fault latches, a durable event outbox, local-only reset
and fault-aware OLED pages. See [FAULT_REPORTING.md](FAULT_REPORTING.md) for
operation, tests and integration limits. This candidate is not the installed
demo profile and does not itself enable electrical threshold detection. Backend
capability registration, frontend integration and live fault/email validation
remain pending. The default environment stays ON-disabled.

## Current two-breaker standalone demo

The demonstrated two-breaker fixture uses **`esp32dev_dual_demo`**, firmware
`pzem-v1-dual-demo-8`. Build/upload that explicit PlatformIO environment; the
default `esp32dev` profile remains ON-disabled. Its pin map is in
[HARDWARE_WIRING.md](HARDWARE_WIRING.md), and the operating sequence is in
[../DEMO_STARTUP_CHECKLIST.md](../DEMO_STARTUP_CHECKLIST.md).

The firmware runs without a serial monitor. The current PowerBoost-only fixture
failed its USB-removal continuity check; keep computer USB connected until its power
path has been verified. Wi-Fi fallback does not establish a fix for that failure. After normal startup, hold **BOOT for at least 3 seconds,
then release** to request a 5-minute arming lease. Both meters, network/time,
storage and cutoff timers must pass the existing checks. Both outputs remain
OFF until separate authenticated dashboard ON commands. Each ON is limited to
30 seconds, with a 5-second cooldown. A short BOOT press disarms both outputs.
Pressing BOOT while already armed only disarms; rearming requires a fresh hold.
Never hold BOOT through power-on or EN/RESET: GPIO0 selects download mode then.

OLED 3 shows DISARMED or the remaining arming time. Readings and Railway command
polling work without a USB serial connection. The local dashboard still requires
its Vite host to run; the controller can also use a deployed compatible dashboard.
Firmware v8 must be accompanied by the frontend's explicit v8 capability support.
No Wi-Fi credentials, device keys, firmware binaries or local database directories
belong in Git.

## 1. Register the breaker

In the BreakerSense dashboard, add a breaker and assign its logical circuit/channel
(for example, `Panel A / Circuit 1`). Registration creates a device API key that is
shown once in the setup dialog. Copy the generated configuration before closing it.
The key is a credential; do not commit it or share it.

## 2. Configure and upload the firmware

Copy `include/secrets.example.h` to `include/secrets.h`. Set the Wi-Fi network name
and password, and use the exact device ID and API key shown by the dashboard. The
firmware's `.gitignore` excludes `include/secrets.h`.

The generated file contains credentials. Keep private values hidden in the dashboard
unless needed, copy the configuration directly into this ignored file, and never commit
or share it. Wi-Fi credentials are used by the firmware and are not submitted to the
BreakerSense backend.

Open the `Firmware` folder as a PlatformIO project, build the `esp32dev` environment,
upload it to the ESP32, and open the serial monitor at 9600 baud. The firmware reports
Wi-Fi, time synchronization, and authenticated backend upload results there.

## 3. Verify the connection

The dashboard checks for an authenticated device message automatically. It marks the
device connected after the backend receives a valid payload, including a status-only
payload when sensor readings are unavailable. If it remains offline, check the
firmware serial output and confirm the Wi-Fi credentials, device ID, and API key.

An ESP32 controller owns one API key shared by its assigned channels. Rotating that
controller key invalidates the previous key immediately for all of its channels; update
`include/secrets.h` and upload the new configuration to that controller. Rotation does
not delete breaker assignments or stored history.

The channel is software-only circuit metadata. It does not select GPIO pins or change
contactor behavior.

## Safety

The firmware output is not safety-rated. Use only a verified isolated low-voltage test
indicator during development; the output is disabled by default in firmware. Do not
connect it to mains or rely on it for electrical protection. Have any real installation
reviewed by a qualified professional.


## Home Wi-Fi and phone-hotspot fallback

Keep the primary `WIFI_SSID` and `WIFI_PASSWORD` values in the ignored
`include/secrets.h`. Optional `WIFI_BACKUP_SSID` and `WIFI_BACKUP_PASSWORD` macros
hold the phone hotspot credentials. Empty or omitted backup SSID means primary-only.
Use a 2.4 GHz hotspot supported by this ESP32. Credentials are compiled in; after
entering both networks, build/upload once before the demo. No reflash is required
to choose between those saved networks. Changing credentials later requires another
build/upload. The example file contains placeholders only; never commit secrets.h.

At startup and after a detected Wi-Fi disconnect, try HOME for 20 seconds, then
HOTSPOT for 20 seconds; alternate while neither connects. Retain a working link,
including a working hotspot, without periodically disconnecting it to probe home.
Selection is based on Wi-Fi association/IP connection, not Railway HTTP failures:
a backend outage does not trigger a network change. A socket already in progress
can delay the next retry until its bounded timeout returns. Connection management
runs only in the network worker, with no connection-wait loop in the control task.
Serial logs name HOME/HOTSPOT, never SSIDs or passwords. Existing sensor/network
health guards, local arming, 30-second output cutoffs and cooldowns remain intact;
reconnecting does not itself arm or turn on a breaker.
