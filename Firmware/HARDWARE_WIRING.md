# BreakerSense hardware wiring and test order

For the three SSD1306 OLEDs, see [OLED_WIRING.md](OLED_WIRING.md).

Target hardware: ESP32 Dev Module; PZEM-004T v3;
NOYITO optocoupler MOSFET module, Amazon ASIN B07R4VCCPL; a Baomain contactor
whose actual coil label must confirm **24 V AC/DC**. All supplied firmware keeps
GPIO ON disabled. No mains-contact wiring is described here.

## PZEM: no load is useful, but the meter still needs AC power

The measurement electronics are powered from the meter's AC input. Its 5 V header
powers the isolated communication interface only. Connecting just 5 V/GND/UART
without the specified AC input normally still produces unavailable readings.
For the v3 model, the specified AC voltage measurement range is 80–260 V.

An appropriately protected, enclosed AC-powered **no-load** setup can verify
communication, voltage, frequency, and near-zero current/power. It does not
verify current calibration, load accuracy, or switching under load. Accumulated
energy can remain nonzero from earlier use; do not reset it just for this test.

The meter variants differ: 100 A uses an external CT; 10 A uses a shunt. Follow
the exact unit's printed diagram/manual. Have the mains side assembled and
checked by a qualified person; exposed mains does not belong on a solderless
breadboard. Make every wiring change de-energized. Keep AC terminals separate
from the ESP32 logic area. AC neutral is not the logic GND connection.

| PZEM low-voltage interface | ESP32 side |
| --- | --- |
| 5V | Appropriate regulated 5 V communication-interface supply |
| GND | ESP32 logic GND |
| TX | Through a suitable 5 V/3.3 V UART interface to GPIO16 (ESP32 RX) |
| RX | From GPIO17 (ESP32 TX), through appropriate UART level translation |

Verify the actual module's interface levels; do not put a 5 V TX output directly
on GPIO16. For a CT model, measure one conductor, not a complete line-and-neutral
cable together. Install the CT and its secondary connections according to the
manufacturer's instructions with the circuit de-energized.

## NOYITO MOSFET and the 24 V contactor coil

The seller specifies a PWM/control input of 3–20 V and a DC output supply/load
range of 3.7–27 V (10 A advertised maximum). Treat that as a DC switch; do not
switch 12 V AC or mains AC through its DC+/DC-/OUT terminals.

If the actual contactor label confirms **24 V AC/DC**, use a suitable isolated,
regulated **24 V DC** coil supply with adequate coil/inrush capacity and branch
protection. The contactor's **25 A** figure is a contact rating, not coil current.
Coil terminals are A1/A2; the numbered main contact terminals are separate.
For initial coil tests leave all main contact terminals disconnected from mains.

| Connection | Destination |
| --- | --- |
| 24 V DC supply positive | NOYITO DC+ |
| 24 V DC supply negative (0 V return) | NOYITO DC- |
| NOYITO OUT+ | Contactor A1, subject to actual coil polarity markings |
| NOYITO OUT- | Contactor A2, subject to actual coil polarity markings |
| ESP32 GPIO25 | NOYITO PWM/control input, with a verified compatible input interface |
| ESP32 GND | NOYITO signal GND |

Use terminal **labels**, not an assumed left-to-right connector order. Do not
assume the signal GND and DC- are internally separate, or that the optocoupler
claim constitutes certified mains isolation. Do not add unnecessary ground
bridges without checking the module schematic and the intended isolation.

Although 3.3 V falls within the advertised input range, input current/threshold
performance has not been verified on your unit. Verify full switching with a
low-voltage fixture first; use an appropriate non-inverting 3.3-to-5 V driver if
needed. Never feed 5 V or 12 V back into GPIO25. Provide a defined inactive input
during boot/reset, such as a suitable external input pull-down after verifying
the module input circuit. The firmware's LOW/default state is not a hardware interlock.

Use coil-manufacturer-approved transient suppression and verify release time.
Do not assume this MOSFET module includes suitable coil suppression. A simple
flyback diode can slow release, and must not be placed across an AC-fed coil.
Firmware ON remains disabled; the current build will not energize the coil.

## Future test order — PZEM measurements deferred

1. PZEM AC-powered, no appliance load, in a protected fixture. Check zero-load data.
2. MOSFET/24 V DC coil on a separate isolated fixture, main contacts unwired.
   Plan and review the temporary output test configuration before enabling ON.
3. Only after those pass, perform supervised end-to-end mains/load testing.

## Sources

- [ESP32 electrical specifications](https://documentation.espressif.com/esp32_datasheet_en.html)
- [PZEM library author's power/interface notes](https://github.com/mandulaj/PZEM-004T-v30#common-issues-read-first-before-opening-new-issue)
- [PZEM v3 manual](https://www.nikom.biz/pic_info/A310236/PZEM-004T-V3.0.pdf)
- [NOYITO seller listing for the supplied ASIN](https://www.amazon.com/dp/B07R4VCCPL)
- [Baomain BMC7-25U 12 V AC/DC option; verify the actual unit label](https://baomain.com/products/2no-ac-dc-household-contactors-25a-2p-bmc7-25u)
- [TI: inductive-load discharge and suppression trade-offs](https://www.ti.com/document-viewer/lit/html/snvaa45)


## Second channel on the existing ESP32

Demo Panel assigns `esp32-1` to channel 1 and `esp32-1-ch2` to channel 2
of controller `esp32-1`. The installed `esp32dev_two_pzem` profile implements
independent metering: meter 1 uses UART2 RX16/TX17; meter 2 uses UART1 RX26/TX27.
Both MOSFET outputs remain ON-disabled, with GPIO23 held LOW. Channel-2 remote
control is not implemented. After reseating the meter 2 RX lead at GPIO27,
both meters passed the live no-load check and report separately to Railway.
OLED 2 was operator-confirmed to show voltage/current readings.

With AC and 24 V supplies OFF and USB disconnected while changing wires:

| Second module connection | Destination on the original ESP32 / supply |
| --- | --- |
| PZEM 2 TX | Suitable 5 V-to-3.3 V UART translator, then GPIO26 (meter 2 RX) |
| PZEM 2 RX | From GPIO27 (meter 2 TX), through suitable 3.3 V-to-5 V UART translation |
| PZEM 2 5V | Appropriate regulated 5 V communication-interface supply |
| PZEM 2 GND | ESP32 logic GND / translator GND |
| MOSFET 2 PWM | GPIO23 (held LOW; ON control disabled) |
| MOSFET 2 signal GND | ESP32 logic GND |
| MOSFET 2 DC+ | Positive terminal of one appropriate 24 V DC supply |
| MOSFET 2 DC- | That supply's 0 V return, not a separate -24 V rail |
| MOSFET 2 OUT+ | Second contactor A1, subject to the actual coil polarity markings |
| MOSFET 2 OUT- | Second contactor A2, subject to the actual coil polarity markings |

The coil-side 24 V mapping applies only if the second coil is actually marked
24 V AC/DC and is operated from DC. Fit coil-manufacturer-approved transient
suppression before switching it. Follow terminal labels and preserve any intended
isolation; do not assume MOSFET signal GND and DC- need an extra bridge.

ESP32 GPIOs are 3.3 V logic. Do not connect an unverified 5 V PZEM TX directly to
GPIO26. Use the TTL module's printed TX/RX labels; these are crossed relative to
ESP32 RX/TX. GPIO23/26/27 do not conflict with the current channel-1 pins or the
three OLED pairs (21/22, 18/19, 32/33). Reusing UART16/17 for two unaddressed
meters is not this plan.

Have the new AC input, contactor main contacts, CT placement, and enclosure checked
by a qualified person against the actual devices' diagrams before energizing.
CT 2 must measure one conductor feeding only branch 2. Do not use mains neutral
as the communication ground. A 100 A CT is a measurement range, not permission
to use a 100 A branch or load with this fixture.


## USB-only channel-2 checkpoint and divider (2026-12-01)

The GPIO23 diagnostic requested one 500 ms pulse. Serial GPIO readback showed
HIGH then LOW; GPIO25 remained LOW. AC and 24 V were operator-confirmed OFF and
PZEM data wires disconnected. This verifies the MCU signal only, not MOSFET power
switching, coil operation, an exact measured pulse width, or boot/reset waveform.
The diagnostic was removed and the normal controller/OLED/networking restored.

Rebuild the currently installed optional profile explicitly:
`pio run -e esp32dev_parked_channel2`.
The original default `esp32dev` profile remains channel-1-only; it does not park
GPIO23. Neither profile implements the proposed GPIO26/27 second UART. Do not
attach a live second output expecting channel-2 control from either profile.

Available resistor option, IF five 10 kohm resistors are available:

    PZEM TX --10k--10k--+-- ESP32 RX (reserved GPIO26 for meter 2)
                       +--10k--10k--10k-- logic GND

The upper resistance is 20 kohm, lower is 30 kohm: an ideal 5 V input produces
3.0 V and draws 0.1 mA. This is a calculated candidate, not a qualified interface.
Build with power OFF; measure the junction with ESP32 RX disconnected before
connecting it. Verify the actual module's idle level and loaded UART waveform.
The divider handles PZEM TX to ESP32 RX only; it does not boost ESP32 TX to the
PZEM RX input or establish that the meter accepts a 3.3 V input. Do not connect
5 V UART directly to ESP32 RX or use UART0 pins shared with USB for this fixture.


## Current two-meter build and displays (2026-12-02)

Build explicitly with `pio run -e esp32dev_two_pzem`; the original default
`esp32dev` remains the legacy single-meter profile. Version is
`pzem-v1-reliable-5-two-pzem`. The older parked profile is retained as a rollback.

OLED 1 shows meter 1, OLED 2 shows meter 2, and OLED 3 shows connection status
and the GPIO states. A missing or stale meter shows UNAVAILABLE only for that
meter; no voltage/current/power placeholders are uploaded as real readings.
The two dedicated UARTs can use the meters' default address independently.
UART0 RX0/TX0 remain reserved for USB/debug and are not used by either meter.

Initial bench wiring was reported as meter 2 TX through a divider to GPIO26,
and GPIO27 directly to meter 2 RX. The initial missing response was resolved
when the operator fully seated that RX lead at GPIO27. Both meters subsequently
passed a 60-second live communication test; OLED 2 and the Railway Breaker 2
sensor cards displayed real readings. This does not measure logic-voltage margin
or qualify every module revision. Keep 24 V OFF for meter-only checks and make
wiring changes with all supplies OFF. Meter AC must be supplied independently
of the OFF contactor.

The December 1 parked-profile checkpoint above is historical; the current
two-meter profile supersedes its statement that UART26/27 is unimplemented.


## Optional bounded two-breaker control profile (2026-12-02)

`esp32dev_dual_demo` is now installed, version `pzem-v1-dual-demo-6`. It retains
both tested UART mappings and all three OLED pairs. GPIO25 controls channel 1;
GPIO23 controls channel 2. Both initialize LOW, and the controller is DISARMED
after every reset. The earlier ON-disabled profile remains an explicit rollback.

An operator must use local ARMDEMO after both meters, backend, journals and
cutoff timers are healthy. The session expires after five minutes. Each channel
has its own 30-second hardware cutoff, five-second OFF cooldown, journal and
fault handling. Duplicate/repeated ON never extends or replays an actuation.
Serial OFF or DISARM stops both. These are supervised demo controls, not a
mechanical breaker replacement or an independent contact-position measurement.

Use the local updated frontend for dual control; the hosted frontend was not
deployed. Channel-2 ON is enabled in the local UI only for the exact reported
demo firmware on the selected controller. See ../Frontend/LOCAL_DEMO.md.

At this checkpoint only the supplies-OFF startup was verified; no powered ON
command was sent by this integration step. The last confirmed fixture has a bulb
on breaker 1 and no main load on breaker 2, both external supplies OFF, USB on.

## Operator-installed PowerBoost checkpoint (2026-12-02)

The operator reported PowerBoost 1000C and a 3.7 V battery (capacity described
as 3600 mA, presumed 3600 mAh), with module 5V to the ESP32 board's 5V pin and
common GND. No power wires were changed by the test software. With the module's
own USB charging input unplugged and PZEM AC/24 V OFF, computer USB was removed
and restored. All OLEDs stayed on, reporting continued, and both outputs stayed
OFF/disarmed. See test/powerboost-continuity-result-01.md for measured intervals.

This records a functional test of the reported installation, not a qualified
power schematic, backfeed/rail-waveform measurement, battery runtime result,
or charger-input switchover test. No source-status sensing is installed; the
dashboard Power source remains Unknown. Official module pin references:
https://learn.adafruit.com/adafruit-powerboost-1000c-load-share-usb-charge-boost/pinouts
