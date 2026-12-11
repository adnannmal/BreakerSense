#pragma once
#include "protection_policy.h"
namespace protection_limits {
inline protection_policy::Config channel(unsigned number) {
    protection_policy::Config config;
    if(number!=1 && number!=2)return config;
    // Candidate demonstration limits from the 2026-12-10 fixture readings.
    // Channel 1: about 60.4 W lamp. Channel 2: 6.6-6.8 W idle, about 24 W
    // at the selected quarter setting, measured on the Lionel PRIMARY input.
    // This is sampled software power protection, separate from the fixture's
    // independent fuse/breaker and backend notification warning thresholds.
    config.configured=true;
    config.powerMax=number==1 ? 75.0f:12.0f;
    config.delayMs=3000;
    // Other quantities remain explicitly disabled (NAN); no secondary voltage
    // measurement, current calibration or independently metered accuracy is claimed.
    return config;
}
}
