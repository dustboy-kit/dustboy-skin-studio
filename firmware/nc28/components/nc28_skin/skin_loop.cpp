// nc28_skin: the main loop: values for the design, the 5 s escape, jobs, events, the stored design at boot.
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
#ifdef USE_ESP32
  // every 10 s: memory and screen load in the log, so a problem can be lined up with them
  if (now - last_heap_log_ >= 10000) {
    last_heap_log_ = now;
    ESP_LOGI(TAG, "heap: internal %u KB free (lowest %u, largest block %u) | psram %u KB free (largest %u) | screen busy %u%% worst %u ms, rain slow %u%% frame %u",
             (unsigned) (heap_caps_get_free_size(MALLOC_CAP_INTERNAL) / 1024),
             (unsigned) (heap_caps_get_minimum_free_size(MALLOC_CAP_INTERNAL) / 1024),
             (unsigned) (heap_caps_get_largest_free_block(MALLOC_CAP_INTERNAL) / 1024),
             (unsigned) (heap_caps_get_free_size(MALLOC_CAP_SPIRAM) / 1024),
             (unsigned) (heap_caps_get_largest_free_block(MALLOC_CAP_SPIRAM) / 1024),
             (unsigned) g_refr_busy_pct, (unsigned) (g_refr_worst_us / 1000), (unsigned) g_anim_slow, (unsigned) g_anim_frame);
  }
#endif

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
    // A design page goes home after 45 s without a touch, like the built-in screen: 45 s since the page came up
    // AND since the last touch. Touch alone was not enough: a page the wake word shows (no touch) was sent home
    // in the same loop pass, so "dust boy" gave the sound but never the hi page (2026-12-01).
    int shown = nc28n_page_shown();
    if (shown != idle_page_) { idle_page_ = shown; idle_page_since_ = now; }
    if (shown > 0 && now - idle_page_since_ > IDLE_HOME_MS && lv_display_get_inactive_time(nullptr) > IDLE_HOME_MS)
      nc28n_event(NC28_EV_HOME);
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
#ifdef USE_NC28_WAKEWORD
  ww_loop_();
#endif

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

}  // namespace nc28_skin
}  // namespace esphome
