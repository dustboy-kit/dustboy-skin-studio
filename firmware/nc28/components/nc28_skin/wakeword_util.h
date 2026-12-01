// Shared by wakeword*.cpp: where the model is stored, its header, and small parsing helpers.
#pragma once
#ifdef USE_NC28_WAKEWORD

#include <cctype>
#include <cmath>
#include <cstdlib>
#include <cstring>
#include <string>

namespace esphome {
namespace nc28_skin {

static const uint32_t WW_PREF_MAGIC = 0x4E435750;  // "NCWP"
static const uint32_t WW_MAGIC = 0x4E435757;       // "NCWW"
// the "skin" partition is 4 MB; a design uses at most its first 4 KB + 768 KB. The wake word lives at 3 MB.
static const uint32_t WW_OFF = 0x300000;
static const uint32_t WW_DATA_OFF = WW_OFF + 4096;
static const uint32_t WW_MAX = 256 * 1024;         // the official models are 50-60 KB, ours 62 KB
static const uint32_t WW_GOOD_AFTER_MS = 60000;
static const uint32_t WW_BOOT_DELAY_MS = 6000;     // after Wi-Fi, audio and the listening itself have started
static const size_t WW_IDX_MAX_BYTES = 16 * 1024;
static const size_t WW_IDX_MAX_ENTRIES = 24;
const char *ww_sens_name_(uint8_t level);   // wakeword.cpp

struct WwHeader {   // the first sector of the wake word slot; the model follows at WW_DATA_OFF
  uint32_t magic, len, crc, arena;
  uint8_t cutoff, window, step, pad;
  char name[32], title[48], word[48], source[96];
} __attribute__((packed));

// ------------------------------------------------------------------ small helpers
static inline void copy_str_(char *dst, size_t cap, const std::string &s) {
  strncpy(dst, s.c_str(), cap - 1);
  dst[cap - 1] = 0;
}
static inline std::string str_of_(const char *p, size_t cap) { return std::string(p, strnlen(p, cap)); }

// a number value "key": 12.5 in a small flat JSON object; NAN when it is not there
static inline double json_num_(const std::string &j, const char *key) {
  std::string k = std::string("\"") + key + "\"";
  size_t i = j.find(k);
  if (i == std::string::npos) return NAN;
  i = j.find(':', i + k.size());
  if (i == std::string::npos) return NAN;
  i++;
  while (i < j.size() && (j[i] == ' ' || j[i] == '\t' || j[i] == '\n' || j[i] == '\r')) i++;
  char *end = nullptr;
  double v = strtod(j.c_str() + i, &end);
  return end == j.c_str() + i ? NAN : v;
}

// one parameter of a URL query string, %XX and + decoded
static inline std::string query_param_(const std::string &q, const char *key) {
  std::string k = std::string(key) + "=";
  size_t i = 0;
  while (i < q.size()) {
    size_t e = q.find('&', i);
    if (e == std::string::npos) e = q.size();
    if (q.compare(i, k.size(), k) == 0) {
      std::string out;
      for (size_t p = i + k.size(); p < e; p++) {
        char c = q[p];
        if (c == '+') out += ' ';
        else if (c == '%' && p + 2 < e + 1 && isxdigit((unsigned char) q[p + 1]) && isxdigit((unsigned char) q[p + 2])) {
          out += (char) strtol(q.substr(p + 1, 2).c_str(), nullptr, 16);
          p += 2;
        } else out += c;
      }
      return out;
    }
    i = e + 1;
  }
  return "";
}

static inline bool name_ok_(const std::string &n) {   // becomes the model id: letters, digits, _ -
  if (n.empty() || n.size() > 31) return false;
  for (char c : n)
    if (!((c >= 'a' && c <= 'z') || (c >= '0' && c <= '9') || c == '_' || c == '-')) return false;
  return true;
}

static inline std::string title_case_(std::string s) {   // "dust boy" -> "Dust Boy"
  bool up = true;
  for (char &c : s) {
    if (up && c >= 'a' && c <= 'z') c = (char) (c - 'a' + 'A');
    up = c == ' ';
  }
  return s;
}

// a path inside the site or repository: letters, digits, - _ . /, ending in .tflite, no "..", not absolute
static inline std::string path_why_(const std::string &path) {
  if (path.empty() || path.size() > 120) return "path missing or too long";
  for (char c : path)
    if (!((c >= 'a' && c <= 'z') || (c >= 'A' && c <= 'Z') || (c >= '0' && c <= '9') || c == '-' || c == '_' || c == '.' || c == '/'))
      return "path may only use letters, digits, - _ . /";
  if (path[0] == '/' || path.find("..") != std::string::npos || path.find("//") != std::string::npos) return "path must stay inside the site";
  if (path.size() < 8 || path.compare(path.size() - 7, 7, ".tflite") != 0) return "path must end in .tflite";
  return "";
}

// the numbers micro_wake_word needs; "" = usable
static inline std::string params_why_(double cutoff, double window, double arena, double step) {
  if (!(cutoff > 0.0 && cutoff < 1.0)) return "probability_cutoff must be between 0 and 1";
  if (!(window >= 1 && window <= 50)) return "sliding_window_size must be 1..50";
  if (!(arena >= 1024 && arena <= 200000)) return "tensor_arena_size must be 1024..200000";
  if (!(step >= 1 && step <= 100)) return "feature_step_size must be 1..100";
  return "";
}

}  // namespace nc28_skin
}  // namespace esphome

#endif  // USE_NC28_WAKEWORD
