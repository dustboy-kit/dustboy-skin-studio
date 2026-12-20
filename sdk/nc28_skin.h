/* nc28_skin.h — the contract between an NC28 skin (.wasm) and the C++ host that runs it.
 *
 * A skin is ONE self-contained WebAssembly module: LVGL + the skin's UI code + every image and
 * font it uses, packed into the module's data segment. It has NO imports. The host:
 *
 *   1. instantiates the module, calls `_initialize` if exported (C constructors)
 *   2. checks skin_abi() == NC28_SKIN_ABI, reads skin_info() (JSON)
 *   3. skin_init(320, 240)
 *   4. pushes sensor values:   skin_set_num(KEY, value)        (NaN = no reading yet)
 *      pushes strings:         copy UTF-8 into skin_strbuf(), then skin_set_str(KEY)
 *   5. every frame (~30 ms):   skin_tick(elapsed_ms) -> 1 when pixels changed
 *      then reads skin_dirty_rect() -> int32[4] {x1, y1, x2, y2} (inclusive) and copies that
 *      rectangle out of skin_fb() (RGB565, little-endian, stride = width * 2) to the panel
 *   6. touch:                  skin_touch(x, y, pressed)   (skin coordinates, after rotation)
 *   7. actions for the host:   skin_action() until it returns NC28_ACT_NONE
 *
 * Pointers returned by the skin are offsets into the module's exported "memory".
 * Everything here is plain i32/f32 so any runtime works: wasm3, WAMR (interp or AOT), wasmtime,
 * a browser's WebAssembly.instantiate().
 *
 * SAFETY — a skin is untrusted user content. A broken skin must never break the device.
 * Every host enforces these rules; a skin that breaks one is rejected or unloaded, and the
 * firmware's own built-in screen comes back. The skin cannot turn this off.
 *
 *   load    file <= NC28_MAX_MODULE bytes, valid wasm, NO imports, every export below present
 *           with the right signature, one memory with max <= NC28_MAX_PAGES (declared max
 *           required), skin_abi() == NC28_SKIN_ABI, skin_info() a NUL-terminated string
 *           inside memory and < 1 KB, no start function (it would run before any budget),
 *           every table with a declared max <= NC28_MAX_TABLE
 *   accept  a dry run before a new skin replaces the old one: skin_init + every NC28_K_* key +
 *           NC28_EV_WAKE / NC28_EV_HOME + NC28_DRYRUN_FRAMES ticks, all inside their budgets.
 *           Only a skin that passes is stored; the previous one is kept as "last good".
 *   budget  skin_init <= NC28_BUDGET_INIT_MS, any other call <= NC28_BUDGET_CALL_MS. Over budget
 *           = the runtime stops the call (WAMR terminate / instruction limit, browser Worker
 *           terminate) and the skin is unloaded. An infinite loop costs one budget, no more.
 *   trap    unreachable, out-of-bounds access, stack overflow, divide by zero: caught, unloaded.
 *   memory  the skin can only touch its own linear memory (wasm sandbox). Every pointer it
 *           returns is bounds-checked against that memory before the host reads it; the dirty
 *           rectangle is clamped to the screen; unknown action codes are ignored.
 *   boot    the device marks a skin "trying" before first use and "good" after it runs for
 *           NC28_GOOD_AFTER_S. A reset while "trying" (watchdog, brown-out) = the skin is
 *           skipped on the next boot and the built-in screen is used.
 *   escape  holding the screen for 5 s always opens the firmware's own menu (handled by the
 *           host before the skin sees the touch), where the skin can be removed.
 */
#ifndef NC28_SKIN_H
#define NC28_SKIN_H

#include <stdint.h>

#define NC28_SKIN_ABI 1

#define NC28_MAX_MODULE (2 * 1024 * 1024)
#define NC28_MAX_PAGES 32               /* 64 KB pages = 2 MB linear memory */
#ifndef NC28_BUDGET_INIT_MS
#define NC28_BUDGET_INIT_MS 3000
#endif
#ifndef NC28_BUDGET_CALL_MS
#define NC28_BUDGET_CALL_MS 500
#endif
#define NC28_DRYRUN_FRAMES 60
#define NC28_GOOD_AFTER_S 60
#define NC28_MAX_TABLE 16384            /* function table entries */

/* skin_set_num keys */
enum {
  NC28_K_PM25 = 1,        /* µg/m³ */
  NC28_K_PM10 = 2,        /* µg/m³ */
  NC28_K_TEMP = 3,        /* °C */
  NC28_K_HUM = 4,         /* %RH */
  NC28_K_WIFI = 5,        /* 0 down, 1 connected, 2 hotspot (AP) */
  NC28_K_AP_COUNTDOWN = 6,/* seconds until the hotspot starts, while Wi-Fi is down */
  NC28_K_RSSI = 7,        /* dBm */
  NC28_K_HOUR = 8,        /* 0..23, -1 = clock not set */
  NC28_K_MINUTE = 9,      /* 0..59 */
  NC28_K_PM1 = 10,        /* µg/m³ (PM1.0) */
  NC28_K_BLE = 11,        /* BLE broadcast: 0 off, 1 on, 2 a frame just went out */
  /* fusion: another DustBoy heard over Bluetooth (the pinned kit, else the nearest). The firmware turns its
   * signal into a closeness with the two readings saved on the board (SAVE CLOSE / SAVE FAR). */
  NC28_K_PEER = 12,       /* 0 none heard, 1 far, 2 close (fused): enter at far + 65% of the gap, leave at 35%;
                             3 close and this board is the LEFT one of the pair (the lower Bluetooth address), so
                             a design can draw one scene across both screens ("peer==3" = left half).
                             "Close" is peer>=2, never peer==2: peer==2 is false on the left board */
  NC28_K_PEER_RSSI = 13,  /* dBm, smoothed */
  NC28_K_PEER_PCT = 14,   /* closeness 0 (at the FAR reading) .. 100 (at the CLOSE reading) */
  NC28_K_PEER_PM25 = 15,  /* the peer's PM2.5, µg/m³ */
  /* the pinned kit (Settings > DustBoy nearby): no fusion, no closeness, only "this kit, big" */
  NC28_K_PIN = 16,        /* 0 no kit pinned, 1 pinned and heard, 2 pinned but silent (not heard for 30 s) */
  NC28_K_PIN_PM25 = 17,   /* its last PM2.5 (kept while it is silent; NaN before the first frame) */
  NC28_K_PIN_PM10 = 18,   /* its last PM10 */
  NC28_K_PIN_AGE = 19,    /* seconds since its last frame */
  NC28_K_OWN_PM25 = 20,   /* this board's own PM2.5 (NC28_K_PM25 is the pinned kit's while one is pinned) */
  /* gas (boards with an SCD4x + ENS160). NaN = no reading yet: the ENS160 sends nothing during its warm-up (3 min) and its
   * first-hour start-up, and {co2} {eco2} {tvoc} {aqi} then show "WAIT" */
  NC28_K_CO2 = 21,        /* ppm, measured (SCD4x) */
  NC28_K_TVOC = 22,       /* ppb (ENS160) */
  NC28_K_AQI = 23,        /* 1..5 (ENS160, UBA scale) */
  NC28_K_ECO2 = 24,       /* ppm, estimated by the ENS160 (not a CO2 measurement); shares the CO2 change bit */
  NC28_K_NUM_MAX = 25
};
/* Change bits: a widget's deps and the runtime's "changed" mask. Numbers use bit = key (1..23), strings
 * use bit 24 + key, so number keys can grow up to 23 without touching the strings. */
#define NC28_DEP_STR(k) (1u << (24 + (k)))
/* the change bit of number key k: eCO2 (key 24) would land on the first string bit, so it shares CO2's */
#define NC28_DEP_NUM(k) ((k) == NC28_K_ECO2 ? (1u << NC28_K_CO2) : (1u << (k)))

/* skin_set_str keys */
enum {
  NC28_S_DEVICE = 0,      /* "NC-901" */
  NC28_S_VERSION = 1,     /* firmware CalVer "v26.11.28-1830" */
  NC28_S_IP = 2,
  NC28_S_PEER = 3,        /* the peer's name, "DBK-173E5C" */
  NC28_S_PIN = 4,         /* the pinned kit's name, "" when none */
  NC28_S_MAX = 5
};
#define NC28_STR_LEN 64

/* skin_event codes (host -> skin) */
enum {
  NC28_EV_HOME = 1,       /* go to the main page */
  NC28_EV_WAKE = 2,       /* wake word heard: show the "hi" page */
};

/* skin_action codes (skin -> host) */
enum {
  NC28_ACT_NONE = 0,
  NC28_ACT_SETTINGS = 1,  /* open the firmware's own Wi-Fi / settings page */
  NC28_ACT_CLICK = 2,     /* something tappable was pressed: play the click sound */
  NC28_ACT_HOME = 3,      /* on_click "home" was tapped: the host drops a pinned kit (the person left its view) */
};

#ifdef NC28_SKIN_SIDE
/* ---- what the skin author writes (skins/<name>/ui.c) ---- */
#include "lvgl.h"

typedef struct {
  float num[NC28_K_NUM_MAX];
  char str[NC28_S_MAX][NC28_STR_LEN];
} nc28_state_t;

/* Required in every skin. */
extern const char NC28_SKIN_INFO[];                 /* JSON: name, version, author */
void ui_create(lv_obj_t *screen);                   /* build widgets once */
void ui_update(const nc28_state_t *s, uint32_t changed); /* bit k set = key k changed (num);
                                                       bit 24+k = string k changed */
void ui_event(int ev);

/* Provided by the runtime (sdk/skin_runtime.c). */
const lv_image_dsc_t *skin_img(const char *name);   /* "logos.png" from assets/ */
const lv_font_t *skin_font(const char *name, int px); /* "kanit600.ttf" at px, cached */
void skin_emit(int action);                         /* queue an NC28_ACT_* for the host */
struct skin_asset_s;
void skin_add_assets(const struct skin_asset_s *a, int n); /* run-time assets (engine bundle) */
int nc28_band(float pm25);                          /* Thai PCD band 0..4, -1 for NaN */
#endif

#endif /* NC28_SKIN_H */
