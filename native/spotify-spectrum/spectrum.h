#pragma once
#ifndef SPECTRUM_H
#define SPECTRUM_H

#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

// Real-time 32-band music spectrum meter for 48 kHz mono signed 16-bit PCM.
// Emits one 32-band frame (0..255 per band) per 1600 input samples (30 Hz).
// Standard library only; zero dynamic allocations after (and during) construction.
class Spectrum {
public:
    Spectrum() {
        ring_.fill(0);
        re_.fill(0.0f);
        im_.fill(0.0f);
        power_.fill(0.0f);
        env_.fill(0.0f);
        ringPos_ = 0;
        hopCount_ = 0;

        // Periodic Hann window with 1/32768 PCM normalization folded in.
        constexpr double kInvPcmScale = 1.0 / 32768.0;
        for (std::size_t n = 0; n < kWindowSize; ++n) {
            const double phase = kTwoPi * static_cast<double>(n) / static_cast<double>(kWindowSize);
            window_[n] = static_cast<float>(0.5 * (1.0 - std::cos(phase)) * kInvPcmScale);
        }

        // Shared twiddle table: cos/sin(2*pi*k / kWindowSize) for k = 0..kFftSize-1.
        // Used by both the kFftSize-point complex FFT (stride = kWindowSize / len)
        // and the real-FFT unpack step (stride = 1).
        for (std::size_t k = 0; k < kFftSize; ++k) {
            const double angle = kTwoPi * static_cast<double>(k) / static_cast<double>(kWindowSize);
            twCos_[k] = static_cast<float>(std::cos(angle));
            twSin_[k] = static_cast<float>(std::sin(angle));
        }

        // Bit-reversal table for the kFftSize-point complex FFT.
        for (std::size_t i = 0; i < kFftSize; ++i) {
            std::size_t rev = 0;
            std::size_t val = i;
            for (std::size_t b = 0; b < kFftBits; ++b) {
                rev = (rev << 1u) | (val & 1u);
                val >>= 1u;
            }
            bitRev_[i] = static_cast<std::uint16_t>(rev);
        }

        // 32 logarithmically spaced bands with centers from 45 Hz to 16 kHz.
        // Parseval normalization for a periodic Hann window:
        //   sum_lobe(|X[k]|^2) = (3/32) * N^2 * A^2  for a sine of peak amplitude A.
        constexpr double kMinCenterHz = 45.0;
        constexpr double kMaxCenterHz = 16000.0;
        constexpr double kPowerNorm =
            32.0 / (3.0 * static_cast<double>(kWindowSize) * static_cast<double>(kWindowSize));

        const double logRatio = std::log(kMaxCenterHz / kMinCenterHz);
        const double stepLog = logRatio / static_cast<double>(kBandCount - 1u);
        const double halfStep = std::exp(0.5 * stepLog);
        const double hzToBin = static_cast<double>(kWindowSize) / static_cast<double>(kSampleRate);

        for (std::size_t i = 0; i < kBandCount; ++i) {
            const double frac = static_cast<double>(i) / static_cast<double>(kBandCount - 1u);
            const double fc = kMinCenterHz * std::exp(frac * logRatio);
            const double bLo = (fc / halfStep) * hzToBin;
            const double bHi = (fc * halfStep) * hzToBin;

            // Fractional bin-cell overlap (bin k spans [k - 0.5, k + 0.5]).
            int firstBin = static_cast<int>(std::floor(bLo + 0.5));
            int lastBin = static_cast<int>(std::ceil(bHi - 0.5));
            if (firstBin < 1) {
                firstBin = 1;
            }
            if (lastBin >= static_cast<int>(kHalfWindow)) {
                lastBin = static_cast<int>(kHalfWindow) - 1;
            }
            if (lastBin < firstBin) {
                lastBin = firstBin;
            }

            // Gentle frequency tilt (-3.0 dB at 45 Hz to +4.5 dB at 16 kHz)
            // keeps high bands lively on music while taming heavy sub-bass.
            const double tiltDb = -3.0 + 7.5 * frac;
            const double tiltPower = std::pow(10.0, tiltDb / 10.0);

            BandMap& band = bands_[i];
            band.firstBin = static_cast<std::uint16_t>(firstBin);
            band.lastBin = static_cast<std::uint16_t>(lastBin);
            band.firstWeight = binOverlap(bLo, bHi, firstBin);
            band.lastWeight = (lastBin > firstBin) ? binOverlap(bLo, bHi, lastBin) : 0.0f;
            band.gain = static_cast<float>(kPowerNorm * tiltPower);
        }
    }

    void push(const std::int16_t* mono,
              std::size_t count,
              void (*emit)(const std::array<std::uint8_t, 32>&)) {
        if (mono == nullptr || count == 0u) {
            return;
        }

        std::size_t offset = 0u;
        while (offset < count) {
            const std::size_t remainingInHop = kHopSize - hopCount_;
            const std::size_t remainingInput = count - offset;
            const std::size_t toCopy =
                (remainingInHop < remainingInput) ? remainingInHop : remainingInput;

            writeRing(mono + offset, toCopy);
            offset += toCopy;
            hopCount_ += toCopy;

            if (hopCount_ == kHopSize) {
                hopCount_ = 0u;
                processFrame(emit);
            }
        }
    }

private:
    static constexpr std::size_t kSampleRate = 48000u;
    static constexpr std::size_t kHopSize = 1600u;      // 30 Hz at 48 kHz
    static constexpr std::size_t kWindowSize = 4096u;   // Power of two
    static constexpr std::size_t kWindowMask = kWindowSize - 1u;
    static constexpr std::size_t kHalfWindow = kWindowSize / 2u; // 2048
    static constexpr std::size_t kFftSize = kWindowSize / 2u;    // 2048-pt complex FFT for 4096-pt real input
    static constexpr std::size_t kFftBits = 11u;                 // log2(2048)
    static constexpr std::size_t kBandCount = 32u;

    static constexpr double kTwoPi = 6.283185307179586476925286766559;

    // dB-to-unit transfer curve: linear from -60 dB.. -12 dB -> 0.0..0.8,
    // C1-continuous soft-knee tanh compression above -12 dB -> 0.8..1.0.
    static constexpr float kFloorDb = -60.0f;
    static constexpr float kKneeDb = -12.0f;
    static constexpr float kKneeOut = 0.8f;
    static constexpr float kInvLinearSpanDb = kKneeOut / (kKneeDb - kFloorDb);           // 1 / 60
    static constexpr float kInvKneeHeadroomDb = kInvLinearSpanDb / (1.0f - kKneeOut);    // 1 / 12
    static constexpr float kFloorEnergy = 1.0e-6f;                                       // 10^(-60/10)

    // Envelope ballistics at 30 Hz:
    // Fast attack captures transients; hybrid exponential + linear floor release
    // decays smoothly and reaches exact 0.0f within <= 38 zero-window frames (~1.35 s total).
    static constexpr float kAttackCoeff = 0.85f;
    static constexpr float kReleaseCoeff = 0.88f;
    static constexpr float kReleaseFloor = 0.001f;

    struct BandMap {
        std::uint16_t firstBin;
        std::uint16_t lastBin;
        float firstWeight;
        float lastWeight;
        float gain;
    };

    static float binOverlap(double loEdge, double hiEdge, int bin) {
        const double cellLo = static_cast<double>(bin) - 0.5;
        const double cellHi = static_cast<double>(bin) + 0.5;
        const double lo = (loEdge > cellLo) ? loEdge : cellLo;
        const double hi = (hiEdge < cellHi) ? hiEdge : cellHi;
        return (hi > lo) ? static_cast<float>(hi - lo) : 0.0f;
    }

    static float mapDbToUnit(float db) {
        if (db <= kFloorDb) {
            return 0.0f;
        }
        if (db <= kKneeDb) {
            return (db - kFloorDb) * kInvLinearSpanDb;
        }
        const float excess = (db - kKneeDb) * kInvKneeHeadroomDb;
        return kKneeOut + (1.0f - kKneeOut) * std::tanh(excess);
    }

    void writeRing(const std::int16_t* src, std::size_t count) {
        const std::size_t spaceToEnd = kWindowSize - ringPos_;
        if (count <= spaceToEnd) {
            std::memcpy(ring_.data() + ringPos_, src, count * sizeof(std::int16_t));
        } else {
            std::memcpy(ring_.data() + ringPos_, src, spaceToEnd * sizeof(std::int16_t));
            std::memcpy(ring_.data(), src + spaceToEnd, (count - spaceToEnd) * sizeof(std::int16_t));
        }
        ringPos_ = (ringPos_ + count) & kWindowMask;
    }

    void runRealFft() {
        // 1. Read sliding window oldest->newest, apply Hann window, and pack
        //    even/odd real samples into complex z[m] = x[2m] + i*x[2m+1] in bit-reversed order.
        for (std::size_t m = 0u; m < kFftSize; ++m) {
            const std::size_t nEven = m << 1u;
            const std::size_t nOdd = nEven + 1u;
            const std::size_t idxEven = (ringPos_ + nEven) & kWindowMask;
            const std::size_t idxOdd = (ringPos_ + nOdd) & kWindowMask;
            const std::size_t dst = bitRev_[m];
            re_[dst] = static_cast<float>(ring_[idxEven]) * window_[nEven];
            im_[dst] = static_cast<float>(ring_[idxOdd]) * window_[nOdd];
        }

        // 2. Iterative in-place radix-2 Cooley-Tukey FFT of size kFftSize (2048).
        for (std::size_t len = 2u; len <= kFftSize; len <<= 1u) {
            const std::size_t half = len >> 1u;
            const std::size_t twStep = kWindowSize / len;
            for (std::size_t base = 0u; base < kFftSize; base += len) {
                for (std::size_t j = 0u; j < half; ++j) {
                    const std::size_t twIdx = j * twStep;
                    const float wr = twCos_[twIdx];
                    const float wi = twSin_[twIdx];
                    const std::size_t i0 = base + j;
                    const std::size_t i1 = i0 + half;
                    const float ur = re_[i0];
                    const float ui = im_[i0];
                    const float vr = re_[i1];
                    const float vi = im_[i1];
                    const float tr = wr * vr + wi * vi;
                    const float ti = wr * vi - wi * vr;
                    re_[i0] = ur + tr;
                    im_[i0] = ui + ti;
                    re_[i1] = ur - tr;
                    im_[i1] = ui - ti;
                }
            }
        }

        // 3. Unpack N/2-point complex DFT Z into single-sided real power spectrum |X[0..N/2]|^2.
        const float dc = re_[0] + im_[0];
        const float nyq = re_[0] - im_[0];
        power_[0] = dc * dc;
        power_[kHalfWindow] = nyq * nyq;

        const std::size_t quarter = kFftSize >> 1u;
        power_[quarter] = re_[quarter] * re_[quarter] + im_[quarter] * im_[quarter];

        for (std::size_t k = 1u; k < quarter; ++k) {
            const std::size_t mk = kFftSize - k;
            const float zr1 = re_[k];
            const float zi1 = im_[k];
            const float zr2 = re_[mk];
            const float zi2 = im_[mk];

            const float er = 0.5f * (zr1 + zr2);
            const float ei = 0.5f * (zi1 - zi2);
            const float orVal = 0.5f * (zi1 + zi2);
            const float oiVal = 0.5f * (zr2 - zr1);

            const float c = twCos_[k];
            const float s = twSin_[k];
            const float tr = c * orVal + s * oiVal;
            const float ti = c * oiVal - s * orVal;

            const float xr1 = er + tr;
            const float xi1 = ei + ti;
            const float xr2 = er - tr;
            const float xi2 = ei - ti;

            power_[k] = xr1 * xr1 + xi1 * xi1;
            power_[mk] = xr2 * xr2 + xi2 * xi2;
        }
    }

    void processFrame(void (*emit)(const std::array<std::uint8_t, 32>&)) {
        runRealFft();

        std::array<std::uint8_t, kBandCount> out{};
        for (std::size_t i = 0u; i < kBandCount; ++i) {
            const BandMap& band = bands_[i];
            float energy = power_[band.firstBin] * band.firstWeight;
            if (band.lastBin > band.firstBin) {
                for (std::size_t k = static_cast<std::size_t>(band.firstBin) + 1u;
                     k < static_cast<std::size_t>(band.lastBin);
                     ++k) {
                    energy += power_[k];
                }
                energy += power_[band.lastBin] * band.lastWeight;
            }

            const float scaled = energy * band.gain;
            float target = 0.0f;
            if (scaled > kFloorEnergy) {
                target = mapDbToUnit(10.0f * std::log10(scaled));
            }

            float cur = env_[i];
            if (target >= cur) {
                cur += (target - cur) * kAttackCoeff;
            } else {
                const float next = target + (cur - target) * kReleaseCoeff - kReleaseFloor;
                cur = (next > target) ? next : target;
            }
            if (cur < 0.0f) {
                cur = 0.0f;
            } else if (cur > 1.0f) {
                cur = 1.0f;
            }
            env_[i] = cur;

            int level = static_cast<int>(cur * 255.0f + 0.5f);
            if (level < 0) {
                level = 0;
            } else if (level > 255) {
                level = 255;
            }
            out[i] = static_cast<std::uint8_t>(level);
        }

        if (emit != nullptr) {
            emit(out);
        }
    }

    std::array<std::int16_t, kWindowSize> ring_;
    std::array<float, kWindowSize> window_;
    std::array<float, kFftSize> twCos_;
    std::array<float, kFftSize> twSin_;
    std::array<std::uint16_t, kFftSize> bitRev_;
    std::array<float, kFftSize> re_;
    std::array<float, kFftSize> im_;
    std::array<float, kHalfWindow + 1u> power_;
    std::array<BandMap, kBandCount> bands_;
    std::array<float, kBandCount> env_;
    std::size_t ringPos_;
    std::size_t hopCount_;
};

#endif // SPECTRUM_H
