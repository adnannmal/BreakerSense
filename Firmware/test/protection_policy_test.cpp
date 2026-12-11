#include "protection_policy.h"
#include "protection_limits.h"
#include <cstdio>
#include <cstdlib>
unsigned checks=0;
#define CHECK(x) do{++checks;if(!(x)){std::fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x);std::exit(1);}}while(0)
using reliability::Reason;
reliability::Reading reading(float watts=20,float amps=0.2f,float volts=120){
    reliability::Reading r;r.power=watts;r.current=amps;r.voltage=volts;r.energy=1;r.frequency=60;r.powerFactor=0.9f;return r;
}
protection_policy::Config config(){protection_policy::Config c;c.configured=true;c.currentMax=1;c.powerMax=50;c.voltageMax=135;c.voltageMin=100;c.delayMs=3000;return c;}
int main(){
    // The default public fixture has deliberately low, fixed demonstration limits.
    const auto lamp=protection_limits::channel(1),lionel=protection_limits::channel(2);
    CHECK(lamp.valid());CHECK(lionel.valid());
    CHECK(lamp.powerMax==75.0f);CHECK(lionel.powerMax==12.0f);
    CHECK(lamp.delayMs==3000);CHECK(lionel.delayMs==3000);
    CHECK(isnan(lamp.currentMax)&&isnan(lamp.voltageMin)&&isnan(lamp.voltageMax));
    CHECK(isnan(lionel.currentMax)&&isnan(lionel.voltageMin)&&isnan(lionel.voltageMax));
    CHECK(!protection_limits::channel(0).valid());CHECK(!protection_limits::channel(3).valid());
    protection_policy::Policy lampFixture(lamp),lionelFixture(lionel);
    CHECK(lampFixture.beforeOn(reading(60.7f),true)==Reason::None);
    CHECK(lampFixture.beforeOn(reading(24.8f),true)==Reason::None);
    CHECK(lampFixture.beforeOn(reading(76),true)==Reason::OverPower);
    CHECK(lionelFixture.beforeOn(reading(6.8f),true)==Reason::None);
    CHECK(lionelFixture.beforeOn(reading(28.6f),true)==Reason::OverPower);
    protection_policy::Policy empty;CHECK(empty.beforeOn(reading(),true)==Reason::Configuration);
    auto c=config();CHECK(c.valid());
    for(unsigned metric=0;metric<4;++metric){
        protection_policy::Policy policy(c);auto r=reading();
        const Reason expected[]={Reason::OverCurrent,Reason::OverVoltage,Reason::UnderVoltage,Reason::OverPower};
        if(metric==0)r.current=2;if(metric==1)r.voltage=140;if(metric==2)r.voltage=90;if(metric==3)r.power=60;
        CHECK(policy.sample(false,r,true,0).reason==Reason::None);
        CHECK(policy.beforeOn(r,true)==expected[metric]);
        CHECK(policy.sample(true,r,true,1000).reason==Reason::None);
        CHECK(policy.sample(true,r,true,1000).reason==Reason::None);
        CHECK(policy.sample(true,r,true,3999).reason==Reason::None);
        auto trip=policy.sample(true,r,true,4000);CHECK(trip.reason==expected[metric]);
        if(metric==0){CHECK(trip.measured.current==2);CHECK(trip.limit.current==1);CHECK(isnan(trip.measured.power));}
        if(metric==1){CHECK(trip.measured.voltage==140);CHECK(trip.limit.voltage==135);}
        if(metric==2){CHECK(trip.measured.voltage==90);CHECK(trip.limit.voltage==100);}
        if(metric==3){CHECK(trip.measured.power==60);CHECK(trip.limit.power==50);CHECK(isnan(trip.measured.current));}
        CHECK(!policy.canReset(r,true));CHECK(policy.canReset(reading(),true));
    }
    {
        protection_policy::Policy p(c);auto high=reading(60);
        CHECK(p.sample(true,high,true,1000).reason==Reason::None);
        CHECK(p.sample(true,reading(),true,2500).reason==Reason::None); // Good sample restarts the continuous-breach delay.
        CHECK(p.sample(true,high,true,4000).reason==Reason::None);
        CHECK(p.sample(true,high,true,6500).reason==Reason::None);
        CHECK(p.sample(true,high,true,7000).reason==Reason::OverPower);
    }
    {
        protection_policy::Policy p(c);
        CHECK(p.sample(true,reading(60),true,1000).reason==Reason::None);
        CHECK(p.sample(true,reading(20,2),true,4000).reason==Reason::None); // Power delay cannot transfer to current.
        CHECK(p.sample(true,reading(20,2),true,7000).reason==Reason::OverCurrent);
    }
    {
        c.delayMs=0;protection_policy::Policy p(c);
        CHECK(p.sample(true,reading(60),true,1000).reason==Reason::OverPower);
        CHECK(p.sample(true,reading(),false,1001).reason==Reason::Sensor);
        CHECK(p.beforeOn(reading(),false)==Reason::Sensor);
        auto nan=reading();nan.power=NAN;CHECK(p.sample(true,nan,true,1002).reason==Reason::Sensor);
        CHECK(!p.canReset(reading(49),true));CHECK(p.canReset(reading(47.5f),true));
        CHECK(!p.canReset(reading(20,0.96f),true));CHECK(!p.canReset(reading(20,0.2f,104),true));
    }
    {
        c=config();protection_policy::Policy p(c);
        CHECK(p.sample(true,reading(60),true,1000).reason==Reason::None);
        CHECK(p.sample(true,reading(60),true,7500).reason==Reason::Sensor);
        protection_policy::Policy wrap(c);
        CHECK(wrap.sample(true,reading(60),true,0xfffffff0u).reason==Reason::None);
        CHECK(wrap.sample(true,reading(60),true,uint32_t(0xfffffff0u+3000u)).reason==Reason::OverPower);
    }
    {
        auto bad=config();bad.currentMax=INFINITY;CHECK(!bad.valid());
        bad=config();bad.voltageMin=130;CHECK(!bad.valid()); // Unreachable reset band.
        bad=config();bad.delayMs=60001;CHECK(!bad.valid());
        bad=config();bad.currentMax=0;CHECK(!bad.valid());
        bad=config();bad.currentMax=bad.powerMax=bad.voltageMin=bad.voltageMax=NAN;CHECK(!bad.valid());
        auto powerOnly=bad;powerOnly.powerMax=50;CHECK(powerOnly.valid());
        protection_policy::Policy p(powerOnly);CHECK(p.beforeOn(reading(),true)==Reason::None);
        CHECK(p.sample(false,reading(100),true,1000).reason==Reason::None);
    }
    std::printf("PASS: %u local protection limit, delay, hysteresis, independent-metric, bad-reading and rollover checks.\n",checks);
}
