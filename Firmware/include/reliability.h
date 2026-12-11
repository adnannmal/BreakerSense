#pragma once

// Hardware-independent controller policy. All methods run on the control task.
#include <stdint.h>
#include <stddef.h>
#include <string.h>
#include <math.h>

namespace reliability {
constexpr uint32_t SAMPLE_MS = 3000;
constexpr uint32_t SENSOR_STALE_MS = 6500;
constexpr uint32_t SERVER_STALE_MS = 15000;
constexpr uint64_t MAX_SEQUENCE = 9007199254740991ULL; // JSON safe integer
constexpr unsigned HISTORY_SIZE = 16;
constexpr uint32_t JOURNAL_MAGIC = 0x42535232;

inline bool elapsed(uint32_t now, uint32_t then, uint32_t interval) {
    return static_cast<uint32_t>(now - then) >= interval;
}
struct Reading {
    float voltage = NAN, current = NAN, power = NAN, energy = NAN;
    float frequency = NAN, powerFactor = NAN;
};
inline bool validReading(const Reading &r) {
    return isfinite(r.voltage) && r.voltage >= 0 && r.voltage <= 300 &&
        isfinite(r.current) && r.current >= 0 && r.current <= 100 &&
        isfinite(r.power) && r.power >= 0 && r.power <= 30000 &&
        isfinite(r.energy) && r.energy >= 0 && r.energy <= 100000 &&
        isfinite(r.frequency) && r.frequency >= 40 && r.frequency <= 70 &&
        isfinite(r.powerFactor) && r.powerFactor >= 0 && r.powerFactor <= 1;
}
inline bool uuid(const char *s) {
    if (!s || strlen(s) != 36) return false;
    for (unsigned i = 0; i < 36; ++i) {
        if (i == 8 || i == 13 || i == 18 || i == 23) {
            if (s[i] != '-') return false;
        } else if (!((s[i] >= '0' && s[i] <= '9') ||
                     (s[i] >= 'a' && s[i] <= 'f') ||
                     (s[i] >= 'A' && s[i] <= 'F'))) return false;
    }
    return true;
}
inline bool leap(int y) { return y % 4 == 0 && (y % 100 != 0 || y % 400 == 0); }
// Strict V1 UTC timestamp. Discard fractional seconds conservatively.
inline uint32_t deadline(const char *s) {
    if (!s || strlen(s) != 24) return 0;
    for (unsigned i = 0; i < 24; ++i) {
        char literal = i == 4 || i == 7 ? '-' : i == 10 ? 'T' :
            i == 13 || i == 16 ? ':' : i == 19 ? '.' : i == 23 ? 'Z' : 0;
        if (literal ? s[i] != literal : s[i] < '0' || s[i] > '9') return 0;
    }
    auto pair = [s](int i) { return (s[i] - '0') * 10 + s[i + 1] - '0'; };
    int y = pair(0) * 100 + pair(2), m = pair(5), d = pair(8);
    int h = pair(11), min = pair(14), sec = pair(17);
    const int md[] = {31,28,31,30,31,30,31,31,30,31,30,31};
    if (y < 2023 || y > 2099 || m < 1 || m > 12 || d < 1 ||
        d > md[m - 1] + (m == 2 && leap(y)) || h > 23 || min > 59 || sec > 59) return 0;
    uint32_t days = 0;
    for (int year = 1970; year < y; ++year) days += leap(year) ? 366 : 365;
    for (int month = 1; month < m; ++month) days += md[month - 1] + (month == 2 && leap(y));
    days += d - 1;
    return days * 86400UL + h * 3600UL + min * 60UL + sec;
}
enum class Result : uint8_t { Rejected, Applied, Failed };
enum class Reason : uint8_t {
    None, Interrupted, Disabled, Channel, Deadline, Action, Sensor, Network,
    Clock, Server, Latched, Storage, Full, Gpio, Initialization, Disarmed, Cooldown,
    OverCurrent, OverVoltage, UnderVoltage, OverPower, Reporting, Configuration, Boot, Recovery
};
inline const char *reasonText(Reason r) {
    switch (r) {
    case Reason::None: return "";
    case Reason::Interrupted: return "Restart interrupted command; not replayed";
    case Reason::Disabled: return "GPIO ON disabled in firmware";
    case Reason::Channel: return "Unsupported channel";
    case Reason::Deadline: return "Expired or invalid deadline";
    case Reason::Action: return "Unsupported action";
    case Reason::Sensor: return "Sensor unavailable or stale";
    case Reason::Network: return "Wi-Fi unavailable";
    case Reason::Clock: return "Clock unavailable";
    case Reason::Server: return "Backend heartbeat or poll stale";
    case Reason::Latched: return "Fault latched; local RESET required";
    case Reason::Storage: return "Persistent storage unavailable";
    case Reason::Full: return "Command journal full";
    case Reason::Gpio: return "GPIO readback mismatch";
    case Reason::Initialization: return "Controller initialization incomplete";
    case Reason::Disarmed: return "Demo session not armed";
    case Reason::Cooldown: return "Five-second OFF cooldown active";
    case Reason::OverCurrent: return "Local over-current trip";
    case Reason::OverVoltage: return "Local over-voltage trip";
    case Reason::UnderVoltage: return "Local under-voltage trip";
    case Reason::OverPower: return "Local over-power trip";
    case Reason::Reporting: return "Fault event queue full or blocked";
    case Reason::Configuration: return "Protection limits are not configured, acknowledged or current";
    case Reason::Boot: return "Controller restarted; request the action again";
    case Reason::Recovery: return "The fault must be resolved before recovery";
    }
    return "Unknown fault";
}
inline const char *resultText(Result r) {
    return r == Result::Applied ? "APPLIED" : r == Result::Failed ? "FAILED" : "REJECTED";
}
struct Command {
    char id[37] = {};
    char expires[25] = {};
    char action[9] = {};
    int channel = 0;
    char expectedBoot[17] = {},expectedFault[65] = {};
    uint32_t expectedVersion = 0;
};
struct Ack {
    char id[37] = {};
    uint32_t retainUntil = 0;
    Result result = Result::Rejected;
    Reason reason = Reason::Interrupted;
    uint8_t reportedOn = 0;
    uint8_t knownChannel = 0;
    uint8_t pending = 0;
};
struct Journal {
    uint32_t magic = JOURNAL_MAGIC;
    uint32_t version = 1;
    uint64_t sequenceLimit = 0;
    Ack history[HISTORY_SIZE] = {};
    uint32_t checksum = 0;
};
inline uint32_t checksum(const Journal &j) {
    const auto *p = reinterpret_cast<const uint8_t *>(&j);
    uint32_t hash = 2166136261UL;
    for (size_t i = 0; i < offsetof(Journal, checksum); ++i) hash = (hash ^ p[i]) * 16777619UL;
    return hash;
}
struct Hardware {
    virtual ~Hardware() = default;
    virtual bool save(const Journal &) = 0;
    virtual bool output(bool on) = 0; // set GPIO and verify its output latch only
    virtual Reason prepareOn() { return Reason::None; }
    virtual Reason validateCommand(const Command &) const { return Reason::None; }
    virtual bool supportsAction(const char *) const { return false; }
    virtual Reason controlAction(const Command &,uint32_t) { return Reason::Action; }
    virtual bool stopped(bool, Reason) { return true; }
    virtual bool clearFault() { return true; }
    virtual Reason restoredFault() const { return Reason::None; }
};
class Controller {
public:
    Journal journal{};
    bool storageOk = false, on = false, latched = false;
    bool runtimeReady = true;
    bool onPermitted = true;
    uint32_t onAt = 0, stoppedAt = 0;
    bool cooldownSeen = false;
    bool wifi = false, clock = false, meterOk = false;
    bool telemetrySeen = false, pollSeen = false;
    uint32_t sensorAt = 0, telemetryAt = 0, pollAt = 0;
    Reason fault = Reason::None;
    explicit Controller(Hardware &h, bool enableOn, int channel = 1, uint32_t maximumOnMs = 0, uint32_t minimumOffMs = 0)
        : hw(h), enabled(enableOn), ownChannel(channel), maxOnMs(maximumOnMs), minOffMs(minimumOffMs) {}
    bool begin(const Journal &loaded, bool valid) {
        if (!hw.output(false)) { fault = Reason::Gpio; latched = true; hw.stopped(true, fault); return false; }
        if (!valid || loaded.magic != JOURNAL_MAGIC || loaded.version != 1 ||
            loaded.checksum != checksum(loaded) || loaded.sequenceLimit > MAX_SEQUENCE - 1024) {
            fault = Reason::Storage; latched = true; return false;
        }
        journal = loaded;
        fault = hw.restoredFault();
        latched = fault != Reason::None;
        next = journal.sequenceLimit + 1;
        journal.sequenceLimit += 1024;
        return persist();
    }
    uint64_t sequence() {
        if (!storageOk) return 0;
        if (next > journal.sequenceLimit) {
            if (journal.sequenceLimit > MAX_SEQUENCE - 1024) { storageFailure(); return 0; }
            journal.sequenceLimit += 1024;
            if (!persist()) return 0;
        }
        return next++;
    }
    Reason health(uint32_t now) const {
        if (!runtimeReady) return Reason::Initialization;
        if (!storageOk) return Reason::Storage;
        if (!wifi) return Reason::Network;
        if (!clock) return Reason::Clock;
        if (!meterOk || elapsed(now, sensorAt, SENSOR_STALE_MS)) return Reason::Sensor;
        if (!telemetrySeen || !pollSeen || elapsed(now, telemetryAt, SERVER_STALE_MS) ||
            elapsed(now, pollAt, SERVER_STALE_MS)) return Reason::Server;
        return Reason::None;
    }
    bool stop(Reason why = Reason::None, uint32_t now = 0) {
        const bool wasOn = on;
        const bool verified = hw.output(false);
        on = false;
        if (wasOn && minOffMs) { stoppedAt = now; cooldownSeen = true; }
        if (wasOn && why != Reason::None) { latched = true; fault = why; }
        if (!verified) { latched = true; fault = Reason::Gpio; }
        const bool saved = hw.stopped(latched, fault);
        if (!saved) { storageOk = false; latched = true; fault = Reason::Storage; }
        return verified && saved;
    }
    // Entry point for the upcoming local threshold policy; no threshold is enabled here.
    bool trip(Reason why, uint32_t now) {
        if (why == Reason::None) return false;
        if (!latched) { latched = true; fault = why; }
        return stop(why, now);
    }
    void enforce(uint32_t now) {
        if (on && health(now) != Reason::None) stop(health(now), now);
        if (on && (!onPermitted || (maxOnMs && elapsed(now, onAt, maxOnMs)))) stop(Reason::None, now);
    }
    bool reset(uint32_t now) {
        if (on || health(now) != Reason::None) return false;
        if (!hw.output(false)) { fault = Reason::Gpio; latched = true; stop(Reason::Gpio, now); return false; }
        if (!hw.clearFault()) return false;
        latched = false; fault = Reason::None; return true;
    }
    Reason turnOn(uint32_t now) {
        if (!enabled) return Reason::Disabled;
        if (!onPermitted) return Reason::Disarmed;
        if (latched) return Reason::Latched;
        const Reason why = health(now);
        if (why != Reason::None) return why;
        if (on) return Reason::None; // Repeated ON never extends a running deadline.
        if (cooldownSeen && minOffMs && !elapsed(now, stoppedAt, minOffMs)) return Reason::Cooldown;
        const Reason prepared = hw.prepareOn();
        if (prepared != Reason::None) {
            if (prepared == Reason::Storage) storageFailure();
            return prepared;
        }
        if (!hw.output(true)) { trip(Reason::Gpio, now); return Reason::Gpio; }
        on = true; onAt = now; return Reason::None;
    }
    int find(const char *id) const {
        for (unsigned i = 0; i < HISTORY_SIZE; ++i)
            if (strcmp(journal.history[i].id, id) == 0) return static_cast<int>(i);
        return -1;
    }
    Ack execute(const Command &cmd, uint32_t now, uint32_t epoch) {
        int slot = find(cmd.id);
        if (slot >= 0 && cmd.channel == ownChannel) { // Never drive GPIO when a command is delivered again.
            journal.history[slot].pending = 1;
            if (!persist()) {
                journal.history[slot].result = Result::Failed;
                journal.history[slot].reason = Reason::Storage;
                journal.history[slot].reportedOn = on;
            }
            return journal.history[slot];
        }
        Ack a{};
        memcpy(a.id, cmd.id, sizeof(a.id));
        a.knownChannel = cmd.channel == ownChannel;
        a.pending = 1;
        const uint32_t expiry = deadline(cmd.expires);
        const bool current = clock && expiry > epoch && expiry - epoch <= 300;
        a.retainUntil = current ? expiry + 60 : epoch + 60;
        a.reportedOn = on;
        const Reason commandGuard=hw.validateCommand(cmd);
        a.reason = !a.knownChannel ? Reason::Channel : !current ? Reason::Deadline :
            strcmp(cmd.action, "OFF") == 0 ? Reason::None :
            commandGuard!=Reason::None ? commandGuard:
            strcmp(cmd.action, "ON") != 0 ? (hw.supportsAction(cmd.action) ? Reason::None:Reason::Action) :
            !enabled ? Reason::Disabled : !onPermitted ? Reason::Disarmed : latched ? Reason::Latched :
            !on && cooldownSeen && minOffMs && !elapsed(now, stoppedAt, minOffMs) ? Reason::Cooldown : health(now);
        if (slot >= 0) return a; // Existing ID with a different channel cannot replay or replace its record.
        slot = -1;
        for (unsigned i = 0; i < HISTORY_SIZE; ++i) {
            if (!journal.history[i].id[0] || (clock && epoch > journal.history[i].retainUntil &&
                                            !journal.history[i].pending)) { slot = i; break; }
        }
        if (slot < 0 || !storageOk) {
            // OFF remains available even if persistence is broken or saturated.
            if (a.knownChannel && current && strcmp(cmd.action, "OFF") == 0) stop(Reason::None, now);
            a.reason = !storageOk ? Reason::Storage : Reason::Full;
            a.reportedOn = on; return a;
        }
        // Write-ahead record prevents replay after a reset between actuation and acknowledgment.
        Ack reserved = a;
        if (a.reason == Reason::None) reserved.reason = Reason::Interrupted;
        journal.history[slot] = reserved;
        if (!persist()) {
            stop(Reason::Storage); a.reason = Reason::Storage; a.reportedOn = on;
            journal.history[slot] = a;
            return a;
        }
        if (a.reason == Reason::None) {
            if (strcmp(cmd.action, "OFF") == 0) {
                if (!stop(Reason::None, now)) a.reason = Reason::Gpio;
            }
            else if(strcmp(cmd.action,"ON")==0)a.reason = turnOn(now);
            else a.reason=hw.controlAction(cmd,now);
            a.result = a.reason == Reason::None ? Result::Applied : Result::Failed;
        }
        a.reportedOn = on;
        journal.history[slot] = a;
        if (!persist()) {
            stop(Reason::Storage); a.result = Result::Failed; a.reason = Reason::Storage; a.reportedOn = on;
            journal.history[slot] = a;
        }
        return a;
    }
    void acknowledged(const char *id) {
        const int i = find(id);
        if (i >= 0 && journal.history[i].pending) { journal.history[i].pending = 0; persist(); }
    }
private:
    Hardware &hw;
    bool enabled;
    int ownChannel;
    uint32_t maxOnMs, minOffMs;
    uint64_t next = 1;
    bool persist() {
        journal.checksum = checksum(journal);
        storageOk = hw.save(journal);
        if (!storageOk) storageFailure();
        return storageOk;
    }
    void storageFailure() {
        storageOk = false;
        if (!latched) { latched = true; fault = Reason::Storage; }
        stop(Reason::Storage); // Persist the latch even if the failed command never reached ON.
    }
};
} // namespace reliability
