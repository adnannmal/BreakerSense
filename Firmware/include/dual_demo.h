#pragma once
#include "reliability.h"

namespace dual_demo {
constexpr uint32_t MAX_ON_MS=30000, MIN_OFF_MS=5000, LEASE_MS=300000;
class Controller {
public:
    reliability::Controller first, second;
    bool armed=false;
    uint32_t armedAt=0;
    Controller(reliability::Hardware &a,reliability::Hardware &b,bool continuous=false)
        :first(a,true,1,continuous ? 0:MAX_ON_MS,MIN_OFF_MS),second(b,true,2,continuous ? 0:MAX_ON_MS,MIN_OFF_MS) {
        first.onPermitted=second.onPermitted=false;
    }
    reliability::Controller* channel(int number) {
        return number==1 ? &first : number==2 ? &second : nullptr;
    }
    bool arm(uint32_t now) {
        if (armed || first.on || second.on || first.latched || second.latched ||
            first.health(now)!=reliability::Reason::None || second.health(now)!=reliability::Reason::None) return false;
        armed=true;armedAt=now;first.onPermitted=second.onPermitted=true;return true;
    }
    void disarm(uint32_t now) {
        armed=false;first.onPermitted=second.onPermitted=false;
        first.stop(reliability::Reason::None,now);second.stop(reliability::Reason::None,now);
    }
    void enforce(uint32_t now) {
        if (armed && reliability::elapsed(now,armedAt,LEASE_MS)) disarm(now);
        first.enforce(now);second.enforce(now);
    }
    reliability::Ack execute(const reliability::Command &cmd,uint32_t now,uint32_t epoch) {
        enforce(now);
        auto *target=channel(cmd.channel);
        if (!target || (cmd.channel!=1 && first.find(cmd.id)>=0) ||
                       (cmd.channel!=2 && second.find(cmd.id)>=0)) {
            reliability::Ack ack;
            memcpy(ack.id,cmd.id,sizeof(ack.id));ack.pending=1;
            ack.reason=reliability::Reason::Channel;ack.retainUntil=epoch+60;
            return ack; // Wrong-channel duplicates never drive or misreport either pin.
        }
        return target->execute(cmd,now,epoch);
    }
};

struct OutputPort {
    virtual ~OutputPort()=default;
    virtual uint32_t now() const=0;
    virtual void lock()=0;
    virtual void unlock()=0;
    virtual void drive(bool)=0;
    virtual bool high() const=0;
    virtual bool timerReady() const=0;
    virtual bool timerStart(uint32_t ms)=0;
    virtual void timerStop()=0;
    virtual bool save(const reliability::Journal&)=0;
    virtual reliability::Reason prepareOn(){return reliability::Reason::None;}
    virtual reliability::Reason validateCommand(const reliability::Command&)const{return reliability::Reason::None;}
    virtual bool supportsAction(const char*)const{return false;}
    virtual reliability::Reason controlAction(const reliability::Command&,uint32_t){return reliability::Reason::Action;}
    virtual bool stopped(bool,reliability::Reason){return true;}
    virtual bool clearFault(){return true;}
    virtual reliability::Reason restoredFault() const{return reliability::Reason::None;}
};
// The timer callback calls cutoff() independently of command parsing/network/control progress.
class BoundedHardware:public reliability::Hardware {
    OutputPort &port;
    bool allowed=false,active=false,expired=false,wasRun=false;
    uint32_t leaseAt=0,offAt=0,heartbeatAt=0,renewedAt=0;
    const bool continuous;
public:
    explicit BoundedHardware(OutputPort &p,bool keepAlive=false):port(p),continuous(keepAlive){}
    reliability::Reason validateCommand(const reliability::Command &c)const override{return port.validateCommand(c);}
    bool supportsAction(const char *a)const override{return port.supportsAction(a);}
    reliability::Reason controlAction(const reliability::Command &c,uint32_t now)override{return port.controlAction(c,now);}
    bool save(const reliability::Journal &journal) override {return port.save(journal);}
    reliability::Reason prepareOn() override{return port.prepareOn();}
    bool stopped(bool latched,reliability::Reason why) override{return port.stopped(latched,why);}
    bool clearFault() override{return port.clearFault();}
    reliability::Reason restoredFault() const override{return port.restoredFault();}
    bool authorize(uint32_t at) {
        port.lock();
        const bool ok=!active && !port.high() && port.timerReady();
        if(ok){allowed=true;leaseAt=at;expired=false;}
        port.unlock();return ok;
    }
    void revoke() {
        port.lock();allowed=false;port.unlock();output(false);
    }
    void cutoff() {
        port.lock();
        if(active){offAt=port.now();wasRun=true;expired=true;}
        active=false;port.drive(false);
        port.unlock();
    }
    bool takeExpired() {
        port.lock();const bool value=expired;expired=false;port.unlock();return value;
    }
    // Continuous operation needs a fresh control-task pulse. The independent
    // timer still drops the GPIO if this task stalls; renewal never raises a pin.
    bool renew() {
        if(!continuous)return true;
        port.lock();const uint32_t now=port.now();
        if(!allowed||!active||expired){port.unlock();return false;}
        if(reliability::elapsed(now,heartbeatAt,2000)){port.unlock();cutoff();port.timerStop();return false;}
        if(!reliability::elapsed(now,renewedAt,500)){port.unlock();return true;}
        heartbeatAt=renewedAt=now;port.unlock();
        port.timerStop();
        if(!port.timerStart(2000)){cutoff();return false;}
        port.lock();const bool ok=allowed&&active&&!expired;port.unlock();
        if(!ok)output(false);
        return ok;
    }
    bool output(bool on) override {
        if(!on){
            port.lock();
            if(active){offAt=port.now();wasRun=true;}
            active=false;port.drive(false);const bool low=!port.high();
            port.unlock();port.timerStop();return low;
        }
        port.lock();
        const uint32_t now=port.now(),age=uint32_t(now-leaseAt);
        const bool eligible=allowed && port.timerReady() && (continuous || age<LEASE_MS) &&
            (!wasRun || reliability::elapsed(now,offAt,MIN_OFF_MS));
        if(!eligible){port.unlock();return false;}
        if(active){const bool level=port.high();port.unlock();return level;}
        const uint32_t remaining=LEASE_MS-age;
        const uint32_t limit=continuous ? 2000:(remaining<MAX_ON_MS ? remaining:MAX_ON_MS);
        heartbeatAt=renewedAt=now;
        active=true;expired=false;
        port.unlock();
        if(!port.timerStart(limit)){output(false);return false;}
        port.lock();
        const bool stillAllowed=allowed && active && !expired && (continuous || uint32_t(port.now()-leaseAt)<LEASE_MS);
        if(stillAllowed)port.drive(true);
        const bool result=stillAllowed && port.high();
        port.unlock();
        if(!result)output(false);
        return result;
    }
};
} // namespace dual_demo
