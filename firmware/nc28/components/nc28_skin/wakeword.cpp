// Wake words from a list, like the designs: Settings > Wake word on the board, or http://<board>/wakeword.
//
// The firmware is built with one wake word ("dust boy", compiled in). Others are ESPHome micro_wake_word
// models (a .tflite file and a few numbers) from the official site's wakewords/index.json, from the
// repositories added on this board (their wakewords/index.json), or uploaded from a browser.
//
// A model is checked before it is used: its sha256 against the list, the TFLite file structure
// (flatbuffers verifier), and one real run in a test interpreter with the same 20 layers ESPHome's wake
// word engine registers. A model that would not load in the engine never reaches it: a failed load there
// stops wake word listening altogether until the next start. Then the model is saved at the end of the
// "skin" partition, handed to micro_wake_word (add_runtime_model) and listened for instead of "dust boy".
//
// Safety, like the designs: a new model is "trying" for 60 s. A crash reset while trying, or two crash
// resets while it is in use, puts "dust boy" back with the reason. "dust boy" is internal in the YAML, so
// its on/off is never saved: every boot starts with it, and a stored model takes over a few seconds later.
#include "skin_component.h"

#ifdef USE_NC28_WAKEWORD
#include "skin_util.h"
#include "wakeword_util.h"

#include "esphome/core/application.h"
#include "esphome/core/hal.h"
#include "esphome/core/helpers.h"
#include "esphome/core/log.h"

#include "esp_heap_caps.h"
#include "esp_partition.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

namespace esphome {
namespace nc28_skin {

static const char *const TAG = "nc28_wakeword";
using micro_wake_word::ModelData;

// ------------------------------------------------------------------ state
void Nc28Skin::ww_save_pref_(uint8_t state, const char *reason) {
  std::lock_guard<std::mutex> lk(ww_mx_);
  ww_pref_.magic = WW_PREF_MAGIC;
  ww_pref_.state = state;
  if (reason) copy_str_(ww_pref_.reason, sizeof(ww_pref_.reason), reason);
  else if (state == ST_GOOD || state == ST_TRYING) ww_pref_.reason[0] = 0;
  ww_pref_obj_.save(&ww_pref_);
  global_preferences->sync();
}

// Sensitivity, like Home Assistant's: the model's own cutoff (Normal), or a little (Higher) or much (Highest) lower,
// so a voice that scores just under the cutoff still wakes the board. More sensitive also wakes by mistake more often.
static const uint8_t WW_SENS_DROP[3] = {0, 8, 20};   // in 1/255: 0.98 -> 0.95 -> 0.90 for "dust boy"
static const char *const WW_SENS_NAME[3] = {"normal", "higher", "highest"};
const char *ww_sens_name_(uint8_t level) { return WW_SENS_NAME[level < 3 ? level : 0]; }

void Nc28Skin::ww_apply_sensitivity_() {
  micro_wake_word::WakeWordModel *m = ww_builtin_;
  if (mww_ && !ww_active_.name.empty()) m = mww_->get_model_by_id(ww_active_.name);
  if (!m) return;
  uint8_t def = m->get_default_probability_cutoff(), drop = WW_SENS_DROP[ww_sens_ < 3 ? ww_sens_ : 0];
  m->set_probability_cutoff(def > drop + 64 ? def - drop : def);   // never below about 0.25 above the default's floor
  ww_cutoff_now_ = m->get_probability_cutoff();
  ww_cutoff_def_ = def;
  ESP_LOGI(TAG, "sensitivity %s: cutoff %.2f (model default %.2f)", ww_sens_name_(ww_sens_), m->get_probability_cutoff() / 255.0f,
           def / 255.0f);
}

// A short note on the screen when the wake word changes, so the board shows it took the new one (Nat: "the board
// does not show anything"). 4 s on LVGL's top layer, over a design too. Main loop only (LVGL).
static lv_obj_t *g_toast = nullptr;
static lv_timer_t *g_toast_timer = nullptr;
void Nc28Skin::ww_toast_(const std::string &text) {
  if (g_toast_timer) { lv_timer_delete(g_toast_timer); g_toast_timer = nullptr; }
  if (g_toast) { lv_obj_delete(g_toast); g_toast = nullptr; }
  g_toast = lv_obj_create(lv_layer_top());
  lv_obj_remove_style_all(g_toast);
  lv_obj_set_size(g_toast, LV_SIZE_CONTENT, LV_SIZE_CONTENT);
  lv_obj_set_style_bg_color(g_toast, lv_color_hex(0x101418), 0);
  lv_obj_set_style_bg_opa(g_toast, LV_OPA_90, 0);
  lv_obj_set_style_radius(g_toast, 10, 0);
  lv_obj_set_style_border_width(g_toast, 1, 0);
  lv_obj_set_style_border_color(g_toast, lv_color_hex(0x84C7A6), 0);
  lv_obj_set_style_pad_hor(g_toast, 14, 0);
  lv_obj_set_style_pad_ver(g_toast, 8, 0);
  lv_obj_remove_flag(g_toast, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_align(g_toast, LV_ALIGN_BOTTOM_MID, 0, -12);
  lv_obj_t *label = lv_label_create(g_toast);
  lv_label_set_text(label, text.c_str());
  lv_obj_set_style_text_color(label, lv_color_hex(0xF6F5EC), 0);
  g_toast_timer = lv_timer_create([](lv_timer_t *t) {
    if (g_toast) { lv_obj_delete(g_toast); g_toast = nullptr; }
    g_toast_timer = nullptr;
    lv_timer_delete(t);
  }, 4000, nullptr);
}

void Nc28Skin::ww_set_sensitivity(uint8_t level) {   // any thread: the main loop applies it (ww_loop_)
  ww_sens_ = level < 3 ? level : 0;
  ww_sens_apply_ = true;
}

void Nc28Skin::ww_setup_() {
  ww_sens_obj_ = global_preferences->make_preference<uint8_t>(fnv1_hash("nc28_wakeword_sens_v1"));
  if (!ww_sens_obj_.load(&ww_sens_) || ww_sens_ > 2) ww_sens_ = 0;
  ww_pref_obj_ = global_preferences->make_preference<WwPref>(fnv1_hash("nc28_wakeword_v1"));
  if (!ww_pref_obj_.load(&ww_pref_) || ww_pref_.magic != WW_PREF_MAGIC) {
    memset(&ww_pref_, 0, sizeof(ww_pref_));
    ww_pref_.magic = WW_PREF_MAGIC;
  }
  ww_pref_.reason[sizeof(ww_pref_.reason) - 1] = 0;
  esp_reset_reason_t rr = esp_reset_reason();
  bool crashed = rr == ESP_RST_PANIC || rr == ESP_RST_INT_WDT || rr == ESP_RST_TASK_WDT || rr == ESP_RST_WDT;
  if (ww_pref_.state == ST_TRYING && crashed) {
    ESP_LOGW(TAG, "the board crashed while a new wake word was being tried: back to the built-in one");
    ww_save_pref_(ST_BAD, "the board crashed while this wake word was being tried");
  } else if (ww_pref_.state == ST_GOOD && crashed && ++ww_pref_.crashes >= 2) {
    ESP_LOGW(TAG, "the board crashed twice with this wake word in use: back to the built-in one");
    ww_save_pref_(ST_BAD, "the board crashed twice while this wake word was in use");
  } else if (ww_pref_.state == ST_GOOD && crashed) {
    ww_save_pref_(ST_GOOD);
  }
  // a power cut or restart while trying is not the model's fault: it is tried again
  if (ww_pref_.state == ST_GOOD || ww_pref_.state == ST_TRYING) {
    ww_boot_pending_ = true;
    ww_boot_at_ = millis() + WW_BOOT_DELAY_MS;
  }
  if (ww_builtin_) {
    {
      std::lock_guard<std::mutex> lk(ww_mx_);
      ww_active_ = WwInfo{};
      ww_active_.word = ww_builtin_->get_wake_word();
    }
    ww_apply_sensitivity_();
  }
}

bool Nc28Skin::ww_store_read_(WwInfo &info, std::shared_ptr<ModelData> &data, std::string &why) {
  const esp_partition_t *p = esp_partition_find_first(ESP_PARTITION_TYPE_DATA, ESP_PARTITION_SUBTYPE_ANY, "skin");
  if (!p || p->size < WW_DATA_OFF + WW_MAX) { why = "no \"skin\" partition (the board needs one USB flash)"; return false; }
  WwHeader h;
  if (esp_partition_read(p, WW_OFF, &h, sizeof(h)) != ESP_OK || h.magic != WW_MAGIC || h.len < 8 || h.len > WW_MAX) {
    why = "stored wake word missing or damaged";
    return false;
  }
  auto d = std::make_shared<ModelData>();
  if (!d->allocate(h.len)) { why = "no memory for the wake word"; return false; }
  if (esp_partition_read(p, WW_DATA_OFF, d->get_write_pointer(), h.len) != ESP_OK || crc32_(d->get_write_pointer(), h.len) != h.crc ||
      !d->validate_and_mark_ready()) {
    why = "stored wake word damaged";
    return false;
  }
  info.name = str_of_(h.name, sizeof(h.name));
  info.title = str_of_(h.title, sizeof(h.title));
  info.word = str_of_(h.word, sizeof(h.word));
  info.source = str_of_(h.source, sizeof(h.source));
  info.cutoff = h.cutoff;
  info.window = h.window;
  info.step = h.step;
  info.arena = h.arena;
  if (!name_ok_(info.name)) { why = "stored wake word has a bad name"; return false; }
  data = d;
  return true;
}

// main loop only (micro_wake_word's runtime model calls must come from it)
bool Nc28Skin::ww_activate_(const std::shared_ptr<ModelData> &data, const WwInfo &info, std::string &why) {
  if (!mww_) { why = "this firmware has no wake word engine"; return false; }
  if (info.step != mww_->get_features_step_size()) {
    why = "the model listens in " + std::to_string(info.step) + " ms steps, this board in " + std::to_string(mww_->get_features_step_size()) + " ms";
    return false;
  }
  if (ww_builtin_ && info.name == ww_builtin_->get_id()) { why = "that name is the built-in wake word's"; return false; }
  for (const std::string &id : mww_->get_runtime_model_ids())   // one model at a time: the old one goes first
    if (!mww_->remove_runtime_model(id)) { why = "the wake word engine is busy"; return false; }
  auto m = std::make_unique<micro_wake_word::WakeWordModel>(info.name, data, info.cutoff, info.window, info.word, std::vector<std::string>{}, info.arena);
  micro_wake_word::WakeWordModel *raw = m.get();
  if (!raw->has_model_data() || !mww_->add_runtime_model(std::move(m))) { why = "the wake word engine is busy"; return false; }
  raw->enable();
  if (ww_builtin_) ww_builtin_->disable();
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_active_ = info;
  }
  ESP_LOGI(TAG, "listening for \"%s\" (%s, %s), instead of \"%s\"", info.word.c_str(), info.name.c_str(), info.source.c_str(),
           ww_builtin_ ? ww_builtin_->get_wake_word().c_str() : "-");
  ww_apply_sensitivity_();
  return true;
}

void Nc28Skin::ww_use_builtin_(uint8_t state, const char *reason) {
  if (mww_)
    for (const std::string &id : mww_->get_runtime_model_ids()) mww_->remove_runtime_model(id);
  if (ww_builtin_) ww_builtin_->enable();
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_active_ = WwInfo{};
    if (ww_builtin_) ww_active_.word = ww_builtin_->get_wake_word();
  }
  ww_save_pref_(state, reason);
  ww_apply_sensitivity_();
  ESP_LOGI(TAG, "listening for the built-in wake word%s%s", reason ? ": " : "", reason ? reason : "");
}

void Nc28Skin::ww_loop_() {
  uint32_t now = millis();
  if (ww_sens_apply_.exchange(false)) {
    ww_sens_obj_.save(&ww_sens_);
    global_preferences->sync();
    ww_apply_sensitivity_();
  }
  // the stored model, a few seconds after boot
  if (ww_boot_pending_ && (int32_t) (now - ww_boot_at_) >= 0) {
    ww_boot_pending_ = false;
    WwInfo info;
    std::shared_ptr<ModelData> data;
    std::string why;
    if (!ww_store_read_(info, data, why)) {
      ESP_LOGW(TAG, "%s: built-in wake word", why.c_str());
      ww_use_builtin_(ST_BAD, why.c_str());
    } else {
      std::lock_guard<std::mutex> lk(ww_mx_);
      ww_ready_ = data;
      ww_ready_info_ = info;
      ww_ready_new_ = false;
      ww_retries_ = 0;
    }
  }
  // back to the built-in wake word (the list's first line)
  bool to_builtin = false;
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    to_builtin = ww_pick_builtin_;
    ww_pick_builtin_ = false;
    if (to_builtin) { ww_job_state_ = "idle"; ww_job_reason_.clear(); }
  }
  if (to_builtin) {
    ww_use_builtin_(ST_NONE, nullptr);
    ww_toast_("Wake word: \"" + (ww_builtin_ ? ww_builtin_->get_wake_word() : std::string("dust boy")) + "\"");
  }
  // a model that is checked (and saved): use it
  std::shared_ptr<ModelData> ready;
  WwInfo info;
  bool fresh = false;
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    if (ww_ready_ && (int32_t) (now - ww_retry_at_) >= 0) { ready = ww_ready_; info = ww_ready_info_; fresh = ww_ready_new_; }
  }
  if (ready) {
    std::string why;
    bool ok = ww_activate_(ready, info, why);
    if (!ok && why == "the wake word engine is busy" && ww_retries_ < 10) {   // it may be starting or stopping: soon again
      ww_retries_++;
      ww_retry_at_ = now + 2000;
    } else {
      {
        std::lock_guard<std::mutex> lk(ww_mx_);
        ww_ready_.reset();
        if (ww_busy_) {   // an install job is waiting for this answer
          ww_job_state_ = ok ? "done" : "failed";
          ww_job_reason_ = ok ? "" : why;
        }
      }
      ww_busy_ = false;
      if (ok) {
        if (fresh) ww_toast_("Wake word: \"" + info.word + "\"");
        if (fresh || ww_pref_.state != ST_GOOD) {   // a new model, or a trial a power cut interrupted
          ww_pref_.crashes = 0;
          ww_save_pref_(ST_TRYING);
          ww_trial_since_ = now;
        }
      } else {
        ESP_LOGW(TAG, "wake word not used: %s", why.c_str());
        ww_use_builtin_(ST_BAD, why.c_str());
      }
    }
  }
  // 60 s in use without a crash: good, and loaded at every boot
  if (ww_pref_.state == ST_TRYING && ww_trial_since_ && now - ww_trial_since_ >= WW_GOOD_AFTER_MS) {
    ww_trial_since_ = 0;
    ww_pref_.crashes = 0;
    ww_save_pref_(ST_GOOD);
    ESP_LOGI(TAG, "wake word ran %u s: marked good", (unsigned) (WW_GOOD_AFTER_MS / 1000));
  }
}

}  // namespace nc28_skin
}  // namespace esphome

#endif  // USE_NC28_WAKEWORD
