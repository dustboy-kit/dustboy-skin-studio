// Helpers shared by skin_component.cpp (designs) and wakeword.cpp (wake word models): downloads from the
// official site or an added repository, PSRAM buffers, small hand-parsed JSON.
#pragma once

#include <cstddef>
#include <cstdint>
#include <string>

#include "skin_component.h"

namespace esphome {
namespace nc28_skin {

extern const char *const FETCH_BASE;   // the Skin Studio's GitHub Pages site, with a trailing /

// shared settings (one copy per file)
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
static const char *const BUSY_409 = "{\"ok\":false,\"reason\":\"another upload is being checked\"}";
static const char *const BUSY_504 = "{\"ok\":false,\"reason\":\"the board was busy for 30 s; nothing changed, try again\"}";

// how busy the screen is (skin_design.cpp); the main loop logs it every 10 s
extern volatile uint32_t g_refr_worst_us, g_refr_busy_pct, g_anim_slow, g_anim_areas_s, g_anim_frame;

uint32_t micros32_();

uint32_t crc32_(const uint8_t *p, size_t n);
std::string json_str_(const std::string &s);                    // a JSON string literal, quotes included
std::string json_field_(const std::string &j, const char *key); // "key":"value" (no escapes in value), else ""
bool is_hex64_(const std::string &h);
bool repo_spec_ok_(const std::string &spec, std::string *owner, std::string *name, std::string *branch);
std::string repo_base_(const std::string &spec);                // https://raw.githubusercontent.com/o/r/b/
#ifdef USE_NC28_SKIN_HTTP_IDF
std::string https_get_(const std::string &url, Buf &out, size_t &got, size_t max);   // "" = ok, else why not
#endif

}  // namespace nc28_skin
}  // namespace esphome
