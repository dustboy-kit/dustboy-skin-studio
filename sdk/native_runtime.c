/* native_runtime.c — the design engine (engine_core.c) built into the firmware, drawn by the
 * firmware's own LVGL. Plays the role skin_runtime.c plays in the wasm build: assets, fonts,
 * actions, state. See native_engine.h.
 *
 * Needs LV_USE_TINY_TTF=1 in the firmware's LVGL (the nc28_skin component adds it). */
#define NC28_NATIVE 1
#include "native_engine.h"
/* The firmware copies these sources into its build (see components/nc28_skin/__init__.py). */
#ifndef NC28_ENGINE_CORE_FILE
#define NC28_ENGINE_CORE_FILE "engine_core.c"
#endif
#include NC28_ENGINE_CORE_FILE
#ifndef NC28_TTF_METRICS_FILE
#define NC28_TTF_METRICS_FILE "ttf_metrics.h"
#endif
#include NC28_TTF_METRICS_FILE
#include "src/misc/cache/lv_cache.h"   /* lv_image_cache_drop */

#if LV_USE_TINY_TTF == 0
#error "nc28 native engine needs LV_USE_TINY_TTF=1 (fonts come from the design bundle)"
#endif

/* ------------------------------------------------------------------ services for engine_core */
static uint8_t actions_q[16];
static int act_head, act_tail;
void skin_emit(int action) {
  int next = (act_head + 1) % (int) sizeof(actions_q);
  if (next == act_tail) return;
  actions_q[act_head] = (uint8_t) action;
  act_head = next;
}
int nc28_band(float pm) {
  if (isnan(pm)) return -1;
  return pm <= 15 ? 0 : pm <= 25 ? 1 : pm <= 37.5f ? 2 : pm <= 75 ? 3 : 4;
}

static const skin_asset_t *extra_assets;
static int extra_count;
static lv_image_dsc_t img_dsc[SKIN_ASSET_MAX];
void skin_add_assets(const skin_asset_t *a, int n) {
  extra_assets = a;
  extra_count = n < 0 ? 0 : n > SKIN_ASSET_MAX ? SKIN_ASSET_MAX : n;
}

const lv_image_dsc_t *skin_img(const char *name) {
  if (!name) return NULL;
  for (int i = 0; i < extra_count; i++) {
    const skin_asset_t *a = &extra_assets[i];
    if (a->kind != SKIN_ASSET_IMAGE || strcmp(a->name, name) != 0) continue;
    lv_image_dsc_t *d = &img_dsc[i];
    if (d->data == NULL) {
      d->header.magic = LV_IMAGE_HEADER_MAGIC;
      d->header.cf = LV_COLOR_FORMAT_RGB565A8;
      d->header.w = a->w;
      d->header.h = a->h;
      d->header.stride = a->w * 2;
      d->data_size = a->size;
      d->data = a->data;
    }
    return d;
  }
  return NULL;
}

/* Fonts the board will rasterise. stb_truetype is not hardened against hostile font files, and
 * on the board there is no wasm sandbox around it, so only these exact files (size + CRC-32)
 * reach it. A design with any other font is refused at upload; the Studio still previews it. */
static const struct { uint32_t size, crc; const char *name; } known_fonts[] = {
  {  54408, 0x4C177284u, "Kanit 400" },
  {  55044, 0x67825DB8u, "Kanit 500" },
  {  56236, 0xFC261680u, "Kanit 600" },
  {   2208, 0xA9AB96D0u, "MDI icons" },
  {   2568, 0xAF0F7FC0u, "MDI icons + bluetooth" },   /* 2026-12-03: adds F00AF, F00B3 */
  {   2624, 0xEE03158Cu, "MDI icons + bluetooth + home" },   /* 2026-12-11: adds F02DC (home) */
};
static int font_known(const skin_asset_t *a) {
  for (unsigned i = 0; i < sizeof(known_fonts) / sizeof(known_fonts[0]); i++)
    if (a->size == known_fonts[i].size && crc32(a->data, a->size) == known_fonts[i].crc) return 1;
  return 0;
}

#define NATIVE_FONT_PX_MAX 128   /* memory: a glyph is px*px bytes; 128 px = 16 KB */
typedef struct { const char *name; int px; lv_font_t *font; } font_slot_t;
static font_slot_t fonts[24];
const lv_font_t *skin_font(const char *name, int px) {
  int free_slot = -1;
  if (!name || px < 4) return LV_FONT_DEFAULT;
  if (px > NATIVE_FONT_PX_MAX) px = NATIVE_FONT_PX_MAX;
  for (int i = 0; i < (int) (sizeof(fonts) / sizeof(fonts[0])); i++) {
    if (fonts[i].font == NULL) { if (free_slot < 0) free_slot = i; continue; }
    if (fonts[i].px == px && strcmp(fonts[i].name, name) == 0) return fonts[i].font;
  }
  if (free_slot < 0) return LV_FONT_DEFAULT;   /* 24 font/size pairs is the cap */
  for (int i = 0; i < extra_count; i++) {
    const skin_asset_t *a = &extra_assets[i];
    if (a->kind != SKIN_ASSET_FONT || strcmp(a->name, name) != 0) continue;
    if (!font_known(a)) return LV_FONT_DEFAULT;   /* never reached after nc28n_load's check */
    lv_font_t *f = lv_tiny_ttf_create_data_ex(a->data, a->size, px, LV_FONT_KERNING_NONE, px <= 40 ? 96 : 24);
    if (!f) return LV_FONT_DEFAULT;
    freetype_metrics(f, a->data, a->size, px);
    fonts[free_slot] = (font_slot_t) { a->name, px, f };
    return f;
  }
  return LV_FONT_DEFAULT;
}

/* ------------------------------------------------------------------ big buffers: PSRAM only on the ESP32 */
/* Never lv_malloc here: if ESPHome's LVGL allocator misses PSRAM once it falls back to internal RAM
 * for good, which would starve Wi-Fi, MQTT and audio. A design that does not fit is refused. */
#ifdef ESP_PLATFORM
#include "esp_heap_caps.h"
static void *big_alloc(size_t n) { return heap_caps_malloc(n, MALLOC_CAP_SPIRAM | MALLOC_CAP_8BIT); }
static void big_free(void *p) { heap_caps_free(p); }
static size_t big_largest(void) { return heap_caps_get_largest_free_block(MALLOC_CAP_SPIRAM); }
#else
#include <stdlib.h>
static void *big_alloc(size_t n) { return malloc(n); }
static void big_free(void *p) { free(p); }
static size_t big_largest(void) { return (size_t) 1 << 30; }
#endif
#define NATIVE_PSRAM_HEADROOM (1536u * 1024u)   /* left for fonts, widgets and the firmware */

/* ------------------------------------------------------------------ bundle inside a .skin.wasm */
static uint32_t rd32le(const uint8_t *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t) p[3] << 24); }

/* The engine's own code also contains the 8 magic bytes (as a string constant), so a hit only
 * counts when its header is sane AND its CRC matches. */
long nc28n_find_bundle(const uint8_t *file, size_t len, uint32_t *bundle_len) {
  if (!file || len < 24) return -1;
  int crc_tries = 0;   /* a crafted file full of fake headers must not cost minutes of CRC */
  for (size_t i = 0; i + 24 <= len; i++) {
    if (file[i] != 'N' || memcmp(file + i, "NC28BNDL", 8) != 0) continue;
    const uint8_t *b = file + i;
    uint32_t ver = rd32le(b + 8), total = rd32le(b + 12), count = rd32le(b + 16);
    if (ver != 1 || total < 24 || total > BUNDLE_CAP || total > len - i || count > SKIN_ASSET_MAX) continue;
    if (++crc_tries > 4) return -1;
    if (crc32(b + 24, total - 24) != rd32le(b + 20)) continue;
    if (bundle_len) *bundle_len = total;
    return (long) i;
  }
  return -1;
}

/* ------------------------------------------------------------------ lifecycle */
static nc28_state_t state;
static uint32_t changed;
static lv_obj_t *g_parent;
static uint8_t *g_bundle;
static uint32_t g_bundle_len;
static int g_loaded;

static void say(char *why, size_t cap, const char *a, const char *b) {
  if (!why || !cap) return;
  size_t n = 0;
  for (const char *s = a; s && *s && n + 1 < cap; s++) why[n++] = *s;
  for (const char *s = b; s && *s && n + 1 < cap; s++) why[n++] = *s;
  why[n] = 0;
}

static void state_init(void) {
  static int done;
  if (done) return;
  done = 1;
  for (int k = 0; k < NC28_K_NUM_MAX; k++) state.num[k] = NAN;
  state.num[NC28_K_HOUR] = -1;
}

void nc28n_unload(void) {
  if (g_parent) lv_obj_clean(g_parent);   /* widgets first: they point at fonts and images */
  for (int i = 0; i < (int) (sizeof(fonts) / sizeof(fonts[0])); i++) {
    if (fonts[i].font) lv_tiny_ttf_destroy(fonts[i].font);
    fonts[i] = (font_slot_t) { NULL, 0, NULL };
  }
  for (int i = 0; i < SKIN_ASSET_MAX; i++) {
    if (img_dsc[i].data) lv_image_cache_drop(&img_dsc[i]);
    memset(&img_dsc[i], 0, sizeof(img_dsc[i]));
  }
  extra_assets = NULL;
  extra_count = 0;
  engine_reset(NULL);
  if (g_bundle) big_free(g_bundle);
  g_bundle = NULL;
  g_bundle_len = 0;
  g_parent = NULL;
  g_loaded = 0;
  act_head = act_tail = 0;
}

int nc28n_load(const uint8_t *file, size_t len, lv_obj_t *parent, char *why, size_t why_len) {
  say(why, why_len, "", "");
  nc28n_unload();
  state_init();
  if (!parent) { say(why, why_len, "no parent object", ""); return -1; }
  uint32_t blen = 0;
  long off = nc28n_find_bundle(file, len, &blen);
  if (off < 0) {
    say(why, why_len, "no Studio design in this file (a skin written in C cannot run on the board: "
                      "build it in the Skin Studio)", "");
    return -1;
  }
  if (big_largest() < blen + NATIVE_PSRAM_HEADROOM) { say(why, why_len, "not enough free memory on the board for this design", ""); return -2; }
  if (!engine_begin()) { say(why, why_len, "out of memory for the design tables", ""); return -2; }
  g_bundle = (uint8_t *) big_alloc(blen);
  if (!g_bundle) { say(why, why_len, "out of memory for the design", ""); return -2; }
  memcpy(g_bundle, file + off, blen);
  g_bundle_len = blen;
  engine_reset(g_bundle);
  if (!parse_design() || !bundle_crc_ok()) {
    say(why, why_len, "design error: ", err[0] ? err : "bundle checksum wrong");
    nc28n_unload();
    return -3;
  }
  for (int i = 0; i < asset_n; i++) {
    if (assets[i].kind == SKIN_ASSET_FONT && !font_known(&assets[i])) {
      say(why, why_len, "font not on the board: ", assets[i].name);
      say(why + strlen(why), why_len - strlen(why), " (the board has Kanit 400/500/600 and MDI icons; other fonts are Studio preview only)", "");
      nc28n_unload();
      return -4;
    }
  }
  g_parent = parent;
  ui_create(parent);
  if (!ui_ok()) {
    say(why, why_len, "design error: ", engine_error());
    nc28n_unload();
    return -3;
  }
  /* exercise both events once, like the wasm dry run, then go home with current values */
  ui_event(NC28_EV_WAKE);
  ui_event(NC28_EV_HOME);
  ui_update(&state, 0xffffffffu);
  changed = 0;
  g_loaded = 1;
  return 0;
}

int nc28n_loaded(void) { return g_loaded; }
int nc28n_page_count(void) { return g_loaded ? engine_page_count() : 0; }
void nc28n_anim_slow(int pct) { engine_anim_slow(pct); }
uint32_t nc28n_anim_areas(void) { return engine_anim_areas(); }
void nc28n_anim_frame(int areas) { engine_anim_frame(areas); }
int nc28n_page_shown(void) { return g_loaded ? page_shown : -1; }
int nc28n_near_on(void) { return g_loaded && near_on && near_scene; }   /* the fusion scene (or its next chain) is on screen */
void nc28n_show_page(int i) { if (g_loaded) { near_scene = 0; show_page(i); } }
uint32_t nc28n_bundle_bytes(void) { return g_bundle_len; }
const char *nc28n_info(void) { return g_loaded ? ui_info() : "{}"; }

void nc28n_set_num(int key, float v) {
  state_init();
  if (key <= 0 || key >= NC28_K_NUM_MAX) return;
  float old = state.num[key];
  if (old == v || (isnan(old) && isnan(v))) return;
  state.num[key] = v;
  changed |= NC28_DEP_NUM(key);
}
void nc28n_set_str(int key, const char *s) {
  state_init();
  if (key < 0 || key >= NC28_S_MAX || !s) return;
  if (strncmp(state.str[key], s, NC28_STR_LEN - 1) == 0) return;
  strncpy(state.str[key], s, NC28_STR_LEN - 1);
  state.str[key][NC28_STR_LEN - 1] = 0;
  changed |= NC28_DEP_STR(key);
}
void nc28n_event(int ev) { if (g_loaded) ui_event(ev); }
void nc28n_update(void) {
  if (!g_loaded || !changed) return;
  uint32_t c = changed;
  changed = 0;
  ui_update(&state, c);
}
int nc28n_action(void) {
  if (act_tail == act_head) return NC28_ACT_NONE;
  int a = actions_q[act_tail];
  act_tail = (act_tail + 1) % (int) sizeof(actions_q);
  return a;
}
