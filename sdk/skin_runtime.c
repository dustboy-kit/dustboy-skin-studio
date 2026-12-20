/* skin_runtime.c — the exported side of an NC28 skin. Linked into every skin.wasm.
 * Owns LVGL: display (full framebuffer in wasm memory), touch input, tick, assets, and the
 * state table the host writes into. The skin's ui.c only builds and updates widgets.
 * See nc28_skin.h for the host contract. */
#define NC28_SKIN_SIDE
#include "nc28_skin.h"
#include "skin_assets.h"
#include <math.h>
#include <string.h>

#define EXPORT(name) __attribute__((export_name(#name), used))

/* The largest screen this build can draw. A board profile (boards/index.json) names the engine build it needs. */
#ifndef FB_W_MAX
#define FB_W_MAX 320
#define FB_H_MAX 240
#endif

static uint16_t fb[FB_W_MAX * FB_H_MAX];
static int32_t dirty[4];            /* x1 y1 x2 y2, x1 > x2 = clean */
static lv_display_t *disp;
static lv_indev_t *indev;
static int touch_x, touch_y, touch_down;
static nc28_state_t state;
static uint32_t changed;
static char strbuf[NC28_STR_LEN];
static uint8_t actions[16];
static int act_head, act_tail;
static int inited;

/* stb_truetype's assert() would pull fprintf(stderr) and three WASI imports into the module.
 * A skin has no stderr: trap instead, so the module stays import-free. */
void __assert_fail(const char *expr, const char *file, int line, const char *func) {
  (void) expr; (void) file; (void) line; (void) func;
  __builtin_trap();
}

static void dirty_reset(void) { dirty[0] = dirty[1] = 0x7fff; dirty[2] = dirty[3] = -1; }

static void flush_cb(lv_display_t *d, const lv_area_t *a, uint8_t *px) {
  (void) px;   /* DIRECT mode: LVGL already drew into fb; only remember where */
  if (a->x1 < dirty[0]) dirty[0] = a->x1;
  if (a->y1 < dirty[1]) dirty[1] = a->y1;
  if (a->x2 > dirty[2]) dirty[2] = a->x2;
  if (a->y2 > dirty[3]) dirty[3] = a->y2;
  lv_display_flush_ready(d);
}

static void touch_cb(lv_indev_t *in, lv_indev_data_t *data) {
  (void) in;
  data->point.x = touch_x;
  data->point.y = touch_y;
  data->state = touch_down ? LV_INDEV_STATE_PRESSED : LV_INDEV_STATE_RELEASED;
}

/* Click sound for anything tappable, same rule as the firmware's lvgl.yml. */
static void press_cb(lv_event_t *e) {
  lv_obj_t *obj = (lv_obj_t *) lv_event_get_param(e);
  if (obj && lv_obj_has_flag(obj, LV_OBJ_FLAG_CLICKABLE)) skin_emit(NC28_ACT_CLICK);
}

/* ------------------------------------------------------------------ services for ui.c */
void skin_emit(int action) {
  int next = (act_head + 1) % (int) sizeof(actions);
  if (next == act_tail) return;   /* full: drop */
  actions[act_head] = (uint8_t) action;
  act_head = next;
}

int nc28_band(float pm) {
  if (isnan(pm)) return -1;
  return pm <= 15 ? 0 : pm <= 25 ? 1 : pm <= 37.5f ? 2 : pm <= 75 ? 3 : 4;
}

static lv_image_dsc_t img_dsc[2 * SKIN_ASSET_MAX];
static const skin_asset_t *extra_assets;
static int extra_count;

/* Extra assets supplied at run time (the engine skin's bundle). Called once, before widgets. */
void skin_add_assets(const skin_asset_t *a, int n) {
  extra_assets = a;
  extra_count = n < 0 ? 0 : n > SKIN_ASSET_MAX ? SKIN_ASSET_MAX : n;
}
static int asset_total(void) { return skin_asset_count + extra_count; }
static const skin_asset_t *asset_at(int i) {
  return i < skin_asset_count ? &skin_assets[i] : &extra_assets[i - skin_asset_count];
}

const lv_image_dsc_t *skin_img(const char *name) {
  if (!name) return NULL;
  for (int i = 0; i < asset_total(); i++) {
    const skin_asset_t *a = asset_at(i);
    if (a->kind != SKIN_ASSET_IMAGE || strcmp(a->name, name) != 0) continue;
    lv_image_dsc_t *d = &img_dsc[i];
    if (d->data == NULL) {
      d->header.magic = LV_IMAGE_HEADER_MAGIC;
      d->header.cf = LV_COLOR_FORMAT_RGB565A8;   /* packer: RGB565 plane, then 8-bit alpha */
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

#include "ttf_metrics.h"

typedef struct { const char *name; int px; lv_font_t *font; } font_slot_t;
static font_slot_t fonts[24];

const lv_font_t *skin_font(const char *name, int px) {
  int free_slot = -1;
  for (int i = 0; i < (int) (sizeof(fonts) / sizeof(fonts[0])); i++) {
    if (fonts[i].font == NULL) { if (free_slot < 0) free_slot = i; continue; }
    if (fonts[i].px == px && strcmp(fonts[i].name, name) == 0) return fonts[i].font;
  }
  if (!name || px < 4 || px > 200) return LV_FONT_DEFAULT;
  for (int i = 0; i < asset_total(); i++) {
    const skin_asset_t *a = asset_at(i);
    if (a->kind != SKIN_ASSET_FONT || strcmp(a->name, name) != 0) continue;
    lv_font_t *f = lv_tiny_ttf_create_data_ex(a->data, a->size, px, LV_FONT_KERNING_NONE, 96);
    if (f) freetype_metrics(f, a->data, a->size, px);
    if (f && free_slot >= 0) fonts[free_slot] = (font_slot_t) { a->name, px, f };
    return f ? f : LV_FONT_DEFAULT;
  }
  return LV_FONT_DEFAULT;
}

/* ------------------------------------------------------------------ host API (exports) */
EXPORT(skin_abi) int skin_abi(void) { return NC28_SKIN_ABI; }
/* A skin gives its info either as a constant (NC28_SKIN_INFO) or computed (ui_info, the engine). */
extern const char NC28_SKIN_INFO[] __attribute__((weak));
const char *ui_info(void) __attribute__((weak));
int ui_ok(void) __attribute__((weak));
EXPORT(skin_info) const char *skin_info(void) {
  if (ui_info) return ui_info();
  return NC28_SKIN_INFO ? NC28_SKIN_INFO : "{\"name\":\"unnamed\"}";
}
EXPORT(skin_strbuf) char *skin_strbuf(void) { return strbuf; }
EXPORT(skin_fb) uint16_t *skin_fb(void) { return fb; }

EXPORT(skin_init) int skin_init(int w, int h) {
  if (inited) return 0;
  if (w <= 0 || h <= 0 || w * h > FB_W_MAX * FB_H_MAX) return -1;
  lv_init();
  disp = lv_display_create(w, h);
  lv_display_set_color_format(disp, LV_COLOR_FORMAT_RGB565);
  lv_display_set_buffers(disp, fb, NULL, (uint32_t) (w * h * 2), LV_DISPLAY_RENDER_MODE_DIRECT);
  lv_display_set_flush_cb(disp, flush_cb);
  indev = lv_indev_create();
  lv_indev_set_type(indev, LV_INDEV_TYPE_POINTER);
  lv_indev_set_read_cb(indev, touch_cb);
  lv_indev_set_mode(indev, LV_INDEV_MODE_EVENT);   /* read on every skin_touch: no lost taps */
  lv_indev_add_event_cb(indev, press_cb, LV_EVENT_PRESSED, NULL);
  for (int k = 0; k < NC28_K_NUM_MAX; k++) state.num[k] = NAN;
  state.num[NC28_K_HOUR] = -1;
  dirty_reset();
  ui_create(lv_screen_active());
  changed = 0xffffffffu;
  inited = 1;
  if (ui_ok && !ui_ok()) return -2;   /* the skin says its content is broken: host refuses it */
  return 0;
}

EXPORT(skin_set_num) void skin_set_num(int key, float v) {
  if (key <= 0 || key >= NC28_K_NUM_MAX) return;
  float old = state.num[key];
  if (old == v || (isnan(old) && isnan(v))) return;
  state.num[key] = v;
  changed |= NC28_DEP_NUM(key);
}

EXPORT(skin_set_str) void skin_set_str(int key) {
  if (key < 0 || key >= NC28_S_MAX) return;
  strbuf[NC28_STR_LEN - 1] = 0;
  if (strcmp(state.str[key], strbuf) == 0) return;
  strcpy(state.str[key], strbuf);
  changed |= NC28_DEP_STR(key);
}

EXPORT(skin_event) void skin_event(int ev) { if (inited) ui_event(ev); }

EXPORT(skin_touch) void skin_touch(int x, int y, int pressed) {
  if (!inited) return;
  touch_x = x; touch_y = y; touch_down = pressed;
  lv_indev_read(indev);
}

EXPORT(skin_tick) int skin_tick(int elapsed_ms) {
  if (!inited) return 0;
  if (changed) { uint32_t c = changed; changed = 0; ui_update(&state, c); }
  if (elapsed_ms > 0) lv_tick_inc((uint32_t) elapsed_ms);
  lv_timer_handler();
  return dirty[2] >= dirty[0];
}

/* {x1, y1, x2, y2} of everything redrawn since the last call; x2 < x1 = nothing. Resets. */
static int32_t dirty_out[4];
EXPORT(skin_dirty_rect) int32_t *skin_dirty_rect(void) {
  memcpy(dirty_out, dirty, sizeof(dirty_out));
  dirty_reset();
  return dirty_out;
}

EXPORT(skin_action) int skin_action(void) {
  if (act_tail == act_head) return NC28_ACT_NONE;
  int a = actions[act_tail];
  act_tail = (act_tail + 1) % (int) sizeof(actions);
  return a;
}

/* Packed assets, so a host or a skin browser can list what is inside. */
EXPORT(skin_asset_count) int skin_asset_count_get(void) { return asset_total(); }
EXPORT(skin_asset_name) const char *skin_asset_name(int i) {
  return (i >= 0 && i < asset_total()) ? asset_at(i)->name : NULL;
}
EXPORT(skin_asset_size) int skin_asset_size(int i) {
  return (i >= 0 && i < asset_total()) ? (int) asset_at(i)->size : 0;
}
