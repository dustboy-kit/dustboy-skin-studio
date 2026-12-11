/* engine_pages.inc: part of engine_core.c (pages and taps, applying values to widgets, building a page from the design). Not compiled on its own:
 * engine_core.c includes it at this place, so the engine is still one C file. */
static int page_shown;
static uint32_t page_t0;   /* when the page on screen came up: flip-books count from here, so frame 0 shows first */
static void anim_tick(lv_timer_t *t) {
  (void) t;
  uint32_t now = lv_tick_get();
  for (int i = 0; i < anim_n; i++) {
    anim_t *a = &anims[i];
    bind_t *b = &binds[a->bind];
    if (b->page != page_shown || !a->period || !due(now, a->due)) continue;
    a->due = now + a->period;
    if (a->kind == ANIM_FLIP) {   /* period = ms a slot, hold = slots, len = this widget's slot */
      uint32_t e = now - page_t0;
      a->due = now + a->period - e % a->period;
      lv_obj_set_style_opa(b->o, (e / a->period) % a->hold == a->len ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
    } else if (a->kind == ANIM_BLINK && a->hold) {   /* "fade": 1 -> opacity breathes 255 .. 40 .. 255 every 2 x blink_ms */
      /* every step redraws the widget, and every redraw area costs ~3..4 ms on the board (software rotation):
       * 6 fading dots stepping every 50 ms kept a kids view 80 % busy (2026-12-11). A step every FADE_STEP_MS
       * at most, further apart while the screen is busy (the firmware's slow-down, as for rain). */
      a->due = now + (uint32_t) FADE_STEP_MS * (uint32_t) rain_slow / 100;
      uint32_t ph = now % (2u * a->period);
      uint32_t k = ph < a->period ? a->period - ph : ph - a->period;   /* period at full, 0 at the dimmest */
      lv_obj_set_style_opa(b->o, (lv_opa_t) (40 + 215 * k / a->period), 0);
    } else if (a->kind == ANIM_BLINK) {
      a->on = !a->on;
      lv_obj_set_style_opa(b->o, a->on ? LV_OPA_COVER : LV_OPA_TRANSP, 0);
    } else if (a->shown < a->len) {
      a->shown = utf8_next(type_buf + i * TYPE_CAP, a->shown, a->len);
      typing_show(a, b->o);
      if (a->shown >= a->len && a->hold) a->due = now + a->hold;   /* typed: hold it, then again */
    } else if (a->hold) {
      a->shown = 0;
      typing_show(a, b->o);
    }
  }
  for (int i = 0; i < rain_n; i++) {
    rain_t *r = &rains[i];
    if (r->page != page_shown || !due(now, r->due)) continue;
    rain_init(r);
    int slices = rain_slices(r);
    r->due = now + (uint32_t) r->period * (uint32_t) rain_slow / 100 / (uint32_t) slices;
    rain_step(r, slices);
  }
}
static int anim_add(int bind, int kind) {
  if (anim_n >= ANIM_MAX) { fail("too many moving widgets (max 64)", ""); return -1; }
  anims[anim_n] = (anim_t) { bind, (uint8_t) kind, 1, 0, 0, 0, 0, 0 };
  return anim_n++;
}
/* a page comes on screen: its texts start typing again, its blinks start shown */
static void anim_page(int i) {
  uint32_t now = lv_tick_get();
  page_t0 = now;
  for (int k = 0; k < anim_n; k++) {
    anim_t *a = &anims[k];
    bind_t *b = &binds[a->bind];
    if (b->page != i) continue;
    a->due = now + a->period;
    if (a->kind == ANIM_TYPING) { a->shown = 0; typing_show(a, b->o); }
    else if (a->kind == ANIM_FLIP) { a->due = now + a->period; lv_obj_set_style_opa(b->o, a->len == 0 ? LV_OPA_COVER : LV_OPA_TRANSP, 0); }
    else { a->on = 1; lv_obj_set_style_opa(b->o, LV_OPA_COVER, 0); }
  }
}

/* Pages are full-size containers under one parent (the wasm screen, or the firmware's skin layer);
 * showing one hides the others. No lv_screen_load: the firmware owns its screens. */
static void show_page(int i) {
  if (i < 0 || i >= page_n) return;
  if (page_timer) { lv_timer_delete(page_timer); page_timer = NULL; }
  for (int k = 0; k < page_n; k++) {
    if (k == i) lv_obj_remove_flag(pages[k], LV_OBJ_FLAG_HIDDEN);
    else lv_obj_add_flag(pages[k], LV_OBJ_FLAG_HIDDEN);
  }
  if (page_shown != i) anim_page(i);
  page_shown = i;
}
static int page_index(const char *id) {
  for (int i = 0; i < page_n; i++) if (id && !strcmp(jstr(page_node[i], "id", ""), id)) return i;
  return -1;
}
static void go_page(int i);
/* timeout_ms ran out: the page's "next" page (a timed scene: walk, fuse, power up, one), else home */
static void page_timeout(lv_timer_t *t) {
  page_timer = NULL;
  int from = (int) (intptr_t) lv_timer_get_user_data(t);
  int nx = from >= 0 && from < page_n && page_node[from] >= 0 ? page_index(jstr(page_node[from], "next", NULL)) : -1;
  if (nx > 0 && nx != from) go_page(nx); else show_page(0);
}
static void go_page(int i) {
  show_page(i);
  int to = page_node[i] < 0 ? 4000 : (int) jnum(page_node[i], "timeout_ms", 0, 0, 600000);   /* <0: the engine's own wake page */
  if (i > 0 && to > 0) { page_timer = lv_timer_create(page_timeout, (uint32_t) to, (void *) (intptr_t) i); lv_timer_set_repeat_count(page_timer, 1); }
}

static void on_click(lv_event_t *e) {
  int node = (int) (intptr_t) lv_event_get_user_data(e);
  const char *a = jstr(node, "on_click", "");
  if (*a) near_scene = 0;   /* the person chose a page: the fusion scene is over even while the peer stays close */
  if (!strcmp(a, "settings")) skin_emit(NC28_ACT_SETTINGS);
  else if (!strcmp(a, "home")) { show_page(0); skin_emit(NC28_ACT_HOME); }
  else if (!strncmp(a, "page:", 5)) { int i = page_index(a + 5); if (i >= 0) go_page(i); }
}

/* apply everything that can change at run time: text, band colours, "when" overrides */
static void apply(bind_t *b) {
  int n = b->node;
  lv_obj_t *o = b->o;
  float x = jnum(n, "x", 0, -2000, 2000), y = jnum(n, "y", 0, -2000, 2000);
  float w = jnum(n, "w", -1, -1, 640), h = jnum(n, "h", -1, -1, 640);   /* 2x the screen at most: draw cost */
  float bw = jnum(n, "border_w", 0, 0, 50);
  const char *bg = jstr(n, "bg", NULL), *col = jstr(n, "color", NULL), *bc = jstr(n, "border_color", NULL);
  const char *txt = jstr(n, "text", NULL);
  int hidden = (int) jnum(n, "hidden", 0, 0, 1);
  float blink = jnum(n, "blink_ms", 0, 0, 5000);
  int fade = (int) jnum(n, "fade", 0, 0, 1);
  JFOR(c, jget(n, "when")) {
    if (!cond_true(jstr(c, "if", NULL))) continue;
    x = jnum(c, "x", x, -2000, 2000); y = jnum(c, "y", y, -2000, 2000);
    w = jnum(c, "w", w, -1, 640); h = jnum(c, "h", h, -1, 640);
    bw = jnum(c, "border_w", bw, 0, 50);
    bg = jstr(c, "bg", bg); col = jstr(c, "color", col); bc = jstr(c, "border_color", bc);
    txt = jstr(c, "text", txt);
    hidden = (int) jnum(c, "hidden", hidden, 0, 1);
    blink = jnum(c, "blink_ms", blink, 0, 5000);
    fade = (int) jnum(c, "fade", fade, 0, 1);
  }
  if (b->blink >= 0) {
    anim_t *a = &anims[b->blink];
    uint16_t p = blink <= 0 ? 0 : blink < 150 ? 150 : (uint16_t) blink;
    if (p != a->period || fade != a->hold) {
      a->period = p;
      a->hold = (uint16_t) fade;
      a->due = lv_tick_get() + p;
      a->on = 1;
      lv_obj_set_style_opa(o, LV_OPA_COVER, 0);
    }
  }
  int sl = jget(n, "slide");   /* x follows a sensor value along a scale (a pointer on a colour bar) */
  if (sl >= 0) {
    int k = slide_key(jstr(sl, "by", "pm25"));
    float sx;
    if (k >= 0 && st && !isnan(st->num[k]) && slide_x(jget(sl, "x"), st->num[k], &sx)) x = sx;
  }
  if (w >= 0) lv_obj_set_width(o, (int32_t) w);
  if (h >= 0) lv_obj_set_height(o, (int32_t) h);
  lv_align_t al = align_of(jstr(n, "align", NULL));
  if (al != LV_ALIGN_DEFAULT) lv_obj_align(o, al, (int32_t) x, (int32_t) y);
  else lv_obj_set_pos(o, (int32_t) x, (int32_t) y);
  uint32_t c;
#if LV_USE_ARC
  if (lv_obj_check_type(o, &lv_arc_class)) {
    float v = jnum(n, "value", 1, 0, 1);
    JFOR(cc, jget(n, "when")) if (cond_true(jstr(cc, "if", NULL))) v = jnum(cc, "value", v, 0, 1);
    const char *by = jstr(n, "by", NULL);   /* the arc follows a sensor value: value = reading / max */
    if (by) { int k = slide_key(by); float mx = jnum(n, "max", 150, 1, 10000);
      v = (k >= 0 && st && !isnan(st->num[k])) ? st->num[k] / mx : 0; if (v < 0) v = 0; if (v > 1) v = 1; }
    lv_arc_set_value(o, (int32_t) (v * 1000));
    if (color_of(bg, &c)) lv_obj_set_style_arc_color(o, lv_color_hex(c), LV_PART_MAIN);
    if (color_of(col, &c)) lv_obj_set_style_arc_color(o, lv_color_hex(c), LV_PART_INDICATOR);
    if (w >= 0) lv_obj_set_width(o, (int32_t) w);
    if (h >= 0) lv_obj_set_height(o, (int32_t) h);
    lv_obj_set_pos(o, (int32_t) x, (int32_t) y);
    if (hidden) lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN); else lv_obj_remove_flag(o, LV_OBJ_FLAG_HIDDEN);
    return;
  }
#endif
  float opa = jnum(n, "bg_opa", 255, 0, 255);   /* a rule may change it too: a band scale lights the current band */
  JFOR(cc, jget(n, "when")) if (cond_true(jstr(cc, "if", NULL))) opa = jnum(cc, "bg_opa", opa, 0, 255);
  if (color_of(bg, &c)) { lv_obj_set_style_bg_color(o, lv_color_hex(c), 0); lv_obj_set_style_bg_opa(o, (lv_opa_t) opa, 0); }
  if (color_of(col, &c)) lv_obj_set_style_text_color(o, lv_color_hex(c), 0);
  if (color_of(bc, &c)) lv_obj_set_style_border_color(o, lv_color_hex(c), 0);
  lv_obj_set_style_border_width(o, (int32_t) bw, 0);
  if (hidden) lv_obj_add_flag(o, LV_OBJ_FLAG_HIDDEN); else lv_obj_remove_flag(o, LV_OBJ_FLAG_HIDDEN);
  if (b->is_text && txt) {
    char out[192];
    render_text(txt, out, sizeof(out));
    if (b->typing >= 0) {   /* keep the whole text; show as much as has been typed */
      anim_t *a = &anims[b->typing];
      char *full = type_buf + b->typing * TYPE_CAP;
      size_t L = strlen(out);
      if (L >= TYPE_CAP) L = TYPE_CAP - 1;
      int done = a->shown >= a->len;
      memcpy(full, out, L); full[L] = 0;
      a->len = (uint16_t) L;
      if (done || a->shown > a->len) a->shown = a->len;
      while (a->shown > 0 && a->shown < a->len && ((uint8_t) full[a->shown] & 0xC0) == 0x80) a->shown--;
      typing_show(a, o);
    } else if (strcmp(lv_label_get_text(o), out) != 0) lv_label_set_text(o, out);
  }
}

static void build(lv_obj_t *parent, int arr, int depth) {
  if (depth > 8) { fail("widgets nested too deep", ""); return; }
  JFOR(n, arr) {
    if (err[0]) return;
    if (jt[n].type != J_OBJ) continue;
    if (++widget_n > W_MAX) { fail("too many widgets for this board", ""); return; }
    const char *type = jstr(n, "type", "box");
    lv_obj_t *o;
    int is_text = 0, is_arc = 0;
    if (!strcmp(type, "text")) {
      o = lv_label_create(parent);
      lv_label_set_text(o, "");
      is_text = 1;
      const char *ta = jstr(n, "text_align", NULL);
      if (ta) lv_obj_set_style_text_align(o, !strcmp(ta, "center") ? LV_TEXT_ALIGN_CENTER : !strcmp(ta, "right") ? LV_TEXT_ALIGN_RIGHT : LV_TEXT_ALIGN_LEFT, 0);
#if LV_USE_ARC
    } else if (!strcmp(type, "arc")) {   /* a ring or a part of one: track ("bg") + value arc ("color") */
      o = lv_arc_create(parent);
      lv_obj_remove_style(o, NULL, LV_PART_KNOB);
      lv_obj_set_style_pad_all(o, 0, LV_PART_KNOB);
      lv_obj_set_style_bg_opa(o, LV_OPA_TRANSP, 0);
      lv_arc_set_rotation(o, 270);   /* 0 degrees = 12 o'clock, clockwise */
      lv_arc_set_bg_angles(o, (lv_value_precise_t) jnum(n, "start", 0, 0, 360), (lv_value_precise_t) jnum(n, "end", 360, 0, 360));
      lv_arc_set_range(o, 0, 1000);
      int32_t aw = (int32_t) jnum(n, "arc_w", 10, 1, 100);
      lv_obj_set_style_arc_width(o, aw, LV_PART_MAIN);
      lv_obj_set_style_arc_width(o, aw, LV_PART_INDICATOR);
      lv_obj_set_style_arc_rounded(o, (int) jnum(n, "rounded", 1, 0, 1), LV_PART_INDICATOR);
      lv_obj_set_style_arc_rounded(o, (int) jnum(n, "rounded", 1, 0, 1), LV_PART_MAIN);
      is_arc = 1;
#endif
    } else if (!strcmp(type, "image")) {
      const lv_image_dsc_t *img = skin_img(jstr(n, "src", ""));
      if (!img) { fail("image not in bundle: ", jstr(n, "src", "?")); return; }
      o = lv_image_create(parent);
      lv_image_set_src(o, img);
    } else {
      o = lv_obj_create(parent);
      lv_obj_remove_style_all(o);
      if (!strcmp(type, "rain")) {
        if (!jstr(n, "color", NULL)) lv_obj_set_style_text_color(o, lv_color_hex(0x00FF41), 0);
        if (!rain_add(o, n)) return;
      }
      lv_obj_set_style_radius(o, (int32_t) jnum(n, "radius", 0, 0, 320), 0);
      lv_obj_set_style_border_opa(o, (lv_opa_t) jnum(n, "border_opa", 255, 0, 255), 0);
    }
    lv_obj_remove_flag(o, LV_OBJ_FLAG_SCROLLABLE);
    if (!is_text) lv_obj_remove_flag(o, LV_OBJ_FLAG_CLICKABLE);
    (void) is_arc;
    const char *font = jstr(n, "font", NULL);
    if (font) lv_obj_set_style_text_font(o, skin_font(font, (int) jnum(n, "size", 14, 4, 200)), 0);
    const char *click = jstr(n, "on_click", NULL);
    if (click) {
      lv_obj_add_flag(o, LV_OBJ_FLAG_CLICKABLE);
      lv_obj_set_ext_click_area(o, (int32_t) jnum(n, "ext_click", 0, 0, 40));
      uint32_t pc;
      if (color_of(jstr(n, "pressed_bg", NULL), &pc)) lv_obj_set_style_bg_color(o, lv_color_hex(pc), LV_STATE_PRESSED);
      lv_obj_add_event_cb(o, on_click, LV_EVENT_CLICKED, (void *) (intptr_t) n);
    }
    bind_t *b = &binds[bind_n++];
    *b = (bind_t) { o, n, 0, (uint8_t) is_text, (uint8_t) (page_n - 1), -1, -1 };
    int has_blink = jget(n, "blink_ms") >= 0;
    JFOR(c, jget(n, "when")) if (jget(c, "blink_ms") >= 0) has_blink = 1;
    if (has_blink && (b->blink = (int8_t) anim_add(bind_n - 1, ANIM_BLINK)) < 0) return;
    int fl = jget(n, "flip");
    if (fl >= 0) {
      int k = anim_add(bind_n - 1, ANIM_FLIP);
      if (k < 0) return;
      anims[k].period = (uint16_t) jnum(fl, "ms", 100, 50, 5000);
      anims[k].hold = (uint16_t) jnum(fl, "n", 2, 2, 64);   /* 16 until 2026-12-08: the two-screen cross needs 30 slots */
      anims[k].len = (uint16_t) jnum(fl, "i", 0, 0, 63);
    }
    if (is_text && jget(n, "typing_ms") >= 0) {
      if ((b->typing = (int8_t) anim_add(bind_n - 1, ANIM_TYPING)) < 0) return;
      anims[b->typing].period = (uint16_t) jnum(n, "typing_ms", 60, 20, 1000);
      float rep = jnum(n, "typing_repeat_ms", 0, 0, 60000);
      anims[b->typing].hold = (uint16_t) (rep <= 0 ? 0 : rep < 300 ? 300 : rep);
      anims[b->typing].shown = 0;
    }
    b->deps = deps_of_text(jstr(n, "text", NULL));
    if (jstr(n, "bg", NULL) && !strcmp(jstr(n, "bg", ""), "band")) b->deps |= 1u << NC28_K_PM25;
    if (jstr(n, "color", NULL) && !strcmp(jstr(n, "color", ""), "band")) b->deps |= 1u << NC28_K_PM25;
    if (!strcmp(jstr(n, "bg", ""), "peer_band") || !strcmp(jstr(n, "color", ""), "peer_band")) b->deps |= 1u << NC28_K_PEER_PM25;
    if (!strcmp(jstr(n, "bg", ""), "pin_band") || !strcmp(jstr(n, "color", ""), "pin_band")) b->deps |= 1u << NC28_K_PIN_PM25;
    if (!strcmp(jstr(n, "bg", ""), "own_band") || !strcmp(jstr(n, "color", ""), "own_band")) b->deps |= 1u << NC28_K_OWN_PM25;
    if (jstr(n, "border_color", NULL) && !strcmp(jstr(n, "border_color", ""), "band")) b->deps |= 1u << NC28_K_PM25;
    if (jstr(n, "by", NULL)) { int k = slide_key(jstr(n, "by", "pm25")); if (k >= 0) b->deps |= 1u << k; }
    if (jget(n, "slide") >= 0) { int k = slide_key(jstr(jget(n, "slide"), "by", "pm25")); if (k >= 0) b->deps |= 1u << k; }
    JFOR(c, jget(n, "when")) { b->deps |= deps_of_cond(jstr(c, "if", NULL)) | deps_of_text(jstr(c, "text", NULL)); }
    build(o, jget(n, "children"), depth + 1);
  }
}
