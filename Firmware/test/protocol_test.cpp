#include "device_protocol.h"
#include <cstdio>
#include <cstdlib>
#include <string>
using namespace device_protocol;
unsigned checks = 0;
#define CHECK(x) do { ++checks; if (!(x)) { std::fprintf(stderr, "FAIL line %d: %s\n", __LINE__, #x); std::exit(1); } } while (0)
int main() {
    Snapshot s{};
    s.sequence = 1025; s.epoch = static_cast<uint32_t>(time(nullptr));
    s.valid = true; s.outputOn = false;
    s.reading.voltage = 120; s.reading.current = .5f; s.reading.power = 60;
    s.reading.energy = 1; s.reading.frequency = 60; s.reading.powerFactor = 1;
    JsonDocument fixtures, body;
    telemetry(body, s, "pzem-v1-reliable-3");
    CHECK(body["channels"][0].size() == 10);
    CHECK(body["channels"][0]["apparent_power_va"].as<float>() == 60);
    CHECK(body["sequence"].as<uint64_t>() == 1025);
    CHECK(strlen(body["recorded_at"].as<const char *>()) == 24);
    fixtures["valid"] = body;
    body.clear(); s.valid = false; s.sequence = 1026;
    telemetry(body, s, "pzem-v1-reliable-3");
    CHECK(body["channels"][0].size() == 3);
    CHECK(!body["channels"][0]["sensor_ok"].as<bool>());
    CHECK(!body["channels"][0]["power_w"].is<float>());
    CHECK(body["channels"][0]["apparent_power_va"].isNull());
    fixtures["fault"] = body;
    body.clear(); s.epoch = 0;
    telemetry(body, s, "pzem-v1-reliable-3");
    CHECK(body["recorded_at"].isNull());
    reliability::Ack a{};
    a.knownChannel = 1; a.result = reliability::Result::Rejected;
    a.reason = reliability::Reason::Disabled;
    body.clear(); acknowledgment(body, a);
    CHECK(body["result"] == "REJECTED"); CHECK(body["reported_output_state"] == "OFF");
    fixtures["rejectAck"] = body;
    a.result = reliability::Result::Applied; a.reason = reliability::Reason::None;
    body.clear(); acknowledgment(body, a);
    CHECK(body["reason"].isNull()); fixtures["offAck"] = body;
    JsonDocument reply;
    CHECK(!deserializeJson(reply, "{\"controller_id\":\"test\",\"sequence\":1025,\"duplicate\":false,\"channels\":[{\"channel_index\":1,\"result\":\"STORED\"}]}"));
    CHECK(envelope(reply, "test")); CHECK(!envelope(reply, "other"));
    CHECK(telemetryResult(reply, 1025, true)); CHECK(!telemetryResult(reply, 1026, true));
    CHECK(!telemetryResult(reply, 1025, false));
    reply["duplicate"] = "false"; CHECK(!telemetryResult(reply, 1025, true));
    reply["duplicate"] = false;
    reply["sequence"] = "1025"; CHECK(!telemetryResult(reply, 1025, true));
    reply["sequence"] = 1025; reply["channels"][0]["result"] = "CHANNEL_NOT_ASSIGNED";
    CHECK(!telemetryResult(reply, 1025, true));
    reply["duplicate"] = true; CHECK(telemetryResult(reply, 1025, true));
    reply["duplicate"] = false; reply["channels"][0]["result"] = "STATUS_ONLY";
    CHECK(telemetryResult(reply, 1025, false));
    CHECK(!telemetryResult(reply, 1025, true));
    reply["channels"][0]["channel_index"] = "1"; CHECK(!telemetryResult(reply, 1025, false));
    reply["channels"][0]["channel_index"] = 2; CHECK(!telemetryResult(reply, 1025, false));
    CHECK(deserializeJson(reply, "{broken"));
    std::string json;
    serializeJson(fixtures, json);
    std::puts(json.c_str());
    std::fprintf(stderr, "PASS: %u protocol assertions.\n", checks);
}
