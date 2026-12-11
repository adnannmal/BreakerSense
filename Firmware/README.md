# ESP32 setup

## Current public two-breaker demo

The default environment is **`esp32dev_dual_protection`**, firmware
`pzem-v1-dual-protect-11`, with fixed local power limits of **75 W on channel 1**
and **12 W on channel 2**. It uses Railway, the saved home-first/hotspot fallback,
persistent fault latches and local-only reset. Both outputs boot OFF/disarmed;
each authenticated ON is limited to 30 seconds.

Use [PUBLIC_DEMO.md](PUBLIC_DEMO.md) for the current fixture, startup, local BOOT
controls, USB-free rehearsal and email checks. It supersedes the older fixture
descriptions in the development handoffs and startup checklist. Battery operation
was verified by the operator; the earlier USB-removal failure is historical.

`esp32dev_dual_demo` (v8), `esp32dev_dual_fault` (v9) and the ON-disabled
`esp32dev` development profile remain separately selectable. The instructions
below describe registration and the general `esp32dev` setup; select the explicit
protection environment for this demo. Never commit `include/secrets.h` or binaries.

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
indicator during development; the general `esp32dev` development profile disables ON. The public demo boots OFF/disarmed and requires local arming. Do not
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
