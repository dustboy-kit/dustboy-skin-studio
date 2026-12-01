// nc28_skin: downloads from the official site or an added repository (TLS, sha256 checked).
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

// ------------------------------------------------------------------ download from GitHub Pages
// Designs come from one place only: the Skin Studio's GitHub Pages site. Callers give a path in it.
const char *const FETCH_BASE = "https://dustboy-kit.github.io/dustboy-skin-studio/";

// the value of "key":"..." in a small flat JSON object (no escapes allowed in the value)
std::string json_field_(const std::string &j, const char *key) {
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

bool is_hex64_(const std::string &h) {
  if (h.size() != 64) return false;
  for (char c : h)
    if (!((c >= '0' && c <= '9') || (c >= 'a' && c <= 'f'))) return false;
  return true;
}

// A repository: "owner/repo" or "owner/repo@branch" on GitHub; designs are read from
// https://raw.githubusercontent.com/owner/repo/branch/ (TLS, certificate checked, no redirects).
bool repo_spec_ok_(const std::string &spec, std::string *owner, std::string *name, std::string *branch) {
  if (spec.empty() || spec.size() > 87) return false;
  size_t at = spec.find('@');
  std::string head = spec.substr(0, at), br = at == std::string::npos ? "main" : spec.substr(at + 1);
  size_t sl = head.find('/');
  if (sl == std::string::npos || sl == 0 || sl + 1 >= head.size() || head.find('/', sl + 1) != std::string::npos) return false;
  std::string o = head.substr(0, sl), n = head.substr(sl + 1);
  if (o.size() > 39 || n.size() > 100 || br.empty() || br.size() > 40) return false;
  for (char ch : o) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-')) return false;
  for (char ch : n) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_' || ch == '.')) return false;
  for (char ch : br) if (!((ch >= 'a' && ch <= 'z') || (ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9') || ch == '-' || ch == '_' || ch == '.' || ch == '/')) return false;
  if (n == "." || n == ".." || br.find("..") != std::string::npos || br[0] == '/' || br.back() == '/' || br.find("//") != std::string::npos) return false;
  if (owner) *owner = o;
  if (name) *name = n;
  if (branch) *branch = br;
  return true;
}

std::string repo_base_(const std::string &spec) {
  std::string o, n, b;
  if (!repo_spec_ok_(spec, &o, &n, &b)) return "";
  return "https://raw.githubusercontent.com/" + o + "/" + n + "/" + b + "/";
}

std::string Nc28Skin::start_fetch(const std::string &path, const std::string &sha, const std::string &repo) {
  // a path inside the site: letters, digits, - _ . /, ending in .skin.wasm, no "..", not absolute
  if (path.empty() || path.size() > 120) return "path missing or too long";
  for (char c : path)
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '/'))
      return "path may only use letters, digits, - _ . /";
  if (path[0] == '/' || path.find("..") != std::string::npos || path.find("//") != std::string::npos) return "path must stay inside the site";
  if (path.size() < 11 || path.compare(path.size() - 10, 10, ".skin.wasm") != 0) return "path must end in .skin.wasm";
  if (!sha.empty() && !is_hex64_(sha)) return "sha256 must be 64 lowercase hex characters";
  std::string base = FETCH_BASE;
  if (!repo.empty()) {
    std::string spec;
    {
      std::lock_guard<std::mutex> lk(idx_mx_);
      for (int i = 0; i < MAX_REPOS; i++)
        if (repo == repos_.repo[i]) spec = repos_.repo[i];
    }
    if (spec.empty()) return "that repository is not added on this board";
    base = repo_base_(spec);
  }
#ifdef USE_NC28_SKIN_HTTP_IDF
  if (fetching_.exchange(true)) return "a download is already running";
  {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    fetch_url_ = base + path;
    fetch_sha_ = sha;
    fetch_state_ = "downloading";
    fetch_reason_.clear();
    fetch_bytes_ = fetch_ms_ = 0;
  }
  // TLS needs a deep stack; internal RAM, freed when the task ends. Priority 1 (the main loop's): the wake
  // word's inference task runs at 3 and must not be starved while a design downloads.
  if (xTaskCreate([](void *arg) { static_cast<Nc28Skin *>(arg)->fetch_run_(); vTaskDelete(nullptr); }, "skin_fetch", 12288, this, 1,
                  nullptr) != pdPASS) {
    std::lock_guard<std::mutex> lk(fetch_mx_);
    fetch_state_ = "failed";
    fetch_reason_ = "no memory for the download task";
    fetching_ = false;
    return fetch_reason_;
  }
  ESP_LOGI(TAG, "downloading design %s%s", base.c_str(), path.c_str());
  return "";
#else
  return "download is only built for the ESP32";
#endif
}

#ifdef USE_NC28_SKIN_HTTP_IDF
// GET url into out (PSRAM), at most max bytes. "" = ok, else why not.
std::string https_get_(const std::string &url, Buf &out, size_t &got, size_t max) {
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
  if (esp_http_client_open(c, 0) != ESP_OK) why = "could not connect to the site";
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

}  // namespace nc28_skin
}  // namespace esphome
