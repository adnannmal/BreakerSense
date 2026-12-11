#pragma once
#include "reliability.h"
#ifndef BREAKER_LOCAL_PROTECTION
#define BREAKER_LOCAL_PROTECTION 0
#endif
namespace protection_policy {
// NAN explicitly disables that quantity. A candidate is not ready until the
// operator supplies at least one validated limit and marks it configured.
struct Config {
    bool configured=false;
    float currentMax=NAN,voltageMax=NAN,voltageMin=NAN,powerMax=NAN;
    uint32_t delayMs=1000;
    bool valid() const {
        if(!configured || delayMs>60000)return false;
        auto allowed=[](float v,float lo,float hi){return isnan(v) || (isfinite(v) && v>=lo && v<=hi);};
        if(!allowed(currentMax,0.01f,100) || !allowed(voltageMax,80,300) ||
           !allowed(voltageMin,0,260) || !allowed(powerMax,1,25000))return false;
        if(isnan(currentMax) && isnan(voltageMax) && isnan(voltageMin) && isnan(powerMax))return false;
        // The five-percent reset bands must leave a reachable healthy interval.
        return isnan(voltageMin) || isnan(voltageMax) || voltageMin*1.05f<voltageMax*0.95f;
    }
};
struct Decision {
    reliability::Reason reason=reliability::Reason::None;
    reliability::Reading measured,limit;
};
class Policy {
    Config config;
    bool tracking[4]={},seen=false;
    uint32_t since[4]={},lastAt=0;
    void clear(){for(auto &value:tracking)value=false;seen=false;}
    reliability::Reason violation(const reliability::Reading &r,unsigned i) const {
        using reliability::Reason;
        switch(i){
        case 0:return !isnan(config.currentMax) && r.current>config.currentMax ? Reason::OverCurrent:Reason::None;
        case 1:return !isnan(config.voltageMax) && r.voltage>config.voltageMax ? Reason::OverVoltage:Reason::None;
        case 2:return !isnan(config.voltageMin) && r.voltage<config.voltageMin ? Reason::UnderVoltage:Reason::None;
        default:return !isnan(config.powerMax) && r.power>config.powerMax ? Reason::OverPower:Reason::None;
        }
    }
    Decision decision(reliability::Reason why,const reliability::Reading &r) const {
        Decision d;d.reason=why;
        switch(why){
        case reliability::Reason::OverCurrent:d.measured.current=r.current;d.limit.current=config.currentMax;break;
        case reliability::Reason::OverVoltage:d.measured.voltage=r.voltage;d.limit.voltage=config.voltageMax;break;
        case reliability::Reason::UnderVoltage:d.measured.voltage=r.voltage;d.limit.voltage=config.voltageMin;break;
        case reliability::Reason::OverPower:d.measured.power=r.power;d.limit.power=config.powerMax;break;
        default:break;
        }
        return d;
    }
public:
    explicit Policy(const Config &c=Config{}):config(c){}
    const Config &settings() const{return config;}
    reliability::Reason beforeOn(const reliability::Reading &r,bool fresh) const {
        if(!config.valid())return reliability::Reason::Configuration;
        if(!fresh || !reliability::validReading(r))return reliability::Reason::Sensor;
        for(unsigned i=0;i<4;++i){const auto why=violation(r,i);if(why!=reliability::Reason::None)return why;}
        return reliability::Reason::None;
    }
    bool canReset(const reliability::Reading &r,bool fresh) const {
        if(beforeOn(r,fresh)!=reliability::Reason::None)return false;
        return (isnan(config.currentMax) || r.current<=config.currentMax*0.95f) &&
            (isnan(config.powerMax) || r.power<=config.powerMax*0.95f) &&
            (isnan(config.voltageMax) || r.voltage<=config.voltageMax*0.95f) &&
            (isnan(config.voltageMin) || r.voltage>=config.voltageMin*1.05f);
    }
    // Called once per actual meter sample, never on repeated display/network polls.
    Decision sample(bool on,const reliability::Reading &r,bool valid,uint32_t at) {
        if(!on){clear();return {};}
        if(!config.valid())return decision(reliability::Reason::Configuration,r);
        if(!valid || !reliability::validReading(r))return decision(reliability::Reason::Sensor,r);
        if(seen && at==lastAt)return {};
        if(seen && reliability::elapsed(at,lastAt,reliability::SENSOR_STALE_MS))
            return decision(reliability::Reason::Sensor,r);
        seen=true;lastAt=at;
        for(unsigned i=0;i<4;++i){
            const auto why=violation(r,i);
            if(why==reliability::Reason::None){tracking[i]=false;continue;}
            if(!tracking[i]){tracking[i]=true;since[i]=at;}
            if(reliability::elapsed(at,since[i],config.delayMs))return decision(why,r);
        }
        return {};
    }
};
} // namespace protection_policy
