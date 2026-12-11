// Included by main.cpp; the network worker never owns GPIO, UART, or NVS.
using Snapshot = device_protocol::Snapshot;
#if BREAKER_FAULT_REPORTING
#include "fault_protocol.h"
QueueHandle_t faultSendQueue=nullptr;
#endif
#if BREAKER_REMOTE_CONTROL
#include "remote_protocol.h"
QueueHandle_t remoteUpdateQueue=nullptr,configSendQueue=nullptr;
#endif
enum class EventKind : uint8_t { Telemetry, Poll, AckDone, Failure, FaultDone, FaultRejected, ConfigDone, ConfigRejected };
struct NetEvent {
    EventKind kind;
    uint32_t at;
    uint64_t sequence;
    char text[65];
};
QueueHandle_t sampleQueue, commandQueue, ackQueue, eventQueue;
#if defined(BREAKER_DUAL_OUTPUT_DEMO) && BREAKER_DUAL_OUTPUT_DEMO
bool ackDispatched[2][reliability::HISTORY_SIZE] = {};
#else
bool ackDispatched[reliability::HISTORY_SIZE] = {};
#endif
bool networkStarted = false;
uint32_t samples = 0, overwritten = 0;
uint32_t acceptedTelemetry = 0, acceptedPolls = 0, apiErrors = 0;
uint64_t lastAcceptedSequence = 0;
constexpr uint32_t POLL_INTERVAL_MS = 3000;
constexpr uint32_t RETRY_MAX_MS = 30000;
constexpr size_t MAX_RESPONSE_BYTES = 8192;

void netEvent(EventKind kind, const char *text = "", uint64_t sequence = 0) {
    NetEvent event{};
    event.kind = kind; event.at = millis();
    event.sequence = sequence;
    strlcpy(event.text, text, sizeof(event.text));
    // Backpressure can block only the worker, never the control loop.
    while (xQueueSend(eventQueue, &event, pdMS_TO_TICKS(100)) != pdTRUE) vTaskDelay(1);
}
class LimitedResponse : public Stream {
public:
    String text;
    bool overflow = false;
    size_t write(uint8_t c) override { return write(&c, 1); }
    size_t write(const uint8_t *data, size_t length) override {
        if (length > MAX_RESPONSE_BYTES - text.length()) { overflow = true; return 0; }
        return text.concat(reinterpret_cast<const char *>(data), length) ? length : 0;
    }
    int available() override { return 0; }
    int read() override { return -1; }
    int peek() override { return -1; }
    void flush() override {}
};
int postToBackend(const String &path, JsonDocument &body, String &response) {
    response = "";
#ifdef BREAKER_LOCAL_BENCH
    // Exercise the actual payload/parser/queue code with a deliberately slow local stub.
    // No socket is created, and no credentials are transmitted.
    vTaskDelay(pdMS_TO_TICKS(4000));
    JsonDocument reply;
    reply["controller_id"] = DEVICE_ID;
    if (path == "/commands/poll") reply["commands"].to<JsonArray>();
    else if (path == "/telemetry") {
        reply["sequence"] = body["sequence"].as<uint64_t>();
        reply["duplicate"] = false;
        JsonObject channel = reply["channels"].to<JsonArray>().add<JsonObject>();
        channel["channel_index"] = CHANNEL_INDEX;
        channel["result"] = body["channels"][0]["sensor_ok"] == true ? "STORED" : "STATUS_ONLY";
        channel["breaker_name"] = "Local Bench";
        const bool valid = body["channels"][0]["sensor_ok"] == true;
        const unsigned expected = valid ? 10 : 3;
        Serial.printf("[BENCH] Telemetry seq=%llu sensor_ok=%d fields=%u expected=%u physical=UNKNOWN\n",
            body["sequence"].as<uint64_t>(), valid, static_cast<unsigned>(body["channels"][0].size()), expected);
    }
    serializeJson(reply, response);
    Serial.printf("[TIMING] Local stub %s=4000 ms HTTP=200 (no network)\n", path.c_str());
    return 200;
#else
    if (WiFi.status() != WL_CONNECTED || time(nullptr) < 1700000000) return -1;
    body["controller_id"] = DEVICE_ID;
    String payload;
    serializeJson(body, payload);
    // Worker-owned persistent connection avoids a TLS handshake for every endpoint.
    static WiFiClientSecure client;
    static HTTPClient http;
#if BREAKER_REMOTE_LOCAL
    client.setCACert(LOCAL_ROOT_CA);
#else
    client.setCACert(RAILWAY_ROOT_CA);
#endif
    // Certificate/crypto work can exceed four seconds on this ESP32. The control
    // task independently expires its backend lease while this worker is busy.
    client.setHandshakeTimeout(15); // seconds, distinct from the HTTP socket timeout
    const uint32_t started = millis();
    if (!http.begin(client, String(BACKEND_URL) + "/api/device/v1" + path)) return -1;
    http.setConnectTimeout(3500);
    http.setTimeout(3500);
    http.setReuse(true);
    http.addHeader("Content-Type", "application/json");
    http.addHeader("X-API-Key", DEVICE_API_KEY);
    int code = http.POST(payload);
    if (code > 0) {
        LimitedResponse sink;
        if (http.getSize() > static_cast<int>(MAX_RESPONSE_BYTES) ||
            http.writeToStream(&sink) < 0 || sink.overflow) code = -2;
        else response = sink.text;
    }
    if (code < 0) client.stop();
    http.end();
    Serial.printf("[TIMING] HTTPS %s=%lu ms HTTP=%d heap=%u\n", path.c_str(),
                  static_cast<unsigned long>(millis() - started), code, ESP.getFreeHeap());
    return code;
#endif
}
bool validEnvelope(JsonDocument &doc, const String &reply) {
    return !deserializeJson(doc, reply, DeserializationOption::NestingLimit(8)) &&
           device_protocol::envelope(doc, DEVICE_ID);
}
bool sendTelemetry(const Snapshot &s) {
    JsonDocument body;
    device_protocol::telemetry(body, s, FIRMWARE_VERSION, millis());
    String reply;
    const int code = postToBackend("/telemetry", body, reply);
    JsonDocument doc;
    if (code != 200 || !validEnvelope(doc, reply)) {
        Serial.printf("[API] Telemetry rejected or invalid: HTTP %d\n", code);
        netEvent(EventKind::Failure); return false;
    }
    const char *result = device_protocol::telemetryResult(doc, s.sequence, s.valid);
    if (!result) {
        Serial.println("[API] Telemetry rejected or invalid: response does not confirm this sample.");
        netEvent(EventKind::Failure); return false;
    }
#if BREAKER_REPORT_PARKED_CHANNEL2
#if BREAKER_ENABLE_SECOND_PZEM
    const char *second = device_protocol::telemetryResult(doc, s.sequence, s.secondValid, 2);
#else
    const char *second = device_protocol::telemetryResult(doc, s.sequence, false, 2);
#endif
    if (!second) {
        Serial.println("[API] Channel 2 not confirmed by server.");
        netEvent(EventKind::Failure); return false;
    }
#if BREAKER_ENABLE_SECOND_PZEM
    Serial.printf("[API2] Channel 2 %s; GPIO=%s sensor=%s sample_age=%lu ms\n", second,
        s.parkedSecondLow ? "OFF" : "ON", s.secondValid ? "OK" : "ERROR",
        static_cast<unsigned long>(millis() - s.secondSampledAt));
#else
    Serial.printf("[API2] Parked channel 2 %s; GPIO=%s sensor=NOT_CONFIGURED\n", second,
        s.parkedSecondLow ? "OFF" : "ON");
#endif
#endif
    netEvent(EventKind::Telemetry, result, s.sequence);
#if BREAKER_REMOTE_CONTROL
    for(JsonObjectConst ch:doc["channels"].as<JsonArrayConst>()){
        const unsigned number=ch["channel_index"] | 0;
        const char *name=ch["breaker_name"] | "";
        if(number<1||number>2||!*name)continue;
        remote_protocol::Update update;update.channel=number;
        remote_control::name(update.name,sizeof(update.name),name);
        xQueueSend(remoteUpdateQueue,&update,0);
    }
#endif
    Serial.printf("[API] V1 telemetry %s seq=%llu sensor=%s sample_age=%lu ms\n", result,
        static_cast<unsigned long long>(s.sequence), s.valid ? "OK" : "ERROR",
        static_cast<unsigned long>(millis() - s.sampledAt));
    if (doc["warnings"].size()) Serial.println("[API] Server reported telemetry warnings; check clock.");
    return true;
}
bool pollCommands() {
    JsonDocument body; String reply;
#if BREAKER_REMOTE_CONTROL
    body["control_boot_id"]=controlBoot;
#endif
    const int code = postToBackend("/commands/poll", body, reply);
    JsonDocument doc;
    if (code != 200 || !validEnvelope(doc, reply) || !doc["commands"].is<JsonArray>() ||
        doc["commands"].size() > 8) { netEvent(EventKind::Failure); return false; }
    netEvent(EventKind::Poll);
#if BREAKER_REMOTE_CONTROL
    for(JsonObjectConst item:doc["protection_configs"].as<JsonArrayConst>()){
        remote_protocol::Update update;
        if(remote_protocol::decode(item,update))xQueueSend(remoteUpdateQueue,&update,0);
        else Serial.println("[CONFIG] Invalid protection update refused.");
    }
#endif
    for (JsonObjectConst item : doc["commands"].as<JsonArrayConst>()) {
        const char *id = item["command_id"] | "";
        const char *expiry = item["expires_at"] | "";
        const char *action = item["action"] | "";
        if (!reliability::uuid(id) || strlen(expiry) != 24 || strlen(action) > 8 ||
            !item["channel_index"].is<int>()) { Serial.println("[COMMAND] Invalid command envelope."); continue; }
        reliability::Command command{};
        strlcpy(command.id, id, sizeof(command.id));
        // Canonicalize UUIDs so case cannot bypass duplicate detection.
        for (char &c : command.id) if (c >= 'A' && c <= 'F') c += 'a' - 'A';
        strlcpy(command.expires, expiry, sizeof(command.expires));
        strlcpy(command.action, action, sizeof(command.action));
        command.channel = item["channel_index"].as<int>();
#if BREAKER_REMOTE_CONTROL
        const char *boot=item["control_boot_id"] | "";
        const char *fault=item["expected_fault_event_id"] | "";
        if(strlen(boot)>=sizeof(command.expectedBoot)||strlen(fault)>=sizeof(command.expectedFault))continue;
        strlcpy(command.expectedBoot,boot,sizeof(command.expectedBoot));
        strlcpy(command.expectedFault,fault,sizeof(command.expectedFault));
        if(item["protection_config_version"].is<uint32_t>())command.expectedVersion=item["protection_config_version"].as<uint32_t>();
#endif
        if (xQueueSend(commandQueue, &command, 0) != pdTRUE)
            Serial.println("[COMMAND] Queue full; command left for server redelivery.");
    }
    return true;
}
// Transient failures retry the same immutable acknowledgment, never the output action.
bool sendAck(const reliability::Ack &ack) {
    JsonDocument body; String reply;
    device_protocol::acknowledgment(body, ack);
    const int code = postToBackend(String("/commands/") + ack.id + "/ack", body, reply);
    if (code == 200) {
        JsonDocument doc;
        if (!deserializeJson(doc, reply) && strcmp(doc["command_id"] | "", ack.id) == 0 &&
            strcmp(doc["status"] | "", reliability::resultText(ack.result)) == 0) return true;
        netEvent(EventKind::Failure); return false;
    }
    // These cannot be repaired by replaying an actuation or retrying forever.
    if (code == 400 || code == 404 || code == 409) {
        Serial.printf("[COMMAND] Ack terminal HTTP %d for %s\n", code, ack.id);
        return true;
    }
    netEvent(EventKind::Failure); return false;
}
#if BREAKER_FAULT_REPORTING
fault_protocol::Receipt sendFault(const fault_journal::Event &event) {
    JsonDocument body,replyDoc;String reply;
    fault_protocol::event(body,event);
    const int code=postToBackend("/events",body,reply);
    if(code==400 || code==409)return fault_protocol::Receipt::Rejected;
    // Only a valid per-event durable receipt removes history. HTTP 200 alone
    // does not acknowledge anything; invalid/conflicting events are retained.
    if(code!=200 || deserializeJson(replyDoc,reply))return fault_protocol::Receipt::Retry;
    return fault_protocol::receipt(replyDoc,DEVICE_ID,event.id);
}
#endif
#if BREAKER_REMOTE_CONTROL
fault_protocol::Receipt sendConfig(const remote_control::ConfigAck &event){
    JsonDocument body,doc;String reply;remote_protocol::event(body,event);
    const int code=postToBackend("/events",body,reply);
    if(code==400||code==409)return fault_protocol::Receipt::Rejected;
    if(code!=200||deserializeJson(doc,reply))return fault_protocol::Receipt::Retry;
    return fault_protocol::receipt(doc,DEVICE_ID,event.id);
}
#endif
void networkWorker(void *) {
#ifndef BREAKER_LOCAL_BENCH
    startWiFi();
#endif
    uint32_t lastPoll = 0, lastTry = 0, backoff = 0;
    bool pollDue = true, haveAck = false;
    reliability::Ack pendingAck{};
#if BREAKER_FAULT_REPORTING
    bool haveFault=false,faultTurn=true;
    uint32_t lastFaultTry=0,faultBackoff=0;
    fault_journal::Event pendingFault;
#endif
#if BREAKER_REMOTE_CONTROL
    bool haveConfig=false,configTurn=false;
    uint32_t configBackoff=0,lastConfigTry=0;
    remote_control::ConfigAck pendingConfig;
#endif
    for (;;) {
        // Wi-Fi driver calls stay on this worker, outside the control loop.
#ifndef BREAKER_LOCAL_BENCH
        maintainWiFi();
#endif
        const uint32_t now = millis();
        bool ready = WiFi.status() == WL_CONNECTED && time(nullptr) >= 1700000000;
#ifdef BREAKER_LOCAL_BENCH
        ready = true;
#endif
        if (!ready || (backoff && !reliability::elapsed(now, lastTry, backoff))) {
            vTaskDelay(pdMS_TO_TICKS(20)); continue;
        }
        bool attempted = false, ok = true;
        // Alternate telemetry and command polls; acknowledgments get first priority.
        if (!haveAck) haveAck = xQueueReceive(ackQueue, &pendingAck, 0) == pdTRUE;
        if (haveAck) {
            attempted = true; ok = sendAck(pendingAck);
            if (ok) { netEvent(EventKind::AckDone, pendingAck.id); haveAck = false; }
        } else if (pollDue && (lastPoll == 0 || reliability::elapsed(now, lastPoll, POLL_INTERVAL_MS))) {
            attempted = true; ok = pollCommands(); lastPoll = millis(); pollDue = false;
        }
#if BREAKER_FAULT_REPORTING
        else if(faultTurn && (!faultBackoff || reliability::elapsed(now,lastFaultTry,faultBackoff)) &&
            (haveFault || (faultSendQueue && xQueueReceive(faultSendQueue,&pendingFault,0)==pdTRUE))){
            haveFault=true;faultTurn=false;
            const auto result=sendFault(pendingFault);lastFaultTry=millis();
            if(result==fault_protocol::Receipt::Retry){
                faultBackoff=faultBackoff ? min(faultBackoff*2,RETRY_MAX_MS):1000;
                Serial.printf("[EVENT] Retry retained %s backoff_ms=%lu\n",pendingFault.id,static_cast<unsigned long>(faultBackoff));
            }else{
                netEvent(result==fault_protocol::Receipt::Confirmed ? EventKind::FaultDone:EventKind::FaultRejected,pendingFault.id);
                haveFault=false;faultBackoff=0;
            }
            // A fault retry has its own backoff; it cannot pause telemetry/polls.
            // Allow at most one event between telemetry attempts to prevent starvation.
        }
#endif
#if BREAKER_REMOTE_CONTROL
        else if(configTurn&&(!configBackoff||reliability::elapsed(now,lastConfigTry,configBackoff))&&
            (haveConfig||(configSendQueue&&xQueueReceive(configSendQueue,&pendingConfig,0)==pdTRUE))){
            haveConfig=true;configTurn=false;
            const auto result=sendConfig(pendingConfig);lastConfigTry=millis();
            if(result==fault_protocol::Receipt::Retry)configBackoff=configBackoff ? min(configBackoff*2,RETRY_MAX_MS):1000;
            else{
                netEvent(result==fault_protocol::Receipt::Confirmed ? EventKind::ConfigDone:EventKind::ConfigRejected,pendingConfig.id);
                haveConfig=false;configBackoff=0;
            }
        }
#endif
        else {
            Snapshot sample{};
            if (xQueueReceive(sampleQueue, &sample, 0) == pdTRUE) {
                if (!reliability::elapsed(now, sample.sampledAt, reliability::SENSOR_STALE_MS)) {
                    attempted = true; ok = sendTelemetry(sample);
#if BREAKER_FAULT_REPORTING
                    faultTurn=true;
#endif
#if BREAKER_REMOTE_CONTROL
                    configTurn=true;
#endif
                    // Failed samples are dropped. Never replay old output state as current.
                }
                pollDue = true;
            } else if (reliability::elapsed(now, lastPoll, POLL_INTERVAL_MS)) pollDue = true;
        }
        if (attempted) {
            lastTry = millis();
            backoff = ok ? 0 : backoff ? min(backoff * 2, RETRY_MAX_MS) : 1000;
        }
        vTaskDelay(pdMS_TO_TICKS(10));
    }
}
