#pragma once
#include <stdint.h>

namespace wifi_fallback {
enum class Network { None, Home, Hotspot };

// Scheduling only: no sockets, scans, sleeps, credentials or hardware access.
class Selector {
    Network current_=Network::Home;
    uint32_t attemptedAt_=0;
    bool backup_=false,started_=false,connected_=false;
public:
    static constexpr uint32_t ATTEMPT_MS=20000;
    Network begin(uint32_t now,bool hasBackup) {
        current_=Network::Home;attemptedAt_=now;backup_=hasBackup;
        started_=true;connected_=false;return current_;
    }
    Network update(uint32_t now,bool connected) {
        if(!started_)return Network::None;
        if(connected){connected_=true;return Network::None;}
        if(connected_){
            connected_=false;current_=Network::Home;attemptedAt_=now;
            return current_;
        }
        if(uint32_t(now-attemptedAt_)<ATTEMPT_MS)return Network::None;
        current_=backup_ && current_==Network::Home ? Network::Hotspot:Network::Home;
        attemptedAt_=now;return current_;
    }
    Network current() const{return current_;}
};
}
