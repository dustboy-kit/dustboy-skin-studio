// nc28_skin_host.cpp — see nc28_skin_host.h. Every path that touches the skin is checked; a
// failure anywhere becomes a reason string and a state change, never a crash or a hang.
#include "nc28_skin_host.h"

#include <chrono>
#include <cmath>
#include <cstdarg>
#include <cstdio>
#include <cstdlib>
#include <cstring>

#include "wasm_export.h"

namespace nc28 {

const char *to_string(State s) {
  switch (s) {
    case State::EMPTY: return "EMPTY";
    case State::ACTIVE: return "ACTIVE";
    case State::FALLBACK: return "FALLBACK";
  }
  return "?";
}

const char *to_string(Verdict v) {
  switch (v) {
    case Verdict::ACCEPTED: return "ACCEPT";
    case Verdict::REJECTED_LOAD: return "REJECT_LOAD";
    case Verdict::REJECTED_DRYRUN: return "REJECT_DRYRUN";
  }
  return "?";
}

namespace {
Allocator g_alloc;
}

void set_allocator(const Allocator &a) { g_alloc = a; }
void *host_malloc(size_t n) { return g_alloc.malloc_fn ? g_alloc.malloc_fn(n) : malloc(n); }
void host_free(void *p) { if (!p) return; if (g_alloc.free_fn) g_alloc.free_fn(p); else free(p); }

bool Bytes::assign(const uint8_t *src, size_t len) {
  if (src == p && len == n) return true;
  clear();
  if (!len) return true;
  uint8_t *q = (uint8_t *) host_malloc(len);
  if (!q) return false;
  memcpy(q, src, len);
  p = q;
  n = len;
  return true;
}
bool Bytes::resize_zero(size_t len) {
  clear();
  if (!len) return true;
  uint8_t *q = (uint8_t *) host_malloc(len);
  if (!q) return false;
  memset(q, 0, len);
  p = q;
  n = len;
  return true;
}
void Bytes::clear() { host_free(p); p = nullptr; n = 0; }

namespace {

std::string fmt(const char *f, ...) {
  char buf[256];
  va_list ap;
  va_start(ap, f);
  vsnprintf(buf, sizeof(buf), f, ap);
  va_end(ap);
  return buf;
}

uint32_t steady_ms() {
  using namespace std::chrono;
  return (uint32_t) duration_cast<milliseconds>(steady_clock::now().time_since_epoch()).count();
}

bool runtime_ready() {
  static int state = 0;  // 0 not tried, 1 ok, -1 failed
  if (state == 0) {
    RuntimeInitArgs args;
    memset(&args, 0, sizeof(args));
    if (g_alloc.malloc_fn && g_alloc.free_fn) {
      args.mem_alloc_type = Alloc_With_Allocator;
      args.mem_alloc_option.allocator.malloc_func = (void *) g_alloc.malloc_fn;
      args.mem_alloc_option.allocator.realloc_func = (void *) g_alloc.realloc_fn;
      args.mem_alloc_option.allocator.free_func = (void *) g_alloc.free_fn;
    } else {
      args.mem_alloc_type = Alloc_With_System_Allocator;
    }
    state = wasm_runtime_full_init(&args) ? 1 : -1;
    if (state == 1) wasm_runtime_set_log_level(WASM_LOG_LEVEL_FATAL);  // reasons go through reason()
  }
  return state == 1;
}

// Exports a skin must have. params/results: i = i32, f = f32.
enum Fn { F_ABI, F_INFO, F_STRBUF, F_FB, F_INIT, F_SET_NUM, F_SET_STR, F_EVENT, F_TOUCH, F_TICK, F_DIRTY, F_ACTION, F_REQUIRED, F_CTORS = F_REQUIRED, F_COUNT };
struct Sig { const char *name, *params, *results; };
const Sig kSig[F_COUNT] = {
  {"skin_abi", "", "i"},         {"skin_info", "", "i"},        {"skin_strbuf", "", "i"},
  {"skin_fb", "", "i"},          {"skin_init", "ii", "i"},      {"skin_set_num", "if", ""},
  {"skin_set_str", "i", ""},     {"skin_event", "i", ""},       {"skin_touch", "iii", ""},
  {"skin_tick", "i", "i"},       {"skin_dirty_rect", "", "i"},  {"skin_action", "", "i"},
  {"_initialize", "", ""},       // optional (C constructors of a reactor module)
};

char kind_char(wasm_valkind_t k) {
  switch (k) {
    case WASM_I32: return 'i';
    case WASM_I64: return 'I';
    case WASM_F32: return 'f';
    case WASM_F64: return 'F';
    default: return '?';
  }
}

// Bounds-checked reader for the static pass over the raw bytes.
struct Reader {
  const uint8_t *p, *end;
  bool ok = true;
  uint8_t u8() {
    if (p >= end) { ok = false; return 0; }
    return *p++;
  }
  uint32_t leb() {
    uint32_t r = 0;
    for (int i = 0; i < 5; i++) {
      uint8_t b = u8();
      if (!ok) return 0;
      r |= (uint32_t) (b & 0x7f) << (7 * i);
      if (!(b & 0x80)) return r;
    }
    ok = false;
    return 0;
  }
  std::string name() {
    uint32_t n = leb();
    if (!ok || (size_t) (end - p) < n) { ok = false; return ""; }
    std::string s((const char *) p, n > 40 ? 40 : n);
    p += n;
    return s;
  }
};

}  // namespace

void SkinHost::Watchdog::run() {
  std::unique_lock<std::mutex> lk(m);
  while (!quit) {
    if (!armed) { cv.wait(lk); continue; }
    uint64_t g = gen;
    if (cv.wait_until(lk, deadline, [&] { return quit || !armed || gen != g; })) continue;
    if (armed && gen == g && !fired) {
      fired = true;
      wasm_runtime_terminate((wasm_module_inst_t) target);
    }
    cv.wait(lk, [&] { return quit || !armed || gen != g; });
  }
}

void SkinHost::Watchdog::arm(void *inst, uint32_t ms) {
  std::lock_guard<std::mutex> lk(m);
  if (!started) { t = std::thread([this] { run(); }); started = true; }
  target = inst;
  deadline = std::chrono::steady_clock::now() + std::chrono::milliseconds(ms);
  armed = true;
  fired = false;
  gen++;
  cv.notify_all();
}

bool SkinHost::Watchdog::disarm() {
  std::lock_guard<std::mutex> lk(m);
  armed = false;
  bool f = fired;
  fired = false;
  cv.notify_all();
  return f;
}

SkinHost::Watchdog::~Watchdog() {
  {
    std::lock_guard<std::mutex> lk(m);
    quit = true;
    cv.notify_all();
  }
  if (started) t.join();
}

struct SkinHost::Instance {
  Bytes bytes;                     // WAMR keeps pointers into the module buffer: owned here
  wasm_module_t module = nullptr;
  wasm_module_inst_t inst = nullptr;
  wasm_exec_env_t env = nullptr;
  wasm_function_inst_t fn[F_COUNT] = {};
  uint32_t strbuf = 0, fb = 0;     // app offsets, re-resolved on every use (memory may move)
  uint32_t ticks = 0;
  std::string info;
};

SkinHost::SkinHost(const Limits &lim, ClockFn clock) : lim_(lim), clock_(clock) {
  fb_.resize_zero((size_t) lim_.width * lim_.height * 2);
  for (float &v : num_) v = NAN;
  num_[NC28_K_HOUR] = -1;
  memset(str_, 0, sizeof(str_));
}

SkinHost::~SkinHost() { destroy(active_); }

uint32_t SkinHost::now() const { return clock_ ? clock_() : steady_ms(); }

void SkinHost::fail(const std::string &why) { reason_ = why; }

void SkinHost::queue(int act) {
  int next = (act_head_ + 1) % 32;
  if (next == act_tail_) return;  // full: drop, never block
  actions_[act_head_] = act;
  act_head_ = next;
}

int SkinHost::next_action() {
  if (act_tail_ == act_head_) return 0;
  int a = actions_[act_tail_];
  act_tail_ = (act_tail_ + 1) % 32;
  return a;
}

void SkinHost::destroy(Instance *&in) {
  if (!in) return;
  if (in->env) wasm_runtime_destroy_exec_env(in->env);
  if (in->inst) wasm_runtime_deinstantiate(in->inst);
  if (in->module) wasm_runtime_unload(in->module);
  delete in;
  in = nullptr;
}

#include "skin_host_check.inc"   // the static pass: what a .skin.wasm may import and export
#include "skin_host_calls.inc"   // calls into the skin with a time budget, and loading it
#include "skin_host_run.inc"   // starting, frames, falling back to the last good skin, unloading
#include "skin_host_inputs.inc"   // values, events and touch from the firmware, the tick
