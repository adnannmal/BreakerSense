#pragma once
#include "reliability.h"
#include <stdio.h>

// Control-task-only durable state. GPIO OFF always precedes an NVS write.
// An active marker is committed BEFORE GPIO ON, so interrupted writes/reboots
// conservatively restore a latch rather than losing an in-progress shutdown.
namespace fault_journal {
constexpr unsigned CAPACITY = 16;
constexpr uint32_t MAGIC = 0x42534639;
enum class Kind : uint8_t { Trip, Reset };
struct Context {
    uint64_t boot = 0, uptime = 0;
    uint32_t epoch = 0;
    bool outputOff = true;
    reliability::Reading measured, limit;
};
struct Event {
    char id[49] = {};
    Context context;
    reliability::Reason reason = reliability::Reason::None;
    uint8_t channel = 0;
    Kind kind = Kind::Trip;
    bool blocked = false;
};
struct Channel {
    bool active = false, latched = false;
    reliability::Reason reason = reliability::Reason::None;
    char eventId[49] = {};
};
struct Journal {
    uint32_t magic = MAGIC, version = 1;
    uint64_t serial = 0;
    Channel channels[2];
    uint32_t count = 0;
    Event events[CAPACITY];
    uint32_t checksum = 0;
};
inline uint32_t checksum(const Journal &j) {
    const auto *p = reinterpret_cast<const uint8_t *>(&j);
    uint32_t hash = 2166136261UL;
    for (size_t i=0; i<offsetof(Journal, checksum); ++i) hash=(hash^p[i])*16777619UL;
    return hash;
}
inline bool valid(const Journal &j) {
    if(j.magic!=MAGIC || j.version!=1 || j.count>CAPACITY || j.checksum!=checksum(j))return false;
    for(unsigned i=0;i<j.count;++i)
        if(!j.events[i].id[0] || j.events[i].id[48] || j.events[i].channel<1 || j.events[i].channel>2)return false;
    return true;
}
struct Storage { virtual ~Storage()=default; virtual bool save(const Journal&)=0; };
class Store {
    Storage &storage;
    Journal state;
    bool commit(Journal &next) {
        next.checksum=checksum(next);
        if(!storage.save(next)){ready=false;return false;}
        state=next;return true;
    }
    bool append(Journal &next,unsigned channel,Kind kind,reliability::Reason why,const Context &ctx) {
        if(next.count>=CAPACITY || next.serial==UINT64_MAX)return false;
        Event event;
        event.channel=static_cast<uint8_t>(channel);event.kind=kind;event.reason=why;event.context=ctx;
        snprintf(event.id,sizeof(event.id),"e-%016llx-%016llx-%u",
            static_cast<unsigned long long>(ctx.boot),static_cast<unsigned long long>(++next.serial),channel);
        next.events[next.count++]=event;
        memcpy(next.channels[channel-1].eventId,event.id,sizeof(event.id));
        return true;
    }
public:
    bool ready=false;
    explicit Store(Storage &s):storage(s){}
    bool begin(const Journal &loaded,bool found,bool readable,const Context &boot) {
        ready=false;
        if(!readable || (found && !valid(loaded)))return false; // Never silently erase corrupt history.
        Journal next=found ? loaded:Journal{};
        for(unsigned i=0;i<2;++i)if(next.channels[i].active){
            auto &ch=next.channels[i];ch.active=false;
            if(!ch.latched){
                ch.latched=true;ch.reason=reliability::Reason::Interrupted;
                if(!append(next,i+1,Kind::Trip,ch.reason,boot))return false;
            }
        }
        ready=true;return commit(next);
    }
    const Channel &channel(unsigned n) const {return state.channels[n-1];}
    unsigned pending() const {return state.count;}
    bool blocked() const {return state.count && state.events[0].blocked;}
    bool canStart() const {return ready && !blocked() && state.count<=CAPACITY-2;}
    reliability::Reason restored(unsigned n) const {
        return !ready ? reliability::Reason::Storage:
            channel(n).latched ? channel(n).reason:reliability::Reason::None;
    }
    reliability::Reason prepareOn(unsigned n) {
        if(n<1 || n>2)return reliability::Reason::Channel;
        if(!ready)return reliability::Reason::Storage;
        if(channel(n).latched)return reliability::Reason::Latched;
        if(!canStart())return reliability::Reason::Reporting;
        if(channel(n).active)return reliability::Reason::None;
        Journal next=state;next.channels[n-1].active=true;
        return commit(next) ? reliability::Reason::None:reliability::Reason::Storage;
    }
    bool stopped(unsigned n,bool latched,reliability::Reason why,const Context &ctx) {
        if(!ready || n<1 || n>2)return false;
        const auto &old=channel(n);
        if(old.latched && !latched)return false; // Only explicit reset() can clear a persisted latch.
        if(!old.active && old.latched==latched)return true;
        Journal next=state;auto &ch=next.channels[n-1];ch.active=false;
        if(latched && !ch.latched){
            ch.latched=true;ch.reason=why;
            if(!append(next,n,Kind::Trip,why,ctx)){ready=false;return false;}
        }
        return commit(next);
    }
    bool reset(unsigned n,const Context &ctx) {
        if(!ready || n<1 || n>2 || channel(n).active)return false;
        if(!channel(n).latched)return true;
        Journal next=state;auto &ch=next.channels[n-1];
        if(!append(next,n,Kind::Reset,ch.reason,ctx))return false;
        ch.latched=false;ch.reason=reliability::Reason::None;
        return commit(next); // A failed save leaves the original latch set.
    }
    bool head(Event &event) const {
        if(!ready || !state.count || blocked())return false;
        event=state.events[0];return true;
    }
    bool confirm(const char *id) {
        if(!ready || !state.count || strcmp(state.events[0].id,id))return false;
        Journal next=state;
        for(unsigned i=1;i<next.count;++i)next.events[i-1]=next.events[i];
        next.events[--next.count]=Event{};return commit(next);
    }
    bool reject(const char *id) {
        if(!ready || !state.count || strcmp(state.events[0].id,id))return false;
        Journal next=state;next.events[0].blocked=true;return commit(next);
    }
};
inline const char *code(reliability::Reason r) {
    switch(r){
    case reliability::Reason::Sensor:return "SENSOR_FAILURE";
    case reliability::Reason::OverCurrent:return "OVER_CURRENT";
    case reliability::Reason::OverVoltage:return "OVER_VOLTAGE";
    case reliability::Reason::UnderVoltage:return "UNDER_VOLTAGE";
    case reliability::Reason::OverPower:return "OVER_POWER";
    default:return "OTHER";
    }
}
inline const char *shortReason(reliability::Reason r) {
    switch(r){
    case reliability::Reason::None:return "NONE";
    case reliability::Reason::Sensor:return "SENSOR FAILURE";
    case reliability::Reason::Network:return "WIFI LOST";
    case reliability::Reason::Server:return "BACKEND STALE";
    case reliability::Reason::Clock:return "CLOCK LOST";
    case reliability::Reason::Interrupted:return "RESTART DURING ON";
    case reliability::Reason::Storage:return "STORAGE ERROR";
    case reliability::Reason::Configuration:return "LIMITS NOT CONFIGURED";
    case reliability::Reason::Gpio:return "GPIO ERROR";
    case reliability::Reason::OverCurrent:return "OVER CURRENT";
    case reliability::Reason::OverVoltage:return "OVER VOLTAGE";
    case reliability::Reason::UnderVoltage:return "UNDER VOLTAGE";
    case reliability::Reason::OverPower:return "OVER POWER";
    default:return "CONTROLLER FAULT";
    }
}
} // namespace fault_journal
