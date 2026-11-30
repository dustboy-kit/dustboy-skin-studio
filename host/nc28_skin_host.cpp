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

// ---------------------------------------------------------------------------------- static pass
bool SkinHost::static_check(const uint8_t *b, size_t n) {
  if (n == 0) { fail("empty file"); return false; }
  if (n > lim_.max_module) { fail(fmt("file is %zu bytes, limit %u", n, lim_.max_module)); return false; }
  if (n < 8 || memcmp(b, "\0asm", 4) != 0) { fail("not a wasm module (bad magic)"); return false; }
  if (b[4] != 1 || b[5] || b[6] || b[7]) { fail("unsupported wasm version"); return false; }
  Reader r{b + 8, b + n};
  bool memory_seen = false;
  while (r.ok && r.p < r.end) {
    uint8_t id = r.u8();
    uint32_t size = r.leb();
    if (!r.ok || (size_t) (r.end - r.p) < size) { fail("truncated or malformed section table"); return false; }
    Reader s{r.p, r.p + size};
    r.p += size;
    if (id == 2) {  // imports
      uint32_t count = s.leb();
      if (count > 0) {
        std::string mod = s.name(), field = s.name();
        fail(fmt("has %u import(s), first %s.%s - a skin must import nothing", count, mod.c_str(), field.c_str()));
        return false;
      }
    } else if (id == 5) {  // memory
      uint32_t count = s.leb();
      if (count != 1) { fail(fmt("%u memories, need exactly 1", count)); return false; }
      uint32_t flags = s.leb();
      if (flags & 0x04) { fail("64-bit memory not allowed"); return false; }
      if (flags & 0x02) { fail("shared memory not allowed"); return false; }
      uint32_t min = s.leb();
      if (!(flags & 0x01)) { fail("memory has no declared max (required, <= 32 pages)"); return false; }
      uint32_t max = s.leb();
      if (!s.ok) { fail("malformed memory section"); return false; }
      if (max > lim_.max_pages) { fail(fmt("memory max %u pages, limit %u (%u KB)", max, lim_.max_pages, lim_.max_pages * 64)); return false; }
      if (min > max) { fail("memory min > max"); return false; }
      memory_seen = true;
    } else if (id == 4) {  // tables: a declared max, and a small one (table.fill/copy/grow cost)
      uint32_t count = s.leb();
      for (uint32_t t = 0; t < count && s.ok; t++) {
        s.u8();  // element type
        uint32_t flags = s.leb(), min = s.leb();
        if (!(flags & 0x01)) { fail("table has no declared max"); return false; }
        uint32_t max = s.leb();
        if (s.ok && (max > lim_.max_table || min > max)) { fail(fmt("table max %u entries, limit %u", max, lim_.max_table)); return false; }
      }
    } else if (id == 8) {  // start function: would run inside instantiate, before any budget
      fail("has a start function (not allowed: it would run before the host can limit it)");
      return false;
    }
    if (!s.ok) { fail(fmt("malformed section %u", id)); return false; }
  }
  if (!r.ok) { fail("truncated module"); return false; }
  if (!memory_seen) { fail("no memory section"); return false; }
  return true;
}

// ---------------------------------------------------------------------------------- calls
bool SkinHost::mem_range(Instance *in, uint32_t off, uint32_t len, uint8_t **native) {
  wasm_memory_inst_t mem = wasm_runtime_get_default_memory(in->inst);
  if (!mem) return false;
  uint64_t size = (uint64_t) wasm_memory_get_cur_page_count(mem) * wasm_memory_get_bytes_per_page(mem);
  if ((uint64_t) off + len > size) return false;
  uint8_t *base = (uint8_t *) wasm_memory_get_base_address(mem);
  if (!base) return false;
  if (native) *native = base + off;
  return true;
}

bool SkinHost::call(Instance *in, int f, uint32_t argc, void *args, uint32_t nres, void *res, uint32_t budget_ms) {
  uint64_t limit = (uint64_t) budget_ms * lim_.instr_per_ms;
  wasm_runtime_set_instruction_count_limit(in->env, limit > 0x7fffffff ? 0x7fffffff : (int) limit);
  uint32_t t0 = now();
  wd_.arm(in->inst, budget_ms);
  bool ok = wasm_runtime_call_wasm_a(in->env, in->fn[f], nres, (wasm_val_t *) res, argc, (wasm_val_t *) args);
  bool fired = wd_.disarm();
  uint32_t dt = now() - t0;
  last_call_ms_ = dt;
  if (dt > worst_call_ms_) worst_call_ms_ = dt;
  if (fired) {  // deadline passed: over budget even if the call happened to return
    fail(fmt("%s over budget: stopped by the watchdog after %u ms (budget %u ms)", kSig[f].name, dt, budget_ms));
    return false;
  }
  if (!ok) {
    const char *ex = wasm_runtime_get_exception(in->inst);
    std::string e = ex ? ex : "unknown error";
    if (e.find("instruction limit") != std::string::npos)
      fail(fmt("%s over budget: stopped at the instruction limit after %u ms (budget %u ms)", kSig[f].name, dt, budget_ms));
    else
      fail(fmt("%s trapped: %s", kSig[f].name, e.c_str()));
    wasm_runtime_clear_exception(in->inst);
    return false;
  }
  if (dt > budget_ms) {
    fail(fmt("%s took %u ms, budget %u ms", kSig[f].name, dt, budget_ms));
    return false;
  }
  // memory.grow is capped by the declared max (checked <= max_pages), so this can't exceed it;
  // check anyway, it is cheap.
  wasm_memory_inst_t mem = wasm_runtime_get_default_memory(in->inst);
  if (!mem || wasm_memory_get_cur_page_count(mem) > lim_.max_pages) {
    fail("memory above the page limit");
    return false;
  }
  return true;
}

static wasm_val_t I(int32_t v) { wasm_val_t x; memset(&x, 0, sizeof(x)); x.kind = WASM_I32; x.of.i32 = v; return x; }
static wasm_val_t F(float v) { wasm_val_t x; memset(&x, 0, sizeof(x)); x.kind = WASM_F32; x.of.f32 = v; return x; }

// ---------------------------------------------------------------------------------- loading
Verdict SkinHost::try_load(const uint8_t *bytes, size_t len, Instance *&out) {
  out = nullptr;
  if (!runtime_ready()) { fail("wasm runtime failed to initialise"); return Verdict::REJECTED_LOAD; }
  if (!bytes && len) { fail("no data"); return Verdict::REJECTED_LOAD; }
  if (!static_check(bytes, len)) return Verdict::REJECTED_LOAD;

  if (!fb_.p) { fail("no memory for the framebuffer"); return Verdict::REJECTED_LOAD; }
  Instance *in = new Instance();
  if (!in->bytes.assign(bytes, len)) { fail(fmt("no memory for a %zu byte module", len)); delete in; return Verdict::REJECTED_LOAD; }
  char err[128] = "";
  in->module = wasm_runtime_load(in->bytes.p, (uint32_t) in->bytes.n, err, sizeof(err));
  if (!in->module) { fail(fmt("invalid module: %s", err)); destroy(in); return Verdict::REJECTED_LOAD; }

  // exports: every required function with its exact signature, and "memory"
  bool has_memory = false;
  bool seen[F_COUNT] = {};
  int32_t n = wasm_runtime_get_export_count(in->module);
  for (int32_t i = 0; i < n; i++) {
    wasm_export_t e;
    memset(&e, 0, sizeof(e));
    wasm_runtime_get_export_type(in->module, i, &e);
    if (!e.name) continue;
    if (e.kind == WASM_IMPORT_EXPORT_KIND_MEMORY && strcmp(e.name, "memory") == 0) has_memory = true;
    if (e.kind != WASM_IMPORT_EXPORT_KIND_FUNC) continue;
    for (int f = 0; f < F_COUNT; f++) {
      if (strcmp(e.name, kSig[f].name) != 0) continue;
      char p[8] = "", r[8] = "";
      uint32_t np = wasm_func_type_get_param_count(e.u.func_type), nr = wasm_func_type_get_result_count(e.u.func_type);
      for (uint32_t k = 0; k < np && k < 7; k++) p[k] = kind_char(wasm_func_type_get_param_valkind(e.u.func_type, k));
      for (uint32_t k = 0; k < nr && k < 7; k++) r[k] = kind_char(wasm_func_type_get_result_valkind(e.u.func_type, k));
      if (np > 7 || nr > 7 || strcmp(p, kSig[f].params) || strcmp(r, kSig[f].results)) {
        fail(fmt("export %s has signature (%s)->(%s), expected (%s)->(%s)", kSig[f].name, p, r, kSig[f].params, kSig[f].results));
        destroy(in);
        return Verdict::REJECTED_LOAD;
      }
      seen[f] = true;
    }
  }
  if (!has_memory) { fail("no exported \"memory\""); destroy(in); return Verdict::REJECTED_LOAD; }
  for (int f = 0; f < F_REQUIRED; f++)
    if (!seen[f]) { fail(fmt("missing export %s", kSig[f].name)); destroy(in); return Verdict::REJECTED_LOAD; }

  in->inst = wasm_runtime_instantiate(in->module, lim_.wasm_stack, 0, err, sizeof(err));
  if (!in->inst) { fail(fmt("instantiate failed: %s", err)); destroy(in); return Verdict::REJECTED_LOAD; }
  in->env = wasm_runtime_create_exec_env(in->inst, lim_.wasm_stack);
  if (!in->env) { fail("no memory for the execution environment"); destroy(in); return Verdict::REJECTED_LOAD; }
  for (int f = 0; f < F_COUNT; f++) in->fn[f] = seen[f] ? wasm_runtime_lookup_function(in->inst, kSig[f].name) : nullptr;
  for (int f = 0; f < F_REQUIRED; f++)
    if (!in->fn[f]) { fail(fmt("cannot resolve %s", kSig[f].name)); destroy(in); return Verdict::REJECTED_LOAD; }

  // constructors, then the static facts: abi, info, buffers
  if (in->fn[F_CTORS] && !call(in, F_CTORS, 0, nullptr, 0, nullptr, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  wasm_val_t r[1];
  if (!call(in, F_ABI, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  if (r[0].of.i32 != NC28_SKIN_ABI) { fail(fmt("skin_abi() = %d, this host speaks %d", r[0].of.i32, NC28_SKIN_ABI)); destroy(in); return Verdict::REJECTED_LOAD; }

  if (!call(in, F_INFO, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  {
    uint32_t off = (uint32_t) r[0].of.i32;
    std::string info;
    bool terminated = false;
    for (uint32_t k = 0; k < lim_.max_info; k++) {
      uint8_t *c;
      if (!mem_range(in, off + k, 1, &c) || off + k < off) break;
      if (*c == 0) { terminated = true; break; }
      info.push_back((char) *c);
    }
    if (!terminated) { fail(fmt("skin_info() at 0x%x is not a NUL-terminated string inside memory and under %u bytes", off, lim_.max_info)); destroy(in); return Verdict::REJECTED_LOAD; }
    in->info.swap(info);
  }
  if (!call(in, F_STRBUF, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  in->strbuf = (uint32_t) r[0].of.i32;
  if (!mem_range(in, in->strbuf, NC28_STR_LEN, nullptr)) { fail(fmt("skin_strbuf() 0x%x + %d bytes is outside memory", in->strbuf, NC28_STR_LEN)); destroy(in); return Verdict::REJECTED_LOAD; }
  if (!call(in, F_FB, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  in->fb = (uint32_t) r[0].of.i32;
  uint32_t fb_bytes = lim_.width * lim_.height * 2;
  if (!mem_range(in, in->fb, fb_bytes, nullptr)) { fail(fmt("skin_fb() 0x%x + %u bytes is outside memory", in->fb, fb_bytes)); destroy(in); return Verdict::REJECTED_LOAD; }
  out = in;
  return Verdict::ACCEPTED;
}

bool SkinHost::push_state(Instance *in) {
  for (int k = 1; k < NC28_K_NUM_MAX; k++) {
    wasm_val_t a[2] = {I(k), F(num_[k])};
    if (!call(in, F_SET_NUM, 2, a, 0, nullptr, lim_.call_ms)) return false;
  }
  for (int k = 0; k < NC28_S_MAX; k++) {
    uint8_t *p;
    if (!mem_range(in, in->strbuf, NC28_STR_LEN, &p)) { fail("skin_strbuf moved outside memory"); return false; }
    size_t l = strnlen(str_[k], NC28_STR_LEN - 1);
    memcpy(p, str_[k], l);
    p[l] = 0;
    wasm_val_t a[1] = {I(k)};
    if (!call(in, F_SET_STR, 1, a, 0, nullptr, lim_.call_ms)) return false;
  }
  return true;
}

// skin_init, then (dry run) every key, both events and the frames; (real start) the current state.
bool SkinHost::start(Instance *in, bool dry) {
  wasm_val_t a[3] = {I((int) lim_.width), I((int) lim_.height)}, r[1];
  if (!call(in, F_INIT, 2, a, 1, r, lim_.init_ms)) return false;
  if (r[0].of.i32 != 0) { fail(fmt("skin_init() returned %d", r[0].of.i32)); return false; }
  if (!dry) return push_state(in) && frame(in, 0, true);

  // dry run: every key with a real value, then NaN; strings; events; a tap; frames
  static const float kVal[NC28_K_NUM_MAX] = {0, 33, 46, 31.0f, 65, 1, 42, -55, 23, 18};
  for (int pass = 0; pass < 2; pass++)
    for (int k = 1; k < NC28_K_NUM_MAX; k++) {
      wasm_val_t s[2] = {I(k), F(pass == 0 ? kVal[k] : NAN)};
      if (!call(in, F_SET_NUM, 2, s, 0, nullptr, lim_.call_ms)) return false;
    }
  for (int k = 0; k < NC28_S_MAX; k++) {
    uint8_t *p;
    if (!mem_range(in, in->strbuf, NC28_STR_LEN, &p)) { fail("skin_strbuf moved outside memory"); return false; }
    const char *s = k == 0 ? "NC-901" : k == 1 ? "v0.0.0-dryrun" : "192.168.4.1";
    memcpy(p, s, strlen(s) + 1);
    wasm_val_t e[1] = {I(k)};
    if (!call(in, F_SET_STR, 1, e, 0, nullptr, lim_.call_ms)) return false;
  }
  uint32_t frames = lim_.dryrun_frames;
  for (uint32_t i = 0; i < frames; i++) {
    if (i == 0 || i == frames / 2) {  // WAKE at the start, HOME half way
      wasm_val_t e[1] = {I(i == 0 ? NC28_EV_WAKE : NC28_EV_HOME)};
      if (!call(in, F_EVENT, 1, e, 0, nullptr, lim_.call_ms)) return false;
    }
    if (i == frames / 4 || i == frames / 4 + 2) {  // a tap in the middle of the screen
      wasm_val_t t[3] = {I((int) lim_.width / 2), I((int) lim_.height / 2), I(i == frames / 4)};
      if (!call(in, F_TOUCH, 3, t, 0, nullptr, lim_.call_ms)) return false;
    }
    if (!frame(in, 30, false)) return false;
    if (lim_.yield) lim_.yield();
  }
  return true;
}

// One tick + dirty rect + (optionally) copy the pixels out + drain actions.
bool SkinHost::frame(Instance *in, uint32_t elapsed_ms, bool copy_pixels) {
  wasm_val_t a[1] = {I((int) elapsed_ms)}, r[1];
  if (!call(in, F_TICK, 1, a, 1, r, lim_.call_ms)) return false;
  in->ticks++;
  if (!call(in, F_DIRTY, 0, nullptr, 1, r, lim_.call_ms)) return false;
  uint8_t *p;
  uint32_t off = (uint32_t) r[0].of.i32;
  if (!mem_range(in, off, 16, &p)) { fail(fmt("skin_dirty_rect() 0x%x is outside memory", off)); return false; }
  int32_t d[4];
  memcpy(d, p, sizeof(d));
  Rect rc{d[0], d[1], d[2], d[3]};
  if (rc.x1 < 0) rc.x1 = 0;
  if (rc.y1 < 0) rc.y1 = 0;
  if (rc.x2 > (int) lim_.width - 1) rc.x2 = (int) lim_.width - 1;
  if (rc.y2 > (int) lim_.height - 1) rc.y2 = (int) lim_.height - 1;
  if (copy_pixels) {
    dirty_ = rc;
    if (!rc.empty()) {
      uint8_t *src;
      if (!mem_range(in, in->fb, lim_.width * lim_.height * 2, &src)) { fail("skin_fb moved outside memory"); return false; }
      for (int y = rc.y1; y <= rc.y2; y++)
        memcpy((uint16_t *) fb_.p + (size_t) y * lim_.width + rc.x1, src + ((size_t) y * lim_.width + rc.x1) * 2, (size_t) (rc.x2 - rc.x1 + 1) * 2);
    }
  }
  for (int k = 0; k < 16; k++) {  // a skin can't flood the host: at most 16 actions per frame
    if (!call(in, F_ACTION, 0, nullptr, 1, r, lim_.call_ms)) return false;
    int act = r[0].of.i32;
    if (act == NC28_ACT_NONE) break;
    if (copy_pixels && (act == NC28_ACT_SETTINGS || act == NC28_ACT_CLICK)) queue(act);  // unknown: ignored
  }
  return true;
}

Verdict SkinHost::load(const uint8_t *bytes, size_t len) {
  if (!lim_.keep_active_during_dryrun && active_) {
    destroy(active_);
    state_ = State::FALLBACK;
  }
  // 1. static checks + instantiate + abi/info/buffers
  Instance *cand;
  Verdict v = try_load(bytes, len, cand);
  if (v != Verdict::ACCEPTED) return v;
  // 2. dry run on this throwaway instance
  bool dry_ok = start(cand, true);
  destroy(cand);
  if (lim_.yield) lim_.yield();
  if (!dry_ok) return Verdict::REJECTED_DRYRUN;
  // 3. fresh instance for real use, started with the host's current state
  Instance *in;
  v = try_load(bytes, len, in);
  if (v != Verdict::ACCEPTED || !start(in, false)) {
    destroy(in);
    return Verdict::REJECTED_DRYRUN;
  }
  if (!active_bytes_.empty() && active_bytes_.p != bytes) good_bytes_.assign(active_bytes_.p, active_bytes_.n);
  destroy(active_);
  active_ = in;
  if (active_bytes_.p != bytes) active_bytes_.assign(bytes, len);
  info_ = in->info;
  state_ = State::ACTIVE;
  reason_.clear();
  active_since_ = now();
  dirty_ = Rect{0, 0, (int) lim_.width - 1, (int) lim_.height - 1};
  return Verdict::ACCEPTED;
}

bool SkinHost::restore_last_good() {
  if (good_bytes_.empty()) return false;
  Bytes b;
  if (!b.assign(good_bytes_.p, good_bytes_.n)) return false;
  return load(b.p, b.n) == Verdict::ACCEPTED;
}

void SkinHost::unload(const char *why) {
  destroy(active_);
  if (why) reason_ = why;
  state_ = State::FALLBACK;
}

// ---------------------------------------------------------------------------------- inputs
void SkinHost::set_num(int key, float v) {
  if (key <= 0 || key >= NC28_K_NUM_MAX) return;
  num_[key] = v;
  if (!active_) return;
  wasm_val_t a[2] = {I(key), F(v)};
  if (!call(active_, F_SET_NUM, 2, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

void SkinHost::set_str(int key, const char *s) {
  if (key < 0 || key >= NC28_S_MAX || !s) return;
  strncpy(str_[key], s, NC28_STR_LEN - 1);
  str_[key][NC28_STR_LEN - 1] = 0;
  if (!active_) return;
  uint8_t *p;
  if (!mem_range(active_, active_->strbuf, NC28_STR_LEN, &p)) { unload("skin_strbuf moved outside memory"); return; }
  size_t l = strnlen(str_[key], NC28_STR_LEN - 1);
  memcpy(p, str_[key], l);
  p[l] = 0;
  wasm_val_t a[1] = {I(key)};
  if (!call(active_, F_SET_STR, 1, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

void SkinHost::event(int ev) {
  if (!active_) return;
  wasm_val_t a[1] = {I(ev)};
  if (!call(active_, F_EVENT, 1, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

void SkinHost::touch(int x, int y, bool pressed) {
  // escape: the host owns long holds; once escaped, the skin sees nothing until release
  if (pressed && !touch_down_) { touch_down_ = true; touch_since_ = now(); escaped_ = false; }
  if (!pressed) {
    bool was_escaped = escaped_;
    touch_down_ = false;
    escaped_ = false;
    if (was_escaped) return;
  }
  if (escaped_ || !active_) return;
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x >= (int) lim_.width) x = (int) lim_.width - 1;
  if (y >= (int) lim_.height) y = (int) lim_.height - 1;
  wasm_val_t a[3] = {I(x), I(y), I(pressed ? 1 : 0)};
  if (!call(active_, F_TOUCH, 3, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

bool SkinHost::tick(uint32_t elapsed_ms) {
  if (touch_down_ && !escaped_ && now() - touch_since_ >= lim_.escape_hold_ms) {
    escaped_ = true;
    queue(HOST_ACT_ESCAPE);
    if (active_) {  // let the skin see a release so it doesn't stay "pressed"
      wasm_val_t a[3] = {I(0), I(0), I(0)};
      if (!call(active_, F_TOUCH, 3, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
    }
  }
  dirty_ = Rect{0, 0, -1, -1};
  if (!active_) return false;
  if (!frame(active_, elapsed_ms, true)) {
    unload(nullptr);
    return false;
  }
  return !dirty_.empty();
}

bool SkinHost::proven_good() const {
  return state_ == State::ACTIVE && active_ && now() - active_since_ >= lim_.good_after_ms;
}

}  // namespace nc28
