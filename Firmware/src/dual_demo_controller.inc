// Optional supervised demo: separate controllers/journals, independent hardware cutoffs.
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
#include <driver/gpio.h>
#include <esp_timer.h>
#include <esp_task_wdt.h>
#include <time.h>
#include <cstring>
#include "dual_demo.h"
#include "demo_arm_button.h"
#include "device_protocol.h"
#include "meter_sampling.h"
#include "secrets.h"
#include "railway_cert.h"
#include <Wire.h>
#include <Adafruit_SSD1306.h>
#include "oled_pages.h"
#define BREAKER_ENABLE_OLED 1
static_assert(BREAKER_ENABLE_OUTPUT_ON==1 && BREAKER_ENABLE_SECOND_PZEM==1 && BREAKER_REPORT_PARKED_CHANNEL2==1,
              "Dual demo requires its explicitly selected build profile");
#ifdef BREAKER_LOCAL_BENCH
#error The network-stub profile must not enable dual output control.
#endif

namespace {
constexpr char FIRMWARE_VERSION[]="pzem-v1-dual-demo-7";
constexpr int DEMO_ARM_BUTTON_PIN=0;
demo_arm_button::Button demoArmButton;
constexpr bool ENABLE_OUTPUT_ON=true;
constexpr uint8_t CHANNEL_INDEX=1;
constexpr int POWER_SENSE_GPIO=-1;
const char *BACKEND_URL="https://breaker-backend-production-bb10.up.railway.app";
Preferences preferences;
bool storeReady=false,watchdogReady=false,sampled=false,physicalArmed=false;
class EspPort:public dual_demo::OutputPort {
    gpio_num_t pin;
    const char *key,*timerName;
    esp_timer_handle_t timer=nullptr;
    portMUX_TYPE mux=portMUX_INITIALIZER_UNLOCKED;
    bool timerOk=false;
public:
    EspPort(gpio_num_t gpio,const char *journalKey,const char *name):pin(gpio),key(journalKey),timerName(name){}
    bool begin(dual_demo::BoundedHardware &hardware) {
        const esp_timer_create_args_t args={[](void *arg){static_cast<dual_demo::BoundedHardware*>(arg)->cutoff();},
                                           &hardware,ESP_TIMER_TASK,timerName,false};
        timerOk=esp_timer_create(&args,&timer)==ESP_OK;return timerOk;
    }
    uint32_t now() const override{return millis();}
    void lock() override{portENTER_CRITICAL(&mux);}
    void unlock() override{portEXIT_CRITICAL(&mux);}
    void drive(bool on) override{gpio_set_level(pin,on ? 1:0);}
    bool high() const override{return gpio_get_level(pin)!=0;}
    bool timerReady() const override{return timerOk;}
    bool timerStart(uint32_t ms) override {
        const bool ok=timerOk && esp_timer_start_once(timer,uint64_t(ms)*1000ULL)==ESP_OK;
        if(!ok)timerOk=false;
        return ok;
    }
    void timerStop() override{if(timer)esp_timer_stop(timer);}
    bool save(const reliability::Journal &journal) override {
        if(!storeReady || preferences.putBytes(key,&journal,sizeof(journal))!=sizeof(journal))return false;
        reliability::Journal verify;
        return preferences.getBytes(key,&verify,sizeof(verify))==sizeof(verify) &&
            memcmp(&journal,&verify,sizeof(journal))==0;
    }
};
EspPort port1(GPIO_NUM_25,"journal","cutoff-1"),port2(GPIO_NUM_23,"journal2","cutoff-2");
dual_demo::BoundedHardware hardware1(port1),hardware2(port2);
dual_demo::Controller demo(hardware1,hardware2);
auto &controller=demo.first;
auto &controller2=demo.second;
PZEM004Tv30 pzem(Serial2,16,17),pzem2(Serial1,26,27);
using MeterReading=reliability::Reading;
MeterReading lastReading;
meter_sampling::Sample secondMeter;
uint32_t readingEpoch=0,lastSample=0,lastSampleStarted=0,lastWifiRetry=0;
const char *reportedOutputState(){return port1.high() ? "ON":"OFF";}
#include "network_control.inc"
#include "oled_status.inc"

reliability::Controller &channel(unsigned n){return n==1 ? controller:controller2;}
dual_demo::BoundedHardware &hardware(unsigned n){return n==1 ? hardware1:hardware2;}
EspPort &port(unsigned n){return n==1 ? port1:port2;}
void publishSnapshot();
void refreshHealth() {
    const uint32_t now=millis();
    for(unsigned n=1;n<=2;++n){
        auto &c=channel(n);
        c.wifi=WiFi.status()==WL_CONNECTED;c.clock=time(nullptr)>=1700000000;
        c.runtimeReady=networkStarted && watchdogReady && port(n).timerReady();
        const bool before=c.on;c.enforce(now);
        if(before && !c.on){
            if(c.latched)Serial.printf("[FAULT%u] GPIO OFF reason=%s latched=1 physical=UNKNOWN\n",n,reliability::reasonText(c.fault));
            else Serial.printf("[AUTO_OFF] channel=%u elapsed_ms=%lu source=control physical=UNKNOWN\n",n,static_cast<unsigned long>(now-c.onAt));
        }
    }
}
void monitorDemo() {
    const uint32_t now=millis();
    const bool before1=controller.on,before2=controller2.on;
    for(unsigned n=1;n<=2;++n){
        if(hardware(n).takeExpired()){
            auto &c=channel(n);
            if(c.on)Serial.printf("[AUTO_OFF] channel=%u elapsed_ms=%lu source=hardware physical=UNKNOWN\n",n,static_cast<unsigned long>(now-c.onAt));
            c.stop(reliability::Reason::None,now);
        }
    }
    demo.enforce(now);
    if(physicalArmed && !demo.armed){hardware1.revoke();hardware2.revoke();physicalArmed=false;Serial.println("[DEMO] Session ended; both outputs OFF and disarmed.");}
    if(before1!=controller.on || before2!=controller2.on)publishSnapshot();
}
void publishSnapshot() {
    if(!networkStarted)return;
    Snapshot sample;
    sample.sequence=controller.sequence();if(!sample.sequence)return;
    sample.sampledAt=controller.sensorAt;sample.epoch=readingEpoch;
    sample.valid=sampled && controller.meterOk && !reliability::elapsed(millis(),controller.sensorAt,reliability::SENSOR_STALE_MS);
    sample.outputOn=port1.high();sample.reading=lastReading;
    sample.parkedSecondLow=!port2.high();sample.secondReading=secondMeter.reading;
    sample.secondValid=secondMeter.fresh(millis());sample.secondSampledAt=secondMeter.at;
    if(uxQueueMessagesWaiting(sampleQueue))++overwritten;
    xQueueOverwrite(sampleQueue,&sample);
}
void printReading(const MeterReading &r,unsigned number) {
    const char *prefix=number==1 ? "PZEM":"PZEM2";
    Serial.printf("[%s] V=%.2f A=%.4f W=%.2f kWh=%.4f Hz=%.2f PF=%.3f GPIO=%s physical=UNKNOWN\n",prefix,
        r.voltage,r.current,r.power,r.energy,r.frequency,r.powerFactor,port(number).high() ? "ON":"OFF");
}
void showReadings() {
    if(controller.meterOk && !reliability::elapsed(millis(),controller.sensorAt,reliability::SENSOR_STALE_MS))printReading(lastReading,1);
    else Serial.println("[PZEM] Invalid reading; status-only heartbeat.");
    if(secondMeter.fresh(millis()))printReading(secondMeter.reading,2);
    else Serial.println("[PZEM2] Invalid or stale reading; status-only heartbeat.");
}
void sampleMeters() {
    const uint32_t start=millis(),interval=sampled ? start-lastSampleStarted:0;
    lastSampleStarted=start;
    controller.meterOk=meter_sampling::read(pzem,lastReading);controller.sensorAt=millis();
    MeterReading candidate;const bool valid=meter_sampling::read(pzem2,candidate);
    secondMeter.update(candidate,valid,millis());controller2.meterOk=secondMeter.valid;controller2.sensorAt=secondMeter.at;
    readingEpoch=static_cast<uint32_t>(time(nullptr));sampled=true;
    refreshHealth();monitorDemo();showReadings();monitorDemo();publishSnapshot();++samples;
    Serial.printf("[TIMING] sample_interval=%lu ms PZEM=%lu ms samples=%lu overwritten=%lu\n",
        static_cast<unsigned long>(interval),static_cast<unsigned long>(millis()-start),
        static_cast<unsigned long>(samples),static_cast<unsigned long>(overwritten));
}
void disarm() {
    demo.disarm(millis());hardware1.revoke();hardware2.revoke();physicalArmed=false;publishSnapshot();
}
bool armDemo() {
    refreshHealth();monitorDemo();
    if(demo.arm(millis()) && hardware1.authorize(demo.armedAt) && hardware2.authorize(demo.armedAt)){
        physicalArmed=true;Serial.println("[DEMO] ARMED lease_ms=300000 max_on_ms=30000 cooldown_ms=5000; outputs remain OFF.");return true;
    }
    disarm();Serial.println("[DEMO] ARM rejected; both healthy, OFF, unlatched channels and timers required.");return false;
}
void monitorArmButton() {
    const bool eligible=!demo.armed && !controller.on && !controller2.on && !port1.high() && !port2.high();
    const auto action=demoArmButton.update(millis(),digitalRead(DEMO_ARM_BUTTON_PIN)==LOW,eligible);
    if(action==demo_arm_button::Action::Disarm){disarm();Serial.println("[BUTTON] Both OFF; session disarmed.");}
    else if(action==demo_arm_button::Action::Arm){Serial.println("[BUTTON] Hold/release arm requested.");armDemo();}
}
void handleNetworkEvents() {
    NetEvent e;
    while(xQueueReceive(eventQueue,&e,0)==pdTRUE){
        if(e.kind==EventKind::Telemetry){
            for(unsigned n=1;n<=2;++n){channel(n).telemetrySeen=true;channel(n).telemetryAt=e.at;}
            ++acceptedTelemetry;lastAcceptedSequence=e.sequence;
        }else if(e.kind==EventKind::Poll){
            for(unsigned n=1;n<=2;++n){channel(n).pollSeen=true;channel(n).pollAt=e.at;}
            ++acceptedPolls;
        }else if(e.kind==EventKind::Failure){
            ++apiErrors;controller.stop(reliability::Reason::Server,millis());controller2.stop(reliability::Reason::Server,millis());disarm();
        }else if(e.kind==EventKind::AckDone){
            for(unsigned n=1;n<=2;++n){auto &c=channel(n);const int slot=c.find(e.text);c.acknowledged(e.text);if(slot>=0)ackDispatched[n-1][slot]=false;}
        }
    }
}
void handleCommands() {
    reliability::Command command;
    if(xQueueReceive(commandQueue,&command,0)==pdTRUE){
        refreshHealth();monitorDemo();
        const bool before1=controller.on,before2=controller2.on;
        const auto ack=demo.execute(command,millis(),static_cast<uint32_t>(time(nullptr)));
        Serial.printf("[COMMAND] channel=%d %s %s: %s reason=%s GPIO1=%s GPIO2=%s physical=UNKNOWN\n",command.channel,
            command.id,command.action,reliability::resultText(ack.result),reliability::reasonText(ack.reason),
            port1.high() ? "ON":"OFF",port2.high() ? "ON":"OFF");
        if(before1!=controller.on || before2!=controller2.on)publishSnapshot();
        auto *owner=demo.channel(command.channel);
        if((!owner || owner->find(command.id)<0) && xQueueSend(ackQueue,&ack,0)!=pdTRUE)
            Serial.println("[COMMAND] Rejection acknowledgment queue full; no action replay.");
    }
    for(unsigned n=1;n<=2;++n)for(unsigned i=0;i<reliability::HISTORY_SIZE;++i){
        const auto &ack=channel(n).journal.history[i];
        if(ack.id[0] && ack.pending && !ackDispatched[n-1][i] && xQueueSend(ackQueue,&ack,0)==pdTRUE)ackDispatched[n-1][i]=true;
    }
}
void status() {
    const uint32_t now=millis();
    const uint32_t age=uint32_t(now-demo.armedAt);
    Serial.printf("[DEMO] version=%s armed=%d lease_remaining_ms=%lu max_on_ms=30000 cooldown_ms=5000 GPIO25=%s GPIO23=%s physical=UNKNOWN\n",
        FIRMWARE_VERSION,demo.armed,static_cast<unsigned long>(demo.armed && age<dual_demo::LEASE_MS ? dual_demo::LEASE_MS-age:0),
        port1.high() ? "HIGH":"LOW",port2.high() ? "HIGH":"LOW");
    for(unsigned n=1;n<=2;++n){const auto &c=channel(n);
        Serial.printf("[CHANNEL%u] GPIO=%s sensor=%s fault=%s latched=%d storage=%s timer=%s on_age_ms=%lu physical=UNKNOWN\n",
            n,port(n).high() ? "ON":"OFF",c.meterOk && !reliability::elapsed(now,c.sensorAt,reliability::SENSOR_STALE_MS) ? "OK":"ERROR",
            reliability::reasonText(c.fault),c.latched,c.storageOk ? "OK":"FAULT",port(n).timerReady() ? "OK":"FAULT",
            static_cast<unsigned long>(c.on ? uint32_t(now-c.onAt):0));}
    Serial.printf("[API STATUS] telemetry_ok=%lu poll_ok=%lu errors=%lu last_seq=%llu\n",
        static_cast<unsigned long>(acceptedTelemetry),static_cast<unsigned long>(acceptedPolls),static_cast<unsigned long>(apiErrors),
        static_cast<unsigned long long>(lastAcceptedSequence));
}
void serialCommand(char *line) {
    for(char *p=line;*p;++p)if(*p>='a' && *p<='z')*p-=32;
    if(!strcmp(line,"OFF") || !strcmp(line,"DISARM")){disarm();Serial.println("[DEMO] Both OFF; session disarmed.");}
    else if(!strcmp(line,"OFF1") || !strcmp(line,"OFF2")){channel(line[3]-'0').stop(reliability::Reason::None,millis());publishSnapshot();}
    else if(!strcmp(line,"ARMDEMO")){
        armDemo();
    }else if(!strcmp(line,"ON")){Serial.println("[DEMO] Serial ON blocked; use a fresh Railway command in an armed session.");}
    else if(!strcmp(line,"RESET") || !strcmp(line,"RESET1") || !strcmp(line,"RESET2")){
        refreshHealth();for(unsigned n=1;n<=2;++n)if(!line[5] || line[5]==char('0'+n))
            Serial.printf("[RESET%u] %s\n",n,channel(n).reset(millis()) ? "Cleared; output remains OFF":"Not ready; remains latched/OFF");
    }else if(!strcmp(line,"READ"))showReadings();
    else if(!strcmp(line,"STATUS") || !strcmp(line,"TIMING"))status();
    else if(*line)Serial.println("Commands: STATUS READ ARMDEMO DISARM OFF OFF1 OFF2 RESET RESET1 RESET2. Serial ON blocked.");
}
void handleSerial() {
    static char line[32];static size_t used=0;static bool overflow=false;
    for(unsigned n=0;n<32 && Serial.available();++n){const char c=static_cast<char>(Serial.read());
        if(c=='\n' || c=='\r'){if(!overflow){line[used]=0;serialCommand(line);}else disarm();used=0;overflow=false;}
        else if(used<sizeof(line)-1)line[used++]=c;else overflow=true;}
}
void loadJournal(reliability::Controller &c,const char *key) {
    reliability::Journal loaded;bool valid=storeReady;
    if(storeReady && preferences.isKey(key))valid=preferences.getBytesLength(key)==sizeof(loaded) && preferences.getBytes(key,&loaded,sizeof(loaded))==sizeof(loaded);
    else loaded.checksum=reliability::checksum(loaded);
    c.begin(loaded,valid);
}
} // namespace
void setup() {
    digitalWrite(25,LOW);pinMode(25,OUTPUT);digitalWrite(25,LOW);
    digitalWrite(23,LOW);pinMode(23,OUTPUT);digitalWrite(23,LOW);
    pinMode(DEMO_ARM_BUTTON_PIN,INPUT_PULLUP);
    Serial.begin(9600);
    storeReady=preferences.begin("breakersense",false);
    port1.begin(hardware1);port2.begin(hardware2);
    loadJournal(controller,"journal");loadJournal(controller2,"journal2");
    watchdogReady=esp_task_wdt_init(5,true)==ESP_OK && esp_task_wdt_add(nullptr)==ESP_OK;
    sampleQueue=xQueueCreate(1,sizeof(Snapshot));commandQueue=xQueueCreate(8,sizeof(reliability::Command));
    ackQueue=xQueueCreate(16,sizeof(reliability::Ack));eventQueue=xQueueCreate(16,sizeof(NetEvent));
    if(sampleQueue && commandQueue && ackQueue && eventQueue)
        networkStarted=xTaskCreatePinnedToCore(networkWorker,"https",12288,nullptr,tskIDLE_PRIORITY,nullptr,0)==pdPASS;
    WiFi.persistent(false);WiFi.mode(WIFI_STA);WiFi.setAutoReconnect(true);WiFi.begin(WIFI_SSID,WIFI_PASSWORD);
    configTime(0,0,"time.cloudflare.com","pool.ntp.org","time.google.com");
    refreshHealth();disarm();
    Serial.printf("[SYSTEM] %s disarmed=1 max_on_ms=30000 lease_ms=300000 storage1=%s storage2=%s physical=UNKNOWN\n",
        FIRMWARE_VERSION,controller.storageOk ? "OK":"FAULT",controller2.storageOk ? "OK":"FAULT");
    startOled();status();
}
void loop() {
    if(watchdogReady)esp_task_wdt_reset();
    refreshHealth();monitorDemo();monitorArmButton();handleSerial();
    if(networkStarted){handleNetworkEvents();handleCommands();}
    if(WiFi.status()!=WL_CONNECTED && reliability::elapsed(millis(),lastWifiRetry,10000)){lastWifiRetry=millis();WiFi.reconnect();}
    const uint32_t now=millis();
    if(!sampled || reliability::elapsed(now,lastSample,reliability::SAMPLE_MS)){lastSample=now;sampleMeters();}
    refreshHealth();monitorDemo();publishOled();delay(2);
}
