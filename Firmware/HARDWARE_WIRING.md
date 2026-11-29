# BreakerSense hardware wiring and test order

For the three SSD1306 OLEDs, see [OLED_WIRING.md](OLED_WIRING.md).

Target hardware: ESP32 Dev Module; PZEM-004T v3;
NOYITO optocoupler MOSFET module, Amazon ASIN B07R4VCCPL; a Baomain contactor
whose actual coil label must confirm **12 V AC/DC**. All supplied firmware keeps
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

## NOYITO MOSFET and the 12 V contactor coil

The seller specifies a PWM/control input of 3–20 V and a DC output supply/load
range of 3.7–27 V (10 A advertised maximum). Treat that as a DC switch; do not
switch 12 V AC or mains AC through its DC+/DC-/OUT terminals.

If the actual contactor label confirms **12 V AC/DC**, use a suitable isolated,
regulated **12 V DC** coil supply with adequate coil/inrush capacity and branch
protection. The contactor's **25 A** figure is a contact rating, not coil current.
Coil terminals are A1/A2; the numbered main contact terminals are separate.
For initial coil tests leave all main contact terminals disconnected from mains.

| Connection | Destination |
| --- | --- |
| 12 V DC supply positive | NOYITO DC+ |
| 12 V DC supply negative | NOYITO DC- |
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
2. MOSFET/12 V DC coil on a separate isolated fixture, main contacts unwired.
   Plan and review the temporary output test configuration before enabling ON.
3. Only after those pass, perform supervised end-to-end mains/load testing.

## Sources

- [ESP32 electrical specifications](https://documentation.espressif.com/esp32_datasheet_en.html)
- [PZEM library author's power/interface notes](https://github.com/mandulaj/PZEM-004T-v30#common-issues-read-first-before-opening-new-issue)
- [PZEM v3 manual](https://www.nikom.biz/pic_info/A310236/PZEM-004T-V3.0.pdf)
- [NOYITO seller listing for the supplied ASIN](https://www.amazon.com/dp/B07R4VCCPL)
- [Baomain BMC7-25U 12 V AC/DC option; verify the actual unit label](https://baomain.com/products/2no-ac-dc-household-contactors-25a-2p-bmc7-25u)
- [TI: inductive-load discharge and suppression trade-offs](https://www.ti.com/document-viewer/lit/html/snvaa45)
