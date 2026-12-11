#pragma once
#include <stdint.h>
#include <stdio.h>
#include "reliability.h"
#include "fault_journal.h"
#include "battery_monitor.h"

// Values are copied by the controller task; the display never reads live state.
namespace oled_pages {
struct Status {
    bool compact=false;
    char names[2][33]={};
    battery_monitor::Reading battery;
    bool batteryReported = false;
    reliability::Reading reading, secondReading;
    uint32_t secondSensorAt = 0;
    bool dualMeters = false, secondMeter = false, secondOn = false;
    uint32_t at = 0, sensorAt = 0, telemetryAt = 0, pollAt = 0;
    uint32_t telemetry = 0, polls = 0, errors = 0;
    bool meter = false, on = false, enabled = false, latched = false;
    bool wifi = false, clock = false, storage = false;
    bool demoMode = false, demoArmed = false;
    uint32_t demoRemainingSeconds = 0;
    bool telemetrySeen = false, pollSeen = false;
    reliability::Reason fault = reliability::Reason::None;
    bool faultReporting=false, secondLatched=false, faultStoreOk=false, eventBlocked=false;
    reliability::Reason secondFault=reliability::Reason::None;
    unsigned eventsPending=0;
    bool protectionMode=false, limitsReady[2]={};
};
struct Page { char lines[8][22]{}; }; // 21 columns at the built-in 6x8 font.
struct CompactPage {
    char text[4][33]={};
    uint8_t size[4]={2,2,2,2},y[4]={0,18,44,44};
};
inline CompactPage compact(unsigned screen,const Status &s,uint32_t now){
    CompactPage p;
    const bool statusFresh=!reliability::elapsed(now,s.at,5000);
    if(screen<2){
        const char *name=s.names[screen];
        char fallback[20];snprintf(fallback,sizeof(fallback),"Breaker %u",screen+1);
        if(!*name)name=fallback;
        const size_t length=strlen(name);
        size_t split=length<10 ? length:10;
        if(length>10)for(size_t at=10;at>0;--at)if(name[at]==' '){split=at;break;}
        snprintf(p.text[0],33,"%.*s",static_cast<int>(split),name);
        const char *rest=name+split;while(*rest==' ')++rest;
        if(strlen(rest)>10)snprintf(p.text[1],33,"%.7s...",rest);
        else snprintf(p.text[1],33,"%s",rest);
        const auto &r=screen==0 ? s.reading:s.secondReading;
        const bool fresh=statusFresh&&(screen==0 ? s.meter&&!reliability::elapsed(now,s.sensorAt,reliability::SENSOR_STALE_MS):
            s.secondMeter&&!reliability::elapsed(now,s.secondSensorAt,reliability::SENSOR_STALE_MS));
        if(fresh&&isfinite(r.power)&&r.power>=0&&r.power<=30000){
            if(r.power<1000)snprintf(p.text[2],33,"%.1f W",r.power);
            else snprintf(p.text[2],33,"%.0f W",r.power);
        }else snprintf(p.text[2],33,"-- W");
    }else{
        snprintf(p.text[0],33,"Wi-Fi");
        snprintf(p.text[1],33,"%s",statusFresh&&s.wifi ? "Connected":"Offline");
        if(statusFresh&&s.batteryReported&&s.battery.fresh(now))snprintf(p.text[2],33,"Batt ~%d%%",s.battery.percentage);
        else snprintf(p.text[2],33,"Batt --");
    }
    return p;
}
inline void age(char *line, size_t length, const char *label, bool seen, uint32_t now, uint32_t at) {
    if (seen) snprintf(line, length, "%s %lus", label, static_cast<unsigned long>((now - at) / 1000));
    else snprintf(line, length, "%s WAITING", label);
}
inline Page measurementPage(unsigned number, const reliability::Reading &reading, bool meter) {
    Page p;
    snprintf(p.lines[0], 22, "%u MEASUREMENTS", number);
    if (!meter) {
        snprintf(p.lines[2], 22, "PZEM UNAVAILABLE");
        snprintf(p.lines[4], 22, "No live measurements");
        snprintf(p.lines[6], 22, "Check meter / wiring");
    } else {
        snprintf(p.lines[1], 22, "Voltage %7.1f V", reading.voltage);
        snprintf(p.lines[2], 22, "Current %7.3f A", reading.current);
        snprintf(p.lines[3], 22, "Power   %7.1f W", reading.power);
        snprintf(p.lines[4], 22, "Apparent %7.1f VA", reading.voltage * reading.current);
        snprintf(p.lines[5], 22, "Freq %5.1f Hz", reading.frequency);
        snprintf(p.lines[6], 22, "PF %.3f", reading.powerFactor);
        snprintf(p.lines[7], 22, "Energy %.3f kWh", reading.energy);
    }
    return p;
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
    if(s.faultReporting && screen<2){
        const bool first=screen==0;
        const bool fresh=first ? meter:s.secondMeter && !reliability::elapsed(now,s.secondSensorAt,reliability::SENSOR_STALE_MS);
        const bool latched=first ? s.latched:s.secondLatched;
        const bool on=first ? s.on:s.secondOn;
        const auto &reading=first ? s.reading:s.secondReading;
        snprintf(p.lines[0],22,"%u BREAKER",screen+1);
        snprintf(p.lines[1],22,"GPIO %s %s",on ? "ON":"OFF",latched ? "LATCHED":"");
        if(fresh){
            snprintf(p.lines[2],22,"Voltage %.1f V",reading.voltage);
            snprintf(p.lines[3],22,"%.3f A %.1f W",reading.current,reading.power);
        }else snprintf(p.lines[2],22,"PZEM UNAVAILABLE");
        snprintf(p.lines[4],22,"%.21s",fault_journal::shortReason(first ? s.fault:s.secondFault));
        snprintf(p.lines[5],22,"%s",latched ? "RESET: hold BOOT 5s":"Reset never turns ON");
        if(s.protectionMode && !s.limitsReady[screen]){
            if(!latched)snprintf(p.lines[4],22,"LIMITS NOT CONFIGURED");
            snprintf(p.lines[5],22,"Set limits locally");
        }
        snprintf(p.lines[6],22,"Sensor: %s",fresh ? "OK":"ERROR");
        snprintf(p.lines[7],22,"Contacts: UNKNOWN");
        return p;
    }
    if (screen == 0) {
        return measurementPage(1, s.reading, meter);
    } else if (screen == 1) {
        if (s.dualMeters) {
            const bool second = s.secondMeter && !reliability::elapsed(now, s.secondSensorAt, reliability::SENSOR_STALE_MS);
            return measurementPage(2, s.secondReading, second);
        }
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
        if(s.batteryReported) {
            if(s.battery.fresh(now))snprintf(p.lines[2],22,"Batt ~%d%% %.3fV",s.battery.percentage,s.battery.voltage);
            else snprintf(p.lines[2],22,"Battery unavailable");
        } else snprintf(p.lines[2], 22, "Clock: %s", s.clock ? "SYNCED" : "WAITING");
        age(p.lines[3], 22, "Upload", s.telemetrySeen, now, s.telemetryAt);
        age(p.lines[4], 22, "Poll", s.pollSeen, now, s.pollAt);
        snprintf(p.lines[5], 22, "OK T:%lu P:%lu", static_cast<unsigned long>(s.telemetry), static_cast<unsigned long>(s.polls));
        snprintf(p.lines[6], 22, "API errors: %lu", static_cast<unsigned long>(s.errors));
        if(s.demoMode) {
            if(s.demoArmed)snprintf(p.lines[6],22,"ARMED %lus",static_cast<unsigned long>(s.demoRemainingSeconds));
            else snprintf(p.lines[6],22,"DISARMED: hold BOOT");
        }
        if (s.dualMeters)
            snprintf(p.lines[7], 22, "GPIO1:%s GPIO2:%s", s.on ? "ON" : "OFF", s.secondOn ? "ON" : "OFF");
        else snprintf(p.lines[7], 22, "Uptime: %lus", static_cast<unsigned long>(now / 1000));
        if(s.faultReporting){
            if(s.eventBlocked)snprintf(p.lines[5],22,"Events BLOCKED");
            else snprintf(p.lines[5],22,"Events %u pending",s.eventsPending);
            snprintf(p.lines[7],22,"Fault store: %s",s.faultStoreOk ? "OK":"ERROR");
            if(s.protectionMode && s.faultStoreOk && (!s.limitsReady[0] || !s.limitsReady[1]))
                snprintf(p.lines[7],22,"Limits NOT CONFIGURED");
            if(s.latched || s.secondLatched)snprintf(p.lines[6],22,"LATCHED: local RESET");
        }
    }
    return p;
}
} // namespace oled_pages
