#pragma once
#include "remote_control.h"
#include "fault_protocol.h"

namespace remote_protocol {
struct Update {
    enum Kind : uint8_t { Name, Config } kind=Name;
    unsigned channel=0;
    uint32_t version=0;
    protection_policy::Config limits;
    char name[33]={};
};
inline bool decode(JsonObjectConst item,Update &out) {
    if(!item["channel_index"].is<unsigned>() || !item["version"].is<uint32_t>() ||
       !item["settings"].is<JsonObjectConst>())return false;
    out=Update{};out.kind=Update::Config;
    out.channel=item["channel_index"].as<unsigned>();out.version=item["version"].as<uint32_t>();
    if(out.channel<1||out.channel>2||!out.version||out.version>1000000000)return false;
    out.limits.configured=true;
    for(JsonPairConst entry:item["settings"].as<JsonObjectConst>()){
        const char *key=entry.key().c_str();const auto v=entry.value();
        if(v.is<bool>()||!v.is<float>()||!isfinite(v.as<float>()))return false;
        const float number=v.as<float>();
        if(!strcmp(key,"current_a_max"))out.limits.currentMax=number;
        else if(!strcmp(key,"power_w_max"))out.limits.powerMax=number;
        else if(!strcmp(key,"voltage_v_min"))out.limits.voltageMin=number;
        else if(!strcmp(key,"voltage_v_max"))out.limits.voltageMax=number;
        else if(!strcmp(key,"trip_delay_ms")){
            if(number<0||number>60000||floorf(number)!=number)return false;
            out.limits.delayMs=static_cast<uint32_t>(number);
        }else return false;
    }
    return remote_control::validLimits(out.limits);
}
inline void event(JsonDocument &body,const remote_control::ConfigAck &e){
    auto item=body["events"].to<JsonArray>().add<JsonObject>();
    item["event_id"]=JsonString(e.id);item["channel_index"]=e.channel;
    item["event_type"]=e.applied ? "PROTECTION_CONFIG_APPLIED":"PROTECTION_CONFIG_REJECTED";
    item["protection_config_version"]=e.version;
    item["reported_output_state"]=e.outputOff ? "OFF":"ON";
    if(e.reason[0])item["reason"]=JsonString(e.reason);
    char boot[17];snprintf(boot,sizeof(boot),"%016llx",static_cast<unsigned long long>(e.boot));
    item["boot_id"]=JsonString(boot);item["uptime_ms"]=e.uptime;
    item["occurred_at"]=nullptr;
    if(e.epoch>=1700000000){
        const time_t at=e.epoch;tm utc{};char stamp[25];
#ifdef _WIN32
        const bool converted=gmtime_s(&utc,&at)==0;
#else
        const bool converted=gmtime_r(&at,&utc)!=nullptr;
#endif
        if(converted&&strftime(stamp,sizeof(stamp),"%Y-%m-%dT%H:%M:%S.000Z",&utc))item["occurred_at"]=JsonString(stamp);
    }
}
} // namespace remote_protocol
