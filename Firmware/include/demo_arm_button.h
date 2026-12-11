#pragma once
#include <stdint.h>

namespace demo_arm_button {
enum class Action { None, Disarm, Arm, Reset };
// Active-low BOOT input. A press stops outputs; an eligible 3 s hold/release
// requests the existing controller's arm guard. Never drives any output itself.
class Button {
    bool initialized=false,rawPressed=false,stablePressed=false,releasedOnce=false,eligible=false;
    uint32_t changedAt=0,pressedAt=0;
    bool resetEligible=false;
public:
    static constexpr uint32_t DEBOUNCE_MS=50,HOLD_MS=3000;
    Action update(uint32_t now,bool pressed,bool mayArm,bool hasLatch=false) {
        if(!initialized){initialized=true;rawPressed=pressed;changedAt=now;return Action::None;}
        if(pressed!=rawPressed){rawPressed=pressed;changedAt=now;}
        if(uint32_t(now-changedAt)<DEBOUNCE_MS)return Action::None;
        if(!releasedOnce){if(!pressed){releasedOnce=true;stablePressed=false;}return Action::None;}
        if(pressed==stablePressed)return Action::None;
        stablePressed=pressed;
        if(pressed){pressedAt=now;eligible=mayArm && !hasLatch;resetEligible=hasLatch;return Action::Disarm;}
        if(resetEligible){resetEligible=false;eligible=false;return uint32_t(now-pressedAt)>=5000 ? Action::Reset:Action::None;}
        const bool request=eligible && uint32_t(now-pressedAt)>=HOLD_MS;
        eligible=false;return request ? Action::Arm:Action::None;
    }
};
}
