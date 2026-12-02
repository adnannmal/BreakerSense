# Breaker 2 display check with bulb connected — 2026-12-02

PASS for live communication/display and the OFF baseline. The operator connected a light bulb to the second PZEM circuit, powered its AC input, and subsequently confirmed the bulb was OFF. This was a read-only check; no ARM, ON, reset or flash was sent.

The signed-in local dashboard was verified on Demo Panel / logical breaker `esp32-1-ch2` / physical channel 2. It showed Connected, fresh sensor timestamps and all six measurement cards Normal:

- Voltage: approximately 121.3 V (serial latest approximately 121.4 V).
- Current: 0.00 A.
- Real power: 0.0 W.
- Accumulated energy: 0.033 kWh; this is a retained meter counter, not current consumption.
- Frequency: approximately 60.0 Hz.
- Power factor: 0.00 while the load was OFF.

The graph/history identified Breaker 2 / channel 2 and showed fresh source readings (1075 at the observed refresh). The controller reported output OFF. The operator-confirmed unlit bulb is consistent with zero current/power; it does not validate the CT under load.

The 60-second ESP32 capture passed every applicable check: exact pzem-v1-dual-demo-6, both GPIO25/GPIO23 LOW and DISARMED, both meter sensors OK, journals/timers ready, no observed crash/reset, all 38/38 HTTPS replies HTTP 200, and 20 sampling intervals of 3000–3040 ms (mean 3002.5 ms). Channel 2 received repeated independent STORED confirmations. No command or automatic-OFF event occurred because nothing was activated.

This verifies the real PZEM2 → ESP32 → Railway → selected Breaker 2 frontend path. Loaded current/power, CT placement/accuracy and physical contact operation were not qualified by this check. The 24 V supply state was not reconfirmed because no switching was performed. OLED 2's physical content was not separately observed in this check. No firmware/frontend code change, model change, Git commit/push or hosted deployment was needed.

Evidence: `breaker2-bulb-readonly-01.log`, `breaker2-bulb-readonly-01-summary.json`, and observed dashboard state. Both outputs remained LOW/disarmed. The dashboard is left on Breaker 2 for inspection.
