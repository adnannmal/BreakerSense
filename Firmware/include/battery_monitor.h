#pragma once
#include <stdint.h>
#include <math.h>

// Read-only indication for a standard 1S 4.2V Li-ion/LiPo at PowerBoost BAT.
// Equal 10k resistors: GPIO34 sees BAT/2. This is an uncalibrated voltage
// approximation, not a fuel gauge, source detector, or protection input.
namespace battery_monitor {
constexpr int PIN = 34;
constexpr uint32_t SAMPLE_MS = 25, STALE_MS = 5000;
constexpr unsigned WINDOW = 16;
constexpr const char *METHOD = "voltage_lut_v1";
inline int percent(float volts) {
    // Generic, deliberately approximate discharge curve; not a measured fit
    // for this cell. Charging, temperature and load change the apparent SOC.
    const float v[] = {3.00f,3.30f,3.50f,3.60f,3.70f,3.80f,3.90f,4.00f,4.10f,4.20f};
    const int p[] = {0,5,10,20,35,55,70,85,95,100};
    if (!isfinite(volts) || volts <= v[0]) return 0;
    for (unsigned i=1;i<sizeof(v)/sizeof(v[0]);++i)
        if(volts<=v[i])return int(lroundf(p[i-1]+(volts-v[i-1])*(p[i]-p[i-1])/(v[i]-v[i-1])));
    return 100;
}
struct Reading {
    float voltage = 0;
    int percentage = 0;
    uint32_t at = 0;
    bool valid = false;
    bool fresh(uint32_t now) const { return valid && uint32_t(now-at)<STALE_MS; }
};
class Monitor {
    unsigned count = 0;
    uint32_t sum = 0;
    Reading value;
public:
    void update(uint32_t pinMillivolts,uint32_t now) {
        // Reject a grounded, missing or out-of-range BAT input, not "0%".
        // An open wire can still float plausibly: voltage alone cannot prove
        // that a battery is present or that charging is taking place.
        if(pinMillivolts<1400 || pinMillivolts>2150) {
            value.valid=false;count=0;sum=0;return;
        }
        sum+=pinMillivolts;
        if(++count<WINDOW)return;
        const float volts=float(sum)*2.0f/(1000.0f*WINDOW);
        value.voltage=value.valid ? value.voltage*0.8f+volts*0.2f:volts;
        value.percentage=percent(value.voltage);value.at=now;value.valid=true;
        count=0;sum=0;
    }
    Reading reading() const { return value; }
};
} // namespace battery_monitor
