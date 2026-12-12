#include "ducking.h"
#include <cassert>

struct Volume {
    float level;
    bool unavailable = false;
    int writes = 0;
    bool read(float& result) { result = level; return !unavailable; }
    bool write(float next) { level = next; ++writes; return true; }
};

int main() {
    Volume volume{0.8f};
    Ducking fade(volume.level);
    for (int i = 0; i < 10; ++i) fade.step(volume, true);
    assert(volume.level == 0.2f);
    const int writes = volume.writes;
    assert(fade.step(volume, true) && volume.writes == writes);
    assert(!fade.step(volume, false));
    assert(volume.level > 0.2f && volume.level < 0.8f);
    // The next chunk can interrupt release without nesting the reduction.
    for (int i = 0; i < 10; ++i) fade.step(volume, true);
    assert(volume.level == 0.2f);
    volume.unavailable = true;
    assert(!fade.step(volume, false));
    volume.unavailable = false;
    for (int i = 0; i < 30; ++i) fade.step(volume, false);
    assert(volume.level == 0.8f);
    // Pipe closure can happen during attack.
    fade.step(volume, true);
    assert(fade.step(volume, false, true) && volume.level == 0.8f);
    // Any external change wins, both during speech and during release.
    for (bool releasing : {false, true}) {
        Volume manual{1.f};
        Ducking owner(manual.level);
        for (int i = 0; i < 8; ++i) owner.step(manual, true);
        if (releasing) owner.step(manual, false);
        manual.level = 0.42f;
        const int before = manual.writes;
        assert(owner.step(manual, false));
        assert(owner.step(manual, true));
        assert(owner.step(manual, false, true));
        assert(manual.writes == before && manual.level == 0.42f);
    }
}
