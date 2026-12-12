#include "spectrum.h"
#include <array>
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <vector>

using Frame = std::array<uint8_t, 32>;
static std::vector<Frame> g;
static void on(const Frame& f) { g.push_back(f); }

static uint8_t peak(const Frame& f, int lo, int hi) {
  uint8_t m = 0;
  for (int i = lo; i < hi; ++i) if (f[i] > m) m = f[i];
  return m;
}
static void sine(int16_t* o, size_t n, double hz, double amp, size_t t0) {
  const double k = 6.283185307179586476 * hz / 48000.0;
  for (size_t i = 0; i < n; ++i)
    o[i] = static_cast<int16_t>(amp * std::sin(k * double(t0 + i)));
}
static int fail(const char* msg) {
  std::fprintf(stderr, "FAIL: %s\n", msg);
  return 1;
}
static int cadence() {
  const size_t n[9] = {0, 1, 1599, 1600, 1601, 3199, 3200, 4799, 4800};
  const size_t e[9] = {0, 0, 0, 1, 1, 1, 2, 2, 3};
  std::vector<int16_t> z(4800, 0);
  for (int i = 0; i < 9; ++i) {
    Spectrum s;
    g.clear();
    s.push(z.data(), n[i], on);
    if (g.size() != e[i]) {
      std::fprintf(stderr, "FAIL: cadence n=%zu got %zu want %zu\n", n[i], g.size(), e[i]);
      return 1;
    }
    for (const auto& f : g)
      if (peak(f, 0, 32)) return fail("zero PCM emitted energy");
  }
  Spectrum s;
  g.clear();
  s.push(z.data(), 800, on);
  s.push(z.data(), 799, on);
  if (!g.empty()) return fail("cadence 1599 split");
  s.push(z.data(), 1, on);
  if (g.size() != 1) return fail("cadence 800+799+1");
  s.push(z.data(), 1599, on);
  if (g.size() != 1) return fail("cadence leftover 1599");
  s.push(z.data(), 1, on);
  return g.size() == 2 ? 0 : fail("cadence second boundary");
}
static std::vector<Frame> run(const int16_t* x, size_t n, size_t chunk) {
  Spectrum s;
  g.clear();
  for (size_t i = 0; i < n;) {
    size_t c = chunk < n - i ? chunk : n - i;
    s.push(x + i, c, on);
    i += c;
  }
  return g;
}
static int chunking() {
  std::vector<int16_t> x(4800);
  sine(x.data(), 4800, 1000.0, 8000.0, 0);
  auto a = run(x.data(), 4800, 4800);
  if (a.size() != 3) return fail("chunking cadence");
  if (a != run(x.data(), 4800, 1) || a != run(x.data(), 4800, 17) ||
      a != run(x.data(), 4800, 1599))
    return fail("chunking inequivalent");
  return 0;
}
static Frame hold(double hz, double amp, int frames) {
  Spectrum s;
  std::vector<int16_t> x(1600);
  g.clear();
  for (int k = 0; k < frames; ++k) {
    sine(x.data(), 1600, hz, amp, size_t(k) * 1600);
    s.push(x.data(), 1600, on);
  }
  return g.back();
}
static int decay() {
  Spectrum s;
  std::vector<int16_t> x(1600), z(96000, 0);
  sine(x.data(), 1600, 1000.0, 20000.0, 0);
  g.clear();
  s.push(x.data(), 1600, on);
  if (g.size() != 1 || peak(g[0], 0, 32) == 0) return fail("no attack");
  g.clear();
  s.push(z.data(), 96000, on);
  if (g.size() != 60) return fail("2s cadence");
  if (peak(g.front(), 0, 32) == 0) return fail("release not smooth");
  return peak(g.back(), 0, 32) ? fail("2s silence not settled") : 0;
}
static int bands() {
  Frame a = hold(100.0, 8000.0, 16), b = hold(1000.0, 8000.0, 16),
        c = hold(8000.0, 8000.0, 16);
  if (peak(a, 0, 11) <= peak(a, 11, 32)) return fail("100Hz not first third");
  if (peak(b, 11, 22) <= peak(b, 0, 11) || peak(b, 11, 22) <= peak(b, 22, 32))
    return fail("1kHz not middle third");
  return peak(c, 22, 32) > peak(c, 0, 22) ? 0 : fail("8kHz not upper third");
}
static int levels() {
  const double fs = 32767.0;
  uint8_t lo = peak(hold(1000.0, fs * std::pow(10.0, -30.0 / 20.0), 16), 0, 32);
  uint8_t hi = peak(hold(1000.0, fs * std::pow(10.0, -12.0 / 20.0), 16), 0, 32);
  if (lo >= hi) {
    std::fprintf(stderr, "FAIL: -30dBFS peak %u >= -12dBFS peak %u\n", lo, hi);
    return 1;
  }
  return 0;
}
int main() {
  int rc = cadence() | chunking() | decay() | bands() | levels();
  if (rc) std::fprintf(stderr, "spectrum regression failed\n");
  return rc;
}
