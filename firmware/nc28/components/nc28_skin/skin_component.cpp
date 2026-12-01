// nc28_skin: persistence (NVS state, the "skin" partition), PSRAM buffers, setup.
// The design engine's lifecycle is in skin_design.cpp, downloads in skin_fetch.cpp, the list and repositories in
// skin_index.cpp, HTTP in skin_http.cpp, the main loop in skin_loop.cpp, wake words in wakeword*.cpp.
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

uint32_t crc32_(const uint8_t *p, size_t n) {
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

uint32_t micros32_() {
#ifdef USE_ESP32
  return (uint32_t) esp_timer_get_time();
#else
  return micros();
#endif
}

std::string json_str_(const std::string &s) {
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
  hook(pm1_, NC28_K_PM1);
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
  repos_obj_ = global_preferences->make_preference<RepoPref>(fnv1_hash("nc28_skin_repos"));
  if (!repos_obj_.load(&repos_) || repos_.magic != PREF_MAGIC) {
    memset(&repos_, 0, sizeof(repos_));
    repos_.magic = PREF_MAGIC;
  }
  for (int i = 0; i < MAX_REPOS; i++) {   // never trust flash: a bad entry is dropped
    repos_.repo[i][sizeof(repos_.repo[i]) - 1] = 0;
    if (repos_.repo[i][0] && !repo_spec_ok_(repos_.repo[i], nullptr, nullptr, nullptr)) memset(repos_.repo[i], 0, sizeof(repos_.repo[i]));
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

#ifdef USE_NC28_WAKEWORD
  ww_setup_();
#endif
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
  // sector by sector with a pause in between: one long erase would stall both cores (Wi-Fi, audio)
  if (esp_partition_erase_range(p, 0, 4096) != ESP_OK) return false;   // header sector first: invalid until the end
  for (size_t off = 0; off < n; off += 4096) {
    size_t chunk = std::min<size_t>(4096, n - off);
    if (esp_partition_erase_range(p, STORE_DATA_OFF + off, 4096) != ESP_OK) return false;
    if (esp_partition_write(p, STORE_DATA_OFF + off, data + off, chunk) != ESP_OK) return false;
    // A sector erase + write stops everything that runs from flash for ~50-60 ms, the wake word's
    // inference too, and its microphone buffer holds only 120 ms. 100 ms between sectors lets it
    // catch up every time (measured: 13 "ring buffer" warnings per design with 10 ms, while the
    // download itself caused none). The design is already on screen; only the save takes longer.
    vTaskDelay(pdMS_TO_TICKS(100));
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

}  // namespace nc28_skin
}  // namespace esphome
