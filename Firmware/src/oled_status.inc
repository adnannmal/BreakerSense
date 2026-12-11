// One task owns the I2C peripheral and all displays. Never accesses GPIO25,
// UART/PZEM, NVS, or controller state. Independent pin pairs avoid address clashes.
#if BREAKER_ENABLE_OLED
constexpr uint8_t OLED_SDA[] = {21, 18, 32};
constexpr uint8_t OLED_SCL[] = {22, 19, 33};
static_assert(POWER_SENSE_GPIO != 21 && POWER_SENSE_GPIO != 22 &&
              POWER_SENSE_GPIO != 18 && POWER_SENSE_GPIO != 19 &&
              POWER_SENSE_GPIO != 32 && POWER_SENSE_GPIO != 33,
              "Power sense conflicts with OLED pins; disable OLED or move sense input");
QueueHandle_t oledQueue = nullptr;
uint32_t oledPublishedAt = 0;
bool oledPublished = false;
void releaseOledBus(TwoWire &bus, unsigned i) {
    bus.end();
    // Explicitly disable the old pin outputs: deleting the I2C driver alone
    // need not disconnect every GPIO matrix route on this ESP32 core.
    pinMode(OLED_SDA[i], INPUT);
    pinMode(OLED_SCL[i], INPUT);
}

void oledWorker(void *) {
    TwoWire bus(0);
    Adafruit_SSD1306 screen0(128, 64, &bus, -1, 100000, 100000);
    Adafruit_SSD1306 screen1(128, 64, &bus, -1, 100000, 100000);
    Adafruit_SSD1306 screen2(128, 64, &bus, -1, 100000, 100000);
    Adafruit_SSD1306 *screens[] = {&screen0, &screen1, &screen2};
    bool initialized[3] = {}, reported[3] = {};
    uint8_t addresses[3] = {};
    oled_pages::Status snapshot;
    bool haveSnapshot = false;
    for (;;) {
        oled_pages::Status incoming;
        if (xQueueReceive(oledQueue, &incoming, pdMS_TO_TICKS(1000)) == pdTRUE) {
            snapshot = incoming;
            haveSnapshot = true;
        }
        if (!haveSnapshot) continue;
        for (unsigned i = 0; i < 3; ++i) {
            // Release both pins before attaching the same controller to the next
            // isolated pair. No other task/library may use hardware I2C port 0.
            if (!bus.begin(OLED_SDA[i], OLED_SCL[i], 100000)) continue;
            bus.setTimeOut(10);
            uint8_t address = 0;
            for (uint8_t candidate : {uint8_t(0x3c), uint8_t(0x3d)}) {
                bus.beginTransmission(candidate);
                if (bus.endTransmission() == 0) { address = candidate; break; }
            }
            if (!address) {
                if (!reported[i] || initialized[i])
                    Serial.printf("[OLED] %u absent; SDA=%u SCL=%u (optional)\n", i + 1, OLED_SDA[i], OLED_SCL[i]);
                initialized[i] = false;
                reported[i] = true;
                releaseOledBus(bus, i);
                continue;
            }
            if (address != addresses[i]) initialized[i] = false;
            if (!initialized[i]) {
                // false,false: no reset pin, and the bus is already configured.
                initialized[i] = screens[i]->begin(SSD1306_SWITCHCAPVCC, address, false, false);
                addresses[i] = address;
                if (initialized[i]) {
                    screens[i]->setTextSize(1);
                    screens[i]->setTextColor(SSD1306_WHITE);
                    screens[i]->setTextWrap(false);
                    screens[i]->ssd1306_command(SSD1306_SETCONTRAST);
                    screens[i]->ssd1306_command(snapshot.compact ? 0xAF:0x40);
                    Serial.printf("[OLED] %u ready at 0x%02x; SDA=%u SCL=%u\n", i + 1, address, OLED_SDA[i], OLED_SCL[i]);
                }
            }
            if (initialized[i]) {
                screens[i]->clearDisplay();
                if(snapshot.compact){
                    const auto page=oled_pages::compact(i,snapshot,millis());
                    for(unsigned row=0;row<4;++row){
                        screens[i]->setTextSize(page.size[row]);screens[i]->setCursor(0,page.y[row]);screens[i]->print(page.text[row]);
                    }
                }else{
                    const auto page=oled_pages::render(i,snapshot,millis());screens[i]->setTextSize(1);
                    for (unsigned row = 0; row < 8; ++row) {
                        screens[i]->setCursor(0, row * 8);screens[i]->print(page.lines[row]);
                    }
                }
                screens[i]->display();
            }
            releaseOledBus(bus, i);
            vTaskDelay(1);
        }
    }
}
void startOled() {
    oledQueue = xQueueCreate(1, sizeof(oled_pages::Status));
    if (oledQueue && xTaskCreatePinnedToCore(oledWorker, "oled", 4096, nullptr,
            tskIDLE_PRIORITY, nullptr, 1) == pdPASS) return;
    if (oledQueue) { vQueueDelete(oledQueue); oledQueue = nullptr; }
    Serial.println("[OLED] Unavailable; controller continues without displays.");
}
void publishOled() {
    if (!oledQueue || (oledPublished && !reliability::elapsed(millis(), oledPublishedAt, 1000))) return;
    oledPublishedAt = millis(); oledPublished = true;
    oled_pages::Status s;
#if BREAKER_REMOTE_CONTROL
    s.compact=true;
    for(unsigned i=0;i<2;++i)memcpy(s.names[i],remoteStore.channel(i+1).name,sizeof(s.names[i]));
#endif
    s.at = oledPublishedAt; s.reading = lastReading;
    s.sensorAt = controller.sensorAt; s.meter = sampled && controller.meterOk;
#if BREAKER_ENABLE_SECOND_PZEM
    s.dualMeters = true;
    s.secondReading = secondMeter.reading;
    s.secondSensorAt = secondMeter.at;
    s.secondMeter = secondMeter.fresh(millis());
    s.secondOn = digitalRead(23) == HIGH;
#endif
    s.on = controller.on; s.enabled = ENABLE_OUTPUT_ON;
    s.latched = controller.latched; s.fault = controller.fault;
    s.storage = controller.storageOk; s.wifi = controller.wifi; s.clock = controller.clock;
    s.telemetrySeen = controller.telemetrySeen; s.pollSeen = controller.pollSeen;
    s.telemetryAt = controller.telemetryAt; s.pollAt = controller.pollAt;
    s.telemetry = acceptedTelemetry; s.polls = acceptedPolls; s.errors = apiErrors;
#if defined(BREAKER_DUAL_OUTPUT_DEMO) && BREAKER_DUAL_OUTPUT_DEMO
    s.batteryReported=true;s.battery=batteryMonitor.reading();
    s.demoMode=true;s.demoArmed=demo.armed;
    const uint32_t demoAge=uint32_t(millis()-demo.armedAt);
    s.demoRemainingSeconds=demo.armed && demoAge<dual_demo::LEASE_MS ? (dual_demo::LEASE_MS-demoAge)/1000:0;
#if BREAKER_FAULT_REPORTING
    s.faultReporting=true;s.secondLatched=controller2.latched;s.secondFault=controller2.fault;
    s.eventsPending=faultStore.pending();s.eventBlocked=faultStore.blocked();s.faultStoreOk=faultStore.ready;
#if BREAKER_LOCAL_PROTECTION
    s.protectionMode=true;s.limitsReady[0]=localProtection[0].settings().valid();s.limitsReady[1]=localProtection[1].settings().valid();
#endif
#endif
#endif
    xQueueOverwrite(oledQueue, &s);
}
#else
void startOled() {}
void publishOled() {}
#endif
