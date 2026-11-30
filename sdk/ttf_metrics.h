/* ttf_metrics.h — line metrics the way the firmware's ESPHome fonts get them (FreeType):
 * ascender rounded UP, height rounded to nearest. tiny_ttf truncates both, which puts text 1 px
 * higher than on the device at 11, 22 and 72 px. Read hhea + head from the TTF and override.
 * Shared by skin_runtime.c (wasm) and native_runtime.c (firmware). */
#ifndef NC28_TTF_METRICS_H
#define NC28_TTF_METRICS_H
#include <math.h>
#include <stdint.h>
#include <string.h>
#include "lvgl.h"

static uint16_t ttfm_be16(const uint8_t *p) { return (uint16_t) ((p[0] << 8) | p[1]); }
static uint32_t ttfm_be32(const uint8_t *p) { return ((uint32_t) p[0] << 24) | ((uint32_t) p[1] << 16) | ((uint32_t) p[2] << 8) | p[3]; }
static const uint8_t *ttfm_table(const uint8_t *ttf, uint32_t size, const char *tag) {
  if (size < 12) return NULL;
  uint16_t n = ttfm_be16(ttf + 4);
  for (uint16_t i = 0; i < n && 12u + 16u * (i + 1u) <= size; i++) {
    const uint8_t *rec = ttf + 12 + 16 * i;
    if (memcmp(rec, tag, 4) == 0) {
      uint32_t off = ttfm_be32(rec + 8);
      return off + 54 <= size ? ttf + off : NULL;
    }
  }
  return NULL;
}
static void freetype_metrics(lv_font_t *f, const uint8_t *ttf, uint32_t size, int px) {
  const uint8_t *head = ttfm_table(ttf, size, "head"), *hhea = ttfm_table(ttf, size, "hhea");
  if (!head || !hhea) return;
  float upm = (float) ttfm_be16(head + 18);
  float asc = (float) (int16_t) ttfm_be16(hhea + 4), desc = (float) (int16_t) ttfm_be16(hhea + 6), gap = (float) (int16_t) ttfm_be16(hhea + 8);
  if (upm <= 0) return;
  float sc = (float) px / upm;
  int ascender = (int) ceilf(sc * asc);
  int height = (int) floorf(sc * (asc - desc + gap) + 0.5f);
  f->line_height = height;
  f->base_line = height - ascender;
}
#endif
