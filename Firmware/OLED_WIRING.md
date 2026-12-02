# Three SSD1306 OLED displays

Firmware V4 supports three 0.96-inch SSD1306 **128x64 I2C** modules.
No multiplexer is needed with this wiring. Each screen gets its own SDA/SCL
pair, so all three may have the same 0x3C address. The firmware also probes
0x3D on each pair. It uses one I2C peripheral sequentially and releases the
previous pair before selecting the next. Do not connect the three SDA pins
together or the three SCL pins together.

Disconnect USB and other power before wiring. Use the printed pin labels,
not an assumed connector order. For these 3.3 V compatible modules:

| OLED | Purpose | VCC | GND | SDA | SCL |
| --- | --- | --- | --- | --- | --- |
| 1 | Measurements | ESP32 3V3 | ESP32 GND | GPIO21 | GPIO22 |
| 2 | Controller health | ESP32 3V3 | ESP32 GND | GPIO18 | GPIO19 |
| 3 | Wi-Fi/backend | ESP32 3V3 | ESP32 GND | GPIO32 | GPIO33 |

All three share 3V3 and GND. Keep wires short. Keep the module's I2C pull-ups
at 3.3 V; do not put 5 V on ESP32 SDA/SCL. GPIO25 remains the output, and
GPIO16/17 remain reserved for the PZEM. OLED pins cannot also be power-sense
inputs or be used for another peripheral. The firmware reserves I2C port 0
for the OLED task; another library must not use it concurrently.

Any subset of the screens works, including none. Boot messages show each
screen as `ready` or `absent`, with its pins. Reboot after attaching displays.
The worker also periodically detects missing/reconnected screens. Discovery
only confirms an address responds; it cannot distinguish SSD1306 from another
controller. SH1106 and SPI screens need different support.

## What appears

1. Voltage, current, power, computed apparent power, frequency, power factor
   and accumulated kWh. Missing/stale sensor data shows PZEM UNAVAILABLE,
   rather than fabricated zeros. Genuine zero-load readings are displayed.
2. GPIO command, ON permission, physical contacts UNKNOWN, sensor/storage
   health, fault and latch. The displayed GPIO command does not verify actual
   contactor position. ON remains disabled in the supplied build.
3. Wi-Fi, clock synchronization, seconds since the last accepted upload/poll,
   acceptance counters, API error count and uptime. Ages keep increasing during
   an outage; an old acceptance does not imply the backend is currently online.

Updates target once per second using copied controller snapshots. If the
snapshot is more than five seconds old, the display replaces it with STATUS
UNAVAILABLE. OLED code runs in a separate low-priority task and cannot actuate
the output. Missing screens or allocation failures do not prevent control.
I2C transactions have a 10 ms timeout; this is per transaction, not per frame.

`BREAKER_ENABLE_OLED=0` disables the task and releases the six GPIO reservations.
The normal and bench environments both enable the displays by default. No LCD
code has been restored. There are no display buttons or display-based commands.

## Verification boundaries

See TEST_RESULTS.md for the build, software and USB test results. On November
29, all three separately wired screens were detected at 0x3C on their assigned
pin pairs, and the user confirmed all three intended pages looked correct.
Extended operation, reconnect behavior and stuck-bus timing still require
additional testing. Wire one screen at a time and confirm its `ready` message
and intended page before adding the next.

References: [Adafruit SSD1306 driver](https://github.com/adafruit/Adafruit_SSD1306),
[ESP32 I2C API](https://docs.espressif.com/projects/arduino-esp32/en/latest/api/i2c.html).


## Two-meter profile (2026-12-02)

`esp32dev_two_pzem` retains all three original SDA/SCL pairs. Display 1 shows
meter 1 measurements; display 2 now shows meter 2 measurements instead of the
controller page; display 3 retains connection status and shows both GPIO states.
Each meter independently shows PZEM UNAVAILABLE on a missing/stale sample. Both
outputs remain ON-disabled. The legacy single-meter profile retains its original
measurements/controller/connection layout.
