#if defined(BREAKER_DUAL_OUTPUT_DEMO) && BREAKER_DUAL_OUTPUT_DEMO
#include "dual_demo_controller.inc"
#else
// BreakerSense V1: control-task-owned hardware, asynchronous HTTPS worker.
#include <Arduino.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <ArduinoJson.h>
#include <PZEM004Tv30.h>
#include <Preferences.h>
#include <freertos/FreeRTOS.h>
#include <freertos/queue.h>
#include <freertos/task.h>
#include <esp_task_wdt.h>
#include <time.h>
#include <cstring>
#include "reliability.h"
#include "device_protocol.h"
#include "meter_sampling.h"
#include "secrets.h"
#include "railway_cert.h"
#ifndef BREAKER_ENABLE_OLED
#define BREAKER_ENABLE_OLED 1
#endif
#if BREAKER_ENABLE_OLED
#include <Wire.h>
#include <Adafruit_SSD1306.h>
#include "oled_pages.h"
#endif
#ifdef BREAKER_LOCAL_BENCH
#define main runReliabilityTests
#include "../test/reliability_test.cpp"
#undef main
#endif

#ifndef POWERBOOST_INPUT_SENSE_GPIO
#define POWERBOOST_INPUT_SENSE_GPIO -1
#endif
#ifndef POWERBOOST_INPUT_PRESENT_LEVEL
#define POWERBOOST_INPUT_PRESENT_LEVEL HIGH
#endif
#ifndef BREAKER_ENABLE_OUTPUT_ON
#define BREAKER_ENABLE_OUTPUT_ON 0
#endif

namespace {
constexpr uint8_t MOSFET_PIN = 25, CHANNEL_INDEX = 1;
constexpr uint8_t PZEM_RX_PIN = 16, PZEM_TX_PIN = 17;
#if BREAKER_ENABLE_SECOND_PZEM
constexpr char FIRMWARE_VERSION[] = "pzem-v1-reliable-5-two-pzem";
#elif BREAKER_REPORT_PARKED_CHANNEL2
constexpr char FIRMWARE_VERSION[] = "pzem-v1-reliable-4-park2";
#else
constexpr char FIRMWARE_VERSION[] = "pzem-v1-reliable-4";
#endif
constexpr bool ENABLE_OUTPUT_ON = BREAKER_ENABLE_OUTPUT_ON == 1;
const char *BACKEND_URL = "https://breaker-backend-production-bb10.up.railway.app";
static_assert(BREAKER_ENABLE_OUTPUT_ON == 0 || BREAKER_ENABLE_OUTPUT_ON == 1, "Output enable must be 0 or 1");
PZEM004Tv30 pzem(Serial2, PZEM_RX_PIN, PZEM_TX_PIN);
#if BREAKER_ENABLE_SECOND_PZEM
static_assert(BREAKER_ENABLE_OUTPUT_ON == 0, "Two-meter profile keeps both outputs OFF");
constexpr uint8_t PZEM2_RX_PIN = 26, PZEM2_TX_PIN = 27;
PZEM004Tv30 pzem2(Serial1, PZEM2_RX_PIN, PZEM2_TX_PIN);
meter_sampling::Sample secondMeter;
#endif
Preferences preferences;
class Hardware : public reliability::Hardware {
public:
    bool ready = false;
    bool save(const reliability::Journal &j) override {
        if (!ready || preferences.putBytes("journal", &j, sizeof(j)) != sizeof(j)) return false;
        reliability::Journal verify{};
        return preferences.getBytes("journal", &verify, sizeof(verify)) == sizeof(verify) &&
               memcmp(&j, &verify, sizeof(j)) == 0;
    }
    bool output(bool on) override {
        digitalWrite(MOSFET_PIN, on ? HIGH : LOW);
        return digitalRead(MOSFET_PIN) == (on ? HIGH : LOW);
    }
} hardware;
reliability::Controller controller(hardware, ENABLE_OUTPUT_ON);
bool &outputCommandedOn = controller.on;
using MeterReading = reliability::Reading;
MeterReading lastReading{};
uint32_t lastSample = 0, lastWifiRetry = 0, lastSampleStarted = 0;
uint32_t readingEpoch = 0;
bool sampled = false;
bool watchdogReady = false;
constexpr int POWER_SENSE_GPIO = POWERBOOST_INPUT_SENSE_GPIO;
constexpr int POWER_PRESENT_LEVEL = POWERBOOST_INPUT_PRESENT_LEVEL;
constexpr uint32_t POWER_DEBOUNCE_MS = 250;
static_assert(POWER_PRESENT_LEVEL == LOW || POWER_PRESENT_LEVEL == HIGH, "Invalid sense polarity");
static_assert(POWER_SENSE_GPIO == -1 ||
    (GPIO_IS_VALID_GPIO(POWER_SENSE_GPIO) && POWER_SENSE_GPIO != MOSFET_PIN &&
     POWER_SENSE_GPIO != PZEM_RX_PIN && POWER_SENSE_GPIO != PZEM_TX_PIN &&
     POWER_SENSE_GPIO != 1 && POWER_SENSE_GPIO != 3 &&
     (POWER_SENSE_GPIO < 6 || POWER_SENSE_GPIO > 11)), "Choose an unused power-sense GPIO");
#if BREAKER_ENABLE_SECOND_PZEM
static_assert(POWER_SENSE_GPIO != PZEM2_RX_PIN && POWER_SENSE_GPIO != PZEM2_TX_PIN &&
              POWER_SENSE_GPIO != 23, "Power sense conflicts with second channel");
#endif
int powerSenseSample = -1, stablePowerSense = -1;
uint32_t powerSenseChangedAt = 0;
const char *reportedOutputState() { return controller.on ? "ON" : "OFF"; }
#include "network_control.inc"
#include "oled_status.inc"

void maintainWiFi() {
#ifdef BREAKER_LOCAL_BENCH
    return;
#endif
    if (WiFi.status() == WL_CONNECTED || !reliability::elapsed(millis(), lastWifiRetry, 10000)) return;
    lastWifiRetry = millis();
    WiFi.reconnect();
    Serial.println("[WiFi] Reconnect requested.");
}
bool readPZEM(MeterReading &r) {
    return meter_sampling::read(pzem, r);
}
void printReading(const MeterReading &r) {
    Serial.printf("[PZEM] V=%.2f A=%.4f W=%.2f kWh=%.4f Hz=%.2f PF=%.3f GPIO=%s physical=UNKNOWN\n",
        r.voltage, r.current, r.power, r.energy, r.frequency, r.powerFactor, reportedOutputState());
}

#if BREAKER_ENABLE_SECOND_PZEM
void printSecondReading() {
    if (!secondMeter.fresh(millis())) {
        Serial.println("[PZEM2] Invalid or stale reading; status-only heartbeat.");
        return;
    }
    const auto &r = secondMeter.reading;
    Serial.printf("[PZEM2] V=%.2f A=%.4f W=%.2f kWh=%.4f Hz=%.2f PF=%.3f GPIO=%s physical=UNKNOWN\n",
        r.voltage, r.current, r.power, r.energy, r.frequency, r.powerFactor,
        digitalRead(23) == LOW ? "OFF" : "ON");
}
#endif
const char *powerSource() {
    if (stablePowerSense < 0) return "UNKNOWN";
    return stablePowerSense == POWER_PRESENT_LEVEL ? "EXTERNAL" : "BATTERY";
}

void monitorPowerSource() {
    if (POWER_SENSE_GPIO < 0) return;

    const int sample = digitalRead(POWER_SENSE_GPIO);
    const unsigned long now = millis();
    if (sample != powerSenseSample) {
        powerSenseSample = sample;
        powerSenseChangedAt = now;
    } else if (sample != stablePowerSense && now - powerSenseChangedAt >= POWER_DEBOUNCE_MS) {
        stablePowerSense = sample;
        Serial.printf("[POWER] PowerBoost source: %s\n", powerSource());
    }
}



void refreshHealth() {
    controller.wifi = WiFi.status() == WL_CONNECTED;
    controller.clock = time(nullptr) >= 1700000000;
    const bool wasOn = controller.on;
    controller.enforce(millis());
    if (wasOn && !controller.on)
        Serial.printf("[FAULT] OFF commanded: %s; local RESET required.\n", reliability::reasonText(controller.fault));
}
void publishSnapshot() {
    if (!networkStarted) return;
    Snapshot sample{};
    sample.sequence = controller.sequence();
    if (!sample.sequence) return;
    sample.sampledAt = controller.sensorAt;
    sample.epoch = readingEpoch;
    sample.valid = controller.meterOk && !reliability::elapsed(millis(), controller.sensorAt, reliability::SENSOR_STALE_MS);
    sample.outputOn = controller.on;
    sample.reading = lastReading;
#if BREAKER_REPORT_PARKED_CHANNEL2
    sample.parkedSecondLow = digitalRead(23) == LOW;
#if BREAKER_ENABLE_SECOND_PZEM
    sample.secondReading = secondMeter.reading;
    sample.secondValid = secondMeter.fresh(millis());
    sample.secondSampledAt = secondMeter.at;
#endif
#endif
    if (uxQueueMessagesWaiting(sampleQueue)) ++overwritten;
    xQueueOverwrite(sampleQueue, &sample);
}
void sampleMeter() {
    const uint32_t started = millis();
    const uint32_t interval = sampled ? started - lastSampleStarted : 0;
    lastSampleStarted = started;
    controller.meterOk = readPZEM(lastReading);
    controller.sensorAt = millis();
#if BREAKER_ENABLE_SECOND_PZEM
    MeterReading candidate;
    const bool secondOk = meter_sampling::read(pzem2, candidate);
    secondMeter.update(candidate, secondOk, millis());
#endif
    // Both readings share a cycle timestamp; UART ownership remains sequential.
    readingEpoch = static_cast<uint32_t>(time(nullptr));
    sampled = true;
    refreshHealth();
    if (controller.meterOk) printReading(lastReading);
    else Serial.println("[PZEM] Invalid reading; status-only heartbeat.");
#if BREAKER_ENABLE_SECOND_PZEM
    printSecondReading();
#endif
    publishSnapshot();
    ++samples;
    Serial.printf("[TIMING] sample_interval=%lu ms PZEM=%lu ms samples=%lu overwritten=%lu\n",
        static_cast<unsigned long>(interval), static_cast<unsigned long>(millis() - started),
        static_cast<unsigned long>(samples), static_cast<unsigned long>(overwritten));
}
void handleNetworkEvents() {
    NetEvent event{};
    while (xQueueReceive(eventQueue, &event, 0) == pdTRUE) {
        if (event.kind == EventKind::Telemetry) {
            controller.telemetrySeen = true; controller.telemetryAt = event.at;
            ++acceptedTelemetry;
            lastAcceptedSequence = event.sequence;
        } else if (event.kind == EventKind::Poll) {
            controller.pollSeen = true; controller.pollAt = event.at;
            ++acceptedPolls;
        } else if (event.kind == EventKind::Failure) {
            ++apiErrors;
            controller.stop(reliability::Reason::Server);
        } else if (event.kind == EventKind::AckDone) {
            const int i = controller.find(event.text);
            controller.acknowledged(event.text);
            if (i >= 0) ackDispatched[i] = false;
        }
    }
}
void handleRemoteCommands() {
    reliability::Command cmd{};
    // One per iteration keeps the serial OFF path and fault monitor responsive.
    if (xQueueReceive(commandQueue, &cmd, 0) == pdTRUE) {
        refreshHealth();
        const bool before = controller.on;
        const auto ack = controller.execute(cmd, millis(), static_cast<uint32_t>(time(nullptr)));
        Serial.printf("[COMMAND] %s %s: %s GPIO=%s physical=UNKNOWN\n", cmd.id, cmd.action,
            reliability::resultText(ack.result), reportedOutputState());
        if (before != controller.on) publishSnapshot();
        // Durable entries are dispatched below; exceptional rejections are best effort.
        if (controller.find(cmd.id) < 0 && xQueueSend(ackQueue, &ack, 0) != pdTRUE)
            Serial.println("[COMMAND] Ack queue full; server may redeliver rejected command.");
    }
    for (unsigned i = 0; i < reliability::HISTORY_SIZE; ++i) {
        const auto &ack = controller.journal.history[i];
        if (ack.id[0] && ack.pending && !ackDispatched[i] && xQueueSend(ackQueue, &ack, 0) == pdTRUE)
            ackDispatched[i] = true;
    }
}
void processSerial(char *line) {
    while (*line == ' ' || *line == '\t') ++line;
    size_t length = strlen(line);
    while (length && (line[length - 1] == ' ' || line[length - 1] == '\t')) line[--length] = 0;
    for (char *p = line; *p; ++p) if (*p >= 'a' && *p <= 'z') *p -= 'a' - 'A';
    if (strcmp(line, "OFF") == 0) { controller.stop(); publishSnapshot(); }
    else if (strcmp(line, "ON") == 0) {
        refreshHealth();
        const auto reason = controller.turnOn(millis());
        Serial.printf("[OUTPUT] ON: %s; physical=UNKNOWN\n", reliability::reasonText(reason));
        publishSnapshot();
    } else if (strcmp(line, "RESET") == 0) {
        refreshHealth();
        Serial.println(controller.reset(millis()) ? "[FAULT] Cleared; output remains OFF." : "[FAULT] Cannot clear: health checks not ready.");
    } else if (strcmp(line, "READ") == 0) {
        // Show the scheduled reading; do not perturb sampling with extra UART transactions.
        if (controller.meterOk) printReading(lastReading);
        else Serial.println("[PZEM] No valid reading.");
#if BREAKER_ENABLE_SECOND_PZEM
        printSecondReading();
#endif
    } else if (strcmp(line, "STATUS") == 0 || strcmp(line, "TIMING") == 0) {
        Serial.printf("[STATUS] GPIO=%s physical=UNKNOWN sensor=%s power=%s fault=%s latched=%d heap=%u samples=%lu overwritten=%lu\n",
            reportedOutputState(), controller.meterOk ? "OK" : "ERROR", powerSource(),
            reliability::reasonText(controller.fault), controller.latched, ESP.getFreeHeap(),
            static_cast<unsigned long>(samples), static_cast<unsigned long>(overwritten));
        Serial.printf("[API STATUS] telemetry_ok=%lu poll_ok=%lu errors=%lu last_seq=%llu\n",
            static_cast<unsigned long>(acceptedTelemetry), static_cast<unsigned long>(acceptedPolls),
            static_cast<unsigned long>(apiErrors), static_cast<unsigned long long>(lastAcceptedSequence));
#if BREAKER_REPORT_PARKED_CHANNEL2
#if BREAKER_ENABLE_SECOND_PZEM
        Serial.printf("[METER2 STATUS] GPIO23=%s ON_enabled=0 sensor=%s RX=26 TX=27 physical=UNKNOWN\n",
            digitalRead(23) == LOW ? "LOW" : "UNEXPECTED_HIGH", secondMeter.fresh(millis()) ? "OK" : "ERROR");
#else
        Serial.printf("[PARKED2] GPIO23=%s ON_enabled=0 sensor=NOT_CONFIGURED physical=UNKNOWN\n",
            digitalRead(23) == LOW ? "LOW" : "UNEXPECTED_HIGH");
#endif
#endif
    } else if (*line) Serial.println("Commands: ON, OFF, READ, STATUS, TIMING, RESET");
}
void handleSerialCommands() {
    static char line[32]; static size_t used = 0; static bool overflow = false;
    for (unsigned n = 0; n < 32 && Serial.available(); ++n) {
        const char c = static_cast<char>(Serial.read());
        if (c == '\r' || c == '\n') {
            if (!overflow) { line[used] = 0; processSerial(line); }
            else Serial.println("[SERIAL] Command too long; discarded.");
            used = 0; overflow = false;
        } else if (used < sizeof(line) - 1) line[used++] = c;
        else overflow = true;
    }
}
} // namespace

void setup() {
#if BREAKER_REPORT_PARKED_CHANNEL2
    digitalWrite(23, LOW);
    pinMode(23, OUTPUT);
    digitalWrite(23, LOW);
#endif
    digitalWrite(MOSFET_PIN, LOW);
    pinMode(MOSFET_PIN, OUTPUT);
    digitalWrite(MOSFET_PIN, LOW);
    Serial.begin(9600);
    hardware.ready = preferences.begin("breakersense", false);
    reliability::Journal loaded{};
    bool valid = hardware.ready;
    if (hardware.ready && preferences.isKey("journal")) {
        valid = preferences.getBytesLength("journal") == sizeof(loaded) &&
                preferences.getBytes("journal", &loaded, sizeof(loaded)) == sizeof(loaded);
    } else loaded.checksum = reliability::checksum(loaded);
    controller.begin(loaded, valid);
#ifdef BREAKER_LOCAL_BENCH
    Serial.println("[BENCH] Local tests only; Wi-Fi disabled; GPIO ON disabled.");
    runReliabilityTests();
    Serial.println("[BENCH] Controller self-tests completed.");
#endif
    watchdogReady = esp_task_wdt_init(5, true) == ESP_OK && esp_task_wdt_add(nullptr) == ESP_OK;
    if (!watchdogReady) {
        controller.stop(); controller.latched = true;
        Serial.println("[FAULT] Control watchdog unavailable; output stays OFF.");
    }
    if (POWER_SENSE_GPIO >= 0) { pinMode(POWER_SENSE_GPIO, INPUT); monitorPowerSource(); }
    sampleQueue = xQueueCreate(1, sizeof(Snapshot));
    commandQueue = xQueueCreate(8, sizeof(reliability::Command));
    ackQueue = xQueueCreate(8, sizeof(reliability::Ack));
    eventQueue = xQueueCreate(16, sizeof(NetEvent));
    if (sampleQueue && commandQueue && ackQueue && eventQueue)
        // TLS crypto can be CPU-bound. Idle priority lets IDLE0 run during those
        // operations while the control task stays at its normal priority on core 1.
        networkStarted = xTaskCreatePinnedToCore(networkWorker, "https", 12288, nullptr, tskIDLE_PRIORITY, nullptr, 0) == pdPASS;
    if (!networkStarted) { controller.stop(); controller.latched = true; Serial.println("[FAULT] Network worker allocation failed; output stays OFF."); }
    controller.runtimeReady = networkStarted && watchdogReady;
#ifndef BREAKER_LOCAL_BENCH
    WiFi.persistent(false);
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
    configTime(0, 0, "time.cloudflare.com", "pool.ntp.org", "time.google.com");
#endif
    Serial.printf("[SYSTEM] %s ON_enabled=%d storage=%s physical=UNKNOWN\n", FIRMWARE_VERSION,
                  ENABLE_OUTPUT_ON, controller.storageOk ? "OK" : "FAULT");
    Serial.println("Commands: ON, OFF, READ, STATUS, TIMING, RESET");
    startOled();
}
void loop() {
#if BREAKER_REPORT_PARKED_CHANNEL2
    digitalWrite(23, LOW); // Channel 2 remains OFF; this profile adds metering, not ON control.
#endif
    if (watchdogReady) esp_task_wdt_reset();
    const bool before = controller.on;
    refreshHealth();
    monitorPowerSource();
    handleSerialCommands();
    maintainWiFi();
    if (networkStarted) { handleNetworkEvents(); handleRemoteCommands(); }
    refreshHealth();
    if (before != controller.on) publishSnapshot();
    const uint32_t now = millis();
    if (!sampled || reliability::elapsed(now, lastSample, reliability::SAMPLE_MS)) {
        lastSample = now;
        sampleMeter();
    }
    publishOled();
    delay(2); // Yield to FreeRTOS; serial parsing never waits for a newline.
}

#endif // BREAKER_DUAL_OUTPUT_DEMO
