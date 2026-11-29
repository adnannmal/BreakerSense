#pragma once
#include <stdint.h>
#include <stdio.h>
#include "reliability.h"

// Values are copied by the controller task; the display never reads live state.
namespace oled_pages {
struct Status {
    reliability::Reading reading;
    uint32_t at = 0, sensorAt = 0, telemetryAt = 0, pollAt = 0;
    uint32_t telemetry = 0, polls = 0, errors = 0;
    bool meter = false, on = false, enabled = false, latched = false;
    bool wifi = false, clock = false, storage = false;
    bool telemetrySeen = false, pollSeen = false;
    reliability::Reason fault = reliability::Reason::None;
};
struct Page { char lines[8][22]{}; }; // 21 columns at the built-in 6x8 font.
inline void age(char *line, size_t length, const char *label, bool seen, uint32_t now, uint32_t at) {
    if (seen) snprintf(line, length, "%s %lus", label, static_cast<unsigned long>((now - at) / 1000));
    else snprintf(line, length, "%s WAITING", label);
}
inline Page render(unsigned screen, const Status &s, uint32_t now) {
    Page p;
    if (reliability::elapsed(now, s.at, 5000)) {
        snprintf(p.lines[0], 22, "STATUS UNAVAILABLE");
        snprintf(p.lines[2], 22, "Controller data stale");
        snprintf(p.lines[4], 22, "Check serial STATUS");
        return p;
    }
    const bool meter = s.meter && !reliability::elapsed(now, s.sensorAt, reliability::SENSOR_STALE_MS);
    if (screen == 0) {
        snprintf(p.lines[0], 22, "1 MEASUREMENTS");
        if (!meter) {
            snprintf(p.lines[2], 22, "PZEM UNAVAILABLE");
            snprintf(p.lines[4], 22, "No live measurements");
            snprintf(p.lines[6], 22, "Check meter / wiring");
        } else {
            snprintf(p.lines[1], 22, "Voltage %7.1f V", s.reading.voltage);
            snprintf(p.lines[2], 22, "Current %7.3f A", s.reading.current);
            snprintf(p.lines[3], 22, "Power   %7.1f W", s.reading.power);
            snprintf(p.lines[4], 22, "Apparent %7.1f VA", s.reading.voltage * s.reading.current);
            snprintf(p.lines[5], 22, "Freq %5.1f Hz", s.reading.frequency);
            snprintf(p.lines[6], 22, "PF %.3f", s.reading.powerFactor);
            snprintf(p.lines[7], 22, "Energy %.3f kWh", s.reading.energy);
        }
    } else if (screen == 1) {
        snprintf(p.lines[0], 22, "2 CONTROLLER");
        snprintf(p.lines[1], 22, "GPIO command: %s", s.on ? "ON" : "OFF");
        snprintf(p.lines[2], 22, "ON %s", s.enabled ? "ENABLED" : "DISABLED");
        snprintf(p.lines[3], 22, "Contacts: UNKNOWN");
        snprintf(p.lines[4], 22, "Sensor: %s", meter ? "OK" : "ERROR");
        snprintf(p.lines[5], 22, "NVS: %s", s.storage ? "OK" : "FAULT");
        snprintf(p.lines[6], 22, "Fault: %.14s", reliability::reasonText(s.fault));
        snprintf(p.lines[7], 22, "Latched: %s", s.latched ? "YES" : "NO");
    } else {
        snprintf(p.lines[0], 22, "3 CONNECTION");
        snprintf(p.lines[1], 22, "WiFi: %s", s.wifi ? "CONNECTED" : "OFFLINE");
        snprintf(p.lines[2], 22, "Clock: %s", s.clock ? "SYNCED" : "WAITING");
        age(p.lines[3], 22, "Upload", s.telemetrySeen, now, s.telemetryAt);
        age(p.lines[4], 22, "Poll", s.pollSeen, now, s.pollAt);
        snprintf(p.lines[5], 22, "OK T:%lu P:%lu", static_cast<unsigned long>(s.telemetry), static_cast<unsigned long>(s.polls));
        snprintf(p.lines[6], 22, "API errors: %lu", static_cast<unsigned long>(s.errors));
        snprintf(p.lines[7], 22, "Uptime: %lus", static_cast<unsigned long>(now / 1000));
    }
    return p;
}
} // namespace oled_pages
