/* engine_ui.inc: part of engine_core.c (the sponsor logos, the default wake page, ui_create / ui_update / ui_event, the lifecycle). Not compiled on its own:
 * engine_core.c includes it at this place, so the engine is still one C file. */
/* ------------------------------------------------------------------ sponsor logos
 * Every page shows the sponsors' logos, top left, on a white plate. The engine adds them itself
 * after the design's widgets, so they are drawn on top; the picture is compiled in
 * (sponsor_logos.inc), not taken from the bundle. A design cannot cover or replace them; a partner's own screen
 * (isense) turns them off with "sponsor_logos": 0 at the top of design.json. */
#include "sponsor_logos.inc"
#define SPONSOR_X 6
#define SPONSOR_Y 6
static lv_image_dsc_t sponsor_dsc;
static void sponsor_badge(lv_obj_t *page) {
  if (root >= 0 && jnum(root, "sponsor_logos", 1, 0, 1) == 0) return;
  if (!sponsor_dsc.data) {
    sponsor_dsc.header.magic = LV_IMAGE_HEADER_MAGIC;
    sponsor_dsc.header.cf = LV_COLOR_FORMAT_RGB565A8;
    sponsor_dsc.header.w = SPONSOR_LOGOS_W;
    sponsor_dsc.header.h = SPONSOR_LOGOS_H;
    sponsor_dsc.header.stride = SPONSOR_LOGOS_W * 2;
    sponsor_dsc.data_size = sizeof(sponsor_logos_px);
    sponsor_dsc.data = sponsor_logos_px;
  }
  lv_obj_t *plate = lv_obj_create(page);
  lv_obj_remove_style_all(plate);
  lv_obj_set_pos(plate, SPONSOR_X, SPONSOR_Y);
  lv_obj_set_size(plate, SPONSOR_LOGOS_W + 4, SPONSOR_LOGOS_H + 4);
  lv_obj_set_style_radius(plate, (SPONSOR_LOGOS_H + 4) / 2, 0);
  lv_obj_set_style_bg_color(plate, lv_color_hex(0xFFFFFF), 0);
  lv_obj_set_style_bg_opa(plate, LV_OPA_COVER, 0);
  lv_obj_remove_flag(plate, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_remove_flag(plate, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_t *img = lv_image_create(plate);
  lv_image_set_src(img, &sponsor_dsc);
  lv_obj_center(img);
}

/* ------------------------------------------------------------------ default wake page
 * "Dust Boy" must always answer on screen. A design without a show_on:"wake" page gets this one:
 * a card in the colour of the air, "สวัสดี!" and the PM2.5, then home after 4 s. */
static lv_obj_t *dw_card, *dw_hi, *dw_pm;
static void default_wake_build(lv_obj_t *screen) {
  lv_obj_t *scr = lv_obj_create(screen);
  lv_obj_remove_style_all(scr);
  lv_obj_set_size(scr, lv_pct(100), lv_pct(100));
  lv_obj_remove_flag(scr, LV_OBJ_FLAG_CLICKABLE);
  lv_obj_remove_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_add_flag(scr, LV_OBJ_FLAG_HIDDEN);
  lv_obj_set_style_bg_color(scr, lv_color_hex(0x111316), 0);
  lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
  dw_card = lv_obj_create(scr);
  lv_obj_remove_style_all(dw_card);
  lv_obj_set_size(dw_card, 280, 164);
  lv_obj_align(dw_card, LV_ALIGN_CENTER, 0, 18);
  lv_obj_set_style_radius(dw_card, 18, 0);
  lv_obj_set_style_bg_opa(dw_card, LV_OPA_COVER, 0);
  lv_obj_remove_flag(dw_card, LV_OBJ_FLAG_SCROLLABLE);
  lv_obj_remove_flag(dw_card, LV_OBJ_FLAG_CLICKABLE);
  const lv_font_t *big = skin_font("kanit600.ttf", 34), *small = skin_font("kanit500.ttf", 17);
  dw_hi = lv_label_create(dw_card);
  lv_obj_set_style_text_font(dw_hi, big, 0);
  lv_obj_set_style_text_color(dw_hi, lv_color_hex(0x172326), 0);
  lv_label_set_text(dw_hi, big == LV_FONT_DEFAULT ? "Hi!" : "สวัสดี!");   /* no Thai font in this design: English */
  lv_obj_align(dw_hi, LV_ALIGN_CENTER, 0, -22);
  dw_pm = lv_label_create(dw_card);
  lv_obj_set_style_text_font(dw_pm, small, 0);
  lv_obj_set_style_text_color(dw_pm, lv_color_hex(0x172326), 0);
  lv_label_set_text(dw_pm, "");
  lv_obj_align(dw_pm, LV_ALIGN_CENTER, 0, 30);
  sponsor_badge(scr);
  pages[page_n] = scr; page_node[page_n] = -1;
  wake_page = page_n++;
}
static void default_wake_refresh(void) {
  if (!dw_card) return;
  int b = cur_band();
  lv_obj_set_style_bg_color(dw_card, lv_color_hex(b < 0 ? 0xC9D3D6 : band_color[b]), 0);
  char out[64];
  render_text(isnan(st->num[NC28_K_PM25]) ? "" : "PM2.5  {pm25}  \xC2\xB5g/m\xC2\xB3", out, sizeof(out));
  lv_label_set_text(dw_pm, out);
}

static void error_screen(lv_obj_t *scr) {
  lv_obj_clean(scr);
  lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
  lv_obj_set_style_bg_color(scr, lv_color_hex(0x19282C), 0);
  lv_obj_t *l = lv_label_create(scr);
  lv_obj_set_width(l, 296);
  lv_obj_set_style_text_color(l, lv_color_hex(0xF49B88), 0);
  lv_label_set_text_fmt(l, "Skin design error\n\n%s", err);
  lv_obj_align(l, LV_ALIGN_CENTER, 0, 0);
  page_n = 1; pages[0] = scr; bind_n = 0; anim_n = rain_n = 0;
}

void ui_create(lv_obj_t *screen) {
  static nc28_state_t empty;
  for (int k = 0; k < NC28_K_NUM_MAX; k++) empty.num[k] = NAN;
  st = &empty;
  if (parse_design() && !bundle_crc_ok()) { fail("bundle checksum wrong", ""); root = -1; }
  if (root < 0) { error_screen(screen); return; }
  skin_add_assets(assets, asset_n);
  int arr = jget(root, "pages");
  page_n = 0;
  JFOR(p, arr) {
    if (page_n >= PAGE_MAX) { fail("too many pages for this board", ""); break; }
    lv_obj_t *scr = lv_obj_create(screen);
    lv_obj_remove_style_all(scr);
    lv_obj_set_size(scr, lv_pct(100), lv_pct(100));
    lv_obj_remove_flag(scr, LV_OBJ_FLAG_CLICKABLE);
    if (page_n > 0) lv_obj_add_flag(scr, LV_OBJ_FLAG_HIDDEN);
    uint32_t c = 0x000000;
    color_of(jstr(p, "bg", "#000000"), &c);
    lv_obj_set_style_bg_color(scr, lv_color_hex(c), 0);
    lv_obj_set_style_bg_opa(scr, LV_OPA_COVER, 0);
    lv_obj_remove_flag(scr, LV_OBJ_FLAG_SCROLLABLE);
    const char *font = jstr(p, "font", NULL);
    if (font) lv_obj_set_style_text_font(scr, skin_font(font, (int) jnum(p, "size", 14, 4, 200)), 0);
    pages[page_n] = scr; page_node[page_n] = p;
    if (!strcmp(jstr(p, "show_on", ""), "wake")) wake_page = page_n;
    if (!strcmp(jstr(p, "show_on", ""), "near") && near_page < 0) near_page = page_n;
    page_n++;
    build(scr, jget(p, "widgets"), 0);
    if (err[0]) break;
    sponsor_badge(scr);   /* last child: on top of everything the design drew */
  }
  if (!err[0] && page_n == 0) fail("design has no pages", "");
  if (!err[0] && wake_page < 0 && page_n < PAGE_MAX) default_wake_build(screen);
  if (err[0]) { error_screen(screen); return; }
  page_shown = 0;
  for (int i = 0; i < bind_n; i++) apply(&binds[i]);
  anim_page(0);
  if (anim_n || rain_n) anim_timer = lv_timer_create(anim_tick, ANIM_TICK_MS, NULL);
}

void ui_update(const nc28_state_t *s, uint32_t changed) {
  st = s;
  for (int i = 0; i < bind_n; i++) if (binds[i].deps & changed) apply(&binds[i]);
  /* fusion: another DustBoy came close (peer 2): its show_on "near" page comes up and stays while it is close */
  /* its "next" pages (a timed scene) play on and the last one stays; the peer leaving goes home from any of them */
  if (near_page >= 0 && (changed & (1u << NC28_K_PEER))) {
    float v = s->num[NC28_K_PEER];
    int close = !isnan(v) && v >= 2;
    if (close && !near_on) { near_on = 1; near_scene = 1; go_page(near_page); }
    else if (!close && near_on) { near_on = 0; near_scene = 0; show_page(0); }
  }
}

void ui_event(int ev) {
  if (ev == NC28_EV_WAKE && wake_page >= 0) { if (page_node[wake_page] < 0) default_wake_refresh(); go_page(wake_page); }
  else if (ev == NC28_EV_HOME) show_page(0);
}

#ifndef NC28_NATIVE
/* Studio: where every widget is, in design order (depth-first over pages[].widgets[].children[]).
 * [count, page_shown, then per widget: page, x1, y1, x2, y2, hidden] */
static int32_t geom[2 + W_MAX * 6];
EXPORT(skin_geom) int32_t *skin_geom(void) {
  geom[0] = bind_n;
  geom[1] = page_n > 0 ? page_shown : -1;
  for (int i = 0; i < bind_n; i++) {
    lv_area_t a;
    lv_obj_update_layout(binds[i].o);
    lv_obj_get_coords(binds[i].o, &a);
    int32_t *g = geom + 2 + i * 6;
    g[0] = binds[i].page; g[1] = a.x1; g[2] = a.y1; g[3] = a.x2; g[4] = a.y2;
    g[5] = lv_obj_has_flag(binds[i].o, LV_OBJ_FLAG_HIDDEN);
  }
  return geom;
}
/* Studio: show a page while editing it. */
EXPORT(skin_show_page) void skin_show_page(int i) { show_page(i); }
#endif

/* skin_init fails (host refuses the file) when the design or bundle is broken. */
int ui_ok(void) { return err[0] == 0; }

#ifdef NC28_NATIVE
/* ------------------------------------------------------------------ native lifecycle (firmware) */
/* Allocate the tables once. 0 = out of memory. */
static void *big_alloc(size_t n);   /* native_runtime.c: PSRAM only on the ESP32 */
int engine_begin(void) {
  if (!jt) jt = (jn_t *) big_alloc(sizeof(jn_t) * JN_MAX);
  if (!js) js = (char *) big_alloc(JS_MAX);
  if (!binds) binds = (bind_t *) big_alloc(sizeof(bind_t) * W_MAX);
  if (!type_buf) type_buf = (char *) big_alloc(ANIM_MAX * TYPE_CAP);
  if (!rains) rains = (rain_t *) big_alloc(sizeof(rain_t) * RAIN_MAX);
  return jt && js && binds && type_buf && rains;
}
/* Forget the previous design. The caller has already deleted its widgets. */
void engine_reset(uint8_t *new_bundle) {
  if (page_timer) { lv_timer_delete(page_timer); page_timer = NULL; }
  if (anim_timer) { lv_timer_delete(anim_timer); anim_timer = NULL; }
  anim_n = rain_n = 0;
  bundle = new_bundle;
  err[0] = 0; crc_checked = 0; asset_n = 0; design_src = NULL; design_len = 0;
  root = -1; parsed = 0; jn_count = 0; js_len = 0;
  bind_n = widget_n = page_n = 0; wake_page = -1; near_page = -1; near_on = 0; near_scene = 0; page_shown = 0;
  dw_card = dw_hi = dw_pm = NULL;
  memcpy(band_color, band_color0, sizeof(band_color));
  memcpy(band_lim, band_lim0, sizeof(band_lim));
  for (int i = 0; i < 5; i++) { band_th[i] = band_th0[i]; band_en[i] = band_en0[i]; }
  st = NULL;
}
const char *engine_error(void) { return err; }
int engine_page_count(void) { return page_n; }
/* how much slower than the design asked every rain falls, in percent (100..1000): the firmware
 * raises it when the screen is busy */
void engine_anim_slow(int pct) { rain_slow = pct < 100 ? 100 : pct > 1000 ? 1000 : pct; }
void engine_anim_frame(int areas) { rain_frame = areas < 4 ? 4 : areas > 10 ? 10 : areas; }
uint32_t engine_anim_areas(void) { return rain_area_count; }
#endif
