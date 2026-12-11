# Battery estimate (local integration, revision 1)

The dual-demo, dual-fault and dual-protection builds sample the PowerBoost 1000C
BAT node on ADC1 GPIO34. The existing control profile/version, arming rules,
cutoff timers and breaker/PZEM pin assignments are unchanged. The additive
telemetry method `voltage_lut_v1` identifies this battery-monitor revision.
The default single-channel build does not enable this sensor.

## Wiring

With all power disconnected, connect BAT (battery positive) through 10 kΩ to
GPIO34, and GPIO34 through another 10 kΩ to common GND. Keep the PowerBoost
5V/GND output wiring to ESP32 5V/GND. GPIO34 must connect to the resistor junction,
not directly to BAT. Do not use the regulated 5V, VS, USB or LBO nodes as BAT.
At BAT=4.2 V, the nominal ADC input is 2.1 V. This is a standard single-cell
4.2 V Li-ion/LiPo design only.

## Behavior and limits

- One calibrated-millivolt ADC sample per 25 ms when the controller loop is free;
  16 valid samples form an average, followed by a 0.2 smoothing factor.
- Out-of-range input immediately invalidates the estimate. Recovery needs a new
  complete averaging window; a sample older than 5 seconds is unavailable.
- The equal-resistor divider doubles the measured pin voltage. The generic
  piecewise curve spans 3.0 V (0%) to 4.2 V (100%); it is not fitted to this cell.
- OLED 3 shows `Batt ~55% 3.800V`, or `Battery unavailable`. Screens 1/2 retain
  meter pages. Arming/fault information is retained on screen 3.
- Voltage-derived percentage is approximate, especially while charging or under
  load. Resistor tolerance and ESP32 ADC error affect it. No reference-voltage
  calibration, discharge-capacity test or runtime validation is claimed.
- This does not determine battery presence, charging state, external/battery
  power source, or remaining runtime. An open input can float to a plausible
  voltage. Battery metadata never controls a breaker or changes ML measurements.

## Backend/frontend contract

POST `/api/device/v1/telemetry` optionally carries a controller-level `battery`:

```json
{"available":true,"estimated":true,"method":"voltage_lut_v1","voltage_v":3.8,"estimated_percent":55,"age_ms":100}
```

Invalid/stale firmware readings send only `available:false`, `estimated:true`
and `method`. Old firmware may omit the entire object. Migration 13 adds the
controller_battery table. Storage is in the same transaction as telemetry and
respects receipt deduplication and device timestamp ordering.

The owner-scoped controller API returns `battery` with status, observed_at and
30-second freshness. Invalid/stale estimates have null voltage/percentage.
The frontend also expires the value locally if API updates stop. Both logical
breakers on one ESP32 share this controller battery; no battery measurement is
inserted into appliance readings or training data.

**Railway needs the backend update and migration before a dashboard connected to
Railway can display this new field.** Local testing does not deploy that update.
The existing backend accepts the additive firmware field but does not store it.

## Local verification

- Build: `pio run -e esp32dev_dual_demo` (upload this explicit profile, not default).
- Native tests: `test/run_battery_tests.ps1 -Compiler <zig.exe>`.
- Backend: `npm test` using the test harness, never production DATABASE_URL.
- Frontend: `npm test`, `npm run lint`, `npm run build`.
- Hardware check: AC/24V OFF; USB and battery connected; do not arm. Check serial
  `[BATTERY]` values and both GPIO readbacks LOW; OLED 3 should show the estimate.

References: [PowerBoost pinouts](https://learn.adafruit.com/adafruit-powerboost-1000c-load-share-usb-charge-boost/pinouts),
[ESP32 ADC API](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/adc.html),
[Li-ion voltage behavior](https://learn.adafruit.com/li-ion-and-lipoly-batteries/voltages).
