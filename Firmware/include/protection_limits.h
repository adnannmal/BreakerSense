#pragma once
#include "protection_policy.h"
namespace protection_limits {
inline protection_policy::Config channel(unsigned number) {
    protection_policy::Config config;
    (void)number;
    // Intentionally unconfigured: no measured fixture limits have been approved.
    // After calibration set configured=true and the chosen currentMax/powerMax/
    // voltageMin/voltageMax for each channel. NAN leaves a quantity disabled.
    // These are local electrical trip limits, separate from backend warnings.
    return config;
}
}
