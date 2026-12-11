/* classic — the NC28 firmware's own screen as a skin.
 * Same layout, colours and fonts as templates/display/lvgl.yml page_classic ("Twin Billboards")
 * and page_hi, 320x240. Copy this folder to start your own skin. */
#define NC28_SKIN_SIDE
#include "nc28_skin.h"
#include <math.h>

const char NC28_SKIN_INFO[] =
    "{\"name\":\"classic\",\"version\":\"1.0.0\",\"author\":\"DustBoy\","
    "\"title\":\"NC28 Classic (Twin Billboards)\"}";

/* tokens.yml */
#define C_DISC 0xF9F6ED
#define C_INK 0x172326
#define C_PILL 0x315E63
#define C_RULE 0xCCD3CA
#define C_CAPTION 0x50636A
static const uint32_t BAND[5] = { 0x00BFF3, 0x00A651, 0xFDC04E, 0xF26522, 0xCD0000 };   /* cmuccdc.org th_aqi */
/* text on a band colour: dark ink, white on band 5 (ink on #CD0000 is 2.7:1, white 5.9:1) */
static uint32_t on_band(int b) { return b == 4 ? 0xFFFFFF : C_INK; }
static void ink_children(lv_obj_t *o, uint32_t c) {
  for (uint32_t i = 0; i < lv_obj_get_child_cnt(o); i++) lv_obj_set_style_text_color(lv_obj_get_child(o, i), lv_color_hex(c), 0);
}
static const char *BAND_TH[5] = { "ดีมาก", "ดี", "ปานกลาง", "เริ่มมีผลกระทบ", "มีผลกระทบ" };
static const char *BAND_EN[5] = { "Excellent", "Good", "Moderate", "Unhealthy", "Very\nUnhealthy" };
static const int SEG_X[5] = { 8, 68, 120, 188, 256 }, SEG_W[5] = { 56, 48, 64, 64, 56 };

#define K600 "kanit600.ttf"
#define K400 "kanit400.ttf"
#define K500 "kanit500.ttf"
#define ICON_COG "\xF3\xB0\x92\x93"      /* U+F0493 */
#define ICON_THERMO "\xF3\xB0\x94\x8F"   /* U+F050F */
#define ICON_HUM "\xF3\xB0\x96\x8E"      /* U+F058E */
#define ICON_WAVE "\xF3\xB0\xA9\xAB"     /* U+F0A6B */

static lv_obj_t *scr_main, *scr_hi;
static lv_obj_t *l_dev, *l_time, *time_pill, *hero, *l_pm25, *l_band, *l_pm10, *l_temp, *l_hum;
static lv_obj_t *seg[5], *l_hi_pm, *l_hi_dev;
static lv_timer_t *hi_timer;

static lv_obj_t *box(lv_obj_t *p, int x, int y, int w, int h, int r, uint32_t bg) {
  lv_obj_t *o = lv_obj_create(p);
  lv_obj_remove_style_all(o);
  lv_obj_set_pos(o, x, y);
  lv_obj_set_size(o, w, h);
  lv_obj_set_style_radius(o, r, 0);
  lv_obj_set_style_bg_color(o, lv_color_hex(bg), 0);
  lv_obj_set_style_bg_opa(o, LV_OPA_COVER, 0);
  lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE | LV_OBJ_FLAG_CLICKABLE);
  return o;
}

static lv_obj_t *text(lv_obj_t *p, int x, int y, const char *font, int px, uint32_t c, const char *t) {
  lv_obj_t *l = lv_label_create(p);
  lv_obj_set_pos(l, x, y);
  lv_obj_set_style_text_font(l, skin_font(font, px), 0);
  lv_obj_set_style_text_color(l, lv_color_hex(c), 0);
  lv_label_set_text(l, t);
  return l;
}

static void on_settings(lv_event_t *e) { (void) e; skin_emit(NC28_ACT_SETTINGS); }

static void go_home(lv_timer_t *t) {
  (void) t;
  hi_timer = NULL;
  lv_screen_load(scr_main);
}

void ui_create(lv_obj_t *screen) {
  scr_main = screen;
  lv_obj_set_style_bg_color(scr_main, lv_color_hex(C_DISC), 0);
  lv_obj_remove_flag(scr_main, LV_OBJ_FLAG_SCROLLABLE);

  /* header: logos · settings + device id · time */
  lv_obj_t *logo = lv_image_create(scr_main);
  lv_image_set_src(logo, skin_img("logos.png"));
  lv_obj_set_pos(logo, 8, 8);

  lv_obj_t *btn = box(scr_main, 128, 8, 104, 32, 8, C_INK);
  lv_obj_add_flag(btn, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_set_ext_click_area(btn, 6);
  lv_obj_set_style_bg_color(btn, lv_color_hex(C_PILL), LV_STATE_PRESSED);
  lv_obj_add_event_cb(btn, on_settings, LV_EVENT_CLICKED, NULL);
  lv_obj_t *cog = text(btn, 14, 0, "mdi.ttf", 14, C_DISC, ICON_COG);
  lv_obj_align(cog, LV_ALIGN_LEFT_MID, 14, 0);
  l_dev = text(btn, 34, 0, K400, 15, C_DISC, "NC-000");
  lv_obj_align(l_dev, LV_ALIGN_LEFT_MID, 34, 0);

  time_pill = box(scr_main, 240, 8, 72, 32, 8, C_PILL);
  l_time = text(time_pill, 0, 0, K600, 17, C_DISC, "--:--");
  lv_obj_center(l_time);

  /* billboard 1: PM2.5 on the band colour */
  hero = box(scr_main, 8, 52, 184, 132, 12, BAND[0]);
  text(hero, 16, 6, K600, 17, C_INK, "PM2.5");
  l_pm25 = text(hero, 14, 14, K600, 72, C_INK, "-");
  text(hero, 127, 60, K400, 15, C_INK, "µg/m³");
  l_band = text(hero, 16, 94, K600, 22, C_INK, "");

  /* billboard 2: PM10, temperature, humidity */
  lv_obj_t *side = box(scr_main, 200, 52, 112, 132, 12, C_PILL);
  text(side, 16, 10, K500, 11, C_DISC, "PM10");
  l_pm10 = text(side, 16, 22, K600, 22, C_DISC, "-");
  text(side, 58, 34, K500, 11, C_DISC, "µg/m³");
  box(side, 16, 59, 80, 2, 0, C_RULE);
  text(side, 14, 72, "mdi.ttf", 20, C_DISC, ICON_THERMO);
  l_temp = text(side, 0, 64, K600, 22, C_DISC, "-");
  lv_obj_align(l_temp, LV_ALIGN_TOP_RIGHT, -14, 64);
  text(side, 14, 104, "mdi.ttf", 20, C_DISC, ICON_HUM);
  l_hum = text(side, 0, 96, K600, 22, C_DISC, "-");
  lv_obj_align(l_hum, LV_ALIGN_TOP_RIGHT, -14, 96);

  /* band scale: the current band is outlined and 4 px taller */
  for (int i = 0; i < 5; i++) {
    seg[i] = box(scr_main, SEG_X[i], 192, SEG_W[i], 40, 6, BAND[i]);
    lv_obj_set_style_border_color(seg[i], lv_color_hex(C_INK), 0);
    lv_obj_t *l = text(seg[i], 0, 0, K500, 11, on_band(i), BAND_EN[i]);
    lv_obj_set_style_text_align(l, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_center(l);
  }

  /* hi page (wake word) */
  scr_hi = lv_obj_create(NULL);
  lv_obj_set_style_bg_color(scr_hi, lv_color_hex(C_DISC), 0);
  lv_obj_remove_flag(scr_hi, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_t *card = box(scr_hi, 0, 0, 288, 176, 16, BAND[0]);
  lv_obj_center(card);
  lv_obj_align(text(card, 0, 0, "mdi.ttf", 20, C_INK, ICON_WAVE), LV_ALIGN_TOP_MID, 0, 22);
  lv_obj_align(text(card, 0, 0, K600, 22, C_INK, "สวัสดีครับ!"), LV_ALIGN_TOP_MID, 0, 56);
  lv_obj_align(text(card, 0, 0, K400, 15, C_INK, "ได้ยินแล้ว"), LV_ALIGN_TOP_MID, 0, 92);
  l_hi_pm = text(card, 0, 0, K600, 17, C_INK, "");
  lv_obj_align(l_hi_pm, LV_ALIGN_TOP_MID, 0, 124);
  l_hi_dev = text(scr_hi, 0, 0, K500, 11, C_CAPTION, "");
  lv_obj_align(l_hi_dev, LV_ALIGN_BOTTOM_MID, 0, -10);
  lv_obj_set_user_data(scr_hi, card);
}

static void set_num(lv_obj_t *l, float v, const char *fmt) {
  if (isnan(v)) lv_label_set_text(l, "-");
  else lv_label_set_text_fmt(l, fmt, (int) roundf(v));
}

void ui_update(const nc28_state_t *s, uint32_t changed) {
  const float *n = s->num;
  if (changed & (1u << NC28_K_PM25)) {
    int b = nc28_band(n[NC28_K_PM25]);
    set_num(l_pm25, n[NC28_K_PM25], "%d");
    lv_label_set_text(l_band, b < 0 ? "" : BAND_TH[b]);
    lv_obj_set_style_bg_color(hero, lv_color_hex(BAND[b < 0 ? 0 : b]), 0);
    lv_obj_set_style_bg_color((lv_obj_t *) lv_obj_get_user_data(scr_hi), lv_color_hex(BAND[b < 0 ? 0 : b]), 0);
    ink_children(hero, on_band(b));
    ink_children((lv_obj_t *) lv_obj_get_user_data(scr_hi), on_band(b));
    for (int i = 0; i < 5; i++) {
      int on = i == b;
      lv_obj_set_y(seg[i], on ? 188 : 192);
      lv_obj_set_height(seg[i], on ? 44 : 40);
      lv_obj_set_style_border_width(seg[i], on ? 2 : 0, 0);
    }
    if (b < 0) lv_label_set_text(l_hi_pm, "");
    else lv_label_set_text_fmt(l_hi_pm, "PM2.5  %d  µg/m³", (int) roundf(n[NC28_K_PM25]));
  }
  if (changed & (1u << NC28_K_PM10)) set_num(l_pm10, n[NC28_K_PM10], "%d");
  if (changed & (1u << NC28_K_TEMP)) set_num(l_temp, n[NC28_K_TEMP], "%d °C");
  if (changed & (1u << NC28_K_HUM)) set_num(l_hum, n[NC28_K_HUM], "%d %%");

  /* time pill: the clock, or the hotspot countdown / "AP" while Wi-Fi is down; AP blinks */
  if (changed & ((1u << NC28_K_WIFI) | (1u << NC28_K_AP_COUNTDOWN) | (1u << NC28_K_HOUR) | (1u << NC28_K_MINUTE))) {
    int wifi = isnan(n[NC28_K_WIFI]) ? 1 : (int) n[NC28_K_WIFI];
    int h = isnan(n[NC28_K_HOUR]) ? -1 : (int) n[NC28_K_HOUR];
    int m = isnan(n[NC28_K_MINUTE]) ? 0 : (int) n[NC28_K_MINUTE];
    if (wifi == 2) lv_label_set_text(l_time, "AP");
    else if (wifi == 0) lv_label_set_text_fmt(l_time, "%ds", isnan(n[NC28_K_AP_COUNTDOWN]) ? 0 : (int) n[NC28_K_AP_COUNTDOWN]);
    else if (h < 0) lv_label_set_text(l_time, "--:--");
    else lv_label_set_text_fmt(l_time, "%02d:%02d", h, m);
    lv_obj_set_style_bg_color(time_pill, lv_color_hex(wifi == 2 ? 0xFFA200 : C_PILL), 0);
  }
  if (changed & (1u << (16 + NC28_S_DEVICE))) {
    lv_label_set_text(l_dev, s->str[NC28_S_DEVICE]);
    lv_label_set_text(l_hi_dev, s->str[NC28_S_DEVICE]);
  }
}

void ui_event(int ev) {
  if (ev == NC28_EV_WAKE) {
    lv_screen_load(scr_hi);
    if (hi_timer) lv_timer_reset(hi_timer);
    else { hi_timer = lv_timer_create(go_home, 4000, NULL); lv_timer_set_repeat_count(hi_timer, 1); }
  } else if (ev == NC28_EV_HOME) {
    if (hi_timer) { lv_timer_delete(hi_timer); hi_timer = NULL; }
    lv_screen_load(scr_main);
  }
}
