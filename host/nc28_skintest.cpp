// nc28-skintest — run every case through ONE SkinHost in ONE process. The good skin is loaded
// first; every bad upload must leave it running and pixel-identical. A crash or hang of this
// process is itself a failed test (tests/run.sh watches for both).
//
//   nc28-skintest <cases.txt> <good.skin.wasm>
// cases.txt: one case per line:  <name> <EXPECTED> <path> [runtime_ticks]
//   EXPECTED: ACCEPT | REJECT_LOAD | REJECT_DRYRUN | UNLOAD_RUNTIME
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <string>
#include <vector>

#include "nc28_skin_host.h"
#include "presets.h"

using namespace nc28;

static bool read_file(const char *path, std::vector<uint8_t> &out) {
  FILE *f = fopen(path, "rb");
  if (!f) return false;
  uint8_t buf[65536];
  size_t n;
  while ((n = fread(buf, 1, sizeof(buf), f)) > 0) out.insert(out.end(), buf, buf + n);
  fclose(f);
  return true;
}

static uint64_t fb_hash(const SkinHost &h) {
  uint64_t x = 1469598103934665603ull;
  const uint16_t *p = h.framebuffer();
  for (int i = 0; i < 320 * 240; i++) { x ^= p[i]; x *= 1099511628211ull; }
  return x;
}

static double ms_since(std::chrono::steady_clock::time_point t0) {
  return std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - t0).count();
}

// Show the good skin at a known state and hash the screen.
static uint64_t settle_good(SkinHost &h) {
  apply_preset(h, *find_preset("03-home-moderate"));
  for (int i = 0; i < 10; i++) h.tick(30);
  return fb_hash(h);
}

static uint32_t fake_now = 0;
static uint32_t fake_clock() { return fake_now; }

int main(int argc, char **argv) {
  if (argc < 3) { fprintf(stderr, "usage: nc28-skintest <cases.txt> <good.skin.wasm>\n"); return 64; }
  std::vector<uint8_t> good;
  if (!read_file(argv[2], good)) { fprintf(stderr, "cannot read %s\n", argv[2]); return 66; }
  FILE *cf = fopen(argv[1], "r");
  if (!cf) { fprintf(stderr, "cannot read %s\n", argv[1]); return 66; }

  int bad = 0, total = 0;
  SkinHost host;
  auto t0 = std::chrono::steady_clock::now();
  Verdict gv = host.load(good.data(), good.size());
  printf("%-26s %-15s %-15s %8.1f ms  %s\n", "classic (good skin)", "ACCEPT", to_string(gv), ms_since(t0), gv == Verdict::ACCEPTED ? host.info().c_str() : host.reason().c_str());
  total++;
  if (gv != Verdict::ACCEPTED) { printf("good skin rejected - cannot continue\n"); return 1; }
  uint64_t baseline = settle_good(host);

  char line[1024];
  while (fgets(line, sizeof(line), cf)) {
    char name[128], expected[32], path[768];
    int rt = 300;
    if (line[0] == '#' || sscanf(line, "%127s %31s %767s %d", name, expected, path, &rt) < 3) continue;
    total++;
    std::vector<uint8_t> bytes;
    if (!read_file(path, bytes)) { printf("%-26s %-15s %-15s %8s     cannot read %s\n", name, expected, "MISSING", "-", path); bad++; continue; }

    auto t1 = std::chrono::steady_clock::now();
    Verdict v = host.load(bytes.data(), bytes.size());
    std::string actual = to_string(v), reason = host.reason();
    bool intact = true;
    if (v == Verdict::ACCEPTED) {
      reason = host.info().substr(0, 60);
      for (int i = 0; i < rt && host.state() == State::ACTIVE; i++) {
        if (i % 50 == 10) { host.set_num(NC28_K_PM25, (float) (i % 120)); host.touch(160, 120, true); }
        if (i % 50 == 12) host.touch(160, 120, false);
        if (i % 97 == 5) host.event(i % 2 ? NC28_EV_WAKE : NC28_EV_HOME);
        host.tick(30);
        while (host.next_action()) {}
      }
      if (host.state() != State::ACTIVE) { actual = "UNLOAD_RUNTIME"; reason = host.reason(); }
    }
    double ms = ms_since(t1);
    // the good skin must be back (after an accept/unload) or still running (after a reject)
    if (v == Verdict::ACCEPTED) {
      if (host.load(good.data(), good.size()) != Verdict::ACCEPTED) intact = false;
    }
    if (intact) intact = host.state() == State::ACTIVE && settle_good(host) == baseline;
    bool ok = actual == expected && intact;
    if (!ok) bad++;
    printf("%-26s %-15s %-15s %8.1f ms  %s%s%s\n", name, expected, actual.c_str(), ms, ok ? "" : "** WRONG ** ", intact ? "" : "[good skin NOT intact] ", reason.c_str());
    fflush(stdout);
  }
  fclose(cf);

  // host-level rules, with a fake clock: escape hold and the "proven good" boot rule
  {
    total++;
    SkinHost h(Limits(), fake_clock);
    fake_now = 1000;
    bool ok = h.load(good.data(), good.size()) == Verdict::ACCEPTED;
    while (h.next_action()) {}
    h.touch(100, 100, true);
    fake_now += 4999; h.tick(30);
    bool early = false;
    for (int a; (a = h.next_action());) if (a == HOST_ACT_ESCAPE) early = true;
    fake_now += 1; h.tick(30);
    bool fired = false;
    for (int a; (a = h.next_action());) if (a == HOST_ACT_ESCAPE) fired = true;
    h.touch(50, 50, true);   // still held: must not reach the skin as a new press
    h.touch(50, 50, false);  // release ends the escape
    ok = ok && !early && fired && h.state() == State::ACTIVE;
    if (!ok) bad++;
    printf("%-26s %-15s %-15s %8s     %s\n", "host-escape-5s-hold", "ESCAPE@5000ms", ok ? "ESCAPE@5000ms" : "WRONG", "-",
           ok ? "no escape at 4999 ms, HOST_ACT_ESCAPE at 5000 ms, skin got a release" : "escape rule broken");
    total++;
    bool before = h.proven_good();
    fake_now += 60000;
    bool after = h.proven_good();
    ok = !before && after;
    if (!ok) bad++;
    printf("%-26s %-15s %-15s %8s     %s\n", "host-proven-good-60s", "GOOD@60s", ok ? "GOOD@60s" : "WRONG", "-",
           ok ? "not good before 60 s of running, good after" : "boot rule broken");
  }
  printf("\n%d cases, %d wrong. host worst single call: %u ms\n", total, bad, host.worst_call_ms());
  return bad ? 1 : 0;
}
