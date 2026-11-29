#include <assert.h>
#include <string.h>
#include "oled_pages.h"
int main() {
    oled_pages::Status s;
    s.at = 10000;
    auto p = oled_pages::render(0, s, 10000);
    assert(strstr(p.lines[2], "UNAVAILABLE"));
    s.meter = true; s.sensorAt = 10000;
    s.reading.voltage = 120; s.reading.current = 0; s.reading.power = 0;
    s.reading.energy = 1; s.reading.frequency = 60; s.reading.powerFactor = 1;
    p = oled_pages::render(0, s, 10000);
    assert(strstr(p.lines[1], "120.0"));
    assert(strstr(p.lines[2], "0.000 A")); // True zero load is displayed.
    s.at = 17000;
    p = oled_pages::render(0, s, 17000);
    assert(strstr(p.lines[2], "UNAVAILABLE")); // Meter sample expired.
    p = oled_pages::render(1, s, 17000);
    assert(strstr(p.lines[1], "OFF"));
    assert(strstr(p.lines[2], "DISABLED"));
    assert(strstr(p.lines[3], "UNKNOWN"));
    p = oled_pages::render(2, s, 17000);
    assert(strstr(p.lines[3], "WAITING"));
    s.telemetrySeen = true; s.telemetryAt = 15000;
    p = oled_pages::render(2, s, 17000);
    assert(strcmp(p.lines[3], "Upload 2s") == 0);
    p = oled_pages::render(1, s, 22000);
    assert(strstr(p.lines[0], "UNAVAILABLE")); // Never show stale commanded state.
    s.at = 0xfffffff0u; s.telemetryAt = 0xfffff000u;
    p = oled_pages::render(2, s, 20);
    assert(strcmp(p.lines[3], "Upload 4s") == 0);
    for (unsigned screen = 0; screen < 3; ++screen) {
        p = oled_pages::render(screen, s, 20);
        for (const auto &line : p.lines) assert(strlen(line) <= 21);
    }
    puts("PASS: OLED missing/stale data, zero load, safe labels, backend age and rollover checks.");
}
