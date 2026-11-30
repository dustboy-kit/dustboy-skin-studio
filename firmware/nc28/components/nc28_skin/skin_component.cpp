#include "skin_component.h"

#include <cmath>
#include <cstdio>
#include <cstring>

#include "esphome/core/application.h"
#include "esphome/core/hal.h"
#include "esphome/core/helpers.h"
#include "esphome/core/log.h"
#ifdef USE_WIFI
#include "esphome/components/wifi/wifi_component.h"
#endif
#include "native_engine.h"

#ifdef USE_ESP32
#include "esp_heap_caps.h"
#include "esp_partition.h"
#include "esp_timer.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#endif
#ifdef USE_NC28_SKIN_HTTP_IDF
#include "esphome/components/web_server_base/web_server_base.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "mbedtls/sha256.h"
#endif
#ifdef USE_HOST
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#include <thread>
#include <chrono>
#endif

namespace esphome {
namespace nc28_skin {

static const char *const TAG = "nc28_skin";
static const uint32_t PREF_MAGIC = 0x4E433253;   // "NC2S"
static const uint32_t STORE_MAGIC = 0x4E435346;  // "NCSF"
static const uint32_t STORE_DATA_OFF = 4096;
static const uint32_t BOOT_DELAY_MS = 3000;      // let Wi-Fi, audio and the built-in screen start first
static const uint32_t ESCAPE_MS = 5000;
static const uint32_t GOOD_AFTER_MS = NC28_GOOD_AFTER_S * 1000u;
static const uint32_t CLEAN_AFTER_MS = 10u * 60u * 1000u;   // crash counter cleared after 10 min on screen
static const uint32_t RENDER_BUDGET_MS = 300;               // a full redraw of any page (glyphs cached), at accept
static const uint32_t COLD_BUDGET_MS = 2000;                // the very first draw: every glyph rasterised once
static const uint32_t IDLE_HOME_MS = 45000;                 // same as the built-in screen's on_idle

const char *store_state_str(uint8_t s) {
  switch (s) {
    case ST_NONE: return "none";
    case ST_TRYING: return "trying";
    case ST_GOOD: return "good";
    case ST_DISABLED: return "disabled";
    case ST_BAD: return "bad";
  }
  return "?";
}

// ------------------------------------------------------------------ PSRAM buffers
static void *big_alloc_(size_t n) {
#ifdef USE_ESP32
  return heap_caps_malloc(n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT);   // PSRAM only: never take internal RAM
#else
  return malloc(n);
#endif
}
static void big_free_(void *p) {
#ifdef USE_ESP32
  heap_caps_free(p);
#else
  free(p);
#endif
}
bool Buf::resize(size_t len) {
  clear();
  if (!len) return true;
  p = (uint8_t *) big_alloc_(len);
  if (!p) return false;
  n = len;
  return true;
}
bool Buf::assign(const uint8_t *src, size_t len) {
  if (!resize(len)) return false;
  if (len) memcpy(p, src, len);
  return true;
}
void Buf::clear() {
  if (p) big_free_(p);
  p = nullptr;
  n = 0;
}

static uint32_t crc32_(const uint8_t *p, size_t n) {
  static uint32_t tab[256];
  if (!tab[1])
    for (uint32_t i = 0; i < 256; i++) {
      uint32_t c = i;
      for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1u)));
      tab[i] = c;
    }
  uint32_t c = 0xFFFFFFFFu;
  for (size_t i = 0; i < n; i++) c = tab[(c ^ p[i]) & 0xFF] ^ (c >> 8);
  return ~c;
}

static uint32_t micros32_() {
#ifdef USE_ESP32
  return (uint32_t) esp_timer_get_time();
#else
  return micros();
#endif
}

static std::string json_str_(const std::string &s) {
  std::string o = "\"";
  for (unsigned char c : s) {
    if (c == '"' || c == '\\') { o += '\\'; o += (char) c; }
    else if (c == '\n') o += "\\n";
    else if (c < 0x20) { char b[8]; snprintf(b, sizeof(b), "\\u%04x", c); o += b; }
    else o += (char) c;
  }
  return o + "\"";
}

// ------------------------------------------------------------------ setup
void Nc28Skin::setup() {
  {
    time_t bt = App.get_build_time() + 7 * 3600;   // CalVer in GMT+7, same as the Wi-Fi page
    struct tm tm;
    gmtime_r(&bt, &tm);
    char b[24];
    snprintf(b, sizeof(b), "v%02d.%d.%d-%02d%02d", tm.tm_year % 100, tm.tm_mon + 1, tm.tm_mday, tm.tm_hour, tm.tm_min);
    version_ = b;
  }
  nc28n_set_str(NC28_S_DEVICE, device_.c_str());
  nc28n_set_str(NC28_S_VERSION, version_.c_str());

  auto hook = [](sensor::Sensor *s, int key) {
    if (!s) return;
    if (s->has_state()) nc28n_set_num(key, s->state);
    s->add_on_state_callback([key](float v) { nc28n_set_num(key, v); });   // main loop
  };
  hook(pm25_, NC28_K_PM25);
  hook(pm10_, NC28_K_PM10);
  hook(temp_, NC28_K_TEMP);
  hook(hum_, NC28_K_HUM);
  hook(rssi_, NC28_K_RSSI);
  hook(apcd_, NC28_K_AP_COUNTDOWN);

  // Boot rule: a reset while a design was still "trying" means it may have caused it -> skip it.
  pref_obj_ = global_preferences->make_preference<SkinPref>(fnv1_hash("nc28_skin_v2"));
  if (!pref_obj_.load(&pref_) || pref_.magic != PREF_MAGIC) {
    memset(&pref_, 0, sizeof(pref_));
    pref_.magic = PREF_MAGIC;
  }
  bool crashed = false;
#ifdef USE_ESP32
  esp_reset_reason_t rr = esp_reset_reason();
  crashed = rr == ESP_RST_PANIC || rr == ESP_RST_INT_WDT || rr == ESP_RST_TASK_WDT || rr == ESP_RST_WDT;
#endif
  if (pref_.state == ST_GOOD && crashed) {
    // a design marked good can still crash on a page or event it rarely shows: two crash resets = out
    pref_.crashes++;
    if (pref_.crashes >= 2) {
      ESP_LOGW(TAG, "the board crashed twice with this design on: skipped, built-in screen");
      save_pref_(ST_BAD, "the board crashed twice while this design was on screen");
    } else {
      save_pref_(ST_GOOD);
    }
  }
  if (pref_.state == ST_TRYING) {
    ESP_LOGW(TAG, "last boot reset while the design was being tried: skipped, built-in screen");
    save_pref_(ST_BAD, "device reset while this design was being tried");
  } else if (pref_.state == ST_GOOD) {
    boot_pending_ = true;          // loaded from loop(), BOOT_DELAY_MS after start
    boot_at_ = millis() + BOOT_DELAY_MS;
  }

#ifdef USE_HOST
  http_server_start_();
#endif
#ifdef USE_NC28_SKIN_HTTP_IDF
  http_register_idf_();
#endif
}

void Nc28Skin::dump_config() {
  ESP_LOGCONFIG(TAG, "NC28 skin: native design engine (ABI %d, the board never runs wasm)", NC28_SKIN_ABI);
  ESP_LOGCONFIG(TAG, "  stored design: %s (%u bytes)%s%s", store_state_str(pref_.state), (unsigned) pref_.len,
                pref_.reason[0] ? ", last reason: " : "", pref_.reason);
#ifdef USE_ESP32
  const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "skin");
  ESP_LOGCONFIG(TAG, "  flash partition 'skin': %s", p ? "found" : "MISSING (uploads work until reboot, nothing is stored)");
  ESP_LOGCONFIG(TAG, "  PSRAM free: %u KB", (unsigned) (heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024));
#else
  ESP_LOGCONFIG(TAG, "  store file: %s, HTTP on 127.0.0.1:%u", store_path_.c_str(), http_port_);
#endif
}

// ------------------------------------------------------------------ persistence
void Nc28Skin::save_pref_(uint8_t state, const char *reason) {
  std::lock_guard<std::mutex> lk(pref_mx_);
  pref_.magic = PREF_MAGIC;
  pref_.state = state;
  if (reason) { strncpy(pref_.reason, reason, sizeof(pref_.reason) - 1); pref_.reason[sizeof(pref_.reason) - 1] = 0; }
  else if (state == ST_GOOD || state == ST_TRYING) pref_.reason[0] = 0;
  pref_obj_.save(&pref_);
  global_preferences->sync();
}

bool Nc28Skin::store_read_(Buf &out) {
  uint32_t hdr[4];
#ifdef USE_ESP32
  const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "skin");
  if (!p || esp_partition_read(p, 0, hdr, sizeof(hdr)) != ESP_OK) return false;
  if (hdr[0] != STORE_MAGIC || hdr[1] == 0 || hdr[1] > NC28_MAX_MODULE || STORE_DATA_OFF + hdr[1] > p->size) return false;
  if (!out.resize(hdr[1])) return false;
  if (esp_partition_read(p, STORE_DATA_OFF, out.p, hdr[1]) != ESP_OK) { out.clear(); return false; }
#else
  FILE *f = fopen(store_path_.c_str(), "rb");
  if (!f) return false;
  bool ok = fread(hdr, sizeof(hdr), 1, f) == 1 && hdr[0] == STORE_MAGIC && hdr[1] && hdr[1] <= NC28_MAX_MODULE &&
            out.resize(hdr[1]) && fseek(f, STORE_DATA_OFF, SEEK_SET) == 0 && fread(out.p, 1, hdr[1], f) == hdr[1];
  fclose(f);
  if (!ok) { out.clear(); return false; }
#endif
  if (crc32_(out.p, out.n) != hdr[2]) { out.clear(); return false; }
  return true;
}

bool Nc28Skin::store_write_(const uint8_t *data, size_t n) {
  uint32_t hdr[4] = {STORE_MAGIC, (uint32_t) n, crc32_(data, n), 0};
#ifdef USE_ESP32
  const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "skin");
  if (!p || STORE_DATA_OFF + n > p->size) return false;
  // sector by sector with a yield in between: one long erase would stall both cores (Wi-Fi, audio)
  if (esp_partition_erase_range(p, 0, 4096) != ESP_OK) return false;   // header sector first: invalid until the end
  for (size_t off = 0; off < n; off += 4096) {
    size_t chunk = std::min<size_t>(4096, n - off);
    if (esp_partition_erase_range(p, STORE_DATA_OFF + off, 4096) != ESP_OK) return false;
    if (esp_partition_write(p, STORE_DATA_OFF + off, data + off, chunk) != ESP_OK) return false;
    vTaskDelay(1);
  }
  return esp_partition_write(p, 0, hdr, sizeof(hdr)) == ESP_OK;   // header last: a torn write stays invalid
#else
  FILE *f = fopen(store_path_.c_str(), "wb");
  if (!f) return false;
  static const uint8_t zero[STORE_DATA_OFF] = {};
  bool ok = fwrite(hdr, sizeof(hdr), 1, f) == 1 && fwrite(zero, 1, STORE_DATA_OFF - sizeof(hdr), f) == STORE_DATA_OFF - sizeof(hdr) &&
            fwrite(data, 1, n, f) == n;
  fclose(f);
  return ok;
#endif
}

void Nc28Skin::store_erase_() {
#ifdef USE_ESP32
  const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "skin");
  if (p) esp_partition_erase_range(p, 0, 4096);
#else
  remove(store_path_.c_str());
#endif
}

// ------------------------------------------------------------------ events (any thread)
void Nc28Skin::event(int ev) {
  std::lock_guard<std::mutex> lk(mx_);
  if (ev_n_ < 8) events_[ev_n_++] = ev;
}

// ------------------------------------------------------------------ design lifecycle (main loop)
// How busy the screen is: every LVGL refresh is timed (moving designs redraw all the time).
// Over each 1 s window: the longest refresh and the share of time spent refreshing. A design that
// moves gets fewer redraws when the screen is busy (nc28n_anim_slow): its rain falls slower, the
// sensors, touch, wake word and web page keep their time. Target: refreshing 20..35% of the time.
static uint32_t g_refr_t0, g_refr_win_t0, g_refr_win_busy, g_refr_win_worst;
static volatile uint32_t g_refr_worst_us, g_refr_busy_pct, g_anim_slow = 100, g_anim_areas_s;
static uint32_t g_anim_areas_last;
static void refr_event_(lv_event_t *e) {
  uint32_t now = (uint32_t) esp_timer_get_time();
  if (lv_event_get_code(e) == LV_EVENT_REFR_START) { g_refr_t0 = now; return; }
  uint32_t d = now - g_refr_t0;
  g_refr_win_busy += d;
  if (d > g_refr_win_worst) g_refr_win_worst = d;
  uint32_t win = now - g_refr_win_t0;
  if (win >= 1000000) {
    g_refr_worst_us = g_refr_win_worst;
    g_refr_busy_pct = (uint32_t) ((uint64_t) g_refr_win_busy * 100 / win);
    uint32_t areas = nc28n_anim_areas();
    g_anim_areas_s = (uint32_t) ((uint64_t) (areas - g_anim_areas_last) * 1000000 / win);
    g_anim_areas_last = areas;
    uint32_t sl = g_anim_slow;
    if (g_refr_busy_pct > 35) sl = sl * 5 / 4 > 1000 ? 1000 : sl * 5 / 4;   // busy: slower at once
    else if (g_refr_busy_pct < 20 && sl > 100) sl = sl > 110 ? sl - 10 : 100;   // room: faster, slowly
    if (sl != g_anim_slow) { g_anim_slow = sl; nc28n_anim_slow((int) sl); }
    g_refr_win_t0 = now; g_refr_win_busy = 0; g_refr_win_worst = 0;
  }
}

void Nc28Skin::ensure_root_() {
  if (root_) return;
  if (lv_display_t *disp = lv_display_get_default()) {
    lv_display_add_event_cb(disp, refr_event_, LV_EVENT_REFR_START, nullptr);
    lv_display_add_event_cb(disp, refr_event_, LV_EVENT_REFR_READY, nullptr);
  }
  root_ = lv_obj_create(lv_layer_top());
  lv_obj_remove_style_all(root_);
  lv_obj_set_size(root_, lv_pct(100), lv_pct(100));
  lv_obj_set_pos(root_, 0, 0);
  lv_obj_add_flag(root_, LV_OBJ_FLAG_CLICKABLE);   // taps on empty areas must not reach the screen below
  lv_obj_add_flag(root_, LV_OBJ_FLAG_USER_1);      // ... and must not beep (lvgl.yml's press rule)
  lv_obj_remove_flag(root_, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_add_flag(root_, LV_OBJ_FLAG_HIDDEN);
  lv_obj_move_to_index(root_, 0);                  // below anything else on the top layer (OTA overlay)
  hidden_ = true;
}

void Nc28Skin::set_hidden_(bool h) {
  if (!root_ || h == hidden_) return;
  hidden_ = h;
  if (h) lv_obj_add_flag(root_, LV_OBJ_FLAG_HIDDEN);
  else lv_obj_remove_flag(root_, LV_OBJ_FLAG_HIDDEN);
}

bool Nc28Skin::load_(const uint8_t *p, size_t n, std::string &why, uint32_t &ms) {
  ensure_root_();
  char buf[200];
  uint32_t t0 = millis();
  int rc = nc28n_load(p, n, root_, buf, sizeof(buf));
  ms = millis() - t0;
  if (rc != 0) {
    why = buf;
    active_ = false;
    return false;
  }
  // timed render: draw every page once, for real. A page that takes too long would stall the
  // main loop on every sensor change, so the design is refused.
  // Last page first: every frame here reaches the glass, and the last one stays until the next
  // refresh. Ending on page 1 means the screen never sits on another page (it used to stop on the
  // engine's "hi" wake page, which is always the last page).
  bool was_hidden = hidden_;
  set_hidden_(false);
  uint32_t worst = 0, cold = 0;
  int worst_page = 0, cold_page = 0;
  for (int i = nc28n_page_count() - 1; i >= 0; i--) {
    nc28n_show_page(i);
    for (int pass = 0; pass < 2; pass++) {   // pass 0 = cold (glyphs rasterised), pass 1 = what every redraw costs
      lv_obj_invalidate(root_);
      uint32_t r0 = millis();
      lv_refr_now(nullptr);
      uint32_t r = millis() - r0;
      if (pass == 0 && r > cold) { cold = r; cold_page = i; }
      if (pass == 1 && r > worst) { worst = r; worst_page = i; }
    }
  }
  nc28n_event(NC28_EV_HOME);
  set_hidden_(was_hidden);
  last_render_ms_ = worst;
  last_cold_ms_ = cold;
  if (worst > RENDER_BUDGET_MS || cold > COLD_BUDGET_MS) {
    char b[140];
    if (worst > RENDER_BUDGET_MS)
      snprintf(b, sizeof(b), "page %d takes %u ms to redraw (the board allows %u ms): simplify it", worst_page + 1, (unsigned) worst,
               (unsigned) RENDER_BUDGET_MS);
    else
      snprintf(b, sizeof(b), "page %d takes %u ms to draw the first time (the board allows %u ms): fewer or smaller fonts", cold_page + 1,
               (unsigned) cold, (unsigned) COLD_BUDGET_MS);
    why = b;
    nc28n_unload();
    active_ = false;
    return false;
  }
  ms = millis() - t0;
  active_ = true;
  active_info_ = nc28n_info();
  active_since_ = millis();
  good_marked_ = false;
  last_load_ms_ = ms;
  lv_obj_invalidate(root_);
  return true;
}

void Nc28Skin::unload_() {
  nc28n_unload();
  active_ = false;
  active_buf_.clear();
}

void Nc28Skin::run_job_(Job &j) {
  boot_pending_ = false;   // any upload/remove/enable wins over the deferred boot load
  if (j.kind == JOB_LOAD) {
    std::string why;
    if (load_(j.data.p, j.data.n, why, j.ms)) {
      active_buf_.assign(j.data.p, j.data.n);
      loads_ok_++;
      last_reason_.clear();
      j.rc = 0;
      j.info = active_info_;
      ESP_LOGI(TAG, "design accepted in %u ms (%u bytes): %s", (unsigned) j.ms, (unsigned) j.data.n, active_info_.c_str());
    } else {
      loads_rejected_++;
      last_reason_ = why;
      j.rc = 1;
      j.why = why;
      ESP_LOGW(TAG, "design refused: %s", why.c_str());
      if (!active_buf_.empty()) {   // put the previous design back
        std::string w2;
        uint32_t m2;
        if (!load_(active_buf_.p, active_buf_.n, w2, m2)) active_buf_.clear();
      }
    }
  } else if (j.kind == JOB_REMOVE) {
    unload_();
    j.rc = 0;
  } else if (j.kind == JOB_ENABLE) {
    Buf file;
    if (!store_read_(file)) { j.rc = 2; j.why = "no stored design"; return; }
    std::string why;
    if (load_(file.p, file.n, why, j.ms)) {
      active_buf_.assign(file.p, file.n);
      pending_len_ = (uint32_t) file.n;   // the stored bytes stay; pref must describe them
      pending_crc_ = crc32_(file.p, file.n);
      j.rc = 0;
      j.info = active_info_;
    } else {
      active_buf_.clear();   // load_ already removed what was on screen
      j.rc = 1;
      j.why = why;
      last_reason_ = why;
    }
  }
}

// ------------------------------------------------------------------ HTTP (HTTP task)
std::string Nc28Skin::status_json_() {
  std::string s = "{\"abi\":" + std::to_string(NC28_SKIN_ABI) + ",\"engine\":\"native\"";
  {
    std::lock_guard<std::mutex> lk(mx_);
    s += ",\"state\":\"" + std::string(active_ ? (hidden_ ? "skin-hidden" : "skin") : "built-in") + "\"";
    s += ",\"skin\":" + (active_ ? json_str_(active_info_) : std::string("null"));
    s += ",\"last_reason\":" + json_str_(last_reason_);
    s += ",\"accepted\":" + std::to_string(loads_ok_) + ",\"rejected\":" + std::to_string(loads_rejected_);
    s += ",\"load_ms\":" + std::to_string(last_load_ms_) + ",\"worst_update_us\":" + std::to_string(worst_update_us_);
    s += ",\"bundle_bytes\":" + std::to_string(active_ ? active_buf_.n : 0);
    s += ",\"refr_worst_ms\":" + std::to_string(g_refr_worst_us / 1000) + ",\"refr_busy_pct\":" + std::to_string(g_refr_busy_pct) +
         ",\"anim_slow_pct\":" + std::to_string(g_anim_slow) +
         ",\"anim_areas_s\":" + std::to_string(g_anim_areas_s) + ",\"page\":" + std::to_string(nc28n_page_shown());
  }
  SkinPref pc;
  {
    std::lock_guard<std::mutex> lk(pref_mx_);
    pc = pref_;
  }
  pc.reason[sizeof(pc.reason) - 1] = 0;
  s += ",\"stored\":\"" + std::string(store_state_str(pc.state)) + "\",\"stored_bytes\":" + std::to_string(pc.len);
  s += ",\"stored_reason\":" + json_str_(pc.reason) + ",\"render_ms\":" + std::to_string(last_render_ms_) + ",\"first_draw_ms\":" + std::to_string(last_cold_ms_);
  {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    s += ",\"fetch\":{\"state\":\"" + fetch_state_ + "\",\"url\":" + json_str_(fetch_url_) + ",\"reason\":" + json_str_(fetch_reason_) +
         ",\"bytes\":" + std::to_string(fetch_bytes_) + ",\"ms\":" + std::to_string(fetch_ms_) + "}";
  }
#ifdef USE_ESP32
  s += ",\"psram_free_kb\":" + std::to_string(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024);
  s += ",\"internal_free_kb\":" + std::to_string(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024);
#endif
  return s + "}";
}

// Hand a job to the main loop and wait for it (HTTP or download task). nullptr = timed out / busy.
static const char *const BUSY_409 = "{\"ok\":false,\"reason\":\"another upload is being checked\"}";
static const char *const BUSY_504 = "{\"ok\":false,\"reason\":\"the board was busy for 30 s; nothing changed, try again\"}";

HttpReply Nc28Skin::accept_file_(const uint8_t *body, size_t len) {
  if (!body || !len) return {400, "{\"ok\":false,\"reason\":\"empty body: POST the .skin.wasm bytes\"}"};
  if (len > NC28_MAX_MODULE) return {413, "{\"ok\":false,\"reason\":\"file larger than 2 MB\"}"};
  // only the design travels on: the board never keeps or runs the wasm code around it
  uint32_t blen = 0;
  long off = nc28n_find_bundle(body, len, &blen);
  if (off < 0)
    return {400, "{\"ok\":false,\"verdict\":\"REJECT\",\"reason\":\"no Studio design in this file (a skin written in C cannot run "
                 "on the board: build it in the Skin Studio)\"}"};
  auto job = std::make_shared<Job>();
  job->kind = JOB_LOAD;
  if (!job->data.assign(body + off, blen)) return {507, "{\"ok\":false,\"reason\":\"no memory for the upload\"}"};
  {
    std::unique_lock<std::mutex> lk(mx_);
    if (job_) return {409, BUSY_409};
    job_ = job;
    if (!cv_.wait_for(lk, std::chrono::seconds(30), [&] { return job->done; })) {
      if (job_ == job) job_.reset();   // never run a job whose caller has gone (no store, no pref)
      return {504, BUSY_504};
    }
  }
  if (job->rc != 0)
    return {400, "{\"ok\":false,\"verdict\":\"REJECT\",\"reason\":" + json_str_(job->why) + ",\"check_ms\":" + std::to_string(job->ms) + "}"};
  bool stored = store_write_(job->data.p, job->data.n);   // flash on this task, not the main loop
  if (stored) {
    pending_len_ = (uint32_t) job->data.n;
    pending_crc_ = crc32_(job->data.p, job->data.n);
    pref_pending_ = ST_TRYING;
  }
  return {200, std::string("{\"ok\":true,\"verdict\":\"ACCEPT\",\"engine\":\"native\",\"stored\":") + (stored ? "true" : "false") +
                   ",\"check_ms\":" + std::to_string(job->ms) + ",\"bundle_bytes\":" + std::to_string(job->data.n) +
                   ",\"info\":" + json_str_(job->info) + "}"};
}

// ------------------------------------------------------------------ download from GitHub Pages
// Designs come from one place only: the Skin Studio's GitHub Pages site. Callers give a path in it.
static const char *const FETCH_BASE = "https://dustboy-kit.github.io/dustboy-skin-studio/";

// the value of "key":"..." in a small flat JSON object (no escapes allowed in the value)
static std::string json_field_(const std::string &j, const char *key) {
  std::string k = std::string("\"") + key + "\"";
  size_t i = j.find(k);
  if (i == std::string::npos) return "";
  i = j.find(':', i + k.size());
  if (i == std::string::npos) return "";
  i = j.find('"', i);
  if (i == std::string::npos) return "";
  size_t e = j.find('"', i + 1);
  if (e == std::string::npos || j.find('\\', i) < e) return "";
  return j.substr(i + 1, e - i - 1);
}

static bool is_hex64_(const std::string &h) {
  if (h.size() != 64) return false;
  for (char c : h)
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

std::string Nc28Skin::start_fetch(const std::string &path, const std::string &sha) {
  // a path inside the site: letters, digits, - _ . /, ending in .skin.wasm, no "..", not absolute
  if (path.empty() || path.size() > 120) return "path missing or too long";
  for (char c : path)
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '/'))
      return "path may only use letters, digits, - _ . /";
  if (path[0] == '/' || path.find("..") != std::string::npos || path.find("//") != std::string::npos) return "path must stay inside the site";
  if (path.size() < 11 || path.compare(path.size() - 10, 10, ".skin.wasm") != 0) return "path must end in .skin.wasm";
  if (!sha.empty() && !is_hex64_(sha)) return "sha256 must be 64 lowercase hex characters";
#ifdef USE_NC28_SKIN_HTTP_IDF
  if (fetching_.exchange(true)) return "a download is already running";
  {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    fetch_url_ = std::string(FETCH_BASE) + path;
    fetch_sha_ = sha;
    fetch_state_ = "downloading";
    fetch_reason_.clear();
    fetch_bytes_ = fetch_ms_ = 0;
  }
  // TLS needs a deep stack; internal RAM, freed when the task ends
  if (xTaskCreate([](void *arg) { static_cast<Nc28Skin *>(arg)->fetch_run_(); vTaskDelete(nullptr); }, "skin_fetch", 12288, this, 5,
                  nullptr) != pdPASS) {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    fetch_state_ = "failed";
    fetch_reason_ = "no memory for the download task";
    fetching_ = false;
    return fetch_reason_;
  }
  ESP_LOGI(TAG, "downloading design %s%s", FETCH_BASE, path.c_str());
  return "";
#else
  return "download is only built for the ESP32";
#endif
}

#ifdef USE_NC28_SKIN_HTTP_IDF
// GET url into out (PSRAM), at most max bytes. "" = ok, else why not.
static std::string https_get_(const std::string &url, Buf &out, size_t &got, size_t max) {
  std::string why;
  got = 0;
  esp_http_client_config_t cfg = {};
  cfg.url = url.c_str();
  cfg.crt_bundle_attach = esp_crt_bundle_attach;   // real certificate check, always
  cfg.timeout_ms = 15000;
  cfg.disable_auto_redirect = true;                // stay on the one allowed site
  cfg.buffer_size = 2048;
  esp_http_client_handle_t c = esp_http_client_init(&cfg);
  if (!c) return "could not start the download";
  if (esp_http_client_open(c, 0) != ESP_OK) why = "could not connect to dustboy-kit.github.io";
  else {
    int64_t cl = esp_http_client_fetch_headers(c);
    int status = esp_http_client_get_status_code(c);
    if (status != 200) why = status == 404 ? "not found on the site" : "site answered " + std::to_string(status);
    else if (cl > (int64_t) max) why = "file too large";
    else if (!out.resize(cl > 0 ? (size_t) cl : max)) why = "no memory for the download";
    else {
      for (;;) {
        if (got >= out.n) {   // full: one more byte means the file is too big
          char extra;
          if (esp_http_client_read(c, &extra, 1) > 0) why = "file larger than expected";
          break;
        }
        int r = esp_http_client_read(c, (char *) out.p + got, (int) (out.n - got));
        if (r < 0) { why = "download broke off"; break; }
        if (r == 0) break;
        got += (size_t) r;
      }
      if (why.empty() && cl > 0 && got != (size_t) cl) why = "download incomplete";
    }
  }
  esp_http_client_close(c);
  esp_http_client_cleanup(c);
  return why;
}
#endif

void Nc28Skin::fetch_run_() {
#ifdef USE_NC28_SKIN_HTTP_IDF
  std::string url, sha, why;
  {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    url = fetch_url_;
    sha = fetch_sha_;
  }
  uint32_t t0 = millis();
  // 1. the expected sha256: given by the caller, or published next to the file (<path>.sha256)
  if (sha.empty()) {
    Buf side;
    size_t n = 0;
    why = https_get_(url + ".sha256", side, n, 256);
    if (why.empty()) {
      sha.assign((const char *) side.p, n < 64 ? n : 64);
      if (!is_hex64_(sha)) why = "the site's .sha256 file is not a sha256";
    } else {
      why = "checksum file: " + why;
    }
  }
  // 2. the file
  Buf file;
  size_t got = 0;
  if (why.empty()) why = https_get_(url, file, got, NC28_MAX_MODULE);
  // 3. verify, then the same check an upload gets
  HttpReply rep{0, ""};
  if (why.empty()) {
    uint8_t h[32];
    char hex[65];
    mbedtls_sha256(file.p, got, h, 0);
    for (int i = 0; i < 32; i++) snprintf(hex + i * 2, 3, "%02x", h[i]);
    if (sha != hex) why = "sha256 does not match: not installed";
  }
  if (why.empty()) rep = accept_file_(file.p, got);
  file.clear();
  {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    fetch_sha_ = sha;
    fetch_bytes_ = (uint32_t) got;
    fetch_ms_ = millis() - t0;
    if (!why.empty()) { fetch_state_ = "failed"; fetch_reason_ = why; }
    else if (rep.code == 200) { fetch_state_ = "done"; fetch_reason_.clear(); }
    else { fetch_state_ = "failed"; fetch_reason_ = json_field_(rep.body, "reason"); if (fetch_reason_.empty()) fetch_reason_ = rep.body; }
  }
  ESP_LOGI(TAG, "download %s: %s", url.c_str(), why.empty() ? (rep.code == 200 ? "on screen" : rep.body.c_str()) : why.c_str());
  fetching_ = false;
#endif
}

// A page the Gallery opens (http://<board>/skin/install?name=..&path=..&sha256=..): it shows what will
// be installed and asks first; the button POSTs /skin/fetch. GET never changes anything.
static const char INSTALL_HTML[] = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Install a design</title><style>body{font:16px system-ui,sans-serif;background:#111316;color:#eef0f3;max-width:30em;margin:2em auto;padding:0 1em}
button{font:inherit;padding:.6em 1.4em;border-radius:8px;border:0;background:#3bccff;color:#111;font-weight:600}code{color:#9ad;word-break:break-all}
#r{margin-top:1em;white-space:pre-wrap}</style>
<h2>Install <span id=n></span>?</h2><p>This board will download<br><code id=u></code><br>from the DustBoy Skin Studio site, check its sha256 and the design, then show it.</p>
<button id=b>Install on this board</button><p id=r></p>
<script>const q=new URLSearchParams(location.search),u=q.get("path")||"",s=q.get("sha256")||"";
n.textContent=q.get("name")||"a design";document.getElementById("u").textContent=u;
const R=document.getElementById("r");
b.onclick=async()=>{b.disabled=true;R.textContent="Downloading...";
let j=await(await fetch("/skin/fetch",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({path:u,sha256:s})})).json();
if(!j.ok){R.textContent="Not installed: "+j.reason;b.disabled=false;return}
for(let i=0;i<60;i++){await new Promise(r=>setTimeout(r,1000));const t=(await(await fetch("/skin")).json()).fetch;
if(t.state==="done"){R.textContent="Done. It is on the screen now.";return}
if(t.state==="failed"){R.textContent="Not installed: "+t.reason;b.disabled=false;return}}
R.textContent="Still working; check the screen."}</script>)HTML";

HttpReply Nc28Skin::handle_http(const std::string &method, const std::string &path, const uint8_t *body, size_t len) {
  if (method == "OPTIONS") return {204, ""};
#ifdef USE_HOST
  if (method == "POST" && path == "/skin/sim/wake") { this->event(NC28_EV_WAKE); return {200, "{\"ok\":true}"}; }
  if (method == "POST" && path == "/skin/sim/home") { lvgl_home_request_ = true; return {200, "{\"ok\":true}"}; }
#endif
  if (method == "GET" && (path == "/skin" || path == "/skin/")) return {200, status_json_()};
  if (method == "GET" && path == "/skin/install") return {200, INSTALL_HTML, "text/html; charset=utf-8"};
  if (method == "POST" && path == "/skin/fetch") {
    std::string j(body ? (const char *) body : "", body ? (len > 1024 ? 1024 : len) : 0);
    std::string why = start_fetch(json_field_(j, "path"), json_field_(j, "sha256"));
    if (!why.empty()) return {400, "{\"ok\":false,\"reason\":" + json_str_(why) + "}"};
    return {200, "{\"ok\":true,\"state\":\"downloading\",\"poll\":\"GET /skin (fetch)\"}"};
  }
  if (method == "POST" && (path == "/skin" || path == "/skin/")) return accept_file_(body, len);
  JobKind kind = JOB_NONE;
  if ((method == "DELETE" && path == "/skin") || (method == "POST" && path == "/skin/remove")) kind = JOB_REMOVE;
  else if (method == "POST" && path == "/skin/enable") kind = JOB_ENABLE;
  if (kind == JOB_NONE)
    return {404, "{\"ok\":false,\"reason\":\"use GET/POST /skin, POST /skin/fetch, GET /skin/install, POST /skin/remove, POST /skin/enable\"}"};

  auto job = std::make_shared<Job>();
  job->kind = kind;
  {
    std::unique_lock<std::mutex> lk(mx_);
    if (job_) return {409, BUSY_409};
    job_ = job;
    if (!cv_.wait_for(lk, std::chrono::seconds(30), [&] { return job->done; })) {
      if (job_ == job) job_.reset();
      return {504, BUSY_504};
    }
  }
  if (kind == JOB_REMOVE) {
    store_erase_();
    pref_pending_ = ST_NONE;
    return {200, "{\"ok\":true,\"state\":\"built-in\"}"};
  }
  // JOB_ENABLE
  if (job->rc == 2) return {404, "{\"ok\":false,\"reason\":\"no stored design\"}"};
  if (job->rc != 0) return {400, "{\"ok\":false,\"reason\":" + json_str_(job->why) + "}"};
  pref_pending_ = ST_TRYING;
  return {200, "{\"ok\":true,\"info\":" + json_str_(job->info) + "}"};
}

// ------------------------------------------------------------------ main loop
void Nc28Skin::update_periodic_() {
  int wifi = 1;
  if (wifi_state_f_) wifi = wifi_state_f_();
  nc28n_set_num(NC28_K_WIFI, (float) wifi);
#ifdef USE_TIME
  if (time_) {
    auto t = time_->now();
    nc28n_set_num(NC28_K_HOUR, t.is_valid() ? (float) t.hour : -1.0f);
    nc28n_set_num(NC28_K_MINUTE, t.is_valid() ? (float) t.minute : 0.0f);
  }
#endif
#ifdef USE_WIFI
  if (wifi::global_wifi_component && wifi::global_wifi_component->is_connected()) {
    char ip[40] = "";
    wifi::global_wifi_component->wifi_sta_ip_addresses()[0].str_to(ip);
    nc28n_set_str(NC28_S_IP, ip);
  }
#endif
}

// 5 s hold anywhere while the design is on screen = escape to the built-in screen.
void Nc28Skin::escape_check_() {
  if (!active_ || hidden_) { press_start_ = 0; return; }
  bool down = false;
  for (lv_indev_t *in = lv_indev_get_next(nullptr); in; in = lv_indev_get_next(in))
    if (lv_indev_get_type(in) == LV_INDEV_TYPE_POINTER && lv_indev_get_state(in) == LV_INDEV_STATE_PRESSED) down = true;
  uint32_t now = millis();
  if (!down) { press_start_ = 0; escaped_this_press_ = false; return; }
  if (!press_start_) press_start_ = now;
  if (escaped_this_press_ || now - press_start_ < ESCAPE_MS) return;
  escaped_this_press_ = true;
  ESP_LOGW(TAG, "escape: screen held for 5 s -> built-in settings page, design disabled");
  {
    std::lock_guard<std::mutex> lk(mx_);
    unload_();
    last_reason_ = "escape: screen held for 5 s";
  }
  save_pref_(ST_DISABLED, "escape: screen held for 5 s (POST /skin/enable to bring it back)");
  home_scr_ = lv_screen_active();
  for_settings_ = true;
  left_home_ = false;
  settings_trigger_.trigger();
}

void Nc28Skin::loop() {
#ifdef USE_NC28_SKIN_HTTP_IDF
  if (!http_registered_) http_register_idf_();
#endif
  uint32_t now = millis();
  if (now - last_periodic_ >= 1000) {
    last_periodic_ = now;
    update_periodic_();
  }

  // stored design: loaded a few seconds after boot, so a bad one can't stop the start-up
  if (boot_pending_ && (int32_t) (now - boot_at_) >= 0) {
    boot_pending_ = false;
    Buf file;
    std::string why;
    uint32_t ms = 0;
    if (!store_read_(file) || file.n != pref_.len || crc32_(file.p, file.n) != pref_.crc) {
      ESP_LOGW(TAG, "stored design missing or damaged: built-in screen");
      {
        std::lock_guard<std::mutex> lk(mx_);
        last_reason_ = "stored design missing or damaged";
      }
      save_pref_(ST_BAD, "stored design missing or damaged");
    } else {
      save_pref_(ST_TRYING);   // before building it: if that resets us, the next boot skips it
      std::lock_guard<std::mutex> lk(mx_);
      if (load_(file.p, file.n, why, ms)) {
        active_buf_.assign(file.p, file.n);
        ESP_LOGI(TAG, "stored design loaded in %u ms: %s", (unsigned) ms, active_info_.c_str());
      } else {
        last_reason_ = why;
        ESP_LOGW(TAG, "stored design refused: %s", why.c_str());
        save_pref_(ST_BAD, why.c_str());
      }
    }
  }

  // jobs and events from other tasks
  int evs[8], evn = 0;
  {
    std::lock_guard<std::mutex> lk(mx_);
    if (job_ && !job_->done) {
      run_job_(*job_);
      job_->done = true;
      job_.reset();
      cv_.notify_all();
    }
    memcpy(evs, events_, sizeof(evs));
    evn = ev_n_;
    ev_n_ = 0;
  }
  uint8_t pp = pref_pending_.exchange(0xFF);
  if (pp != 0xFF) {
    if (pp == ST_TRYING) { pref_.len = pending_len_; pref_.crc = pending_crc_; }
    if (pp == ST_NONE) { pref_.len = 0; pref_.crc = 0; }
    save_pref_(pp);
  }

  if (active_) {
    for (int i = 0; i < evn; i++) nc28n_event(evs[i]);
    uint32_t t0 = micros32_();
    nc28n_update();
    uint32_t us = micros32_() - t0;
    if (us > worst_update_us_) worst_update_us_ = us;
    int32_t on_for = (int32_t) (millis() - active_since_);
    if (!good_marked_ && pref_.state == ST_TRYING && on_for >= (int32_t) GOOD_AFTER_MS) {
      good_marked_ = true;
      pref_.crashes = 0;
      save_pref_(ST_GOOD);
      ESP_LOGI(TAG, "design ran %u s: marked good", (unsigned) NC28_GOOD_AFTER_S);
    }
    if (pref_.crashes && pref_.state == ST_GOOD && on_for >= (int32_t) CLEAN_AFTER_MS) {
      pref_.crashes = 0;
      save_pref_(ST_GOOD);
    }
    // a design page without its own timeout goes home after 45 s without a touch, like the built-in one
    if (nc28n_page_shown() > 0 && lv_display_get_inactive_time(nullptr) > IDLE_HOME_MS) nc28n_event(NC28_EV_HOME);
    int a;
    while ((a = nc28n_action()) != NC28_ACT_NONE) {
      if (a == NC28_ACT_CLICK) click_trigger_.trigger();
      else if (a == NC28_ACT_SETTINGS) {
        ESP_LOGI(TAG, "design asked for settings -> built-in settings page");
        home_scr_ = lv_screen_active();
        for_settings_ = true;
        left_home_ = false;
        set_hidden_(true);
        settings_trigger_.trigger();
      }
    }
  }
  escape_check_();

#ifdef USE_HOST
  if (lvgl_home_request_) { lvgl_home_request_ = false; if (home_scr_) lv_screen_load(home_scr_); }
#endif
  if (for_settings_) {   // back on the built-in home page -> the design returns
    if (lv_screen_active() != home_scr_) left_home_ = true;
    else if (left_home_) for_settings_ = false;
  }
  bool show = active_ && !for_settings_;
  if (show && hidden_) nc28n_event(NC28_EV_HOME);   // come back on the design's first page
  set_hidden_(!show);
}

// ------------------------------------------------------------------ HTTP: ESP32 (web_server_base, port 80)
#ifdef USE_NC28_SKIN_HTTP_IDF
static void cors_(httpd_req_t *r) {
  httpd_resp_set_hdr(r, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(r, "Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  httpd_resp_set_hdr(r, "Access-Control-Allow-Headers", "Content-Type");
  httpd_resp_set_hdr(r, "Access-Control-Allow-Private-Network", "true");
}
static void send_(httpd_req_t *r, const HttpReply &rep) {
  char status[40];
  const char *txt = rep.code == 200 ? "OK" : rep.code == 204 ? "No Content" : rep.code == 400 ? "Bad Request" : rep.code == 404 ? "Not Found"
                  : rep.code == 409 ? "Conflict" : rep.code == 413 ? "Payload Too Large" : rep.code == 504 ? "Gateway Timeout" : "Error";
  snprintf(status, sizeof(status), "%d %s", rep.code, txt);
  httpd_resp_set_status(r, status);
  cors_(r);
  if (rep.code == 204) { httpd_resp_send(r, nullptr, 0); return; }
  httpd_resp_set_type(r, rep.type);
  httpd_resp_send(r, rep.body.c_str(), rep.body.size());
}

static void register_delete_(httpd_req_t *r);

class SkinWebHandler : public AsyncWebHandler {
 public:
  explicit SkinWebHandler(Nc28Skin *s) : skin_(s) {}
  bool canHandle(AsyncWebServerRequest *req) const override {
    char buf[AsyncWebServerRequest::URL_BUF_SIZE];
    StringRef u = req->url_to(buf);
    return u.size() >= 5 && strncmp(u.c_str(), "/skin", 5) == 0;
  }
  void handleBody(AsyncWebServerRequest *req, uint8_t *data, size_t len, size_t index, size_t total) override {
    if (index == 0) {
      too_big_ = total > NC28_MAX_MODULE;
      body_.clear();
      if (!too_big_ && !body_.resize(total)) too_big_ = true;
    }
    if (!too_big_ && body_.p && index + len <= body_.n) memcpy(body_.p + index, data, len);
  }
  void handleRequest(AsyncWebServerRequest *req) override {
    char buf[AsyncWebServerRequest::URL_BUF_SIZE];
    std::string path = std::string(req->url_to(buf).c_str());
    size_t q = path.find('?');
    if (q != std::string::npos) path.resize(q);
    httpd_req_t *r = *req;
    register_delete_(r);
    std::string m = r->method == HTTP_GET ? "GET" : r->method == HTTP_POST ? "POST" : r->method == HTTP_OPTIONS ? "OPTIONS"
                  : r->method == HTTP_DELETE ? "DELETE" : "?";
    HttpReply rep;
    if (m == "POST" && too_big_) rep = {413, "{\"ok\":false,\"reason\":\"file larger than 2 MB\"}"};
    else rep = skin_->handle_http(m, path, body_.p, body_.n);
    body_.clear();
    too_big_ = false;
    send_(r, rep);
  }
  bool isRequestHandlerTrivial() const override { return false; }

 protected:
  Nc28Skin *skin_;
  Buf body_;
  bool too_big_ = false;
};

// ESPHome's IDF server registers GET/POST/OPTIONS only; DELETE /skin gets its own URI handler,
// registered on the server handle of the first /skin request (WebServerBase hides its server).
static Nc28Skin *g_skin = nullptr;
static bool g_delete_registered = false;
static esp_err_t delete_handler_(httpd_req_t *r);
static void register_delete_(httpd_req_t *r) {
  if (g_delete_registered || !r) return;
  httpd_uri_t del = {};
  del.uri = "";
  del.method = HTTP_DELETE;
  del.handler = delete_handler_;
  del.user_ctx = nullptr;
  g_delete_registered = httpd_register_uri_handler(r->handle, &del) == ESP_OK;
}
static esp_err_t delete_handler_(httpd_req_t *r) {
  std::string path = r->uri;
  size_t q = path.find('?');
  if (q != std::string::npos) path.resize(q);
  send_(r, g_skin ? g_skin->handle_http("DELETE", path, nullptr, 0) : HttpReply{503, "{}"});
  return ESP_OK;
}

void Nc28Skin::http_register_idf_() {
  auto *base = web_server_base::global_web_server_base;
  if (!base) return;
  if (!g_skin) {
    g_skin = this;
    base->add_handler(new SkinWebHandler(this));
    ESP_LOGI(TAG, "HTTP: POST /skin (upload), POST /skin/fetch (download), GET /skin (status), POST /skin/remove, POST /skin/enable, DELETE /skin");
  }
  http_registered_ = true;
}
#endif

#ifdef USE_HOST
// ------------------------------------------------------------------ HTTP: simulator (127.0.0.1:port)
void Nc28Skin::http_server_start_() {
  std::thread([this] {
    int s = socket(AF_INET, SOCK_STREAM, 0);
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_port = htons(http_port_);
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(s, (sockaddr *) &a, sizeof(a)) != 0 || listen(s, 4) != 0) { ESP_LOGE(TAG, "HTTP: cannot listen on %u", http_port_); return; }
    ESP_LOGI(TAG, "HTTP: skin upload on http://127.0.0.1:%u/skin", http_port_);
    for (;;) {
      int c = accept(s, nullptr, nullptr);
      if (c < 0) continue;
      std::string req;
      char buf[4096];
      size_t hdr_end = std::string::npos, clen = 0;
      while (true) {
        ssize_t n = recv(c, buf, sizeof(buf), 0);
        if (n <= 0) break;
        req.append(buf, n);
        if (hdr_end == std::string::npos && (hdr_end = req.find("\r\n\r\n")) != std::string::npos) {
          std::string h = req.substr(0, hdr_end);
          for (auto &ch : h) ch = (char) tolower(ch);
          size_t k = h.find("content-length:");
          if (k != std::string::npos) clen = strtoul(h.c_str() + k + 15, nullptr, 10);
          if (clen > NC28_MAX_MODULE + 1024) break;
        }
        if (hdr_end != std::string::npos && req.size() >= hdr_end + 4 + clen) break;
      }
      HttpReply rep{400, "{\"ok\":false,\"reason\":\"bad request\"}"};
      if (hdr_end != std::string::npos) {
        size_t sp1 = req.find(' '), sp2 = req.find(' ', sp1 + 1);
        std::string method = req.substr(0, sp1), path = req.substr(sp1 + 1, sp2 - sp1 - 1);
        size_t q = path.find('?');
        if (q != std::string::npos) path.resize(q);
        size_t have = req.size() - (hdr_end + 4);
        if (clen > NC28_MAX_MODULE) rep = {413, "{\"ok\":false,\"reason\":\"file larger than 2 MB\"}"};
        else if (have >= clen) rep = this->handle_http(method, path, (const uint8_t *) req.data() + hdr_end + 4, clen);
      }
      const char *txt = rep.code == 200 ? "OK" : rep.code == 204 ? "No Content" : rep.code == 400 ? "Bad Request" : "Error";
      std::string out = "HTTP/1.1 " + std::to_string(rep.code) + " " + txt +
                        "\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS"
                        "\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true"
                        "\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " +
                        std::to_string(rep.body.size()) + "\r\n\r\n" + rep.body;
      send(c, out.data(), out.size(), 0);
      close(c);
    }
  }).detach();
}
#endif

}  // namespace nc28_skin
}  // namespace esphome
