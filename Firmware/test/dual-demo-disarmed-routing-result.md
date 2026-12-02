# Disarmed Railway command routing — 2026-12-02

PASS. Local frontend at 127.0.0.1:5183 used the signed-in Railway account and the existing Demo Panel mapping. Firmware was pzem-v1-dual-demo-6. PZEM AC was ON, the 24 V supply OFF, and USB connected. No ARM, reset, upload, or output activation was performed.

- Breaker 2 (`esp32-1-ch2`, physical channel 2): ON command `df27abcf-850e-416e-8c6f-1c3d628bfd66` was delivered and acknowledged at 01:25:53 EST. Firmware rejected it with `Demo session not armed`; both GPIOs were OFF. The frontend displayed the same rejection and reported output OFF.
- Breaker 1 (`esp32-1`, physical channel 1): ON command `f0d08153-21bb-42cd-8613-2b60b8bed5c8` was delivered and acknowledged at 01:26:17 EST. Firmware rejected it with the same reason; both GPIOs were OFF. The frontend displayed the same rejection and reported output OFF.
- The 90-second serial capture passed every check: both meters healthy, both journals and cutoff timers ready, both GPIOs LOW throughout sampled status reports, no observed crash/reset, 58/58 HTTPS responses HTTP 200. Sampling intervals were 3000–3174 ms.

Evidence: `dual-demo-disarmed-commands-01.log` and `dual-demo-disarmed-commands-01-summary.json`. This verifies real authenticated request routing and rejection acknowledgment on both logical breakers. It does not establish powered contactor operation, loaded meter accuracy, or live ML classification accuracy; those remain pending. Physical contact feedback is unavailable.

No Git commit, push, device remapping, or hosted code deployment was performed.
