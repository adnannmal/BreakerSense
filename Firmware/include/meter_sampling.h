#pragma once
#include "reliability.h"

namespace meter_sampling {
// Both UARTs are owned by the control task. Stop on the first failed getter:
// the PZEM library caches successful register reads, but failures would retry.
template<class Meter> bool read(Meter &meter, reliability::Reading &r) {
    r = reliability::Reading{};
    r.voltage = meter.voltage(); if (!isfinite(r.voltage)) return false;
    r.current = meter.current(); if (!isfinite(r.current)) return false;
    r.power = meter.power(); if (!isfinite(r.power)) return false;
    r.energy = meter.energy(); if (!isfinite(r.energy)) return false;
    r.frequency = meter.frequency(); if (!isfinite(r.frequency)) return false;
    r.powerFactor = meter.pf();
    return reliability::validReading(r);
}
struct Sample {
    reliability::Reading reading;
    uint32_t at = 0;
    bool sampled = false, valid = false;
    void update(const reliability::Reading &candidate, bool ok, uint32_t now) {
        at = now; sampled = true;
        valid = ok && reliability::validReading(candidate);
        reading = valid ? candidate : reliability::Reading{};
    }
    bool fresh(uint32_t now) const {
        return sampled && valid && !reliability::elapsed(now, at, reliability::SENSOR_STALE_MS);
    }
};
} // namespace meter_sampling
