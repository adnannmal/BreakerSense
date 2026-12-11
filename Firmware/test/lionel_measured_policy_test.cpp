#include <initializer_list>
#include "protection_policy.h"
#include <cstdio>
#include <cstdlib>
using reliability::Reason;
unsigned checks=0;
#define CHECK(x) do { ++checks; if(!(x)) { std::fprintf(stderr,"FAIL line %d: %s\n",__LINE__,#x); std::exit(1); } } while(0)
reliability::Reading r(float power) {
    reliability::Reading v; v.voltage=118;v.current=0.33f;v.power=power;
    v.energy=0.035f;v.frequency=60;v.powerFactor=0.29f;return v;
}
int main() {
    protection_policy::Config c;c.configured=true;c.powerMax=8;c.delayMs=3000;
    CHECK(c.valid());
    const float idle[] = {6.20f, 6.20f, 6.20f, 6.20f, 6.20f, 6.20f};
    const float half[] = {9.80f, 9.80f, 9.70f, 9.70f, 9.80f, 9.70f};
    const float full[] = {11.10f, 11.10f, 11.00f, 11.00f, 11.10f, 11.00f};
    protection_policy::Policy idlePolicy(c);
    unsigned at=0;
    for(float power:idle) {
        CHECK(idlePolicy.beforeOn(r(power),true)==Reason::None);
        CHECK(idlePolicy.canReset(r(power),true));
        CHECK(idlePolicy.sample(true,r(power),true,at).reason==Reason::None);
        at+=3000;
    }
    for(const float* values : {half, full}) {
        protection_policy::Policy loaded(c);
        CHECK(loaded.sample(true,r(values[0]),true,1000).reason==Reason::None);
        CHECK(loaded.sample(true,r(values[0]),true,1000).reason==Reason::None);
        auto trip=loaded.sample(true,r(values[1]),true,4000);
        CHECK(trip.reason==Reason::OverPower);
        CHECK(trip.limit.power==8);
        CHECK(trip.measured.power==values[1]);
        CHECK(!loaded.canReset(r(values[1]),true));
        CHECK(loaded.canReset(r(0),true));
    }
    protection_policy::Policy boundary(c);
    CHECK(!boundary.canReset(r(7.61f),true));
    CHECK(boundary.canReset(r(7.60f),true));
    std::printf("PASS: %u checks using measured idle/half/full power values; proposed 8 W limit, 3000 ms breach delay, 7.6 W reset band.\n",checks);
    std::puts("Software replay at nominal 3-second fresh-sample spacing; not measured physical trip timing. Installed firmware unchanged.");
}
