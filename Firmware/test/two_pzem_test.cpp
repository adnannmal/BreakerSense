#include "device_protocol.h"
#include "meter_sampling.h"
#include "oled_pages.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
unsigned checks = 0;
#define CHECK(x) do { ++checks; if (!(x)) { std::fprintf(stderr,"FAIL line %d: %s\n",__LINE__,#x); std::exit(1); } } while(0)
reliability::Reading reading(float voltage, float power, float current, float energy) {
    reliability::Reading r;
    r.voltage=voltage; r.current=current; r.power=power; r.energy=energy;
    r.frequency=60; r.powerFactor=1; return r;
}
struct Meter {
    reliability::Reading r;
    int calls=0, fail=-1;
    float get(float value) { return calls++ == fail ? NAN : value; }
    float voltage() { return get(r.voltage); } float current() { return get(r.current); }
    float power() { return get(r.power); } float energy() { return get(r.energy); }
    float frequency() { return get(r.frequency); } float pf() { return get(r.powerFactor); }
};
struct Hardware : reliability::Hardware {
    bool state=false;
    bool save(const reliability::Journal&) override { return true; }
    bool output(bool on) override { state=on; return true; }
};
int main() {
    Meter first, second;
    first.r=reading(120,60,.5,1); second.r=reading(121,23,.2,.2);
    reliability::Reading primary, candidate;
    CHECK(meter_sampling::read(first,primary)); CHECK(first.calls==6);
    CHECK(meter_sampling::read(second,candidate)); CHECK(second.calls==6);
    CHECK(primary.power==60 && candidate.power==23);
    for (int failure=0; failure<6; ++failure) {
        second.calls=0; second.fail=failure;
        CHECK(!meter_sampling::read(second,candidate));
        CHECK(second.calls==failure+1); CHECK(primary.power==60);
    }
    second.calls=0; second.fail=-1;
    CHECK(meter_sampling::read(second,candidate));
    meter_sampling::Sample cached;
    CHECK(!cached.fresh(0)); cached.update(candidate,true,10000);
    CHECK(cached.fresh(16499)); CHECK(!cached.fresh(16500));
    cached.update(candidate,false,17000); CHECK(!cached.fresh(17001));
    CHECK(!isfinite(cached.reading.power));
    cached.update(candidate,true,0xfffffff0U); CHECK(cached.fresh(20));
    CHECK(!cached.fresh(uint32_t(0xfffffff0U+6500)));
    candidate.power=NAN; cached.update(candidate,true,20000); CHECK(!cached.fresh(20000));

    device_protocol::Snapshot s{};
    s.sequence=2001; s.epoch=static_cast<uint32_t>(time(nullptr));
    s.reading=first.r; s.valid=true; s.secondReading=second.r; s.secondValid=true;
    JsonDocument fixtures, body;
    auto packet=[&](const char* name) {
        body.clear(); device_protocol::telemetry(body,s,"pzem-v1-reliable-5-two-pzem");
        CHECK(body["channels"].size()==2);
        CHECK(body["channels"][0]["channel_index"]==1);
        CHECK(body["channels"][1]["channel_index"]==2);
        CHECK(body["channels"][0]["reported_output_state"]=="OFF");
        CHECK(body["channels"][1]["reported_output_state"]=="OFF");
        CHECK(body["channels"][0].size()==(s.valid ? 10 : 3));
        CHECK(body["channels"][1].size()==(s.secondValid ? 10 : 3));
        fixtures[name]=body; ++s.sequence;
    };
    packet("both_valid");
    CHECK(body["channels"][0]["power_w"]==60);
    CHECK(body["channels"][1]["power_w"]==23);
    CHECK(body["channels"][1]["voltage_v"]==121);
    s.valid=false; s.secondReading.power=31; packet("primary_fault");
    CHECK(body["channels"][0]["power_w"].isNull());
    CHECK(body["channels"][1]["power_w"]==31);
    s.valid=true; s.reading.power=61; s.secondValid=false; packet("secondary_fault");
    CHECK(body["channels"][0]["power_w"]==61);
    CHECK(body["channels"][1]["power_w"].isNull());
    s.valid=false; packet("both_fault");
    s.valid=true; s.secondValid=true; s.reading.power=62; s.secondReading.power=24;
    packet("recovered");
    s.valid=false; s.secondReading.power=0; s.secondReading.current=0;
    s.secondReading.powerFactor=0; packet("secondary_zero");
    CHECK(body["channels"][1]["sensor_ok"]==true);
    CHECK(body["channels"][1]["power_w"]==0);

    oled_pages::Status display;
    display.at=display.sensorAt=display.secondSensorAt=10000;
    display.meter=display.secondMeter=display.dualMeters=true;
    display.reading=first.r; display.secondReading=second.r;
    auto page=oled_pages::render(0,display,10000);
    CHECK(strstr(page.lines[3],"60.0"));
    page=oled_pages::render(1,display,10000);
    CHECK(strcmp(page.lines[0],"2 MEASUREMENTS")==0);
    CHECK(strstr(page.lines[3],"23.0")); CHECK(strstr(page.lines[1],"121.0"));
    display.secondMeter=false; page=oled_pages::render(1,display,10000);
    CHECK(strstr(page.lines[2],"UNAVAILABLE"));
    page=oled_pages::render(0,display,10000); CHECK(strstr(page.lines[3],"60.0"));
    display.secondMeter=true; display.secondSensorAt=3500;
    page=oled_pages::render(1,display,10000); CHECK(strstr(page.lines[2],"UNAVAILABLE"));
    display.secondSensorAt=10000; display.secondReading=reading(121,0,0,.2);
    page=oled_pages::render(1,display,10000); CHECK(strstr(page.lines[2],"0.000 A"));
    page=oled_pages::render(2,display,10000); CHECK(strstr(page.lines[7],"GPIO1:OFF GPIO2:OFF"));
    display.at=20000;
    page=oled_pages::render(1,display,25000); CHECK(strstr(page.lines[0],"STATUS UNAVAILABLE"));

    Hardware hw; reliability::Controller controller(hw,false);
    reliability::Journal journal; journal.checksum=reliability::checksum(journal);
    CHECK(controller.begin(journal,true));
    reliability::Command command;
    strcpy(command.id,"11111111-1111-4111-8111-111111111111");
    strcpy(command.action,"ON"); command.channel=2;
    const auto ack=controller.execute(command,10000,s.epoch);
    CHECK(ack.result==reliability::Result::Rejected);
    CHECK(ack.reason==reliability::Reason::Channel);
    CHECK(!hw.state && !controller.on && !ack.knownChannel);
    body.clear(); device_protocol::acknowledgment(body,ack);
    CHECK(body["reported_output_state"].isNull());
    fixtures["channel2_reject_ack"]=body;
    std::string output; serializeJson(fixtures,output); std::puts(output.c_str());
    std::fprintf(stderr,"PASS: %u two-meter isolation, timeout, stale-data, zero-load, OLED and ON-rejection checks.\n",checks);
}
