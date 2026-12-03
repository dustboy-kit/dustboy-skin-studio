/* nc28-native-render — the firmware's native design engine (sdk/native_runtime.c) on the desktop.
 * Same LVGL config as the wasm build, so a design must give the same pixels as the .skin.wasm.
 *   nc28-native-render <skin.wasm|bundle> <state-id> <out.ppm> [page]
 * [page] shows that page (0 = main) after the state is set, like a tap would.
 * States 2x are a board without a sensor (NaN = no reading), as it is before the first reading.
 * Exit 0 = drawn, 2 = refused (reason on stderr). */
#include <math.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include "native_engine.h"
#include "nc28_skin.h"

static uint16_t fb[320 * 240];
static void flush_cb(lv_display_t *d, const lv_area_t *a, uint8_t *px) { (void) a; (void) px; lv_display_flush_ready(d); }

typedef struct { const char *id; float pm25, pm10, temp, hum, wifi, cd, hour, minute; int wake; float rssi; const char *dev; } preset_t;
#define N NAN
static const preset_t P[] = {
  {"01-home-excellent", 9, 13, 29.4f, 71, 1, 42, 23, 18, 0, -55, "NC-901"},
  {"02-home-good", 21, 29, 30.2f, 68, 1, 42, 23, 18, 0, -55, "NC-901"},
  {"03-home-moderate", 33, 46, 31.0f, 65, 1, 42, 23, 18, 0, -55, "NC-901"},
  {"04-home-unhealthy", 58, 81, 32.1f, 62, 1, 42, 23, 19, 0, -55, "NC-901"},
  {"05-home-very-unhealthy", 112, 157, 33.0f, 59, 1, 42, 23, 19, 0, -55, "NC-901"},
  {"06-home-wifi-countdown", 33, 46, 31.0f, 65, 0, 42, 23, 19, 0, -55, "NC-901"},
  {"07a-home-ap-blink", 33, 46, 31.0f, 65, 2, 42, 23, 19, 0, -55, "NC-901"},
  {"14-wake-word-hi", 33, 46, 31.0f, 65, 1, 42, 23, 19, 1, -55, "NC-901"},
  /* no sensor connected */
  {"20-nosensor", N, N, N, N, 1, 42, 23, 18, 0, -55, "NC-901"},
  {"21-nosensor-wifi-down", N, N, N, N, 0, 42, -1, 0, 0, N, "NC-901"},
  {"22-nosensor-ap", N, N, N, N, 2, 0, -1, 0, 0, N, "NC-901"},
  {"23-nosensor-wake", N, N, N, N, 1, 42, 23, 18, 1, -55, "NC-901"},
  {"24-cold-boot", N, N, N, N, N, N, N, N, 0, N, NULL},
  {"25-pm-only", 33, 46, N, N, 1, 42, 23, 18, 0, -55, "NC-901"},
  /* the edges of what a sensor can say */
  {"30-extreme-high", 999, 999, 85, 100, 1, 999, 23, 59, 0, -99, "NC-9999999"},
  {"32-long-name", 33, 46, 31.0f, 65, 1, 42, 23, 18, 0, -55, "NC28-001"},
  {"31-zero", 0, 0, -40, 0, 1, 0, 0, 0, 0, -30, "NC-0"},
};

int main(int argc, char **argv) {
  if (argc < 4) { fprintf(stderr, "usage: %s <skin.wasm> <state> <out.ppm> [page]\n", argv[0]); return 1; }
  const preset_t *p = NULL;
  for (unsigned i = 0; i < sizeof(P) / sizeof(P[0]); i++) if (!strcmp(P[i].id, argv[2])) p = &P[i];
  static preset_t custom;   /* "pm=14.5": the home preset with that PM2.5 (checks value-driven widgets) */
  if (!p && !strncmp(argv[2], "pm=", 3)) { custom = P[0]; custom.pm25 = (float) atof(argv[2] + 3); p = &custom; }
  float ble = NAN;   /* "ble=0|1|2": the home preset with that BLE broadcast state */
  if (!p && !strncmp(argv[2], "ble=", 4)) { custom = P[0]; ble = (float) atof(argv[2] + 4); p = &custom; }
  if (!p) { fprintf(stderr, "unknown state\n"); return 1; }
  FILE *f = fopen(argv[1], "rb");
  if (!f) { perror(argv[1]); return 1; }
  fseek(f, 0, SEEK_END); long n = ftell(f); fseek(f, 0, SEEK_SET);
  uint8_t *buf = malloc(n); fread(buf, 1, n, f); fclose(f);

  lv_init();
  lv_display_t *d = lv_display_create(320, 240);
  lv_display_set_color_format(d, LV_COLOR_FORMAT_RGB565);
  lv_display_set_buffers(d, fb, NULL, sizeof(fb), LV_DISPLAY_RENDER_MODE_DIRECT);
  lv_display_set_flush_cb(d, flush_cb);
  /* the firmware puts the design on a full-size container on the top layer */
  lv_obj_t *root = lv_obj_create(lv_layer_top());
  lv_obj_remove_style_all(root);
  lv_obj_set_size(root, 320, 240);

  /* load twice: the second load must cleanly replace the first (that is what an upload does) */
  char why[200];
  for (int pass = 0; pass < 2; pass++) {
    int rc = nc28n_load(buf, n, root, why, sizeof(why));
    if (rc != 0) { fprintf(stderr, "refused (%d): %s\n", rc, why); return 2; }
  }
  nc28n_set_num(NC28_K_PM25, p->pm25); nc28n_set_num(NC28_K_PM10, p->pm10);
  nc28n_set_num(NC28_K_PM1, isnan(p->pm25) ? NAN : roundf(p->pm25 * 0.7f));   /* the simulator's PM1: 0.7 x PM2.5 */
  nc28n_set_num(NC28_K_TEMP, p->temp); nc28n_set_num(NC28_K_HUM, p->hum);
  nc28n_set_num(NC28_K_WIFI, p->wifi); nc28n_set_num(NC28_K_AP_COUNTDOWN, p->cd);
  nc28n_set_num(NC28_K_RSSI, p->rssi);
  nc28n_set_num(NC28_K_BLE, ble);
  if (p->dev) { nc28n_set_str(NC28_S_DEVICE, p->dev); nc28n_set_str(NC28_S_VERSION, "v26.11.28-web"); }
  nc28n_set_num(NC28_K_HOUR, p->hour); nc28n_set_num(NC28_K_MINUTE, p->minute);
  nc28n_event(p->wake ? NC28_EV_WAKE : NC28_EV_HOME);
  if (argc > 4) {
    int pg = atoi(argv[4]);
    if (pg < 0 || pg >= nc28n_page_count()) { fprintf(stderr, "no page %d (%d pages)\n", pg, nc28n_page_count()); return 3; }
    nc28n_update(); lv_timer_handler();
    nc28n_show_page(pg);
  }
  for (int i = 0; i < 40; i++) { nc28n_update(); lv_tick_inc(30); lv_timer_handler(); }
  fprintf(stderr, "info %s, bundle %u B, pages %d, shown %d\n", nc28n_info(), nc28n_bundle_bytes(), nc28n_page_count(), nc28n_page_shown());

  FILE *o = fopen(argv[3], "wb");
  fprintf(o, "P6\n320 240\n255\n");
  for (int i = 0; i < 320 * 240; i++) {
    uint16_t v = fb[i]; int R = v >> 11, G = (v >> 5) & 63, B = v & 31;
    uint8_t px[3] = {(uint8_t) ((R << 3) | (R >> 2)), (uint8_t) ((G << 2) | (G >> 4)), (uint8_t) ((B << 3) | (B >> 2))};
    fwrite(px, 1, 3, o);
  }
  fclose(o);
  nc28n_unload();
  return 0;
}
