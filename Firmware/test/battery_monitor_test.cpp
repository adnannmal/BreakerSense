#include <cassert>
#include <cstdio>
#include <cstring>
#include <string>
#include "battery_monitor.h"
#include "oled_pages.h"
#include "device_protocol.h"
int main() {
    using namespace battery_monitor;
    Monitor m;
    assert(!m.reading().valid);
    for(unsigned n=0;n<15;++n)m.update(1900,n*25);
    assert(!m.reading().valid);
    m.update(1900,375);
    assert(m.reading().fresh(400));
    assert(fabs(m.reading().voltage-3.8f)<0.001f);
    assert(m.reading().percentage==55);
    assert(!m.reading().fresh(5375));
    for(unsigned n=0;n<16;++n)m.update(2000,400+n*25);
    assert(fabs(m.reading().voltage-3.84f)<0.001f); // filters abrupt load changes
    m.update(0,900);assert(!m.reading().valid);
    m.update(2500,925);assert(!m.reading().valid);
    for(unsigned n=0;n<16;++n)m.update(1500,950+n*25);
    assert(m.reading().percentage==0 && m.reading().valid); // real low reading vs absent
    for(int mv=2800,last=0;mv<=4300;++mv){int p=percent(float(mv)/1000);assert(p>=last && p<=100);last=p;}
    Reading roll;roll.valid=true;roll.at=0xfffffff0u;
    assert(roll.fresh(20));assert(!roll.fresh(6000));
    device_protocol::Snapshot s{};s.batteryReported=true;s.battery=m.reading();
    s.sequence=11;s.valid=false;s.outputOn=false;
    JsonDocument body;device_protocol::telemetry(body,s,"pzem-v1-dual-demo-8",1400);
    assert(body["battery"]["available"]==true);
    assert(body["battery"]["estimated_percent"]==0);
    assert(!body["channels"][0]["power_w"].is<float>());
    std::string encoded;serializeJson(body,encoded);puts(encoded.c_str());
    body.clear();device_protocol::telemetry(body,s,"pzem-v1-dual-demo-8",7000);
    assert(body["battery"]["available"]==false);
    assert(body["battery"]["voltage_v"].isNull());
    oled_pages::Status status;status.at=1400;status.batteryReported=true;status.battery=m.reading();
    auto page=oled_pages::render(2,status,1400);
    assert(strstr(page.lines[2],"Batt ~0% 3.000V"));
    status.at=7000;page=oled_pages::render(2,status,7000);
    assert(strstr(page.lines[2],"unavailable"));
    puts("PASS: battery divider, filter, validation, expiry, rollover, telemetry and OLED");
}
