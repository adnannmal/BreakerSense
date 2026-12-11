#include "dual_demo.h"
#include "fault_protocol.h"
#include "demo_arm_button.h"
#include "oled_pages.h"
#include "protection_policy.h"
#include <cstdio>
#include <cstdlib>
#include <string>
unsigned checks=0;
#define CHECK(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);std::exit(1);}}while(0)
using reliability::Reason;
uint32_t nowMs=1000;
fault_journal::Context ctx(uint64_t tick=1000){
    fault_journal::Context c;c.boot=0x123456789abcdef0ULL;c.uptime=tick;return c;
}
struct Storage:fault_journal::Storage {
    fault_journal::Journal saved;bool ok=true;unsigned writes=0;
    bool save(const fault_journal::Journal &j)override{++writes;if(!ok)return false;saved=j;return true;}
};
struct Port:dual_demo::OutputPort {
    fault_journal::Store &store;unsigned index;bool level=false,timer=false,failHigh=false,commandStoreOk=true;
    unsigned highWrites=0;
    reliability::Journal commands;
    protection_policy::Policy *policy=nullptr;
    reliability::Reading latest;
    protection_policy::Decision decision;
    Port(fault_journal::Store &s,unsigned n):store(s),index(n){}
    uint32_t now()const override{return nowMs;}void lock()override{}void unlock()override{}
    void drive(bool high)override{
        if(high){CHECK(store.channel(index).active);++highWrites;}
        level=high && !failHigh;
    }
    bool high()const override{return level;}bool timerReady()const override{return true;}
    bool timerStart(uint32_t)override{timer=true;return true;}void timerStop()override{timer=false;}
    bool save(const reliability::Journal &j)override{if(!commandStoreOk)return false;commands=j;return true;}
    Reason prepareOn()override{
        if(policy){const auto why=policy->beforeOn(latest,true);if(why!=Reason::None)return why;}
        return store.prepareOn(index);
    }
    bool stopped(bool latched,Reason why)override{
        auto context=ctx(nowMs);
        if(decision.reason!=Reason::None){context.measured=decision.measured;context.limit=decision.limit;}
        return store.stopped(index,latched,why,context);
    }
    bool clearFault()override{return (!policy || policy->canReset(latest,true)) && store.reset(index,ctx(nowMs));}
    Reason restoredFault()const override{return store.restored(index);}
};
struct Fixture {
    Storage storage;fault_journal::Store store;Port p1,p2;
    dual_demo::BoundedHardware h1,h2;dual_demo::Controller demo;
    Fixture():store(storage),p1(store,1),p2(store,2),h1(p1),h2(p2),demo(h1,h2){
        CHECK(store.begin({},false,true,ctx()));
        reliability::Journal journal;journal.checksum=reliability::checksum(journal);
        CHECK(demo.first.begin(journal,true));CHECK(demo.second.begin(journal,true));healthy();
    }
    void healthy(){for(auto *c:{&demo.first,&demo.second}){
        c->wifi=c->clock=c->meterOk=c->telemetrySeen=c->pollSeen=true;
        c->sensorAt=c->telemetryAt=c->pollAt=nowMs;
    }}
    void arm(){CHECK(demo.arm(nowMs));CHECK(h1.authorize(nowMs));CHECK(h2.authorize(nowMs));}
};
int main(){
    JsonDocument fixtures;
#if BREAKER_LOCAL_PROTECTION
    {
        Fixture f;protection_policy::Policy unconfigured;f.p1.policy=&unconfigured;
        f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::Configuration);
        CHECK(!f.p1.level && !f.p1.highWrites && !f.store.channel(1).active);
    }
    {
        // Synthetic end-to-end local policy -> GPIO -> NVS -> exact API payload.
        nowMs=1000;Fixture f;
        protection_policy::Config limits;limits.configured=true;limits.powerMax=50;limits.delayMs=3000;
        protection_policy::Policy policy(limits);
        f.p1.policy=&policy;
        auto &r=f.p1.latest;r.voltage=120;r.current=0;r.power=0;r.energy=1;r.frequency=60;r.powerFactor=1;
        f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::None);CHECK(f.demo.second.turnOn(nowMs)==Reason::None);
        r.current=0.5f;r.power=60;
        CHECK(policy.sample(true,r,true,nowMs).reason==Reason::None);
        nowMs+=3000;f.healthy();f.p1.decision=policy.sample(true,r,true,nowMs);
        CHECK(f.p1.decision.reason==Reason::OverPower);
        CHECK(f.demo.first.trip(f.p1.decision.reason,nowMs));
        f.p1.decision=protection_policy::Decision{};
        CHECK(!f.p1.level && f.p2.level && f.demo.first.latched && !f.demo.second.latched);
        fault_journal::Event event;CHECK(f.store.head(event));
        JsonDocument body;fault_protocol::event(body,event);fixtures["electrical_trip"]=body;
        CHECK(body["events"][0]["measured"]["power_w"]==60);
        CHECK(body["events"][0]["limit"]["power_w"]==50);
        CHECK(body["events"][0]["measured"]["current_a"].isNull());
        device_protocol::Snapshot s{};s.sequence=100;s.valid=s.secondValid=true;
        s.reading=r;s.secondReading=r;s.outputOn=f.p1.level;s.parkedSecondLow=!f.p2.level;
        s.faultLatched[0]=true;s.faultReason[0]=Reason::OverPower;
        strcpy(s.faultEventId[0],event.id);
        body.clear();device_protocol::telemetry(body,s,"pzem-v1-dual-protect-10");fixtures["electrical_status_trip"]=body;
        f.demo.disarm(nowMs);f.h1.revoke();f.h2.revoke();
        CHECK(!f.demo.first.reset(nowMs)); // Last loaded sample has not reached the reset band.
        r.current=r.power=0;nowMs+=3000;f.healthy();CHECK(f.demo.first.reset(nowMs));
        CHECK(!f.demo.armed && !f.p1.level && !f.p2.level);
        CHECK(f.demo.first.turnOn(nowMs)==Reason::Disarmed);
        CHECK(f.store.confirm(event.id));CHECK(f.store.head(event));
        body.clear();fault_protocol::event(body,event);fixtures["electrical_reset"]=body;
        s.sequence=101;s.reading=s.secondReading=r;s.outputOn=false;s.parkedSecondLow=true;
        s.faultLatched[0]=false;s.faultReason[0]=Reason::None;strcpy(s.faultEventId[0],event.id);
        body.clear();device_protocol::telemetry(body,s,"pzem-v1-dual-protect-10");fixtures["electrical_status_reset"]=body;
        oled_pages::Status display;display.at=display.sensorAt=nowMs;display.faultReporting=display.protectionMode=true;
        auto p=oled_pages::render(0,display,nowMs);CHECK(strstr(p.lines[4],"LIMITS NOT CONFIGURED"));
    }
#endif
    {
        Fixture f;f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::None);CHECK(f.demo.second.turnOn(nowMs)==Reason::None);
        CHECK(f.p1.level && f.p2.level);
        CHECK(f.demo.first.trip(Reason::OverPower,nowMs));
        CHECK(!f.p1.level && f.p2.level);CHECK(f.demo.first.latched);CHECK(f.store.channel(1).latched);
        CHECK(f.store.channel(1).reason==Reason::OverPower);CHECK(f.store.pending()==1);
        CHECK(f.demo.first.turnOn(nowMs)==Reason::Latched);
        CHECK(f.demo.first.stop(Reason::None,nowMs));CHECK(f.store.pending()==1); // OFF never resets a latch.
        fault_journal::Event event;CHECK(f.store.head(event));
        JsonDocument body;fault_protocol::event(body,event);fixtures["trip"]=body;
        CHECK(body["events"][0]["fault_code"]=="OVER_POWER");
        CHECK(body["events"][0]["occurred_at"].isNull());
        CHECK(body["events"][0]["boot_id"]=="123456789abcdef0");
        CHECK(body["events"][0]["measured"].size()==0);CHECK(body["events"][0]["limit"].size()==0);
        CHECK(!f.store.confirm("wrong-event"));CHECK(f.store.pending()==1);
        // Simulate restart from durable state, keeping a second output's active marker.
        Storage disk;disk.saved=f.storage.saved;fault_journal::Store recovered(disk);
        auto boot=ctx();boot.boot=99;
        CHECK(recovered.begin(disk.saved,true,true,boot));
        CHECK(recovered.channel(1).latched && recovered.channel(2).latched);
        CHECK(recovered.channel(1).reason==Reason::OverPower);
        CHECK(recovered.channel(2).reason==Reason::Interrupted);CHECK(recovered.pending()==2);
        Port rebootPort(recovered,1);dual_demo::BoundedHardware rebootHw(rebootPort);
        reliability::Controller reboot(rebootHw,true);CHECK(reboot.begin(f.p1.commands,true));
        CHECK(reboot.latched && !reboot.on && rebootPort.highWrites==0);
        CHECK(reboot.fault==Reason::OverPower);
        fault_journal::Event replay;CHECK(recovered.head(replay));
        JsonDocument replayBody;fault_protocol::event(replayBody,replay);
        std::string first,again;serializeJson(body,first);serializeJson(replayBody,again);CHECK(first==again);
        f.demo.disarm(nowMs);f.h1.revoke();f.h2.revoke();
        f.demo.first.meterOk=false;CHECK(!f.demo.first.reset(nowMs));CHECK(f.store.pending()==1);
        nowMs+=1000;f.healthy();CHECK(f.demo.first.reset(nowMs));
        CHECK(!f.demo.first.latched && !f.store.channel(1).latched);
        CHECK(!f.demo.armed && !f.p1.level && !f.p2.level);
        CHECK(f.demo.first.turnOn(nowMs)==Reason::Disarmed);CHECK(f.store.pending()==2);
        CHECK(f.store.confirm(event.id));CHECK(f.store.head(event));
        body.clear();fault_protocol::event(body,event);fixtures["reset"]=body;
        CHECK(body["events"][0]["event_type"]=="FAULT_RESET");
        CHECK(body["events"][0]["latched"]==false);
        CHECK(f.store.confirm(event.id));CHECK(f.store.pending()==0);
        CHECK(!f.store.confirm(event.id));
    }
    {
        Fixture f;f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::None);
        f.demo.first.wifi=false;f.demo.first.enforce(nowMs);
        CHECK(!f.p1.level && f.demo.first.latched);CHECK(f.store.pending()==1);
        fault_journal::Event event;CHECK(f.store.head(event));CHECK(event.reason==Reason::Network);
        f.healthy();f.demo.first.enforce(nowMs);CHECK(f.demo.first.latched && !f.p1.level);
        CHECK(f.store.reject(event.id));CHECK(f.store.blocked());CHECK(!f.store.canStart());
        CHECK(!f.store.head(event)); // Rejected events persist instead of silently being dropped.
        Storage disk;fault_journal::Store reboot(disk);CHECK(reboot.begin(f.storage.saved,true,true,ctx()));
        CHECK(reboot.blocked() && reboot.pending()==1);
    }
    {
        Fixture f;f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::None);
        CHECK(f.demo.first.trip(Reason::Sensor,nowMs));f.demo.disarm(nowMs);f.healthy();
        f.storage.ok=false;CHECK(!f.demo.first.reset(nowMs));
        CHECK(f.demo.first.latched && f.store.channel(1).latched && !f.p1.level);
        CHECK(!f.store.ready);
    }
    {
        Fixture f;f.arm();f.storage.ok=false;
        CHECK(f.demo.first.turnOn(nowMs)==Reason::Storage);CHECK(!f.p1.level && !f.p1.highWrites);
        CHECK(f.demo.first.latched);
    }
    {
        Fixture f;f.arm();f.p1.failHigh=true;
        CHECK(f.demo.first.turnOn(nowMs)==Reason::Gpio);
        CHECK(f.store.channel(1).latched && f.store.channel(1).reason==Reason::Gpio);
    }
    {
        Fixture f;f.p1.commandStoreOk=false;
        reliability::Command command;
        strcpy(command.id,"11111111-1111-4111-8111-111111111111");
        strcpy(command.action,"OFF");command.channel=1;
        strcpy(command.expires,"2026-12-06T12:00:30.000Z");
        f.demo.first.execute(command,nowMs,reliability::deadline("2026-12-06T12:00:00.000Z"));
        CHECK(!f.p1.level && !f.p1.highWrites);
        CHECK(f.demo.first.latched && f.store.channel(1).latched);
        CHECK(f.store.channel(1).reason==Reason::Storage && f.store.pending()==1);
    }
    {
        Fixture f;f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::None);
        f.storage.ok=false;CHECK(!f.demo.first.trip(Reason::OverPower,nowMs));
        CHECK(!f.p1.level && f.demo.first.latched);
        CHECK(f.storage.saved.channels[0].active); // Earlier write-ahead marker survives a failed trip save.
        Storage disk;fault_journal::Store recovered(disk);
        CHECK(recovered.begin(f.storage.saved,true,true,ctx()));
        CHECK(recovered.channel(1).latched && recovered.channel(1).reason==Reason::Interrupted);
    }
    {
        Storage disk;fault_journal::Store store(disk);CHECK(store.begin({},false,true,ctx()));
        for(unsigned i=0;i<8;++i){CHECK(store.stopped(1,true,Reason::Sensor,ctx(i*2)));CHECK(store.reset(1,ctx(i*2+1)));}
        CHECK(store.pending()==fault_journal::CAPACITY);CHECK(!store.canStart());
        CHECK(store.prepareOn(1)==Reason::Reporting);
        const auto saved=disk.saved;Storage corruptDisk;fault_journal::Store corrupt(corruptDisk);
        auto bad=saved;bad.events[0].id[0]='X';CHECK(!corrupt.begin(bad,true,true,ctx()));
        CHECK(corruptDisk.writes==0 && !corrupt.canStart());
        CHECK(corrupt.restored(1)==Reason::Storage);
    }
    {
        // Demo timeout/manual OFF must not be mislabeled as a fault.
        Fixture f;f.arm();CHECK(f.demo.first.turnOn(nowMs)==Reason::None);
        nowMs+=30000;f.healthy();f.demo.enforce(nowMs);
        CHECK(!f.p1.level && !f.demo.first.latched && !f.store.channel(1).active);
        CHECK(f.store.pending()==0);
    }
    {
        fault_journal::Event event;strcpy(event.id,"receipt-1");
        event.channel=2;event.reason=Reason::Sensor;event.context=ctx(uint64_t(UINT32_MAX)+1000);
        event.context.epoch=reliability::deadline("2026-12-06T12:00:00.000Z");
        event.context.measured.voltage=120;event.context.limit.power=50;
        JsonDocument body;fault_protocol::event(body,event);
        strcpy(event.id,"changed-source-buffer");
        CHECK(body["events"][0]["event_id"]=="receipt-1"); // Payload owns its immutable identity.
        CHECK(body["events"][0]["uptime_ms"].as<uint64_t>()>UINT32_MAX);
        CHECK(body["events"][0]["occurred_at"]=="2026-12-06T12:00:00.000Z");
        CHECK(body["events"][0]["limit"]["power_w"]==50);
        fixtures["measured"]=body;
        body.clear();body["controller_id"]="test-controller";
        auto result=body["results"].to<JsonArray>().add<JsonObject>();
        result["event_id"]="receipt-1";result["result"]="ACCEPTED";
        CHECK(fault_protocol::receipt(body,"test-controller","receipt-1")==fault_protocol::Receipt::Confirmed);
        result["result"]="DUPLICATE";CHECK(fault_protocol::receipt(body,"test-controller","receipt-1")==fault_protocol::Receipt::Confirmed);
        result["result"]="CONFLICT";CHECK(fault_protocol::receipt(body,"test-controller","receipt-1")==fault_protocol::Receipt::Rejected);
        result["result"]="INVALID";CHECK(fault_protocol::receipt(body,"test-controller","receipt-1")==fault_protocol::Receipt::Rejected);
        result["result"]="ACCEPTED";
        CHECK(fault_protocol::receipt(body,"different-controller","receipt-1")==fault_protocol::Receipt::Retry);
        CHECK(fault_protocol::receipt(body,"test-controller","wrong-id")==fault_protocol::Receipt::Retry);
        body["results"].clear();CHECK(fault_protocol::receipt(body,"test-controller","receipt-1")==fault_protocol::Receipt::Retry);
    }
    {
        using demo_arm_button::Action;demo_arm_button::Button b;
        b.update(0,false,true,true);b.update(50,false,true,true);
        b.update(100,true,true,true);CHECK(b.update(150,true,true,true)==Action::Disarm);
        b.update(5100,false,true,true);CHECK(b.update(5150,false,true,true)==Action::Reset);
        CHECK(b.update(5200,false,true)==Action::None); // The reset release cannot also arm.
        b.update(5300,true,true);CHECK(b.update(5350,true,true)==Action::Disarm);
        b.update(8300,false,true);CHECK(b.update(8350,false,true)==Action::Arm);
        demo_arm_button::Button shortHold;shortHold.update(0,false,true,true);shortHold.update(50,false,true,true);
        shortHold.update(100,true,true,true);shortHold.update(150,true,true,true);
        shortHold.update(3100,false,true,true);CHECK(shortHold.update(3150,false,true,true)==Action::None);
        demo_arm_button::Button armedFault;
        armedFault.update(0,false,false,true);armedFault.update(50,false,false,true);
        armedFault.update(100,true,false,true);CHECK(armedFault.update(150,true,false,true)==Action::Disarm);
        armedFault.update(5100,false,true,true);CHECK(armedFault.update(5150,false,true,true)==Action::Reset);
        // An existing arm lease does not require a second hold to request reset.
    }
    {
        device_protocol::Snapshot snapshot{};
        snapshot.sequence=9;snapshot.valid=false;snapshot.secondValid=false;snapshot.outputOn=false;
        snapshot.faultLatched[0]=true;snapshot.faultReason[0]=Reason::OverPower;
        strcpy(snapshot.faultEventId[0],"telemetry-trip-identity");
        JsonDocument body;device_protocol::telemetry(body,snapshot,"pzem-v1-dual-fault-9");
        CHECK(body["channels"][0]["fault_state"]=="TRIPPED");
        CHECK(body["channels"][0]["fault_latched"]==true);
        CHECK(body["channels"][0]["fault_code"]=="OVER_POWER");
        CHECK(body["channels"][1]["fault_state"]=="CLEAR");
        CHECK(body["channels"][1]["fault_latched"]==false);
        CHECK(body["channels"][0]["power_w"].isNull());
        CHECK(body["channels"][0]["protection_config_version"].isNull());
        strcpy(snapshot.faultEventId[0],"changed-input");
        CHECK(body["channels"][0]["fault_event_id"]=="telemetry-trip-identity");
        fixtures["telemetry"]=body;
    }
    {
        oled_pages::Status s;s.at=s.sensorAt=s.secondSensorAt=1000;s.faultReporting=true;
        s.meter=s.secondMeter=s.faultStoreOk=true;s.reading.voltage=120;s.secondReading.voltage=119;
        s.latched=true;s.fault=Reason::OverPower;s.eventsPending=2;s.secondOn=true;
        auto p=oled_pages::render(0,s,1000);
        CHECK(strstr(p.lines[1],"OFF LATCHED"));CHECK(strstr(p.lines[4],"OVER POWER"));CHECK(strstr(p.lines[5],"BOOT 5s"));
        p=oled_pages::render(1,s,1000);CHECK(strstr(p.lines[1],"ON"));CHECK(strstr(p.lines[4],"NONE"));
        p=oled_pages::render(2,s,1000);CHECK(strstr(p.lines[5],"2 pending"));CHECK(strstr(p.lines[6],"LATCHED"));
        s.eventBlocked=true;p=oled_pages::render(2,s,1000);CHECK(strstr(p.lines[5],"BLOCKED"));
        for(unsigned screen=0;screen<3;++screen){p=oled_pages::render(screen,s,1000);for(const auto &line:p.lines)CHECK(strlen(line)<=21);}
        p=oled_pages::render(0,s,6000);CHECK(strstr(p.lines[0],"STATUS UNAVAILABLE"));
    }
    std::string json;serializeJson(fixtures,json);std::puts(json.c_str());
    std::fprintf(stderr,"PASS: %u persistent latch/event, reboot, storage, receipt, local-reset and OLED checks.\n",checks);
}
