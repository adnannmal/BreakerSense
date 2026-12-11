#include <assert.h>
#include <stdio.h>
#include "remote_protocol.h"
#include "dual_demo.h"
#include "oled_pages.h"
struct Storage:remote_control::Storage {
    bool ok=true;remote_control::Journal saved;
    bool save(const remote_control::Journal &j)override{if(ok)saved=j;return ok;}
};
struct Port:dual_demo::OutputPort {
    uint32_t at=0,due=0;bool level=false,ticking=false;
    uint32_t now()const override{return at;}
    void lock()override{}void unlock()override{}
    void drive(bool value)override{level=value;}
    bool high()const override{return level;}
    bool timerReady()const override{return true;}
    bool timerStart(uint32_t ms)override{due=at+ms;ticking=true;return true;}
    void timerStop()override{ticking=false;}
    bool save(const reliability::Journal&)override{return true;}
};
int main(){
    Storage disk;remote_control::Store store(disk);remote_control::Journal empty;
    assert(store.begin(empty,false,true,123));assert(!store.configured(1));
    auto limits=protection_limits::channel(1);
    assert(store.apply(1,1,limits,true,42,1000,1800000000));
    auto ack=store.channel(1).ack;assert(ack.pending&&ack.outputOff&&!store.configured(1));
    JsonDocument doc;remote_protocol::event(doc,ack);
    assert(!strcmp(doc["events"][0]["event_type"],"PROTECTION_CONFIG_APPLIED"));
    assert(!strcmp(doc["events"][0]["reported_output_state"],"OFF"));
    assert(doc["events"][0]["protection_config_version"].as<int>()==1);
    assert(store.confirm(ack.id,true)&&store.configured(1));
    assert(store.setPaused(1,true));
    remote_control::Store restarted(disk);assert(restarted.begin(disk.saved,true,true,123));
    assert(restarted.paused(1)&&restarted.configured(1));
    limits.powerMax=80;assert(!restarted.apply(1,2,limits,false,42,2000,1800000000));
    ack=restarted.channel(1).ack;assert(!ack.applied&&!ack.outputOff);
    assert(restarted.channel(1).version==1);assert(restarted.confirm(ack.id,true));
    assert(restarted.apply(1,2,limits,true,42,3000,1800000000));
    assert(!restarted.apply(1,3,limits,true,42,3100,1800000000)); // Never replaces an unacknowledged event.
    ack=restarted.channel(1).ack;assert(restarted.confirm(ack.id,true));
    assert(!restarted.apply(1,1,limits,true,42,3200,1800000000)); // Old versions cannot roll back limits.
    Storage failed;failed.ok=false;remote_control::Store unavailable(failed);assert(!unavailable.begin(empty,false,true,123));
    auto corrupt=disk.saved;corrupt.paused^=1;assert(!unavailable.begin(corrupt,true,true,123));
    assert(remote_control::canEnable(true,false,false,true));
    assert(!remote_control::canEnable(true,true,false,true));assert(!remote_control::canEnable(false,false,false,true));
    assert(!remote_control::canEnable(true,false,true,true));assert(!remote_control::canEnable(true,false,false,false));
    reliability::Command cmd;strcpy(cmd.action,"ON");strcpy(cmd.expectedBoot,"000000000000002a");cmd.expectedVersion=2;
    assert(remote_control::validate(cmd,cmd.expectedBoot,2,true,false,"")==reliability::Reason::None);
    assert(remote_control::validate(cmd,"000000000000002b",2,true,false,"")==reliability::Reason::Boot);
    assert(remote_control::validate(cmd,cmd.expectedBoot,3,true,false,"")==reliability::Reason::Configuration);
    strcpy(cmd.action,"RECOVER");strcpy(cmd.expectedFault,"fault-one");
    assert(remote_control::validate(cmd,cmd.expectedBoot,2,true,true,"fault-two")==reliability::Reason::Recovery);
    assert(remote_control::validate(cmd,cmd.expectedBoot,2,true,true,"fault-one")==reliability::Reason::None);
    assert(remote_control::validate(cmd,cmd.expectedBoot,2,true,false,"fault-one")==reliability::Reason::Recovery);
    JsonDocument config;deserializeJson(config,R"({"channel_index":1,"version":3,"settings":{"power_w_max":75,"trip_delay_ms":3000}})");
    remote_protocol::Update update;assert(remote_protocol::decode(config.as<JsonObjectConst>(),update));
    config["settings"]["current_a_max"]=true;assert(!remote_protocol::decode(config.as<JsonObjectConst>(),update));
    config["settings"].remove("current_a_max");config["settings"]["trip_delay_ms"]=1.5;assert(!remote_protocol::decode(config.as<JsonObjectConst>(),update));
    // A late timer callback must not invent a watchdog fault after manual OFF.
    Port idle;dual_demo::BoundedHardware idleHardware(idle,true);
    idleHardware.cutoff();assert(!idleHardware.takeExpired());
    assert(idleHardware.authorize(0));assert(idleHardware.output(true));
    assert(idleHardware.output(false));idleHardware.cutoff();assert(!idleHardware.takeExpired());
    Port port;dual_demo::BoundedHardware hw(port,true);Port other;dual_demo::BoundedHardware hw2(other,true);
    dual_demo::Controller controller(hw,hw2,true);
    reliability::Journal journal;journal.checksum=reliability::checksum(journal);
    auto &c=controller.first;assert(c.begin(journal,true));
    c.onPermitted=true;c.wifi=c.clock=c.meterOk=c.telemetrySeen=c.pollSeen=true;
    assert(!port.high());assert(hw.authorize(0));assert(c.turnOn(0)==reliability::Reason::None);
    // Continuous ON crosses the former 30-second cap and 5-minute arm lease.
    for(uint32_t now=100;now<=360000;now+=100){port.at=now;c.sensorAt=c.telemetryAt=c.pollAt=now;assert(hw.renew());controller.enforce(now);assert(c.on&&port.high());}
    port.at+=2500;hw.cutoff();assert(!port.high());assert(!hw.renew());assert(hw.takeExpired());
    c.trip(reliability::Reason::Initialization,port.at);assert(c.latched&&!c.on&&!port.high());
    assert(c.turnOn(port.at)==reliability::Reason::Latched);
    oled_pages::Status s;s.at=s.sensorAt=s.secondSensorAt=100;s.compact=true;s.meter=s.secondMeter=true;s.wifi=true;
    strcpy(s.names[0],"Lighting");s.reading.power=60.1;
    auto page=oled_pages::compact(0,s,100);assert(!strcmp(page.text[0],"Lighting"));assert(page.size[0]==2&&page.size[2]==2);assert(!strcmp(page.text[2],"60.1 W"));
    page=oled_pages::compact(0,s,10000);assert(!strcmp(page.text[2],"-- W"));
    page=oled_pages::compact(2,s,100);assert(!strcmp(page.text[1],"Connected"));assert(!strcmp(page.text[2],"Batt --"));
    for(unsigned screen=0;screen<3;++screen){page=oled_pages::compact(screen,s,100);for(unsigned row=0;row<4;++row){assert(page.size[row]==2);assert(page.y[row]+16<=64);assert(strlen(page.text[row])*12<=128);}}
    strcpy(s.names[1],"Lionel input");page=oled_pages::compact(1,s,100);assert(!strcmp(page.text[0],"Lionel"));assert(!strcmp(page.text[1],"input"));
    puts("PASS: remote persistence, boot/fault/version guards, durable configuration, continuous ON, independent cutoff and compact OLEDs");
}
