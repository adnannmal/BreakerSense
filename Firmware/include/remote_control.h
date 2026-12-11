#pragma once
#include "protection_policy.h"
#include "protection_limits.h"
#ifndef BREAKER_REMOTE_LOCAL
#define BREAKER_REMOTE_LOCAL 0
#endif
#ifndef BREAKER_REMOTE_LOCAL
#define BREAKER_REMOTE_LOCAL 0
#endif
#include <stdio.h>
#include <string.h>
#include <stddef.h>

// Control-task-owned configuration and pause state. Network tasks receive immutable
// copies of acknowledgments; they never change a policy, output or NVS directly.
namespace remote_control {
constexpr uint32_t MAGIC=0x42535243, CONTROL_WATCHDOG_MS=2000, RENEW_MS=500;
struct ConfigAck {
    char id[49]={},reason[80]={};
    uint64_t boot=0,uptime=0;
    uint32_t epoch=0,version=0;
    uint8_t channel=0;
    bool pending=false,applied=false,blocked=false,outputOff=true;
};
struct Channel {
    protection_policy::Config limits;
    uint32_t version=0;
    char name[33]={};
    ConfigAck ack;
};
struct Journal {
    uint32_t magic=MAGIC,format=1,identity=0;
    uint64_t serial=0;
    uint8_t paused=0;
    Channel channels[2];
    uint32_t checksum=0;
};
inline uint32_t hash(const void *data,size_t bytes) {
    const auto *p=static_cast<const uint8_t*>(data);uint32_t value=2166136261UL;
    for(size_t i=0;i<bytes;++i)value=(value^p[i])*16777619UL;
    return value;
}
inline uint32_t checksum(const Journal &j){return hash(&j,offsetof(Journal,checksum));}
inline bool equalValue(float a,float b){return (isnan(a)&&isnan(b)) || a==b;}
inline bool same(const protection_policy::Config &a,const protection_policy::Config &b){
    return a.configured==b.configured && a.delayMs==b.delayMs && equalValue(a.currentMax,b.currentMax) &&
        equalValue(a.powerMax,b.powerMax)&&equalValue(a.voltageMin,b.voltageMin)&&equalValue(a.voltageMax,b.voltageMax);
}
inline bool validLimits(const protection_policy::Config &c){
    return c.valid() && c.delayMs<=60000 &&
        (isnan(c.currentMax)||(c.currentMax>=0.01f&&c.currentMax<=100)) &&
        (isnan(c.powerMax)||(c.powerMax>=1&&c.powerMax<=25000)) &&
        (isnan(c.voltageMin)||(c.voltageMin>=0&&c.voltageMin<=260)) &&
        (isnan(c.voltageMax)||(c.voltageMax>=80&&c.voltageMax<=300));
}
inline void name(char *dest,size_t size,const char *source){
    size_t used=0;
    for(const auto *p=reinterpret_cast<const unsigned char*>(source);*p&&used+1<size;++p)
        if(*p>=32&&*p<=126)dest[used++]=static_cast<char>(*p);
    dest[used]=0;
}
struct Storage {virtual ~Storage()=default;virtual bool save(const Journal&)=0;};
class Store {
    Storage &storage;Journal state;
    bool commit(Journal &next){
        next.checksum=checksum(next);
        if(!storage.save(next)){ready=false;return false;}
        state=next;return true;
    }
public:
    bool ready=false;
    explicit Store(Storage &s):storage(s){}
    bool begin(const Journal &loaded,bool found,bool readable,uint32_t identity){
        ready=false;
        if(!readable || (found&&(loaded.magic!=MAGIC||loaded.format!=1||loaded.checksum!=checksum(loaded)||loaded.paused>3)))return false;
        Journal next=found&&loaded.identity==identity ? loaded:Journal{};
        next.identity=identity;
        for(unsigned i=0;i<2;++i){
            if(!next.channels[i].version){next.channels[i].limits=protection_limits::channel(i+1);snprintf(next.channels[i].name,sizeof(next.channels[i].name),"Breaker %u",i+1);}
            if(!validLimits(next.channels[i].limits)||next.channels[i].name[32])return false;
        }
        ready=true;return commit(next);
    }
    const Channel &channel(unsigned n)const{return state.channels[n-1];}
    bool paused(unsigned n)const{return (state.paused&(1U<<(n-1)))!=0;}
    bool setPaused(unsigned n,bool value){
        if(!ready||n<1||n>2)return false;
        if(paused(n)==value)return true;
        Journal next=state;
        if(value)next.paused|=1U<<(n-1);else next.paused&=~(1U<<(n-1));
        return commit(next);
    }
    bool setName(unsigned n,const char *value){
        if(!ready||n<1||n>2||!value||!*value)return false;
        char clean[33]={};name(clean,sizeof(clean),value);
        if(!clean[0]||!strcmp(clean,channel(n).name))return true;
        Journal next=state;memcpy(next.channels[n-1].name,clean,sizeof(clean));return commit(next);
    }
    bool configured(unsigned n)const{return ready&&channel(n).version>0&&!channel(n).ack.pending&&!channel(n).ack.blocked;}
    // Returns true only when the requested policy is durably installed. A pending
    // acknowledgment is retained until the backend gives its durable event receipt.
    bool apply(unsigned n,uint32_t version,const protection_policy::Config &limits,bool outputOff,
               uint64_t boot,uint64_t uptime,uint32_t epoch){
        if(!ready||n<1||n>2||!version||version>1000000000)return false;
        const auto &old=channel(n);
        if(old.ack.pending)return old.ack.version==version&&old.ack.applied&&same(old.limits,limits);
        if(version<old.version)return false;
        if(state.serial==UINT64_MAX){ready=false;return false;}
        Journal next=state;auto &ch=next.channels[n-1];ConfigAck ack;
        ack.pending=true;ack.channel=n;ack.version=version;ack.boot=boot;ack.uptime=uptime;ack.epoch=epoch;
        ack.outputOff=outputOff;
        snprintf(ack.id,sizeof(ack.id),"c-%016llx-%016llx-%u",static_cast<unsigned long long>(boot),
            static_cast<unsigned long long>(++next.serial),n);
        ack.applied=outputOff&&validLimits(limits)&&(version>old.version||same(old.limits,limits));
        if(!ack.applied)snprintf(ack.reason,sizeof(ack.reason),"%s",!outputOff ? "Switch the breaker OFF before changing limits":!validLimits(limits) ? "Invalid electrical limits":"Version already contains different limits");
        if(ack.applied){ch.limits=limits;ch.version=version;}
        ch.ack=ack;
        return commit(next)&&ack.applied;
    }
    bool confirm(const char *id,bool accepted){
        if(!ready)return false;
        for(unsigned i=0;i<2;++i)if(state.channels[i].ack.pending&&!strcmp(state.channels[i].ack.id,id)){
            Journal next=state;
            if(accepted)next.channels[i].ack.pending=false;else next.channels[i].ack.blocked=true;
            return commit(next);
        }
        return false;
    }
};
inline bool canEnable(bool healthy,bool latched,bool paused,bool configured){return healthy&&!latched&&!paused&&configured;}
inline reliability::Reason validate(const reliability::Command &cmd,const char *boot,uint32_t version,
                                  bool configured,bool latched,const char *fault){
    using reliability::Reason;
    if(!strcmp(cmd.action,"OFF")||!strcmp(cmd.action,"PAUSE"))return Reason::None;
    if(strcmp(cmd.expectedBoot,boot))return Reason::Boot;
    if(!configured)return Reason::Configuration;
    if(!strcmp(cmd.action,"ON")&&cmd.expectedVersion!=version)return Reason::Configuration;
    if(!strcmp(cmd.action,"RECOVER")&&(!latched||!cmd.expectedFault[0]||strcmp(cmd.expectedFault,fault)))return Reason::Recovery;
    return Reason::None;
}
} // namespace remote_control
