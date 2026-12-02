#include "dual_demo.h"
#include "device_protocol.h"
#include <cstdio>
#include <cstdlib>
#include <string>
unsigned checks=0;
#define CHECK(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);std::exit(1);}}while(0)
uint32_t nowMs=1000;
const uint32_t epoch=reliability::deadline("2026-12-02T06:00:00.000Z");
struct Port:dual_demo::OutputPort {
    bool level=false,ready=true,timerOk=true,storeOk=true,failHigh=false,expireInStart=false;
    bool timer=false;uint32_t timerMs=0,timerAt=0;unsigned starts=0,highWrites=0,saves=0;
    reliability::Journal saved;
    dual_demo::BoundedHardware *hardware=nullptr;
    uint32_t now()const override{return nowMs;} void lock()override{}void unlock()override{}
    void drive(bool on)override{if(on)++highWrites;level=on && !failHigh;}
    bool high()const override{return level;}bool timerReady()const override{return ready;}
    bool timerStart(uint32_t ms)override{++starts;timerMs=ms;timerAt=nowMs;timer=timerOk;if(expireInStart)hardware->cutoff();return timerOk;}
    void timerStop()override{timer=false;}
    bool save(const reliability::Journal&j)override{++saves;if(storeOk)saved=j;return storeOk;}
    void tick(){if(timer && reliability::elapsed(nowMs,timerAt,timerMs)){timer=false;hardware->cutoff();}}
};
struct Fixture {
    Port p1,p2;dual_demo::BoundedHardware h1,h2;dual_demo::Controller c;
    Fixture():h1(p1),h2(p2),c(h1,h2){
        p1.hardware=&h1;p2.hardware=&h2;reliability::Journal j;j.checksum=reliability::checksum(j);
        CHECK(c.first.begin(j,true));CHECK(c.second.begin(j,true));healthy();
    }
    void healthy(){for(auto *x:{&c.first,&c.second}){x->runtimeReady=x->wifi=x->clock=x->meterOk=true;
        x->telemetrySeen=x->pollSeen=true;x->sensorAt=x->telemetryAt=x->pollAt=nowMs;}}
    void arm(){CHECK(c.arm(nowMs));CHECK(h1.authorize(c.armedAt));CHECK(h2.authorize(c.armedAt));}
};
reliability::Command cmd(unsigned id,const char *action,int channel){
    reliability::Command c;snprintf(c.id,sizeof(c.id),"%08x-1111-4111-8111-111111111111",id);
    strcpy(c.action,action);strcpy(c.expires,"2026-12-02T06:00:30.000Z");c.channel=channel;return c;
}
int main(){
    JsonDocument fixtures,body;
    auto saveAck=[&](const char *name,const reliability::Ack &ack){body.clear();device_protocol::acknowledgment(body,ack);fixtures[name]=body;};
    {
        Fixture f;
        auto a=f.c.execute(cmd(1,"ON",1),nowMs,epoch);CHECK(a.result==reliability::Result::Rejected);CHECK(a.reason==reliability::Reason::Disarmed);
        CHECK(!f.p1.level && !f.p2.level);saveAck("disarmed",a);
        f.arm();
        a=f.c.execute(cmd(2,"ON",1),nowMs,epoch);CHECK(a.result==reliability::Result::Applied);CHECK(f.p1.level && !f.p2.level);saveAck("on1",a);
        a=f.c.execute(cmd(3,"ON",2),nowMs,epoch);CHECK(a.result==reliability::Result::Applied);CHECK(f.p1.level && f.p2.level);saveAck("on2",a);
        const unsigned starts=f.p1.starts;
        nowMs+=1000;f.healthy();a=f.c.execute(cmd(4,"ON",1),nowMs,epoch);
        CHECK(a.result==reliability::Result::Applied);CHECK(f.p1.starts==starts);CHECK(f.c.first.onAt==1000);
        a=f.c.execute(cmd(2,"ON",1),nowMs,epoch);CHECK(f.p1.starts==starts);
        const unsigned writes=f.p2.highWrites;
        a=f.c.execute(cmd(2,"ON",2),nowMs,epoch);CHECK(a.result==reliability::Result::Rejected);CHECK(!a.knownChannel);CHECK(f.p2.highWrites==writes);
        a=f.c.execute(cmd(5,"OFF",1),nowMs,epoch);CHECK(a.result==reliability::Result::Applied);CHECK(!f.p1.level && f.p2.level);saveAck("off1",a);
        a=f.c.execute(cmd(6,"ON",1),nowMs,epoch);CHECK(a.result==reliability::Result::Rejected);CHECK(a.reason==reliability::Reason::Cooldown);
        a=f.c.execute(cmd(7,"OFF",2),nowMs,epoch);CHECK(a.result==reliability::Result::Applied);CHECK(!f.p1.level && !f.p2.level);saveAck("off2",a);
        nowMs+=5000;f.healthy();a=f.c.execute(cmd(8,"ON",1),nowMs,epoch);CHECK(a.result==reliability::Result::Applied);
        f.c.disarm(nowMs);f.h1.revoke();f.h2.revoke();CHECK(!f.p1.level && !f.p2.level);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();f.c.execute(cmd(1,"ON",1),nowMs,epoch);f.c.execute(cmd(2,"ON",2),nowMs,epoch);
        nowMs=30999;f.healthy();f.p1.tick();f.p2.tick();CHECK(f.p1.level && f.p2.level);
        nowMs=31000;f.p1.tick();f.p2.tick();CHECK(!f.p1.level && !f.p2.level);
        CHECK(f.c.first.on && f.c.second.on); // Hardware cutoff does not depend on the control loop.
        f.healthy();f.c.enforce(nowMs);CHECK(!f.c.first.on && !f.c.second.on);
        const unsigned n=f.p1.highWrites;
        f.c.execute(cmd(1,"ON",1),nowMs,epoch);CHECK(f.p1.highWrites==n);CHECK(!f.p1.level);
        f.c.execute(cmd(3,"ON",1),nowMs,epoch);CHECK(!f.p1.level);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();f.c.execute(cmd(1,"ON",1),nowMs,epoch);f.c.execute(cmd(2,"ON",2),nowMs,epoch);
        nowMs+=6500;f.healthy();f.c.second.sensorAt=1000;f.c.enforce(nowMs);
        CHECK(f.p1.level && !f.p2.level);CHECK(!f.c.first.latched && f.c.second.latched);
        CHECK(f.c.second.fault==reliability::Reason::Sensor);
        f.c.first.wifi=false;f.c.enforce(nowMs);CHECK(!f.p1.level && f.c.first.latched);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();f.p1.timerOk=false;
        auto a=f.c.execute(cmd(1,"ON",1),nowMs,epoch);CHECK(a.result!=reliability::Result::Applied);
        CHECK(!f.p1.level && f.p1.highWrites==0);CHECK(f.c.first.latched);
        a=f.c.execute(cmd(2,"ON",2),nowMs,epoch);CHECK(a.result==reliability::Result::Applied);CHECK(f.p2.level);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();f.p1.expireInStart=true;
        auto a=f.c.execute(cmd(1,"ON",1),nowMs,epoch);CHECK(a.result!=reliability::Result::Applied);
        CHECK(f.p1.highWrites==0 && !f.p1.level);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();f.p1.storeOk=false;
        auto a=f.c.execute(cmd(1,"ON",1),nowMs,epoch);CHECK(a.result!=reliability::Result::Applied);CHECK(f.p1.highWrites==0);
        f.c.execute(cmd(2,"ON",2),nowMs,epoch);CHECK(f.p2.level);
        f.p2.storeOk=false;f.c.execute(cmd(3,"OFF",2),nowMs,epoch);CHECK(!f.p2.level);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();nowMs+=dual_demo::LEASE_MS-10000;f.healthy();
        f.c.execute(cmd(1,"ON",2),nowMs,epoch);CHECK(f.p2.timerMs==10000);
        nowMs+=10000;f.p2.tick();f.healthy();f.c.enforce(nowMs);CHECK(!f.c.armed && !f.p2.level);
        auto a=f.c.execute(cmd(2,"ON",1),nowMs,epoch);CHECK(a.reason==reliability::Reason::Disarmed);
    }
    nowMs=0xfffffff0U;
    {
        Fixture f;f.arm();f.c.execute(cmd(1,"ON",2),nowMs,epoch);nowMs+=30000;f.p2.tick();f.healthy();f.c.enforce(nowMs);
        CHECK(!f.p2.level && !f.c.second.on);CHECK(f.c.armed);
    }
    nowMs=1000;
    {
        Fixture f;f.arm();f.c.execute(cmd(1,"ON",1),nowMs,epoch);f.c.execute(cmd(2,"ON",2),nowMs,epoch);
        const auto saved1=f.p1.saved,saved2=f.p2.saved;
        Fixture reboot;
        CHECK(reboot.c.first.begin(saved1,true));CHECK(reboot.c.second.begin(saved2,true));
        CHECK(!reboot.c.armed && !reboot.p1.level && !reboot.p2.level);
        reboot.healthy();reboot.arm();const unsigned high1=reboot.p1.highWrites,high2=reboot.p2.highWrites;
        reboot.c.execute(cmd(1,"ON",1),nowMs,epoch);reboot.c.execute(cmd(2,"ON",2),nowMs,epoch);
        CHECK(reboot.p1.highWrites==high1 && reboot.p2.highWrites==high2);
    }
    std::string json;serializeJson(fixtures,json);std::puts(json.c_str());
    std::fprintf(stderr,"PASS: %u dual-controller cutoff, routing, duplicate, cooldown, lease, storage, reboot and independent-fault checks.\n",checks);
}
