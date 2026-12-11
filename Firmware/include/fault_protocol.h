#pragma once
#include "fault_journal.h"
#include "device_protocol.h"
namespace fault_protocol {
enum class Receipt { Retry, Confirmed, Rejected };
inline void values(JsonObject out,const reliability::Reading &r) {
    if(isfinite(r.current) && r.current>=0 && r.current<=200)out["current_a"]=r.current;
    if(isfinite(r.voltage) && r.voltage>=0 && r.voltage<=400)out["voltage_v"]=r.voltage;
    if(isfinite(r.power) && r.power>=0 && r.power<=50000)out["power_w"]=r.power;
}
inline void event(JsonDocument &body,const fault_journal::Event &e) {
    auto item=body["events"].to<JsonArray>().add<JsonObject>();
    item["event_id"]=JsonString(e.id);item["channel_index"]=e.channel;
    item["event_type"]=e.kind==fault_journal::Kind::Trip ? "FAULT_TRIPPED":"FAULT_RESET";
    item["fault_code"]=fault_journal::code(e.reason);
    item["reported_output_state"]=e.context.outputOff ? "OFF":"UNKNOWN";
    item["latched"]=e.kind==fault_journal::Kind::Trip;
    item["reason"]=reliability::reasonText(e.reason);
    char boot[17];snprintf(boot,sizeof(boot),"%016llx",static_cast<unsigned long long>(e.context.boot));
    item["boot_id"]=JsonString(boot);item["uptime_ms"]=e.context.uptime;
    item["occurred_at"]=nullptr;
    if(e.context.epoch>=1700000000){
        const time_t at=e.context.epoch;tm utc{};char stamp[25];
#ifdef _WIN32
        const bool converted=gmtime_s(&utc,&at)==0;
#else
        const bool converted=gmtime_r(&at,&utc)!=nullptr;
#endif
        if(converted && strftime(stamp,sizeof(stamp),"%Y-%m-%dT%H:%M:%S.000Z",&utc))item["occurred_at"]=JsonString(stamp);
    }
    values(item["measured"].to<JsonObject>(),e.context.measured);
    values(item["limit"].to<JsonObject>(),e.context.limit);
    // No protection_config_version is invented: threshold/config work is a separate milestone.
}
inline Receipt receipt(JsonDocument &body,const char *controller,const char *id) {
    if(!device_protocol::envelope(body,controller) || !body["results"].is<JsonArray>() || body["results"].size()!=1)return Receipt::Retry;
    const JsonObjectConst result=body["results"][0].as<JsonObjectConst>();
    if(strcmp(result["event_id"] | "",id))return Receipt::Retry;
    const char *status=result["result"] | "";
    if(!strcmp(status,"ACCEPTED") || !strcmp(status,"DUPLICATE"))return Receipt::Confirmed;
    if(!strcmp(status,"INVALID") || !strcmp(status,"CONFLICT"))return Receipt::Rejected;
    return Receipt::Retry;
}
} // namespace fault_protocol
