/* engine_core.c — the design engine: a screen whose look comes from a design file, not from C.
 *
 * ONE source, two builds:
 *   - wasm  (skins/engine/ui.c includes this): the browser Studio preview and the .skin.wasm file
 *   - native (NC28_NATIVE, sdk/native_runtime.c): compiled into the firmware and drawn by the
 *     firmware's own LVGL. The board never executes wasm: it pulls the bundle out of the file
 *     and runs this code on it, so a design costs what the built-in screen costs.
 *
 * The Studio (skin/studio/) writes a BUNDLE into this module's memory: design.json + the images
 * and fonts it names. A downloadable .skin.wasm is this engine with the bundle added as a data
 * segment (no compiler needed). The Studio's live preview writes the bundle straight into
 * memory before skin_init.
 *
 * The design is user content: every read is bounds-checked, JSON depth/size/widget counts are
 * capped, numbers are clamped, and anything wrong shows an error screen. It never traps.
 *
 * Bundle (little-endian):
 *   0  "NC28BNDL"   8  u32 version (1)   12 u32 total bytes   16 u32 count   20 u32 crc32 of [24, total)
 *   24 count x { char name[48]; u32 kind; u32 w; u32 h; u32 offset; u32 size; }   (68 bytes each)
 *   data at the given offsets (from bundle start). Entry "design.json" (kind 3) is the design.
 */
#define NC28_SKIN_SIDE
#include "nc28_skin.h"
#ifndef NC28_SKIN_ASSETS_FILE
#define NC28_SKIN_ASSETS_FILE "skin_assets.h"
#endif
#include NC28_SKIN_ASSETS_FILE
#include <math.h>
#include <string.h>

static uint32_t strtoul_hex(const char *s);

#define BUNDLE_CAP (768 * 1024)
#ifdef NC28_NATIVE
/* big tables live in PSRAM on the ESP32, allocated by engine_begin() */
#define BIG(type, name, n) static type *name
static uint8_t *bundle;
#else
#define EXPORT(name) __attribute__((export_name(#name), used))
#define BIG(type, name, n) static type name[n]
static uint8_t bundle[BUNDLE_CAP] __attribute__((aligned(4)));
EXPORT(skin_bundle_ptr) uint8_t *skin_bundle_ptr(void) { return bundle; }
EXPORT(skin_bundle_cap) int skin_bundle_cap(void) { return BUNDLE_CAP; }
#endif

/* ------------------------------------------------------------------ error reporting */
static char err[160];
static void fail(const char *a, const char *b) {
  if (err[0]) return;   /* keep the first error */
  int n = 0;
  for (const char *s = a; s && *s && n < 150; s++) err[n++] = *s;
  for (const char *s = b; s && *s && n < 150; s++) err[n++] = *s;
  err[n] = 0;
}

/* ------------------------------------------------------------------ bundle */
static skin_asset_t assets[SKIN_ASSET_MAX];
static char asset_names[SKIN_ASSET_MAX][48];
static int asset_n;
static const char *design_src;
static uint32_t design_len;

static uint32_t rd32(const uint8_t *p) { return p[0] | (p[1] << 8) | (p[2] << 16) | ((uint32_t) p[3] << 24); }
/* table CRC-32: ~8x fewer steps than bit-by-bit, which matters when interpreted on the ESP32-S3 */
static uint32_t crc_tab[256];
static uint32_t crc32(const uint8_t *p, uint32_t n) {
  if (!crc_tab[1]) for (uint32_t i = 0; i < 256; i++) { uint32_t c = i; for (int k = 0; k < 8; k++) c = (c >> 1) ^ (0xEDB88320u & (0u - (c & 1u))); crc_tab[i] = c; }
  uint32_t c = 0xFFFFFFFFu;
  for (uint32_t i = 0; i < n; i++) c = crc_tab[(c ^ p[i]) & 0xFF] ^ (c >> 8);
  return ~c;
}
/* The checksum is verified in skin_init (3 s budget), not in skin_info (0.5 s budget): skin_info
 * only needs the name from design.json. A damaged bundle is still refused before anything draws. */
static int crc_checked;
static int bundle_crc_ok(void) {
  if (!crc_checked) crc_checked = crc32(bundle + 24, rd32(bundle + 12) - 24) == rd32(bundle + 20) ? 1 : -1;
  return crc_checked == 1;
}

static int bundle_open(void) {
  if (memcmp(bundle, "NC28BNDL", 8) != 0) { fail("no design bundle", ""); return 0; }
  uint32_t ver = rd32(bundle + 8), total = rd32(bundle + 12), count = rd32(bundle + 16);
  if (ver != 1) { fail("bundle version not supported", ""); return 0; }
  if (total < 24 || total > BUNDLE_CAP || count > SKIN_ASSET_MAX || 24 + count * 68 > total) {
    fail("bundle header damaged", ""); return 0;
  }
  asset_n = 0;
  for (uint32_t i = 0; i < count; i++) {
    const uint8_t *r = bundle + 24 + i * 68;
    uint32_t kind = rd32(r + 48), w = rd32(r + 52), h = rd32(r + 56), off = rd32(r + 60), size = rd32(r + 64);
    if (off > total || size > total - off) { fail("bundle entry out of range", ""); return 0; }
    memcpy(asset_names[asset_n], r, 47);
    asset_names[asset_n][47] = 0;
    if (kind == SKIN_ASSET_IMAGE && ((uint64_t) w * h * 3 != size || w == 0 || h == 0 || w > 1024 || h > 1024)) {
      fail("bad image ", asset_names[asset_n]); return 0;
    }
    if (strcmp(asset_names[asset_n], "design.json") == 0) {
      design_src = (const char *) bundle + off;
      design_len = size;
      continue;
    }
    if (kind != SKIN_ASSET_IMAGE && kind != SKIN_ASSET_FONT && kind != SKIN_ASSET_BLOB) continue;
    assets[asset_n] = (skin_asset_t) { asset_names[asset_n], (int) kind, (uint16_t) w, (uint16_t) h, size, bundle + off };
    asset_n++;
  }
  if (!design_src) { fail("bundle has no design.json", ""); return 0; }
  return 1;
}

/* ------------------------------------------------------------------ JSON (arena, depth-capped) */
enum { J_NULL, J_BOOL, J_NUM, J_STR, J_ARR, J_OBJ };
#include "engine_json.inc"   /* the design file read: a small JSON reader, the bands, the design's info */
#include "engine_text.inc"   /* values: the sensor state, colours, "when" conditions, text with {placeholders} */
#include "engine_anim.inc"   /* widgets bound to values, and motion: blink, typing, digital rain */
#include "engine_pages.inc"   /* pages and taps, applying values to widgets, building a page from the design */
#include "engine_ui.inc"   /* the sponsor logos, the default wake page, ui_create / ui_update / ui_event, the lifecycle */
