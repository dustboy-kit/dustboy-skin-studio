// nc28_skin_host.h — run an untrusted NC28 skin (.skin.wasm) safely. Portable C++17, no exceptions,
// one thread. The same code runs on the desktop tools and inside the ESP32 firmware.
//
// Contract and safety rules: sdk/nc28_skin.h (SAFETY block). In short: a skin is checked
// statically, then dry-run on a throwaway instance; only a skin that passes replaces the running
// one. Every call into the skin has a budget (WAMR instruction metering + wall clock). Any trap,
// timeout or bad pointer unloads the skin and the host goes to FALLBACK — the firmware's built-in
// screen. The host never reads skin memory without bounds-checking it first.
#pragma once

#include <condition_variable>
#include <cstddef>
#include <cstdint>
#include <chrono>
#include <mutex>
#include <thread>
#include <string>
#include <vector>

#include "nc28_skin.h"

namespace nc28 {

enum class State { EMPTY, ACTIVE, FALLBACK };
enum class Verdict { ACCEPTED, REJECTED_LOAD, REJECTED_DRYRUN };

const char *to_string(State s);
const char *to_string(Verdict v);

// Host-level action, not from the skin: the 5 s hold on the screen (SAFETY "escape").
constexpr int HOST_ACT_ESCAPE = 100;

struct Limits {
  uint32_t width = 320, height = 240;
  uint32_t max_module = NC28_MAX_MODULE;
  uint32_t max_pages = NC28_MAX_PAGES;
  uint32_t init_ms = NC28_BUDGET_INIT_MS;
  uint32_t call_ms = NC28_BUDGET_CALL_MS;
  uint32_t dryrun_frames = NC28_DRYRUN_FRAMES;
  // Instruction budget per millisecond of call budget. Measured, per platform: desktop fast
  // interpreter ~= 600k/ms (tests/run.sh prints the real figure); an ESP32-S3 needs ~15k/ms.
  uint32_t instr_per_ms = 600000;
  uint32_t wasm_stack = 128 * 1024;   // interpreter operand/frame stack per instance
  uint32_t max_table = 16384;         // funcref table entries (declared max required)
  uint32_t max_info = 1024;           // skin_info string, bytes incl. NUL
  uint32_t escape_hold_ms = 5000;
  uint32_t good_after_ms = NC28_GOOD_AFTER_S * 1000u;
  bool keep_active_during_dryrun = true;  // false on a tight device: built-in screen during the test
  void (*yield)() = nullptr;           // called between dry-run frames (lets a device's idle task run)
};

// Where the host and WAMR get memory. Default: malloc/realloc/free. On the ESP32 the firmware
// points this at PSRAM (heap_caps_*) before the first load: modules, linear memory (2 MB), the
// framebuffer copy and the stored skin files must not land in internal RAM.
struct Allocator {
  void *(*malloc_fn)(size_t) = nullptr;
  void *(*realloc_fn)(void *, size_t) = nullptr;
  void (*free_fn)(void *) = nullptr;
};
void set_allocator(const Allocator &a);   // call once, before the first SkinHost::load
void *host_malloc(size_t n);
void host_free(void *p);

// Byte buffer on the host allocator (std::vector would use internal RAM on the ESP32).
struct Bytes {
  uint8_t *p = nullptr;
  size_t n = 0;
  Bytes() = default;
  ~Bytes() { clear(); }
  Bytes(const Bytes &) = delete;
  Bytes &operator=(const Bytes &) = delete;
  bool assign(const uint8_t *src, size_t len);   // false = out of memory (buffer left empty)
  bool resize_zero(size_t len);
  void clear();
  bool empty() const { return n == 0; }
};

// Millisecond clock. Default: std::chrono::steady_clock. Tests inject a fake one.
using ClockFn = uint32_t (*)();

struct Rect { int x1, y1, x2, y2; bool empty() const { return x2 < x1 || y2 < y1; } };

class SkinHost {
 public:
  explicit SkinHost(const Limits &lim = Limits(), ClockFn clock = nullptr);
  ~SkinHost();
  SkinHost(const SkinHost &) = delete;
  SkinHost &operator=(const SkinHost &) = delete;

  // Validate + dry-run a new skin. On success it becomes the active skin and the previous active
  // one is kept as "last good". On failure nothing changes. The bytes are copied.
  Verdict load(const uint8_t *bytes, size_t len);
  bool restore_last_good();          // re-load (and re-check) the previous accepted skin
  void unload(const char *why);      // -> FALLBACK

  State state() const { return state_; }
  const std::string &reason() const { return reason_; }   // why the last load/unload failed
  const std::string &info() const { return info_; }       // skin_info() of the active skin
  uint32_t last_call_ms() const { return last_call_ms_; }
  uint32_t worst_call_ms() const { return worst_call_ms_; }

  // Inputs. Remembered by the host and re-sent to every newly loaded skin.
  void set_num(int key, float v);
  void set_str(int key, const char *s);
  void event(int ev);
  void touch(int x, int y, bool pressed);

  // One frame. Returns true when pixels changed; then dirty() is the clamped rectangle and
  // framebuffer() already holds the new pixels (a host-owned copy, valid in every state).
  bool tick(uint32_t elapsed_ms);
  Rect dirty() const { return dirty_; }
  const uint16_t *framebuffer() const { return (const uint16_t *) fb_.p; }

  int next_action();                 // NC28_ACT_* or HOST_ACT_ESCAPE, 0 when empty

  // Boot rule: true once the active skin has run for good_after_ms without failing.
  bool proven_good() const;

 private:
  struct Instance;
  Verdict try_load(const uint8_t *bytes, size_t len, Instance *&out);
  bool static_check(const uint8_t *b, size_t n);
  bool start(Instance *in, bool dry);
  bool push_state(Instance *in);
  bool frame(Instance *in, uint32_t elapsed_ms, bool copy_pixels);
  bool call(Instance *in, int fn, uint32_t argc, void *args, uint32_t nres, void *res, uint32_t budget_ms);
  bool mem_range(Instance *in, uint32_t off, uint32_t len, uint8_t **native);
  void destroy(Instance *&in);
  void fail(const std::string &why);
  uint32_t now() const;
  void queue(int act);

  // Wall-clock watchdog: stops a call that outlives its budget even when the instruction count
  // can't see the cost (one memory.copy of 2 MB is one instruction). wasm_runtime_terminate()
  // from this thread; the interpreter checks it at every loop back-edge and call.
  struct Watchdog {
    std::mutex m;
    std::condition_variable cv;
    std::thread t;
    bool started = false, quit = false, armed = false, fired = false;
    uint64_t gen = 0;
    std::chrono::steady_clock::time_point deadline;
    void *target = nullptr;
    void run();
    void arm(void *inst, uint32_t ms);
    bool disarm();   // true if it fired for this call
    ~Watchdog();
  };
  Watchdog wd_;

  Limits lim_;
  ClockFn clock_;
  State state_ = State::EMPTY;
  std::string reason_, info_;
  Instance *active_ = nullptr;
  Bytes active_bytes_, good_bytes_;
  Bytes fb_;   // width * height RGB565
  Rect dirty_{0, 0, -1, -1};
  float num_[NC28_K_NUM_MAX];
  char str_[NC28_S_MAX][NC28_STR_LEN];
  int actions_[32];
  int act_head_ = 0, act_tail_ = 0;
  uint32_t last_call_ms_ = 0, worst_call_ms_ = 0;
  uint32_t active_since_ = 0;
  // escape: press tracking
  bool touch_down_ = false, escaped_ = false;
  uint32_t touch_since_ = 0;
};

}  // namespace nc28
