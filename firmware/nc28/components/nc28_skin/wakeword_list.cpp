// Wake words: the list (wakewords/index.json of the site and of added repositories) and the status (see wakeword.cpp).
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

// ------------------------------------------------------------------ the list
void Nc28Skin::ww_index_refresh() {
  if (ww_indexing_.exchange(true)) return;
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_idx_state_ = "loading";
    ww_idx_reason_.clear();
  }
  if (xTaskCreate([](void *arg) { static_cast<Nc28Skin *>(arg)->ww_index_run_(); vTaskDelete(nullptr); }, "ww_index", 12288, this, 1,
                  nullptr) != pdPASS) {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_idx_state_ = "failed";
    ww_idx_reason_ = "no memory for the download task";
    ww_indexing_ = false;
  }
}

// wakewords/index.json: [{"name","title","wake_word","path","sha256","size","probability_cutoff",
// "sliding_window_size","tensor_arena_size","feature_step_size"}, ...] (made by the Studio's tools/site.sh).
void Nc28Skin::ww_index_run_() {
  struct Src { std::string repo, base; };
  std::vector<Src> srcs;
  srcs.push_back({"", FETCH_BASE});
  {
    std::lock_guard<std::mutex> lk(idx_mx_);
    for (int i = 0; i < MAX_REPOS; i++)
      if (repos_.repo[i][0]) srcs.push_back({repos_.repo[i], repo_base_(repos_.repo[i])});
  }
  std::vector<WwEntry> list;
  std::string first_why;
  for (const Src &src : srcs) {
    Buf raw;
    size_t got = 0;
    std::string why = https_get_(src.base + "wakewords/index.json", raw, got, WW_IDX_MAX_BYTES);
    if (why == "not found on the site") why = "no wake word list";
    size_t added = 0;
    const char *s = (const char *) raw.p;
    size_t i = 0;
    while (why.empty() && i < got && list.size() < WW_IDX_MAX_ENTRIES) {
      while (i < got && s[i] != '{') i++;
      if (i >= got) break;
      size_t j = i;
      bool in_str = false;
      for (; j < got; j++) {   // the closing brace, skipping strings
        if (in_str) {
          if (s[j] == '\\') j++;
          else if (s[j] == '"') in_str = false;
        } else if (s[j] == '"') in_str = true;
        else if (s[j] == '}') break;
      }
      if (j >= got) break;
      std::string obj(s + i, j - i + 1);
      i = j + 1;
      WwEntry e;
      e.info.name = json_field_(obj, "name");
      e.info.title = json_field_(obj, "title");
      e.info.word = json_field_(obj, "wake_word");
      e.path = json_field_(obj, "path");
      e.sha = json_field_(obj, "sha256");
      e.repo = src.repo;
      double cutoff = json_num_(obj, "probability_cutoff"), window = json_num_(obj, "sliding_window_size"),
             arena = json_num_(obj, "tensor_arena_size"), step = json_num_(obj, "feature_step_size"), size = json_num_(obj, "size");
      if (!name_ok_(e.info.name) || e.info.word.empty() || !path_why_(e.path).empty() || !is_hex64_(e.sha) ||
          !params_why_(cutoff, window, arena, step).empty())
        continue;   // a line the board cannot use is left out
      e.info.cutoff = (uint8_t) (cutoff * 255);   // like ESPHome's codegen: int(cutoff * 255)
      e.info.window = (uint8_t) window;
      e.info.arena = (uint32_t) arena;
      e.info.step = (uint8_t) step;
      e.info.source = src.repo.empty() ? "site" : src.repo;
      e.size = std::isnan(size) ? 0 : (uint32_t) size;
      if (e.info.title.empty()) e.info.title = title_case_(e.info.word);
      list.push_back(e);
      added++;
    }
    if (why.empty() && !added) why = "no usable wake words in the list";
    if (!why.empty() && first_why.empty()) first_why = src.repo.empty() ? "site: " + why : src.repo + ": " + why;
  }
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_idx_ = list;
    ww_idx_state_ = "ready";
    ww_idx_reason_ = first_why;
  }
  ESP_LOGI(TAG, "wake word list: %u from %u sources%s%s", (unsigned) list.size(), (unsigned) srcs.size(), first_why.empty() ? "" : "; ",
           first_why.c_str());
  ww_indexing_ = false;
}

int Nc28Skin::ww_count() {
  std::lock_guard<std::mutex> lk(ww_mx_);
  return 1 + (int) ww_idx_.size();
}

std::string Nc28Skin::ww_title(int i) {
  std::lock_guard<std::mutex> lk(ww_mx_);
  if (i == 0) return title_case_(ww_builtin_ ? ww_builtin_->get_wake_word() : "dust boy") + " (built in)" + (ww_active_.name.empty() ? "  - in use" : "");
  if (i < 1 || i > (int) ww_idx_.size()) return "";
  const WwEntry &e = ww_idx_[i - 1];
  return (e.repo.empty() ? e.info.title : e.info.title + " - " + e.repo) + (e.info.name == ww_active_.name ? "  - in use" : "");
}

std::string Nc28Skin::ww_pick(int i) {
  if (i == 0) {   // the built-in one: on the main loop
    if (ww_busy_) return "a wake word is being installed";
    std::lock_guard<std::mutex> lk(ww_mx_);
    ww_pick_builtin_ = true;
    return "";
  }
  WwEntry e;
  {
    std::lock_guard<std::mutex> lk(ww_mx_);
    if (i < 1 || i > (int) ww_idx_.size()) return "no such wake word";
    e = ww_idx_[i - 1];
  }
  std::string base = e.repo.empty() ? std::string(FETCH_BASE) : repo_base_(e.repo);
  if (base.empty()) return "that repository is not valid";
  return ww_start_install_(e.info, base + e.path, e.sha, nullptr, 0);
}

std::string Nc28Skin::ww_status() {
  std::lock_guard<std::mutex> lk(ww_mx_);
  std::string word = title_case_(ww_active_.word);
  if (ww_job_state_ == "downloading") return "Downloading " + ww_job_info_.title + "...";
  if (ww_job_state_ == "checking" || ww_job_state_ == "saving" || ww_job_state_ == "starting") return "Checking " + ww_job_info_.title + "...";
  if (ww_job_state_ == "failed") return "Not changed: " + ww_job_reason_;
  if (ww_idx_state_ == "loading") return "Listening for \"" + word + "\". Loading the list...";
  if (ww_pref_.state == ST_BAD && ww_pref_.reason[0]) return "Listening for \"" + word + "\" (" + ww_pref_.reason + ")";
  return "Listening for \"" + word + "\"";
}

std::string Nc28Skin::ww_status_json_() {
  std::lock_guard<std::mutex> lk(ww_mx_);
  std::string builtin_word = ww_builtin_ ? ww_builtin_->get_wake_word() : "";
  std::string s = "{\"active\":{\"name\":" + json_str_(ww_active_.name.empty() ? "builtin" : ww_active_.name) +
                  ",\"title\":" + json_str_(ww_active_.name.empty() ? title_case_(builtin_word) : ww_active_.title) +
                  ",\"wake_word\":" + json_str_(ww_active_.word) +
                  ",\"source\":" + json_str_(ww_active_.name.empty() ? "built in" : ww_active_.source) + "}";
  s += ",\"builtin\":" + json_str_(builtin_word);
  s += ",\"state\":" + json_str_(store_state_str(ww_pref_.state)) + ",\"reason\":" + json_str_(ww_pref_.reason);
  s += ",\"running\":" + std::string(mww_ && mww_->is_running() ? "true" : "false");
  s += ",\"step_ms\":" + std::to_string(mww_ ? mww_->get_features_step_size() : 0);
  {
    char cut[48];
    snprintf(cut, sizeof(cut), "%.2f,\"default_cutoff\":%.2f", ww_cutoff_now_ / 255.0f, ww_cutoff_def_ / 255.0f);
    s += ",\"sensitivity\":" + json_str_(ww_sens_name_(ww_sens_)) + ",\"cutoff\":" + cut;
  }
  s += ",\"job\":{\"state\":" + json_str_(ww_job_state_) + ",\"reason\":" + json_str_(ww_job_reason_) + ",\"title\":" +
       json_str_(ww_job_info_.title) + ",\"bytes\":" + std::to_string(ww_job_bytes_) + ",\"ms\":" + std::to_string(ww_job_ms_) + "}";
  s += ",\"list_state\":" + json_str_(ww_idx_state_) + ",\"list_reason\":" + json_str_(ww_idx_reason_);
  s += ",\"list\":[{\"i\":0,\"name\":\"builtin\",\"title\":" + json_str_(title_case_(builtin_word) + " (built in)") +
       ",\"wake_word\":" + json_str_(builtin_word) + ",\"source\":\"built in\"}";
  for (size_t i = 0; i < ww_idx_.size(); i++) {
    const WwEntry &e = ww_idx_[i];
    s += ",{\"i\":" + std::to_string(i + 1) + ",\"name\":" + json_str_(e.info.name) + ",\"title\":" + json_str_(e.info.title) +
         ",\"wake_word\":" + json_str_(e.info.word) + ",\"source\":" + json_str_(e.info.source) + ",\"size\":" + std::to_string(e.size) + "}";
  }
  return s + "]}";
}

}  // namespace nc28_skin
}  // namespace esphome

#endif  // USE_NC28_WAKEWORD
