// nc28_skin — a screen design from the Skin Studio, drawn by the firmware's own LVGL.
//
// The firmware keeps every piece of logic: sensors, Wi-Fi, clock, OTA, wake word, voice. A design
// only decides how the values LOOK. The board never executes the uploaded .skin.wasm: it pulls the
// design bundle (design.json + images + fonts) out of the file and builds it with the native
// design engine (skin/sdk/native_runtime.c, the same engine_core.c the Studio previews in wasm).
// A design is data: it cannot run code, so it cannot hang the board or starve Wi-Fi, MQTT or audio.
//
//   - feeds it the sensor values, clock, Wi-Fi state, device name, version, IP
//   - shows it on a full-screen container on LVGL's top layer; the built-in screen stays underneath
//   - "settings" in a design opens the built-in Wi-Fi page; back home = the design returns
//   - a 5 s hold anywhere = escape to the built-in screen (the design is disabled)
//   - POST /skin: checked and built on the main loop, stored in the "skin" partition when accepted;
//     booted again only if the last boot didn't reset while it was still being tried
#pragma once

#include <atomic>
#include <condition_variable>
#include <memory>
#include <mutex>
#include <string>
#include <vector>

#include "esphome/core/automation.h"
#include "esphome/core/component.h"
#include "esphome/core/preferences.h"
#include "esphome/components/sensor/sensor.h"
#ifdef USE_TIME
#include "esphome/components/time/real_time_clock.h"
#endif
#include "lvgl.h"
#include "nc28_skin.h"
#ifdef USE_NC28_WAKEWORD
#include "esphome/components/micro_wake_word/micro_wake_word.h"
#endif

namespace esphome {
namespace nc28_skin {

// persisted state of the stored design (NVS / host prefs)
enum StoreState : uint8_t { ST_NONE = 0, ST_TRYING = 1, ST_GOOD = 2, ST_DISABLED = 3, ST_BAD = 4 };
const char *store_state_str(uint8_t s);

struct SkinPref {
  uint32_t magic;
  uint8_t state;
  uint32_t len;
  uint32_t crc;
  uint8_t crashes;   // crash resets with this design on screen since it was marked good
  char reason[96];
} __attribute__((packed));

struct HttpReply {
  int code;
  std::string body;
  const char *type = "application/json";
};

// A byte buffer in PSRAM on the ESP32 (designs are up to 768 KB).
struct Buf {
  uint8_t *p = nullptr;
  size_t n = 0;
  Buf() = default;
  Buf(const Buf &) = delete;
  Buf &operator=(const Buf &) = delete;
  ~Buf() { clear(); }
  bool assign(const uint8_t *src, size_t len);
  bool resize(size_t len);
  void clear();
  bool empty() const { return n == 0; }
};

class Nc28Skin : public Component {
 public:
  void setup() override;
  void loop() override;
  void dump_config() override;
  float get_setup_priority() const override { return setup_priority::LATE; }

  // config
  void set_pm25(sensor::Sensor *s) { pm25_ = s; }
  void set_pm10(sensor::Sensor *s) { pm10_ = s; }
  void set_pm1(sensor::Sensor *s) { pm1_ = s; }
  void set_temperature(sensor::Sensor *s) { temp_ = s; }
  void set_humidity(sensor::Sensor *s) { hum_ = s; }
  void set_rssi(sensor::Sensor *s) { rssi_ = s; }
  void set_ap_countdown(sensor::Sensor *s) { apcd_ = s; }
#ifdef USE_TIME
  void set_time(time::RealTimeClock *t) { time_ = t; }
#endif
  void set_wifi_state_lambda(std::function<int()> &&f) { wifi_state_f_ = std::move(f); }
  void set_device_name(const std::string &n) { device_ = n; }
  void set_http_port(uint16_t p) { http_port_ = p; }              // host simulator only
  void set_store_path(const std::string &p) { store_path_ = p; }  // host simulator only
  Trigger<> *get_settings_trigger() { return &settings_trigger_; }
  Trigger<> *get_click_trigger() { return &click_trigger_; }

  // runtime API (any thread: queued for the main loop)
  void event(int ev);
  bool skin_visible() const { return root_ && !hidden_; }

  // HTTP entry point, shared by the ESP32 handler and the simulator's socket server.
  // Runs on the HTTP task; the design is built on the main loop; flash is written here.
  HttpReply handle_http(const std::string &method, const std::string &path, const uint8_t *body, size_t len,
                        const std::string &query = "");

  // Download a design and put it on screen, like an upload. `path` is inside the official site
  // (https://dustboy-kit.github.io/dustboy-skin-studio/) or, when `repo` is given, inside that
  // repository (it must have been added: repo_add). The file's sha256 must match. Runs on its own task;
  // returns "" when the download started, otherwise why not. Any thread (HTTP, MQTT, main loop).
  std::string start_fetch(const std::string &path, const std::string &sha256_hex, const std::string &repo = "");
  void fetch_run_();   // the download task body

  // The list of designs on the site (skins/index.json) for the board's own Skins page: download
  // the list, show the titles, and a tap starts the same checked download as start_fetch.
  void index_refresh();                  // download the list on its own task; does nothing while one runs
  int index_count();
  std::string index_title(int i);        // "" when i is out of range
  std::string index_pick(int i);         // start downloading entry i: "" = started, otherwise why not
  std::string index_status();            // one line for the page: what is happening now
  // Repositories (like Home Assistant's): GitHub "owner/repo" or "owner/repo@branch" with an index.json
  // (or skins/index.json) and the .skin.wasm files it lists. Saved on the board; the official site is
  // always there. Designs come only from the official site and the repositories added here.
  std::string repo_add(const std::string &spec);      // "" = saved (the list reloads), otherwise why not
  std::string repo_remove(const std::string &spec);   // "" = removed
  std::string repos_json();
  void index_run_();                     // the list download task body

#ifdef USE_NC28_WAKEWORD
  // ---- wake words (wakeword.cpp): "dust boy" is built in; others are micro_wake_word models from the
  // official site's wakewords/index.json, an added repository, or an upload. One is used at a time.
  void set_micro_wake_word(micro_wake_word::MicroWakeWord *m) { mww_ = m; }
  void set_builtin_wake_word(micro_wake_word::WakeWordModel *m) { ww_builtin_ = m; }
  void ww_index_refresh();               // download the list on its own task
  int ww_count();                        // entry 0 is the built-in wake word
  std::string ww_title(int i);
  std::string ww_pick(int i);            // "" = started (download, check, save, use), otherwise why not
  std::string ww_status();               // one line for the board's page
  void ww_set_sensitivity(uint8_t level);   // 0 normal, 1 higher, 2 highest (saved)
  void ww_index_run_();                  // task bodies
  void ww_install_run_();
#endif

 protected:
  enum JobKind { JOB_NONE, JOB_LOAD, JOB_REMOVE, JOB_ENABLE };
  struct Job {
    JobKind kind = JOB_NONE;
    Buf data;            // JOB_LOAD: the design bundle
    bool done = false;
    int rc = 0;
    std::string why, info;
    uint32_t ms = 0;
  };

  void run_job_(Job &j);
  HttpReply accept_file_(const uint8_t *body, size_t len);   // a .skin.wasm: check, show, store
  bool load_(const uint8_t *p, size_t n, std::string &why, uint32_t &ms);
  void unload_();
  std::string status_json_();
  bool store_read_(Buf &out);
  bool store_write_(const uint8_t *p, size_t n);
  void store_erase_();
  void save_pref_(uint8_t state, const char *reason = nullptr);
  void update_periodic_();
  void ensure_root_();
  void set_hidden_(bool h);
  void escape_check_();
  void http_server_start_();   // host simulator only
  void http_register_idf_();   // ESP32: web_server_base handler + DELETE
  bool http_registered_ = false;
  std::atomic<bool> lvgl_home_request_{false};   // simulator test hook

  sensor::Sensor *pm25_{nullptr}, *pm10_{nullptr}, *pm1_{nullptr}, *temp_{nullptr}, *hum_{nullptr}, *rssi_{nullptr}, *apcd_{nullptr};
#ifdef USE_TIME
  time::RealTimeClock *time_{nullptr};
#endif
  std::function<int()> wifi_state_f_;
  std::string device_ = "NC-000", version_, store_path_ = "nc28_skin_store.bin";
  uint16_t http_port_ = 8080;
  Trigger<> settings_trigger_, click_trigger_;

  // ---- jobs (HTTP task -> main loop)
  std::mutex mx_;
  std::condition_variable cv_;
  std::shared_ptr<Job> job_;
  int events_[8];
  int ev_n_ = 0;

  // ---- download from a URL (its own task)
  std::mutex fetch_mx_;
  std::atomic<bool> fetching_{false};
  std::string fetch_url_, fetch_sha_, fetch_state_ = "idle", fetch_reason_;
  uint32_t fetch_bytes_ = 0, fetch_ms_ = 0;

  // ---- the list of designs on the site
  struct IdxEntry { std::string name, title, path, sha, repo; };   // repo "" = the official site
  std::mutex idx_mx_;
  std::atomic<bool> indexing_{false};
  std::vector<IdxEntry> idx_;
  std::string idx_state_ = "idle", idx_reason_, picked_;
  std::atomic<bool> idx_again_{false};             // a repository changed while the list was loading
  static const int MAX_REPOS = 6;
  struct RepoPref { uint32_t magic; char repo[6][88]; };
  ESPPreferenceObject repos_obj_;
  RepoPref repos_{};
  std::string repo_info_[6];                        // what the last list download said about each

  // ---- state (main loop)
  bool active_ = false;
  std::string active_info_, last_reason_;
  Buf active_buf_;             // the bundle on screen now (reloaded after a refused upload)
  uint32_t loads_ok_ = 0, loads_rejected_ = 0, last_load_ms_ = 0, last_render_ms_ = 0, last_cold_ms_ = 0, worst_update_us_ = 0;
  uint32_t active_since_ = 0;
  bool boot_pending_ = false;
  uint32_t boot_at_ = 0;

  // ---- persistence
  ESPPreferenceObject pref_obj_;
  std::mutex pref_mx_;   // pref_ is read by the HTTP task for GET /skin
  SkinPref pref_{};
  std::atomic<uint8_t> pref_pending_{0xFF};   // StoreState to save from the main loop
  uint32_t pending_len_ = 0, pending_crc_ = 0;
  bool good_marked_ = false;

  // ---- LVGL (main loop)
  lv_obj_t *root_{nullptr};
  bool hidden_ = true, for_settings_ = false, left_home_ = false;
  lv_obj_t *home_scr_{nullptr};
  uint32_t last_periodic_ = 0;
  uint32_t last_heap_log_ = 0;
  int idle_page_ = -1;             // the design page on screen, and since when (the 45 s go-home rule)
  uint32_t idle_page_since_ = 0;
  uint32_t press_start_ = 0;
  bool escaped_this_press_ = false;

#ifdef USE_NC28_WAKEWORD
  struct WwInfo {   // one wake word model: what it is and how micro_wake_word runs it
    std::string name, title, word, source;
    uint8_t cutoff = 0, window = 0, step = 0;
    uint32_t arena = 0;
  };
  struct WwEntry {  // one line of a wakewords/index.json
    WwInfo info;
    std::string path, sha, repo;
    uint32_t size = 0;
  };
  HttpReply ww_http_(const std::string &method, const std::string &path, const uint8_t *body, size_t len, const std::string &query);
  void ww_setup_();
  void ww_loop_();
  bool ww_activate_(const std::shared_ptr<micro_wake_word::ModelData> &data, const WwInfo &info, std::string &why);
  void ww_use_builtin_(uint8_t state, const char *reason);
  void ww_save_pref_(uint8_t state, const char *reason = nullptr);
  void ww_apply_sensitivity_();
  void ww_toast_(const std::string &text);   // a 4 s note on the screen
  std::string ww_start_install_(const WwInfo &info, const std::string &url, const std::string &sha, const uint8_t *upload, size_t upload_len);
  std::string ww_status_json_();
  bool ww_store_read_(WwInfo &info, std::shared_ptr<micro_wake_word::ModelData> &data, std::string &why);

  micro_wake_word::MicroWakeWord *mww_{nullptr};
  micro_wake_word::WakeWordModel *ww_builtin_{nullptr};
  std::mutex ww_mx_;               // everything below that the HTTP or download task also reads
  WwInfo ww_active_;               // the wake word listened for now (name "" = the built-in one)
  struct WwPref { uint32_t magic; uint8_t state; uint8_t crashes; char reason[96]; } __attribute__((packed));
  ESPPreferenceObject ww_pref_obj_;
  WwPref ww_pref_{};
  uint32_t ww_trial_since_ = 0;    // millis() when a model began being tried (state trying)
  ESPPreferenceObject ww_sens_obj_;
  uint8_t ww_sens_ = 0;            // sensitivity level (wakeword.cpp WW_SENS_DROP)
  std::atomic<bool> ww_sens_apply_{false};
  uint8_t ww_cutoff_now_ = 0, ww_cutoff_def_ = 0;   // the model in use, as applied (for GET /wakeword.json)
  uint32_t ww_boot_at_ = 0;
  bool ww_boot_pending_ = false;
  uint8_t ww_retries_ = 0;         // the engine was busy: try again
  uint32_t ww_retry_at_ = 0;
  // the install job (its own task): download or upload -> checks -> flash -> handed to the main loop
  std::atomic<bool> ww_busy_{false};
  WwInfo ww_job_info_;
  std::string ww_job_url_, ww_job_sha_, ww_job_state_ = "idle", ww_job_reason_;
  Buf ww_job_upload_;
  uint32_t ww_job_bytes_ = 0, ww_job_ms_ = 0;
  std::shared_ptr<micro_wake_word::ModelData> ww_ready_;   // checked and saved: the main loop starts using it
  WwInfo ww_ready_info_;
  bool ww_ready_new_ = false;      // from an install (a trial starts), not from the boot
  bool ww_pick_builtin_ = false;   // the list's first line was picked: the main loop switches back
  // the list
  std::atomic<bool> ww_indexing_{false};
  std::vector<WwEntry> ww_idx_;
  std::string ww_idx_state_ = "idle", ww_idx_reason_;
#endif
};

// ---- automation: nc28_skin.event
template<typename... Ts> class EventAction : public Action<Ts...>, public Parented<Nc28Skin> {
 public:
  TEMPLATABLE_VALUE(int, ev)
  void play(const Ts &...x) override { this->parent_->event(this->ev_.value(x...)); }
};

}  // namespace nc28_skin
}  // namespace esphome
