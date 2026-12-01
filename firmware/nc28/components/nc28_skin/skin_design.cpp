// nc28_skin: a design on screen: load, unload, jobs from the HTTP task, the status JSON, uploads.
#include "skin_component.h"
#include "skin_util.h"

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

// ------------------------------------------------------------------ design lifecycle (main loop)
// How busy the screen is: every LVGL refresh is timed (moving designs redraw all the time).
// Over each 1 s window: the longest refresh and the share of time spent refreshing. A design that
// moves gets fewer redraws when the screen is busy (nc28n_anim_slow): its rain falls slower, the
// sensors, touch, wake word and web page keep their time. Target: refreshing 30..40% of the time.
static uint32_t g_refr_t0, g_refr_win_t0, g_refr_win_busy, g_refr_win_worst;
volatile uint32_t g_refr_worst_us, g_refr_busy_pct, g_anim_slow = 100, g_anim_areas_s, g_anim_frame = 6;   // skin_util.h
static uint32_t g_anim_areas_last;
static void refr_event_(lv_event_t *e) {
  uint32_t now = micros32_();   // esp_timer on the board, micros() in the simulator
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
    // busy: fewer rain areas per refresh first, then slower. Room: back to full speed first, then more areas
    // per refresh (6 -> 10): a rain over the whole screen gets as fast as the board allows. The band is 30..40 %
    // because a design's other moving parts (typing, a blinking cursor) keep the screen ~20 % busy by themselves.
    uint32_t sl = g_anim_slow, fr = g_anim_frame;
    if (g_refr_busy_pct > 40) {
      if (fr > 6) fr--;
      else sl = sl * 5 / 4 > 1000 ? 1000 : sl * 5 / 4;
    } else if (g_refr_busy_pct < 30) {
      if (sl > 100) { uint32_t d = sl / 8 > 10 ? sl / 8 : 10; sl = sl > 100 + d ? sl - d : 100; }
      else if (fr < 10) fr++;
    }
    if (fr != g_anim_frame) { g_anim_frame = fr; nc28n_anim_frame((int) fr); }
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
         ",\"anim_slow_pct\":" + std::to_string(g_anim_slow) + ",\"anim_frame\":" + std::to_string(g_anim_frame) +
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
    {
      std::lock_guard<std::mutex> ik(idx_mx_);
      s += ",\"list\":{\"state\":\"" + idx_state_ + "\",\"count\":" + std::to_string(idx_.size()) +
           ",\"reason\":" + json_str_(idx_reason_) + "}";
    }
    s += ",\"fetch\":{\"state\":\"" + fetch_state_ + "\",\"url\":" + json_str_(fetch_url_) + ",\"reason\":" + json_str_(fetch_reason_) +
         ",\"bytes\":" + std::to_string(fetch_bytes_) + ",\"ms\":" + std::to_string(fetch_ms_) + "}";
  }
#ifdef USE_ESP32
  s += ",\"psram_free_kb\":" + std::to_string(heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024);
  s += ",\"internal_free_kb\":" + std::to_string(heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024);
  s += ",\"internal_lowest_kb\":" + std::to_string(heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL) / 1024);
  s += ",\"internal_largest_kb\":" + std::to_string(heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL) / 1024);
#endif
  return s + "}";
}

// Hand a job to the main loop and wait for it (HTTP or download task). nullptr = timed out / busy.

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

}  // namespace nc28_skin
}  // namespace esphome
