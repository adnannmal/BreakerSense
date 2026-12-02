#include <assert.h>
#include <stdio.h>
#include <initializer_list>
#include "wifi_fallback.h"
#include "dual_demo.h"
using wifi_fallback::Network;
using wifi_fallback::Selector;
static unsigned checks=0;
#define CHECK(condition) do { ++checks; assert(condition); } while(0)

struct Hardware:reliability::Hardware {
    bool high=false;
    bool output(bool on) override{high=on;return true;}
    bool save(const reliability::Journal&) override{return true;}
};

int main(){
    Selector startup;
    CHECK(startup.update(50000,false)==Network::None);
    CHECK(startup.begin(100,true)==Network::Home);
    CHECK(startup.update(20099,false)==Network::None);
    CHECK(startup.update(20100,false)==Network::Hotspot);
    CHECK(startup.update(40099,false)==Network::None);
    CHECK(startup.update(40100,false)==Network::Home);
    CHECK(startup.update(60100,false)==Network::Hotspot);

    // A working home or hotspot is retained; there are no periodic disconnects.
    for(bool backup:{false,true}){
        Selector s;CHECK(s.begin(0,backup)==Network::Home);
        if(backup)CHECK(s.update(20000,false)==Network::Hotspot);
        for(uint32_t now=20001;now<100000;now+=4999)CHECK(s.update(now,true)==Network::None);
        CHECK(s.current()==(backup ? Network::Hotspot:Network::Home));
        CHECK(s.update(100000,false)==Network::Home);
        CHECK(s.update(119999,false)==Network::None);
        CHECK(s.update(120000,false)==(backup ? Network::Hotspot:Network::Home));
    }
    Selector single;CHECK(single.begin(0,false)==Network::Home);
    CHECK(single.update(20000,false)==Network::Home);
    CHECK(single.update(40000,false)==Network::Home);
    Selector rollover;const uint32_t nearWrap=0xfffffff0U;
    CHECK(rollover.begin(nearWrap,true)==Network::Home);
    CHECK(rollover.update(uint32_t(nearWrap+19999U),false)==Network::None);
    CHECK(rollover.update(uint32_t(nearWrap+20000U),false)==Network::Hotspot);
    // A delayed network task schedules one attempt, never a catch-up retry storm.
    CHECK(rollover.update(200000,false)==Network::Home);
    CHECK(rollover.update(200001,false)==Network::None);

    // Simulate two healthy armed channels losing Wi-Fi. Failover scheduling
    // cannot bypass their existing health guards or restore an old ON state.
    Hardware a,b;dual_demo::Controller demo(a,b);
    for(auto *c:{&demo.first,&demo.second}){
        reliability::Journal j;j.checksum=reliability::checksum(j);CHECK(c->begin(j,true));
        c->wifi=c->clock=c->meterOk=c->runtimeReady=true;
        c->sensorAt=c->telemetryAt=c->pollAt=100;
        c->telemetrySeen=c->pollSeen=true;
    }
    CHECK(demo.arm(100));
    demo.first.on=demo.second.on=true;a.high=b.high=true;
    demo.first.wifi=demo.second.wifi=false;demo.enforce(101);
    CHECK(!a.high && !b.high && !demo.first.on && !demo.second.on);
    Selector fallback;fallback.begin(101,true);
    for(uint32_t now=102;now<80000;now+=1000){
        fallback.update(now,now>=41000);
        CHECK(!a.high && !b.high && !demo.first.on && !demo.second.on);
    }
    printf("PASS: %u home-first, hotspot, retry, stable-link, rollover and output-safety assertions.\n",checks);
}
