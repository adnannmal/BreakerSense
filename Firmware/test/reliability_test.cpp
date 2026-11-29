#include "reliability.h"
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <limits>
using namespace reliability;
unsigned checks = 0;
#define CHECK(x) do { ++checks; if (!(x)) { std::printf("FAIL line %d: %s\n", __LINE__, #x); std::exit(1); } } while (0)
struct FakeHardware : Hardware {
    Journal saved{};
    bool pin = false, failSave = false, failOn = false, failOff = false;
    unsigned writes = 0, saves = 0, failSaveAt = 0;
    bool save(const Journal &j) override {
        ++saves;
        if (failSave || (failSaveAt && saves == failSaveAt)) return false;
        saved = j; return true;
    }
    bool output(bool on) override { ++writes; pin = on ? !failOn : failOff; return pin == on; }
};
Journal emptyJournal() { Journal j{}; j.checksum = checksum(j); return j; }
void healthy(Controller &c, uint32_t now = 1000) {
    c.wifi = c.clock = c.meterOk = c.telemetrySeen = c.pollSeen = true;
    c.sensorAt = c.telemetryAt = c.pollAt = now;
}
Command cmd(unsigned number = 1, const char *action = "ON", int channel = 1) {
    Command c{};
    std::snprintf(c.id, sizeof(c.id), "00000000-0000-4000-8000-%012u", number);
    std::strcpy(c.expires, "2026-11-22T22:00:30.000Z");
    std::strcpy(c.action, action); c.channel = channel; return c;
}
const uint32_t epoch = deadline("2026-11-22T22:00:00.000Z");
int main() {
    Reading r{};
    r.voltage = 120; r.current = .5f; r.power = 60;
    r.energy = 1; r.frequency = 60; r.powerFactor = 1;
    CHECK(validReading(r));
    float *fields[] = {&r.voltage, &r.current, &r.power, &r.energy, &r.frequency, &r.powerFactor};
    for (float *p : fields) { const float value = *p; *p = NAN; CHECK(!validReading(r)); *p = INFINITY; CHECK(!validReading(r)); *p = -1; CHECK(!validReading(r)); *p = value; }
    r.frequency = 0; CHECK(!validReading(r)); r.frequency = 60;
    r.current = 101; CHECK(!validReading(r)); r.current = .5f;
    r.powerFactor = 1.01f; CHECK(!validReading(r));
    CHECK(uuid(cmd().id)); CHECK(!uuid("bad")); CHECK(!uuid("00000000-0000-4000-8000-00000000000g"));
    CHECK(epoch == 1795384800UL);
    CHECK(deadline("2024-02-29T00:00:00.999Z") != 0);
    CHECK(!deadline("2026-02-29T00:00:00.000Z"));
    CHECK(!deadline("2026-13-01T00:00:00.000Z"));
    CHECK(!deadline("2026-11-22T24:00:00.000Z"));
    CHECK(!deadline("2026-11-22T22:00:00.xxxZ"));
    CHECK(!deadline("2026-11-22T22:00:00.000X"));
    CHECK(elapsed(5, UINT32_MAX - 5, 10));
    CHECK(!elapsed(2, UINT32_MAX - 5, 10));
    {
        FakeHardware h; Controller c(h, false);
        CHECK(c.begin(emptyJournal(), true)); CHECK(!h.pin); healthy(c);
        auto a = c.execute(cmd(), 1000, epoch);
        CHECK(a.result == Result::Rejected); CHECK(a.reason == Reason::Disabled); CHECK(!h.pin);
        CHECK(c.sequence() == 1); const auto saved = h.saved;
        FakeHardware after; Controller reboot(after, false); CHECK(reboot.begin(saved, true));
        CHECK(reboot.sequence() == 1025); CHECK(!reboot.on);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        auto a = c.execute(cmd(), 1000, epoch); CHECK(a.result == Result::Applied); CHECK(h.pin);
        const unsigned writes = h.writes;
        CHECK(c.execute(cmd(), 1000, epoch).result == Result::Applied); CHECK(h.writes == writes);
        c.wifi = false; c.enforce(1001); CHECK(!h.pin); CHECK(c.latched); CHECK(c.fault == Reason::Network);
        healthy(c, 1002); CHECK(c.turnOn(1002) == Reason::Latched);
        CHECK(c.reset(1002)); CHECK(!h.pin);
        CHECK(c.execute(cmd(), 1002, epoch).result == Result::Applied); CHECK(!h.pin); // replay after RESET cannot energize
        auto saved = h.saved;
        FakeHardware after; Controller reboot(after, true); CHECK(reboot.begin(saved, true)); healthy(reboot);
        CHECK(reboot.execute(cmd(), 1000, epoch).result == Result::Applied); CHECK(!after.pin); // replay after reboot
        CHECK(reboot.execute(cmd(2), 1000, epoch).result == Result::Applied); CHECK(after.pin);
    }
    for (int fault = 0; fault < 7; ++fault) {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        CHECK(c.turnOn(1000) == Reason::None);
        if (fault == 0) c.wifi = false;
        if (fault == 1) c.clock = false;
        if (fault == 2) c.meterOk = false;
        if (fault == 3) c.sensorAt = 1000 - SENSOR_STALE_MS;
        if (fault == 4) c.telemetryAt = 1000 - SERVER_STALE_MS;
        if (fault == 5) c.pollAt = 1000 - SERVER_STALE_MS;
        if (fault == 6) c.storageOk = false;
        c.enforce(1000); CHECK(!c.on); CHECK(!h.pin); CHECK(c.latched); CHECK(!c.reset(1000));
        healthy(c); if (fault == 6) c.storageOk = true;
        CHECK(c.reset(1000)); CHECK(!h.pin);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        CHECK(c.execute(cmd(1, "ON", 2), 1000, epoch).reason == Reason::Channel);
        CHECK(c.execute(cmd(2, "TOGGLE"), 1000, epoch).reason == Reason::Action);
        CHECK(c.execute(cmd(3), 1000, epoch + 30).reason == Reason::Deadline);
        Command malformed = cmd(4); std::strcpy(malformed.expires, "2026-11-22X22:00:30.000Z");
        CHECK(c.execute(malformed, 1000, epoch).reason == Reason::Deadline);
        CHECK(c.turnOn(1000) == Reason::None);
        c.meterOk = false;
        CHECK(c.execute(cmd(5, "OFF"), 1000, epoch).result == Result::Applied); CHECK(!h.pin);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        h.failSave = true;
        CHECK(c.execute(cmd(), 1000, epoch).reason == Reason::Storage); CHECK(!h.pin); CHECK(c.latched);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        h.failSaveAt = h.saves + 2; // lose final commit after output was set
        auto a = c.execute(cmd(), 1000, epoch);
        CHECK(a.result == Result::Failed); CHECK(a.reason == Reason::Storage); CHECK(!h.pin);
        FakeHardware after; Controller reboot(after, true); CHECK(reboot.begin(h.saved, true)); healthy(reboot);
        a = reboot.execute(cmd(), 1000, epoch);
        CHECK(a.result == Result::Rejected); CHECK(a.reason == Reason::Interrupted); CHECK(!after.pin);
    }
    {
        FakeHardware h; Controller c(h, true); auto bad = emptyJournal(); ++bad.sequenceLimit;
        CHECK(!c.begin(bad, true)); CHECK(!c.storageOk); CHECK(c.sequence() == 0); CHECK(!h.pin);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        h.failOn = true;
        CHECK(c.execute(cmd(), 1000, epoch).reason == Reason::Gpio); CHECK(!h.pin); CHECK(c.latched);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        h.failOff = true;
        const auto a = c.execute(cmd(1, "OFF"), 1000, epoch);
        CHECK(a.result == Result::Failed); CHECK(a.reason == Reason::Gpio); CHECK(c.latched);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c);
        for (unsigned i = 1; i <= HISTORY_SIZE; ++i) CHECK(c.execute(cmd(i), 1000, epoch).result == Result::Applied);
        CHECK(c.execute(cmd(99, "OFF"), 1000, epoch).reason == Reason::Full); CHECK(!h.pin);
        CHECK(c.execute(cmd(100), 1000, epoch).reason == Reason::Full); CHECK(!h.pin);
        for (unsigned i = 1; i <= HISTORY_SIZE; ++i) c.acknowledged(cmd(i).id);
        Command later = cmd(101); std::strcpy(later.expires, "2026-11-22T22:02:30.000Z");
        CHECK(c.execute(later, 1000, epoch + 120).result == Result::Applied);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true));
        for (uint64_t n = 1; n <= 2050; ++n) CHECK(c.sequence() == n);
        FakeHardware after; Controller reboot(after, true); CHECK(reboot.begin(h.saved, true)); CHECK(reboot.sequence() == 3073);
    }
    {
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c, UINT32_MAX - 2000);
        CHECK(c.health(999) == Reason::None); CHECK(c.health(15000) == Reason::Sensor);
    }
    {
        // A stalled network worker never runs the control scheduler. Simulate 75 seconds
        // with no server events, retaining 3-second sensing and enforcing the lease.
        FakeHardware h; Controller c(h, true); CHECK(c.begin(emptyJournal(), true)); healthy(c, 0);
        CHECK(c.turnOn(0) == Reason::None);
        unsigned samples = 0;
        for (uint32_t now = 0; now <= 75000; now += 10) {
            if (now % SAMPLE_MS == 0) { c.sensorAt = now; ++samples; }
            c.enforce(now);
            if (now >= SERVER_STALE_MS) CHECK(!h.pin);
        }
        CHECK(samples == 26); CHECK(c.latched); CHECK(c.fault == Reason::Server);
    }
    std::printf("PASS: %u controller assertions, including reboot, duplicate, fault, storage, and 75s network-stall scenarios.\n", checks);
    return 0;
}
