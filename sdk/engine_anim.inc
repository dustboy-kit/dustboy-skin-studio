/* engine_anim.inc: part of engine_core.c (widgets bound to values, and motion: blink, typing, digital rain). Not compiled on its own:
 * engine_core.c includes it at this place, so the engine is still one C file. */
typedef struct { lv_obj_t *o; int node; uint32_t deps; uint8_t is_text; uint8_t page; int8_t blink, typing; } bind_t;
BIG(bind_t, binds, W_MAX);
static int bind_n, widget_n;
static lv_obj_t *pages[PAGE_MAX];
static int page_node[PAGE_MAX], page_n, wake_page = -1, near_page = -1, near_on, near_scene;   /* near: show_on "near", the fusion page; near_on: the peer is close;
                                                                                   near_scene: the near page or its "next" chain is on screen (a tap ends it) */
static lv_timer_t *page_timer;

static lv_align_t align_of(const char *a) {
  if (!a) return LV_ALIGN_DEFAULT;
  static const struct { const char *n; lv_align_t a; } m[] = {
    { "top-left", LV_ALIGN_TOP_LEFT }, { "top-mid", LV_ALIGN_TOP_MID }, { "top-right", LV_ALIGN_TOP_RIGHT },
    { "bottom-left", LV_ALIGN_BOTTOM_LEFT }, { "bottom-mid", LV_ALIGN_BOTTOM_MID }, { "bottom-right", LV_ALIGN_BOTTOM_RIGHT },
    { "left-mid", LV_ALIGN_LEFT_MID }, { "right-mid", LV_ALIGN_RIGHT_MID }, { "center", LV_ALIGN_CENTER } };
  for (unsigned i = 0; i < sizeof(m) / sizeof(m[0]); i++) if (!strcmp(a, m[i].n)) return m[i].a;
  return LV_ALIGN_DEFAULT;
}

/* ------------------------------------------------------------------ animation
 * Things that move, all driven by ONE engine timer (ANIM_TICK_MS). A design only sets numbers; every
 * speed, size and count is capped here, so no design can keep the board busy:
 *   "blink_ms"   any widget, also inside "when": shown / hidden every blink_ms (150..5000)
 *   "slide"      {"by": "pm25", "x": [[0, 14], [15, 62.5], ...]}: x follows the value between the stops
 *   "fade": 1    with blink_ms: fades out and back in smoothly instead (a breath every 2 x blink_ms)
 *   "typing_ms"  a text: appears one letter at a time each time its page is shown (20..1000 per letter)
 *   "flip"       {"ms": 100, "n": 8, "i": 3}: shown only in slot i of n slots, ms each (50..5000, n 2..64):
 *                n widgets on top of each other with i = 0..n-1 make a flip-book (a cat walking)
 *   "typing_repeat_ms"  with typing_ms: once typed, wait this long, then type it again (300..60000)
 *   type "rain"  falling letters (digital rain) inside the widget's box: "chars", "color" (band works),
 *                "speed" rows a second (2..20), "density" 0..1, "trail" 2..16 letters.
 *                At most RAIN_MAX per design and RAIN_COLS x RAIN_ROWS letters each.
 * Only the page on screen moves; the rest of the design still redraws only when a value changes. */
#define ANIM_TICK_MS 50
#define FADE_STEP_MS 100   /* a "fade" changes its opacity at most this often (each step is a redraw) */
#define ANIM_MAX 64   /* 32 until 2026-12-08: a two-screen fusion scene needs ~52 flip frames (+640 B of anims) */
#define TYPE_CAP 192
#define RAIN_MAX 4
#define RAIN_COLS 48
#define RAIN_ROWS 32
#define RAIN_CHARS 48
typedef struct { int bind; uint8_t kind, on; uint16_t period, hold; uint32_t due; uint16_t len, shown; } anim_t;
enum { ANIM_BLINK = 1, ANIM_TYPING = 2, ANIM_FLIP = 3 };
typedef struct {
  lv_obj_t *o; uint8_t page, trail, nchars, cw, ch, turn; uint16_t period; uint16_t density; uint32_t due;
  uint32_t chars[RAIN_CHARS];
  int16_t head[RAIN_COLS]; uint8_t slow[RAIN_COLS], skip[RAIN_COLS];
  uint8_t cell[RAIN_COLS * RAIN_ROWS];
  uint8_t block[(RAIN_COLS * RAIN_ROWS + 7) / 8];   /* cells under a widget drawn above the rain (rain_mask) */
} rain_t;
static anim_t anims[ANIM_MAX];
static int anim_n, rain_n;
BIG(char, type_buf, ANIM_MAX * TYPE_CAP);
BIG(rain_t, rains, RAIN_MAX);
static lv_timer_t *anim_timer;
static uint32_t rng = 0x2545F491u;
static uint32_t rnd(void) { rng ^= rng << 13; rng ^= rng >> 17; rng ^= rng << 5; return rng; }
static int due(uint32_t now, uint32_t at) { return (int32_t) (now - at) >= 0; }

/* the first n letters of a UTF-8 text, never cut inside a letter */
static uint16_t utf8_next(const char *t, uint16_t i, uint16_t len) {
  if (i >= len) return len;
  i++;
  while (i < len && ((uint8_t) t[i] & 0xC0) == 0x80) i++;
  return i;
}
static void typing_show(anim_t *a, lv_obj_t *o) {
  char tmp[TYPE_CAP];
  memcpy(tmp, type_buf + (a - anims) * TYPE_CAP, a->shown);
  tmp[a->shown] = 0;
  if (strcmp(lv_label_get_text(o), tmp) != 0) lv_label_set_text(o, tmp);
}

/* one UTF-8 letter at *i (bounds-checked; a broken byte counts as itself) */
static uint32_t utf8_get(const char *t, uint32_t *i, uint32_t len) {
  const uint8_t *p = (const uint8_t *) t + *i;
  uint32_t n = len - *i, u = p[0];
  int k = u >= 0xF0 ? 3 : u >= 0xE0 ? 2 : u >= 0xC0 ? 1 : 0;
  if ((uint32_t) k >= n) k = 0;
  if (k) {
    u &= 0x3F >> k;
    for (int j = 1; j <= k; j++) {
      if ((p[j] & 0xC0) != 0x80) { *i += 1; return p[0]; }
      u = (u << 6) | (p[j] & 0x3F);
    }
  }
  *i += (uint32_t) k + 1;
  return u;
}
static void rain_spawn(rain_t *r, int c, int rows, int first) {
  r->slow[c] = rnd() % 3 == 0;   /* a third of the columns fall at half speed */
  r->head[c] = first ? (int16_t) (rnd() % rows) : (int16_t) -(int) (rnd() % (rows / 2 + 1));
}
static void rain_grid(rain_t *r, int *cols, int *rows) {
  if (!r->cw) { *cols = *rows = 0; return; }
  *cols = lv_obj_get_content_width(r->o) / r->cw;
  *rows = lv_obj_get_content_height(r->o) / r->ch;
  if (*cols > RAIN_COLS) *cols = RAIN_COLS;
  if (*rows > RAIN_ROWS) *rows = RAIN_ROWS;
}
static void rain_mask(rain_t *r, int cols, int rows);
/* sizes come from the font and the laid-out box: known at the first draw or step, not at build */
static void rain_init(rain_t *r) {
  if (r->cw) return;
  const lv_font_t *f = lv_obj_get_style_text_font(r->o, 0);
  int w = 0;
  for (int k = 0; k < r->nchars; k++) { int g = (int) lv_font_get_glyph_width(f, r->chars[k], 0); if (g > w) w = g; }
  r->cw = (uint8_t) (w < 4 ? 4 : w > 60 ? 60 : w + 1);
  int h = lv_font_get_line_height(f);
  r->ch = (uint8_t) (h < 6 ? 6 : h > 80 ? 80 : h);
  int cols, rows;
  rain_grid(r, &cols, &rows);
  if (cols <= 0 || rows <= 0) { r->cw = 0; return; }   /* not laid out yet: try again next time */
  for (int c = 0; c < cols; c++) {
    if ((int) (rnd() % 1000) < r->density) rain_spawn(r, c, rows, 1); else r->head[c] = (int16_t) (rows + r->trail);
    for (int k = 0; k < rows; k++) r->cell[c * RAIN_ROWS + k] = (uint8_t) (rnd() % r->nchars);
  }
  rain_mask(r, cols, rows);
}
/* A step changes few cells: the new head, the old head (now trail), the cell that turns dim and
 * the one that leaves. Only those cells are redrawn, never the whole box: a full redraw costs
 * ~140 ms on the board, and LVGL redraws the whole screen once it has more than 32 dirty areas. */
#define RAIN_DIM 2   /* the last letters of a trail are dim */
/* What a redraw costs on NC-901 (measured): every dirty area costs ~3..4 ms on top of its pixels
 * (LVGL rotates the screen in software), and while LVGL redraws nothing else runs: no touch, no
 * sensors. A refresh of 22 areas took 89 ms and taps got lost. So a rain step moves only a slice
 * of its columns (2 small areas each: head end, tail end), at most rain_frame areas per refresh,
 * and the slices take turns; each column still falls at the speed the design asked for. The
 * firmware slows every rain down when the screen gets busy (engine_anim_slow: 100 = the speed the
 * design asked for, 200 = half of it). */
static int rain_frame = 6;   /* areas a rain may dirty per refresh: 6, up to 10 while the screen is quiet (engine_anim_frame) */
static int rain_slow = 100;
static uint32_t rain_area_count;   /* areas dirtied so far: the firmware reports the rate */
static int fdiv(int x, int d) { return x >= 0 ? x / d : -((-x + d - 1) / d); }
static int rain_blocked(const rain_t *r, int c, int row) { int k = c * RAIN_ROWS + row; return (r->block[k >> 3] >> (k & 7)) & 1; }
/* Rain flows AROUND the widgets drawn above it (later children of its page: text, buttons, the sponsor logos):
 * it never draws in a cell they cover and never dirties one. So a rain step never makes the text above it
 * redraw (one redraw of the big number costs more than a dozen rain cells), and the text stays readable.
 * Worked out again every round: typed text grows, values change width, "when" hides and shows widgets. */
static void rain_mask(rain_t *r, int cols, int rows) {
  memset(r->block, 0, sizeof(r->block));
  lv_obj_t *par = lv_obj_get_parent(r->o);
  if (!par) return;
  lv_area_t a;
  lv_obj_get_content_coords(r->o, &a);
  int32_t n = (int32_t) lv_obj_get_child_count(par);
  for (int32_t i = lv_obj_get_index(r->o) + 1; i < n; i++) {
    lv_obj_t *s = lv_obj_get_child(par, i);
    if (!s || lv_obj_has_flag(s, LV_OBJ_FLAG_HIDDEN)) continue;
    int other_rain = 0;
    for (int k = 0; k < rain_n; k++) if (rains[k].o == s) other_rain = 1;
    if (other_rain) continue;
    lv_area_t b;
    lv_obj_get_coords(s, &b);
    int c0 = fdiv(b.x1 - a.x1, r->cw), c1 = fdiv(b.x2 - a.x1, r->cw), r0 = fdiv(b.y1 - a.y1, r->ch), r1 = fdiv(b.y2 - a.y1, r->ch);
    if (c0 < 0) c0 = 0;
    if (r0 < 0) r0 = 0;
    if (c1 >= cols) c1 = cols - 1;
    if (r1 >= rows) r1 = rows - 1;
    for (int c = c0; c <= c1; c++)
      for (int row = r0; row <= r1; row++) { int k = c * RAIN_ROWS + row; r->block[k >> 3] |= (uint8_t) (1u << (k & 7)); }
  }
}
static void rain_inval(rain_t *r, int c, int row0, int row1) {
  lv_area_t a;
  lv_obj_get_content_coords(r->o, &a);
  a.x1 += c * r->cw;
  a.x2 = a.x1 + r->cw - 1;
  a.y2 = a.y1 + (row1 + 1) * r->ch - 1;
  a.y1 += row0 * r->ch;
  lv_obj_invalidate_area(r->o, &a);
  rain_area_count++;
}
static void rain_cells(rain_t *r, int c, int row0, int row1, int rows) {   /* column c, rows row0..row1, around blocked cells */
  if (row0 < 0) row0 = 0;
  if (row1 >= rows) row1 = rows - 1;
  int run = -1;
  for (int row = row0; row <= row1 + 1; row++) {
    int open = row <= row1 && !rain_blocked(r, c, row);
    if (open && run < 0) run = row;
    if (!open && run >= 0) { rain_inval(r, c, run, row - 1); run = -1; }
  }
}
static int rain_slices(rain_t *r) {   /* how many turns it takes to move every column once */
  int cols, rows;
  rain_grid(r, &cols, &rows);
  return cols <= 0 ? 1 : (2 * cols + rain_frame - 1) / rain_frame;
}
static void rain_step(rain_t *r, int slices) {
  int cols, rows;
  rain_grid(r, &cols, &rows);
  if (cols <= 0 || rows <= 0) return;
  int turn = r->turn % slices;
  r->turn = (uint8_t) ((turn + 1) % slices);
  if (turn == 0) rain_mask(r, cols, rows);   /* once a round: what lies above the rain now */
  for (int c = turn; c < cols; c += slices) {
    if (r->skip[c]) { r->skip[c]--; continue; }
    r->skip[c] = r->slow[c];
    int h = r->head[c];
    if (h - r->trail >= rows) {   /* fallen out: start again, more often when dense */
      if ((int) (rnd() % 1000) < r->density / 4) rain_spawn(r, c, rows, 0);
      continue;
    }
    h = ++r->head[c];
    if (h >= 0 && h < rows) r->cell[c * RAIN_ROWS + h] = (uint8_t) (rnd() % r->nchars);
    rain_cells(r, c, h - 1, h, rows);                                 /* new head + old head (now trail colour) */
    rain_cells(r, c, h - r->trail, h - (r->trail - RAIN_DIM), rows);  /* the one that leaves + the one that turns dim */
  }
  if (turn == 0) {   /* flicker: one letter of a trail changes, once per full round */
    int c = (int) (rnd() % cols), row = r->head[c] - 1 - (int) (rnd() % r->trail);
    if (row >= 0 && row < rows) {
      r->cell[c * RAIN_ROWS + row] = (uint8_t) (rnd() % r->nchars);
      rain_cells(r, c, row, row, rows);
    }
  }
}
static int utf8_put(char *o, uint32_t u) {
  if (u < 0x80) { o[0] = (char) u; return 1; }
  if (u < 0x800) { o[0] = (char) (0xC0 | (u >> 6)); o[1] = (char) (0x80 | (u & 0x3F)); return 2; }
  if (u < 0x10000) { o[0] = (char) (0xE0 | (u >> 12)); o[1] = (char) (0x80 | ((u >> 6) & 0x3F)); o[2] = (char) (0x80 | (u & 0x3F)); return 3; }
  o[0] = (char) (0xF0 | (u >> 18)); o[1] = (char) (0x80 | ((u >> 12) & 0x3F)); o[2] = (char) (0x80 | ((u >> 6) & 0x3F)); o[3] = (char) (0x80 | (u & 0x3F));
  return 4;
}
/* the colour behind the rain: the first parent with a solid fill (the page always has one) */
static lv_color_t rain_behind(lv_obj_t *o) {
  for (lv_obj_t *p = o; p; p = lv_obj_get_parent(p))
    if (lv_obj_get_style_bg_opa(p, 0) >= LV_OPA_COVER) return lv_obj_get_style_bg_color(p, 0);
  return lv_color_black();
}
/* One draw task per column (a few lines of recoloured text), only the rows LVGL is redrawing. */
static void rain_draw(lv_event_t *e) {
  rain_t *r = (rain_t *) lv_event_get_user_data(e);
  lv_layer_t *layer = lv_event_get_layer(e);
  rain_init(r);
  int cols, rows;
  rain_grid(r, &cols, &rows);
  if (cols <= 0 || rows <= 0) return;
  lv_area_t a;
  lv_obj_get_content_coords(r->o, &a);
  const lv_area_t *clip = &layer->_clip_area;
  lv_color_t base = lv_obj_get_style_text_color(r->o, 0);
  lv_color_t head = lv_color_mix(lv_color_white(), base, 170), dim = lv_color_mix(base, rain_behind(r->o), 110);
  uint32_t hc[3] = { lv_color_to_u32(head) & 0xFFFFFF, lv_color_to_u32(base) & 0xFFFFFF, lv_color_to_u32(dim) & 0xFFFFFF };
  lv_draw_label_dsc_t d;
  lv_draw_label_dsc_init(&d);
  d.font = lv_obj_get_style_text_font(r->o, 0);
  d.color = base;
  d.flag = LV_TEXT_FLAG_RECOLOR | LV_TEXT_FLAG_EXPAND;   /* one letter a line: never wrap */
  d.text_local = 1;
  int r0 = (clip->y1 - a.y1) / r->ch, r1 = (clip->y2 - a.y1) / r->ch;
  int c0 = (clip->x1 - a.x1) / r->cw, c1 = (clip->x2 - a.x1) / r->cw;
  if (c0 < 0) c0 = 0;
  if (c1 >= cols) c1 = cols - 1;
  char buf[RAIN_ROWS * 16 + 1];
  for (int c = c0; c <= c1; c++) {
    int top = r->head[c] - r->trail + 1, bot = r->head[c];
    if (top < r0) top = r0;
    if (top < 0) top = 0;
    if (bot > r1) bot = r1;
    if (bot >= rows) bot = rows - 1;
    if (top > bot) continue;
    int n = 0, open = 0;
    for (int row = top; row <= bot; row++) open |= !rain_blocked(r, c, row);
    if (!open) continue;
    for (int row = top; row <= bot; row++) {
      if (rain_blocked(r, c, row)) { buf[n++] = ' '; if (row < bot) buf[n++] = '\n'; continue; }   /* under a widget: nothing */
      int k = r->head[c] - row;
      int lvl = k == 0 ? 0 : k >= r->trail - RAIN_DIM ? 2 : 1;
      n += lv_snprintf(buf + n, 9, "#%06x ", (unsigned) hc[lvl]);
      n += utf8_put(buf + n, r->chars[r->cell[c * RAIN_ROWS + row]]);
      buf[n++] = '#';
      if (row < bot) buf[n++] = '\n';
    }
    buf[n] = 0;
    d.text = buf;
    lv_area_t t = { a.x1 + c * r->cw, a.y1 + top * r->ch, a.x1 + c * r->cw + r->cw + 8, a.y1 + (bot + 1) * r->ch - 1 };
    lv_draw_label(layer, &d, &t);
  }
}
static int rain_add(lv_obj_t *o, int n) {
  if (rain_n >= RAIN_MAX) { fail("too many rain widgets (max 4)", ""); return 0; }
  rain_t *r = &rains[rain_n++];
  memset(r, 0, sizeof(*r));
  r->o = o;
  r->page = (uint8_t) (page_n - 1);
  r->trail = (uint8_t) jnum(n, "trail", 8, 2, 16);
  r->period = (uint16_t) (1000 / jnum(n, "speed", 10, 2, 20));
  r->density = (uint16_t) (jnum(n, "density", 0.6f, 0, 1) * 1000);
  const char *t = jstr(n, "chars", "0123456789ABCDEF<>=+*:");
  if (!t[0]) t = "01";
  uint32_t i = 0, len = (uint32_t) strlen(t);
  while (i < len && r->nchars < RAIN_CHARS) {
    uint32_t u = utf8_get(t, &i, len);
    if (u > ' ' && u != '#') r->chars[r->nchars++] = u;   /* '#' is the recolour marker */
  }
  if (!r->nchars) r->chars[r->nchars++] = '0';
  lv_obj_add_event_cb(o, rain_draw, LV_EVENT_DRAW_MAIN_END, r);
  return 1;
}
