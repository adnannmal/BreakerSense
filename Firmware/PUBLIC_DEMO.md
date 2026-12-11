# Public BreakerSense demo

The default PlatformIO environment is `esp32dev_dual_protection`, firmware
`pzem-v1-dual-protect-11`. It targets the Railway backend and uses the existing
ignored `include/secrets.h`. Deploy the matching backend capability registry
and frontend controls before using the public dashboard.

## Fixture and local limits

| Channel | Load | Local power limit |
| --- | --- | --- |
| 1 | 60 W bulb or actively charging phone, one at a time | 75 W |
| 2 | Lionel primary input; Ancor 24 V / 50 W bulb on its variable output | 12 W |

A continuous power breach is evaluated on fresh PZEM samples with a 3000 ms
delay. Sampling takes about three seconds, so this is not a claim of a precise
three-second electrical response. Other electrical thresholds are disabled.
Backend warning settings control notifications; this firmware does not apply
remote protection settings. The existing independent fuse/breaker remains the
fixture's electrical protection. PZEM 2 measures primary input, not secondary
voltage. The operator has no independent reference meter.

## Startup and controls

1. Keep the enclosed wiring unchanged. Keep fixture AC and separate 24 V coil
   supply OFF during an upload/restart, and keep Lionel at 0.
2. Normal startup leaves both outputs OFF and DISARMED. Check all three OLEDs.
   Restore the supplies only when ready; wait for fresh healthy meter readings
   and the public dashboard connection.
3. After normal startup, hold BOOT for at least three seconds, then release to
   request a five-minute arming lease. Both outputs remain OFF until separate
   dashboard commands. Never hold BOOT during power-on or EN/RESET.
4. Each ON has a 30-second cutoff and a five-second OFF cooldown. A short BOOT
   press disarms both channels. A restart never restores arming or ON.
5. A fault switches its channel OFF and saves a persistent latch and event.
   Return Lionel to 0 before resetting. Hold BOOT at least five seconds and
   release for local reset. Reset requires healthy readings, leaves outputs OFF,
   and requires a separate three-second hold before another run.

The controller can run from its existing external power arrangement without
computer USB. The operator verified battery operation. Removing USB does not
remove the need for the normal health/arming checks.

## Home Wi-Fi and hotspot

Saved home and hotspot credentials are unchanged. Try HOME for 20 seconds,
then HOTSPOT for 20 seconds; alternate while disconnected. Keep a working link.
An HTTP/backend outage alone does not trigger a network change. At the demo,
make the configured 2.4 GHz hotspot available before starting the controller.
No reflash is needed to move from home to the saved hotspot.

## Public rehearsal

- In Settings, set channel 1 to the appliance outlet scope with appliance
  identification enabled. Set channel 2 to transformer assembly AC input with
  identification disabled; its measurement includes transformer losses.
- Test bulb and actively charging phone on channel 1 separately. The real local
  ML tests recognized them after approximately 14 and 24 seconds respectively;
  allow the cloud model to collect fresh samples. Do not label Unknown as a match.
- Switch fixture AC and 24 V OFF for a plug-in load change. Keep channel 2 OFF
  and Lionel at 0 throughout the channel-1 runs.
- For the supervised channel-2 power-trip demonstration, start at 0 and slowly
  increase toward one-quarter of normal travel. Stop at the first OFF click or
  at quarter. The deliberately low 12 W primary-input limit avoids creating an
  actual short circuit or electrical overload.
- Check the latched fault, blocked ON attempt, event history and actual fault
  email. Return Lionel to 0, reset locally, and check the recovery email.
- Finish with both outputs OFF/disarmed and Lionel at 0.

Production email delivery is configured; the recipient must be verified and
fault/recovery notifications enabled in the account. A provider acceptance is
not proof of Inbox delivery. Verification and app-test messages were observed
in the demo account's Inbox; actual fault/recovery mail is checked in rehearsal.

Keep secrets, private keys, firmware binaries and local databases out of Git.
Older calibration and v8/v9 handoffs in this repository describe prior fixtures.
