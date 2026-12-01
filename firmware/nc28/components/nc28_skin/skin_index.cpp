// nc28_skin: the list of designs (index.json) and the repositories saved on the board.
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

// ------------------------------------------------------------------ the list of designs
// index.json: [{"name","title","desc","tags","pages","path","sha256"}, ...] (made by tools/site.sh or the
// Studio). One from the official site and one from each repository added on this board. Parsed by hand
// (no JSON library on this path): objects are cut out string-aware, so braces or quotes inside a title
// or description cannot confuse it. An entry needs a name, a path and a sha256; `path` is relative to the
// site or repository it came from.
static const size_t IDX_MAX_BYTES = 32 * 1024;
static const size_t IDX_MAX_ENTRIES = 40;

void Nc28Skin::index_refresh() {
#ifdef USE_NC28_SKIN_HTTP_IDF
  if (indexing_.exchange(true)) { idx_again_ = true; return; }
  {
    std::lock_guard<std::mutex> lk(idx_mx_);
    idx_state_ = "loading";
    idx_reason_.clear();
  }
  if (xTaskCreate([](void *arg) { static_cast<Nc28Skin *>(arg)->index_run_(); vTaskDelete(nullptr); }, "skin_index", 12288, this, 1,
                  nullptr) != pdPASS) {
    std::lock_guard<std::mutex> lk(idx_mx_);
    idx_state_ = "failed";
    idx_reason_ = "no memory for the download task";
    indexing_ = false;
  }
#endif
}

void Nc28Skin::index_run_() {
#ifdef USE_NC28_SKIN_HTTP_IDF
  do {
    idx_again_ = false;
    // the sources: the official site, then every repository added on this board
    struct Src { std::string repo, base; };
    std::vector<Src> srcs;
    srcs.push_back({"", FETCH_BASE});
    {
      std::lock_guard<std::mutex> lk(idx_mx_);
      for (int i = 0; i < MAX_REPOS; i++)
        if (repos_.repo[i][0]) srcs.push_back({repos_.repo[i], repo_base_(repos_.repo[i])});
    }
    std::vector<IdxEntry> list;
    std::string first_why;
    std::vector<std::pair<std::string, std::string>> infos;   // repo -> what happened
    for (const Src &src : srcs) {
      std::string why;
      Buf raw;
      size_t got = 0;
      // a repository keeps its index.json in the root or, like the Studio's site, under skins/
      why = https_get_(src.base + (src.repo.empty() ? "skins/index.json" : "index.json"), raw, got, IDX_MAX_BYTES);
      if (!why.empty() && !src.repo.empty()) {
        raw.clear();
        got = 0;
        std::string why2 = https_get_(src.base + "skins/index.json", raw, got, IDX_MAX_BYTES);
        if (why2.empty()) why.clear();
        else why = why == "not found on the site" ? "no index.json in this repository" : why;
      }
      size_t added = 0;
      if (why.empty()) {
        const char *s = (const char *) raw.p;
        size_t i = 0;
        while (i < got && list.size() < IDX_MAX_ENTRIES) {
          while (i < got && s[i] != '{') i++;
          if (i >= got) break;
          size_t j = i;
          bool in_str = false;
          for (; j < got; j++) {   // find the closing brace, skipping strings
            if (in_str) {
              if (s[j] == '\\') j++;
              else if (s[j] == '"') in_str = false;
            } else if (s[j] == '"') in_str = true;
            else if (s[j] == '}') break;
          }
          if (j >= got) break;
          std::string obj(s + i, j - i + 1);
          IdxEntry e;
          e.name = json_field_(obj, "name");
          e.title = json_field_(obj, "title");
          e.path = json_field_(obj, "path");
          e.sha = json_field_(obj, "sha256");
          e.repo = src.repo;
          if (e.title.empty()) e.title = e.name;   // a title with an escape in it: show the name
          if (!e.name.empty() && !e.path.empty() && is_hex64_(e.sha)) { list.push_back(e); added++; }
          i = j + 1;
        }
        if (added == 0) why = "index.json has no designs";
      }
      raw.clear();
      infos.push_back({src.repo, why.empty() ? std::to_string(added) + " designs" : why});
      if (!why.empty() && first_why.empty()) first_why = src.repo.empty() ? why : src.repo + ": " + why;
    }
    {
      std::lock_guard<std::mutex> lk(idx_mx_);
      for (int i = 0; i < MAX_REPOS; i++) repo_info_[i].clear();
      for (auto &in : infos)
        for (int i = 0; i < MAX_REPOS; i++)
          if (!in.first.empty() && in.first == repos_.repo[i]) repo_info_[i] = in.second;
      if (!list.empty()) { idx_ = list; idx_state_ = "ready"; idx_reason_ = first_why; }   // a broken repository does not hide the others
      else { idx_state_ = idx_.empty() ? "failed" : "ready"; idx_reason_ = first_why.empty() ? "no designs" : first_why; }
    }
    ESP_LOGI(TAG, "design list: %u designs from %u sources%s%s", (unsigned) list.size(), (unsigned) srcs.size(),
             first_why.empty() ? "" : "; ", first_why.c_str());
  } while (idx_again_.exchange(false));
  indexing_ = false;
#endif
}

int Nc28Skin::index_count() {
  std::lock_guard<std::mutex> lk(idx_mx_);
  return (int) idx_.size();
}

std::string Nc28Skin::index_title(int i) {
  std::lock_guard<std::mutex> lk(idx_mx_);
  if (i < 0 || i >= (int) idx_.size()) return "";
  const IdxEntry &e = idx_[i];
  return e.repo.empty() ? e.title : e.title + " - " + e.repo;
}

std::string Nc28Skin::index_pick(int i) {
  IdxEntry e;
  {
    std::lock_guard<std::mutex> lk(idx_mx_);
    if (i < 0 || i >= (int) idx_.size()) return "no such design";
    e = idx_[i];
  }
  std::string why = start_fetch(e.path, e.sha, e.repo);   // the same checks as every other download
  if (why.empty()) {
    std::lock_guard<std::mutex> lk(idx_mx_);
    picked_ = e.title;
  }
  return why;
}

std::string Nc28Skin::index_status() {
  std::string st, reason;
  {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    st = fetch_state_;
    reason = fetch_reason_;
  }
  std::lock_guard<std::mutex> lk(idx_mx_);
  if (st == "downloading") return "Downloading " + picked_ + "...";
  if (st == "failed" && !picked_.empty()) return "Failed: " + reason;
  if (st == "done" && !picked_.empty()) return "On screen: " + picked_;
  if (idx_state_ == "loading") return "Loading the list...";
  if (idx_state_ == "failed") return "No list: " + idx_reason_;
  if (idx_state_ == "ready") return idx_reason_.empty() ? "Tap a design" : "Tap a design (" + idx_reason_ + ")";
  return "";
}

// ---- repositories (saved on the board, up to 6)
static std::string norm_repo_(std::string s) {   // owner/repo[@branch]; "@main" is the default
  size_t at = s.find('@');
  if (at != std::string::npos && s.substr(at + 1) == "main") s.erase(at);
  return s;
}

std::string Nc28Skin::repo_add(const std::string &spec_in) {
  std::string spec = norm_repo_(spec_in);
  if (!repo_spec_ok_(spec, nullptr, nullptr, nullptr)) return "a repository looks like owner/repo or owner/repo@branch";
  {
    std::string low = spec.substr(0, spec.find('@'));
    for (char &ch : low) ch = (char) tolower((unsigned char) ch);
    // its main branch is the factory list (always there); another branch of it is a source of its own
    // (norm_repo_ above already turned "@main" into no branch)
    if (low == "dustboy-kit/dustboy-skin-studio" && spec.find('@') == std::string::npos)
      return "that is the factory repository: it is always included";
  }
  {
    std::lock_guard<std::mutex> lk(idx_mx_);
    int free_slot = -1;
    for (int i = 0; i < MAX_REPOS; i++) {
      if (spec == repos_.repo[i]) return "";   // already there
      if (free_slot < 0 && !repos_.repo[i][0]) free_slot = i;
    }
    if (free_slot < 0) return "6 repositories is the limit: remove one first";
    snprintf(repos_.repo[free_slot], sizeof(repos_.repo[free_slot]), "%s", spec.c_str());
    repos_obj_.save(&repos_);
    global_preferences->sync();
  }
  ESP_LOGI(TAG, "repository added: %s", spec.c_str());
  index_refresh();
  return "";
}

std::string Nc28Skin::repo_remove(const std::string &spec_in) {
  std::string spec = norm_repo_(spec_in);
  {
    std::lock_guard<std::mutex> lk(idx_mx_);
    int at = -1;
    for (int i = 0; i < MAX_REPOS; i++)
      if (!spec.empty() && spec == repos_.repo[i]) at = i;
    if (at < 0) return "that repository is not on this board";
    for (int i = at; i < MAX_REPOS - 1; i++) {
      memcpy(repos_.repo[i], repos_.repo[i + 1], sizeof(repos_.repo[i]));
      repo_info_[i] = repo_info_[i + 1];
    }
    memset(repos_.repo[MAX_REPOS - 1], 0, sizeof(repos_.repo[MAX_REPOS - 1]));
    repo_info_[MAX_REPOS - 1].clear();
    repos_obj_.save(&repos_);
    global_preferences->sync();
    for (size_t i = idx_.size(); i-- > 0;)   // its designs leave the list at once
      if (idx_[i].repo == spec) idx_.erase(idx_.begin() + i);
  }
  ESP_LOGI(TAG, "repository removed: %s", spec.c_str());
  return "";
}

std::string Nc28Skin::repos_json() {
  std::lock_guard<std::mutex> lk(idx_mx_);
  std::string s = "{\"official\":\"dustboy-kit/dustboy-skin-studio\",\"max\":" + std::to_string(MAX_REPOS) + ",\"repos\":[";
  bool first = true;
  for (int i = 0; i < MAX_REPOS; i++) {
    if (!repos_.repo[i][0]) continue;
    if (!first) s += ",";
    first = false;
    s += "{\"repo\":" + json_str_(repos_.repo[i]) + ",\"info\":" + json_str_(repo_info_[i]) + "}";
  }
  return s + "]}";
}

}  // namespace nc28_skin
}  // namespace esphome
