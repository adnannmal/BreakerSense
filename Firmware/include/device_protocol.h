#pragma once
#include <ArduinoJson.h>
#include <time.h>
#include "reliability.h"
#ifndef BREAKER_REPORT_PARKED_CHANNEL2
#define BREAKER_REPORT_PARKED_CHANNEL2 0
#endif
static_assert(BREAKER_REPORT_PARKED_CHANNEL2 == 0 || BREAKER_REPORT_PARKED_CHANNEL2 == 1, "Invalid parked channel flag");
#ifndef BREAKER_ENABLE_SECOND_PZEM
#define BREAKER_ENABLE_SECOND_PZEM 0
#endif
static_assert(BREAKER_ENABLE_SECOND_PZEM == 0 || BREAKER_ENABLE_SECOND_PZEM == 1, "Invalid second meter flag");
static_assert(!BREAKER_ENABLE_SECOND_PZEM || BREAKER_REPORT_PARKED_CHANNEL2, "Second meter requires channel 2 reporting");
namespace device_protocol {
struct Snapshot {
    reliability::Reading reading;
    uint64_t sequence;
    uint32_t sampledAt;
    uint32_t epoch;
    bool valid;
    bool outputOn;
    bool parkedSecondLow = true;
    reliability::Reading secondReading;
    bool secondValid = false;
    uint32_t secondSampledAt = 0;
};
inline void telemetry(JsonDocument &body, const Snapshot &s, const char *version) {
    body["firmware_version"] = version;
    body["sequence"] = s.sequence;
    if (s.epoch >= 1700000000) {
        const time_t sampled = s.epoch;
        tm utc{}; char stamp[25];
#ifdef _WIN32
        const bool converted = gmtime_s(&utc, &sampled) == 0;
#else
        const bool converted = gmtime_r(&sampled, &utc) != nullptr;
#endif
        if (converted && strftime(stamp, sizeof(stamp), "%Y-%m-%dT%H:%M:%S.000Z", &utc))
            body["recorded_at"] = stamp;
    }
    JsonObject ch = body["channels"].to<JsonArray>().add<JsonObject>();
    ch["channel_index"] = 1;
    ch["sensor_ok"] = s.valid;
    ch["reported_output_state"] = s.outputOn ? "ON" : "OFF";
    if (s.valid) {
        ch["voltage_v"] = s.reading.voltage; ch["current_a"] = s.reading.current;
        ch["power_w"] = s.reading.power; ch["energy_kwh"] = s.reading.energy;
        ch["frequency_hz"] = s.reading.frequency; ch["power_factor"] = s.reading.powerFactor;
        ch["apparent_power_va"] = s.reading.voltage * s.reading.current;
    }
#if BREAKER_REPORT_PARKED_CHANNEL2
    JsonObject parked = body["channels"].as<JsonArray>().add<JsonObject>();
    parked["channel_index"] = 2;
#if BREAKER_ENABLE_SECOND_PZEM
    parked["sensor_ok"] = s.secondValid;
    if (s.secondValid) {
        parked["voltage_v"] = s.secondReading.voltage;
        parked["current_a"] = s.secondReading.current;
        parked["power_w"] = s.secondReading.power;
        parked["energy_kwh"] = s.secondReading.energy;
        parked["frequency_hz"] = s.secondReading.frequency;
        parked["power_factor"] = s.secondReading.powerFactor;
        parked["apparent_power_va"] = s.secondReading.voltage * s.secondReading.current;
    }
#else
    parked["sensor_ok"] = false;
#endif
    // Report GPIO readback even if it unexpectedly disagrees with the LOW command.
    parked["reported_output_state"] = s.parkedSecondLow ? "OFF" : "ON";
#endif
}
inline void acknowledgment(JsonDocument &body, const reliability::Ack &a) {
    body["result"] = reliability::resultText(a.result);
    if (a.knownChannel) body["reported_output_state"] = a.reportedOn ? "ON" : "OFF";
    if (a.reason != reliability::Reason::None) body["reason"] = reliability::reasonText(a.reason);
}
inline bool envelope(JsonDocument &doc, const char *id) {
    return doc["controller_id"].is<const char *>() && strcmp(doc["controller_id"].as<const char *>(), id) == 0;
}
inline const char *telemetryResult(JsonDocument &doc, uint64_t sequence, bool meterValid, int channelIndex = 1) {
    if (!doc["sequence"].is<uint64_t>() || doc["sequence"].as<uint64_t>() != sequence) return nullptr;
    if (!doc["duplicate"].is<bool>()) return nullptr;
    if (doc["duplicate"].as<bool>()) return "DUPLICATE";
    if (!doc["channels"].is<JsonArray>()) return nullptr;
    for (JsonObjectConst channel : doc["channels"].as<JsonArrayConst>()) {
        if (!channel["channel_index"].is<int>() || channel["channel_index"].as<int>() != channelIndex) continue;
        const char *result = channel["result"] | "";
        if (meterValid && (!strcmp(result, "STORED") || !strcmp(result, "STORED_OUT_OF_ORDER"))) return result;
        if (!meterValid && !strcmp(result, "STATUS_ONLY")) return result;
    }
    return nullptr;
}
} // namespace device_protocol
