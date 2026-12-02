#include "device_protocol.h"
#include <cstdio>
#include <cstdlib>
#include <string>
using namespace device_protocol;
unsigned checks=0;
#define CHECK(x) do { ++checks; if(!(x)) { std::fprintf(stderr,"FAIL %d: %s\n",__LINE__,#x); std::exit(1); } } while(0)
int main() {
    Snapshot s{};s.sequence=1025;s.epoch=static_cast<uint32_t>(time(nullptr));s.valid=true;
    s.outputOn=false;s.parkedSecondLow=true;
    s.reading.voltage=120;s.reading.current=.5;s.reading.power=60;
    s.reading.energy=1;s.reading.frequency=60;s.reading.powerFactor=1;
    JsonDocument body, fixtures;
    telemetry(body,s,"pzem-v1-reliable-4-park2");
    CHECK(body["channels"].size()==2);
    CHECK(body["channels"][0]["sensor_ok"]==true);
    CHECK(body["channels"][0]["power_w"].as<float>()==60);
    CHECK(body["channels"][1].size()==3);
    CHECK(body["channels"][1]["channel_index"]==2);
    CHECK(body["channels"][1]["sensor_ok"]==false);
    CHECK(body["channels"][1]["reported_output_state"]=="OFF");
    CHECK(body["channels"][1]["power_w"].isNull());
    CHECK(body["channels"][1]["voltage_v"].isNull());
    fixtures["valid"]=body;
    body.clear();s.valid=false;s.sequence++;
    telemetry(body,s,"pzem-v1-reliable-4-park2");
    CHECK(body["channels"][0].size()==3);CHECK(body["channels"][1].size()==3);
    fixtures["fault"]=body;
    body.clear();s.parkedSecondLow=false;s.sequence++;
    telemetry(body,s,"pzem-v1-reliable-4-park2");
    CHECK(body["channels"][1]["reported_output_state"]=="ON");
    fixtures["unexpected_high"]=body;
    JsonDocument reply;
    CHECK(!deserializeJson(reply,"{\"sequence\":1025,\"duplicate\":false,\"channels\":[{\"channel_index\":1,\"result\":\"STORED\"},{\"channel_index\":2,\"result\":\"STATUS_ONLY\"}]}"));
    CHECK(telemetryResult(reply,1025,true,1));CHECK(telemetryResult(reply,1025,false,2));
    CHECK(!telemetryResult(reply,1025,true,2));CHECK(!telemetryResult(reply,1026,false,2));
    reply["channels"][1]["channel_index"]="2";CHECK(!telemetryResult(reply,1025,false,2));
    reply["channels"].as<JsonArray>().remove(1);CHECK(!telemetryResult(reply,1025,false,2));
    std::string json;serializeJson(fixtures,json);std::puts(json.c_str());
    std::fprintf(stderr,"PASS: %u parked-channel protocol assertions.\n",checks);
}
