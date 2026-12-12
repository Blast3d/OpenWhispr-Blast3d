#pragma once
#include <algorithm>
#include <cmath>

// The baseline belongs to one Windows audio session and one continuous period
// of speech. A manual change wins, even during the release ramp.
class Ducking {
    float original;
    float last;
    bool relinquished = false;
public:
    explicit Ducking(float initial) : original(initial), last(initial) {}

    template<class Volume>
    bool step(Volume& volume, bool speaking, bool immediate = false) {
        const float target = speaking ? original * 0.25f : original;
        if (relinquished || last == target) return true;
        float current;
        if (!volume.read(current)) return false;
        if (std::abs(current - last) > 0.0001f) {
            relinquished = true;
            return true;
        }
        // ~80 ms down and ~300 ms up. Reversing mid-ramp keeps the baseline.
        const float increment = original * (speaking ? 0.15f : 0.04f);
        const float next = immediate ? target :
            std::clamp(target, last - increment, last + increment);
        if (!volume.write(next)) return false;
        last = next;
        return last == target;
    }
};
