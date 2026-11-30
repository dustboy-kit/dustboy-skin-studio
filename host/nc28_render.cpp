// nc28-render — desktop only. Load a skin through the safe host and write one state as PNG.
//   nc28-render <skin.wasm> --state 03-home-moderate --out shot.png [--ticks 40] [--bench 20]
#include <chrono>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <vector>

#include "nc28_skin_host.h"
#include "presets.h"

#define STB_IMAGE_WRITE_IMPLEMENTATION
#include "stb_image_write.h"

using namespace nc28;

static double ms_since(std::chrono::steady_clock::time_point t0) {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
}

static bool read_file(const char *path, std::vector<uint8_t> &out) {
  FILE *f = fopen(path, "rb");
  if (!f) return false;
  uint8_t buf[65536];
  size_t n;
  while ((n = fread(buf, 1, sizeof(buf), f)) > 0) out.insert(out.end(), buf, buf + n);
  fclose(f);
  return true;
}

static bool write_png(const char *path, const uint16_t *fb, int w, int h) {
  std::vector<uint8_t> rgb((size_t) w * h * 3);
  for (int i = 0; i < w * h; i++) {
    uint16_t v = fb[i];
    int r = v >> 11, g = (v >> 5) & 63, b = v & 31;
    rgb[i * 3] = (uint8_t) ((r << 3) | (r >> 2));
    rgb[i * 3 + 1] = (uint8_t) ((g << 2) | (g >> 4));
    rgb[i * 3 + 2] = (uint8_t) ((b << 3) | (b >> 2));
  }
  return stbi_write_png(path, w, h, 3, rgb.data(), w * 3) != 0;
}

int main(int argc, char **argv) {
  const char *skin = nullptr, *state = "03-home-moderate", *out = nullptr;
  int ticks = 40, bench = 0;
  Limits lim;
  for (int i = 1; i < argc; i++) {
    if (!strcmp(argv[i], "--state") && i + 1 < argc) state = argv[++i];
    else if (!strcmp(argv[i], "--out") && i + 1 < argc) out = argv[++i];
    else if (!strcmp(argv[i], "--ticks") && i + 1 < argc) ticks = atoi(argv[++i]);
    else if (!strcmp(argv[i], "--bench") && i + 1 < argc) bench = atoi(argv[++i]);
    else if (!strcmp(argv[i], "--instr-per-ms") && i + 1 < argc) lim.instr_per_ms = (uint32_t) atol(argv[++i]);
    else if (argv[i][0] != '-') skin = argv[i];
    else { fprintf(stderr, "unknown option %s\n", argv[i]); return 64; }
  }
  if (!skin) {
    fprintf(stderr, "usage: nc28-render <skin.wasm> --state <id> --out file.png [--ticks N] [--bench N]\nstates:");
    for (int i = 0; i < kPresetCount; i++) fprintf(stderr, " %s", kPresets[i].id);
    fprintf(stderr, "\n");
    return 64;
  }
  const Preset *p = find_preset(state);
  if (!p) { fprintf(stderr, "unknown state %s\n", state); return 64; }
  std::vector<uint8_t> bytes;
  if (!read_file(skin, bytes)) { fprintf(stderr, "cannot read %s\n", skin); return 66; }

  SkinHost host(lim);
  auto t0 = std::chrono::steady_clock::now();
  Verdict v = host.load(bytes.data(), bytes.size());
  double load_ms = ms_since(t0);
  printf("skin     %s (%zu bytes)\n", skin, bytes.size());
  printf("verdict  %s in %.1f ms (validate + dry run of %u frames + fresh start)\n", to_string(v), load_ms, lim.dryrun_frames);
  if (v != Verdict::ACCEPTED) { printf("reason   %s\n", host.reason().c_str()); return 2; }
  printf("info     %s\n", host.info().c_str());

  apply_preset(host, *p);
  double tick_sum = 0, tick_max = 0;
  for (int i = 0; i < ticks; i++) {
    auto t1 = std::chrono::steady_clock::now();
    host.tick(30);
    double d = ms_since(t1);
    tick_sum += d;
    if (d > tick_max) tick_max = d;
    if (host.state() != State::ACTIVE) { printf("UNLOADED during ticks: %s\n", host.reason().c_str()); return 2; }
  }
  printf("ticks    %d x 30 ms: avg %.2f ms, max %.2f ms (wall, per tick)\n", ticks, tick_sum / ticks, tick_max);
  if (out) {
    if (!write_png(out, host.framebuffer(), (int) lim.width, (int) lim.height)) { fprintf(stderr, "cannot write %s\n", out); return 73; }
    printf("wrote    %s (%s)\n", out, state);
  }
  if (bench > 0) {  // full-screen redraws: switch page WAKE <-> HOME, time the tick that draws it
    double sum = 0, mx = 0;
    for (int i = 0; i < bench; i++) {
      host.event(i % 2 ? NC28_EV_HOME : NC28_EV_WAKE);
      auto t1 = std::chrono::steady_clock::now();
      host.tick(30);
      double d = ms_since(t1);
      Rect r = host.dirty();
      if (r.x1 != 0 || r.y1 != 0 || r.x2 != (int) lim.width - 1 || r.y2 != (int) lim.height - 1)
        printf("note: page switch %d redrew only %d,%d-%d,%d\n", i, r.x1, r.y1, r.x2, r.y2);
      sum += d;
      if (d > mx) mx = d;
    }
    printf("full     %d page switches: avg %.2f ms, max %.2f ms per full 320x240 redraw (wall)\n", bench, sum / bench, mx);
  }
  return host.state() == State::ACTIVE ? 0 : 2;
}
