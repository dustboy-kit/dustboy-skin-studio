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
typedef struct { uint8_t type; int32_t child, next; const char *key; const char *str; float num; } jn_t;
#define JN_MAX 3000
#define JS_MAX 32768
#define J_DEPTH 24
BIG(jn_t, jt, JN_MAX);
static int jn_count;
BIG(char, js, JS_MAX);
static int js_len;
static const char *jp, *jend;

static void jws(void) { while (jp < jend && (*jp == ' ' || *jp == '\n' || *jp == '\r' || *jp == '\t')) jp++; }
static int jnew(uint8_t t) {
  if (jn_count >= JN_MAX) { fail("design too big (nodes)", ""); return -1; }
  jt[jn_count] = (jn_t) { t, -1, -1, NULL, NULL, 0 };
  return jn_count++;
}
static void jput(uint32_t c) {   /* UTF-8 encode into the string arena */
  char b[4]; int n;
  if (c < 0x80) { b[0] = (char) c; n = 1; }
  else if (c < 0x800) { b[0] = (char) (0xC0 | (c >> 6)); b[1] = (char) (0x80 | (c & 63)); n = 2; }
  else if (c < 0x10000) { b[0] = (char) (0xE0 | (c >> 12)); b[1] = (char) (0x80 | ((c >> 6) & 63)); b[2] = (char) (0x80 | (c & 63)); n = 3; }
  else { b[0] = (char) (0xF0 | (c >> 18)); b[1] = (char) (0x80 | ((c >> 12) & 63)); b[2] = (char) (0x80 | ((c >> 6) & 63)); b[3] = (char) (0x80 | (c & 63)); n = 4; }
  if (js_len + n >= JS_MAX) { fail("design too big (text)", ""); return; }
  memcpy(js + js_len, b, n);
  js_len += n;
}
static int hex4(uint32_t *out) {
  if (jend - jp < 4) return 0;
  uint32_t v = 0;
  for (int i = 0; i < 4; i++) {
    char c = jp[i]; v <<= 4;
    if (c >= '0' && c <= '9') v |= c - '0'; else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10;
    else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10; else return 0;
  }
  jp += 4; *out = v; return 1;
}
static const char *jstring(void) {   /* jp at opening quote */
  jp++;
  int start = js_len;
  while (jp < jend && *jp != '"') {
    if (err[0]) return NULL;
    if ((unsigned char) *jp < 0x20) { fail("design: control char in string", ""); return NULL; }
    if (*jp != '\\') {   /* raw byte (UTF-8 passes through unchanged) */
      if (js_len + 1 >= JS_MAX) { fail("design too big (text)", ""); return NULL; }
      js[js_len++] = *jp++;
      continue;
    }
    if (++jp >= jend) break;
    char e = *jp++;
    uint32_t u;
    switch (e) {
      case '"': jput('"'); break; case '\\': jput('\\'); break; case '/': jput('/'); break;
      case 'b': jput(8); break; case 'f': jput(12); break; case 'n': jput('\n'); break;
      case 'r': jput('\r'); break; case 't': jput('\t'); break;
      case 'u':
        if (!hex4(&u)) { fail("design: bad \\u escape", ""); return NULL; }
        if (u >= 0xD800 && u < 0xDC00 && jend - jp >= 6 && jp[0] == '\\' && jp[1] == 'u') {
          uint32_t lo; jp += 2;
          if (!hex4(&lo) || lo < 0xDC00 || lo > 0xDFFF) { fail("design: bad surrogate", ""); return NULL; }
          u = 0x10000 + ((u - 0xD800) << 10) + (lo - 0xDC00);
        }
        jput(u); break;
      default: fail("design: bad escape", ""); return NULL;
    }
  }
  if (jp >= jend) { fail("design: unterminated string", ""); return NULL; }
  jp++;
  if (js_len >= JS_MAX) { fail("design too big (text)", ""); return NULL; }
  js[js_len++] = 0;
  return js + start;
}
static int jvalue(int depth) {
  if (depth > J_DEPTH) { fail("design nested too deep", ""); return -1; }
  jws();
  if (jp >= jend || err[0]) { fail("design: unexpected end", ""); return -1; }
  char c = *jp;
  if (c == '{' || c == '[') {
    int obj = c == '{', n = jnew(obj ? J_OBJ : J_ARR), last = -1;
    if (n < 0) return -1;
    jp++; jws();
    if (jp < jend && *jp == (obj ? '}' : ']')) { jp++; return n; }
    for (;;) {
      const char *key = NULL;
      if (obj) {
        jws();
        if (jp >= jend || *jp != '"') { fail("design: expected key", ""); return -1; }
        if (!(key = jstring())) return -1;
        jws();
        if (jp >= jend || *jp != ':') { fail("design: expected ':'", ""); return -1; }
        jp++;
      }
      int v = jvalue(depth + 1);
      if (v < 0) return -1;
      jt[v].key = key;
      if (last < 0) jt[n].child = v; else jt[last].next = v;
      last = v;
      jws();
      if (jp < jend && *jp == ',') { jp++; continue; }
      if (jp < jend && *jp == (obj ? '}' : ']')) { jp++; return n; }
      fail("design: expected ',' or end", ""); return -1;
    }
  }
  if (c == '"') { int n = jnew(J_STR); if (n < 0) return -1; jt[n].str = jstring(); return jt[n].str ? n : -1; }
  if (jend - jp >= 4 && memcmp(jp, "true", 4) == 0) { int n = jnew(J_BOOL); jp += 4; if (n >= 0) jt[n].num = 1; return n; }
  if (jend - jp >= 5 && memcmp(jp, "false", 5) == 0) { int n = jnew(J_BOOL); jp += 5; return n; }
  if (jend - jp >= 4 && memcmp(jp, "null", 4) == 0) { int n = jnew(J_NULL); jp += 4; return n; }
  if (c == '-' || (c >= '0' && c <= '9')) {   /* small strtod: sign, int, frac, exp */
    float sign = 1, v = 0, scale = 1; int ex = 0, exs = 1;
    if (*jp == '-') { sign = -1; jp++; }
    while (jp < jend && *jp >= '0' && *jp <= '9') { if (v < 1e9f) v = v * 10 + (*jp - '0'); jp++; }
    if (jp < jend && *jp == '.') { jp++; while (jp < jend && *jp >= '0' && *jp <= '9') { scale /= 10; v += (*jp - '0') * scale; jp++; } }
    if (jp < jend && (*jp == 'e' || *jp == 'E')) {
      jp++; if (jp < jend && (*jp == '+' || *jp == '-')) { if (*jp == '-') exs = -1; jp++; }
      while (jp < jend && *jp >= '0' && *jp <= '9') { if (ex < 40) ex = ex * 10 + (*jp - '0'); jp++; }
    }
    while (ex-- > 0) v = exs > 0 ? v * 10 : v / 10;
    int n = jnew(J_NUM); if (n >= 0) jt[n].num = sign * v; return n;
  }
  fail("design: unexpected character", ""); return -1;
}
static int jget(int o, const char *key) {
  if (o < 0 || jt[o].type != J_OBJ) return -1;
  for (int c = jt[o].child; c >= 0; c = jt[c].next) if (jt[c].key && strcmp(jt[c].key, key) == 0) return c;
  return -1;
}
static float jnum(int o, const char *key, float def, float lo, float hi) {
  int c = jget(o, key);
  if (c < 0 || (jt[c].type != J_NUM && jt[c].type != J_BOOL)) return def;
  float v = jt[c].num;
  return v < lo ? lo : v > hi ? hi : v;
}
static const char *jstr(int o, const char *key, const char *def) {
  int c = jget(o, key);
  return (c >= 0 && jt[c].type == J_STR) ? jt[c].str : def;
}
#define JFOR(c, arr) for (int c = ((arr) >= 0 && jt[arr].type == J_ARR) ? jt[arr].child : -1; c >= 0; c = jt[c].next)

/* ------------------------------------------------------------------ design model */
static int root = -1, parsed = 0;
static const uint32_t band_color0[5] = { 0x3BCCFF, 0x92D050, 0xFFFF00, 0xFFA200, 0xFF3A37 };
static const char *const band_th0[5] = { "ดีมาก", "ดี", "ปานกลาง", "เริ่มมีผลกระทบ", "มีผลกระทบ" };
static const char *const band_en0[5] = { "Excellent", "Good", "Moderate", "Unhealthy", "Very Unhealthy" };
static const float band_lim0[4] = { 15, 25, 37.5f, 75 };
static uint32_t band_color[5] = { 0x3BCCFF, 0x92D050, 0xFFFF00, 0xFFA200, 0xFF3A37 };
static const char *band_th[5] = { "ดีมาก", "ดี", "ปานกลาง", "เริ่มมีผลกระทบ", "มีผลกระทบ" };
static const char *band_en[5] = { "Excellent", "Good", "Moderate", "Unhealthy", "Very Unhealthy" };
static float band_lim[4] = { 15, 25, 37.5f, 75 };

static int parse_design(void) {
  if (parsed) return root >= 0;
  parsed = 1;
  if (!bundle_open()) return 0;
  jp = design_src; jend = design_src + design_len;
  jn_count = 0; js_len = 0;
  root = jvalue(0);
  if (root >= 0) { jws(); if (jp != jend) { fail("design: extra data after JSON", ""); root = -1; } }
  if (root >= 0 && jt[root].type != J_OBJ) { fail("design must be a JSON object", ""); root = -1; }
  if (root < 0) return 0;
  int b = jget(root, "bands");
  if (b >= 0) {
    int i = 0;
    JFOR(c, jget(b, "colors")) if (i < 5 && jt[c].type == J_STR && jt[c].str[0] == '#') band_color[i++] = (uint32_t) strtoul_hex(jt[c].str + 1);
    i = 0; JFOR(c, jget(b, "names_th")) if (i < 5 && jt[c].type == J_STR) band_th[i++] = jt[c].str;
    i = 0; JFOR(c, jget(b, "names_en")) if (i < 5 && jt[c].type == J_STR) band_en[i++] = jt[c].str;
    i = 0; JFOR(c, jget(b, "limits")) if (i < 4 && jt[c].type == J_NUM) band_lim[i++] = jt[c].num;
  }
  return 1;
}

/* JSON-escaped info for the host: {"name","version","author","title","engine"} */
static char info[512];
static void info_add(int *n, const char *key, const char *v) {
  int m = *n;
  const char *pre = m > 1 ? ",\"" : "\"";
  for (const char *s = pre; *s && m < 480; s++) info[m++] = *s;
  for (const char *s = key; *s && m < 480; s++) info[m++] = *s;
  for (const char *s = "\":\""; *s && m < 480; s++) info[m++] = *s;
  for (const char *s = v; *s && m < 480; s++) {
    unsigned char ch = (unsigned char) *s;
    if (ch == '"' || ch == '\\') { info[m++] = '\\'; info[m++] = (char) ch; }
    else if (ch >= 0x20) info[m++] = (char) ch;
  }
  if (m < 500) info[m++] = '"';
  info[m] = 0; *n = m;
}
const char *ui_info(void) {
  int n = 1;
  info[0] = '{'; info[1] = 0;
  if (parse_design()) {
    info_add(&n, "name", jstr(root, "name", "studio-skin"));
    info_add(&n, "version", jstr(root, "version", "0.0.0"));
    info_add(&n, "author", jstr(root, "author", "unknown"));
    info_add(&n, "title", jstr(root, "title", jstr(root, "name", "Studio skin")));
  } else {
    info_add(&n, "name", "engine");
    info_add(&n, "version", "1.0.0");
    info_add(&n, "author", "DustBoy");
    info_add(&n, "title", "NC28 skin engine (no design)");
  }
  info_add(&n, "engine", "1");
  info[n++] = '}'; info[n] = 0;
  return info;
}

/* ------------------------------------------------------------------ helpers */
static uint32_t strtoul_hex(const char *s) {
  uint32_t v = 0;
  for (int i = 0; i < 6 && s[i]; i++) {
    char c = s[i]; v <<= 4;
    if (c >= '0' && c <= '9') v |= c - '0'; else if (c >= 'a' && c <= 'f') v |= c - 'a' + 10;
    else if (c >= 'A' && c <= 'F') v |= c - 'A' + 10;
  }
  return v;
}

static const nc28_state_t *st;
static int cur_band(void) {
  float pm = st ? st->num[NC28_K_PM25] : NAN;
  if (isnan(pm)) return -1;
  for (int i = 0; i < 4; i++) if (pm <= band_lim[i]) return i;
  return 4;
}

/* "#RRGGBB", "band" (current band), "band1".."band5", "$name" (design palette) */
static int color_of(const char *s, uint32_t *out) {
  if (!s) return 0;
  if (s[0] == '#') { *out = strtoul_hex(s + 1); return 1; }
  if (strcmp(s, "band") == 0) {   /* no reading yet: neutral grey, never "Excellent" blue */
    int b = cur_band(); *out = b < 0 ? 0x9AA5AE : band_color[b]; return 1;
  }
  if (strncmp(s, "band", 4) == 0 && s[4] >= '1' && s[4] <= '5' && !s[5]) { *out = band_color[s[4] - '1']; return 1; }
  if (s[0] == '$' && root >= 0) {
    const char *v = jstr(jget(root, "palette"), s + 1, NULL);
    if (v && v[0] == '#') { *out = strtoul_hex(v + 1); return 1; }
  }
  return 0;
}

/* dependencies: bit k = NC28_K_k, bit 16+k = string k */
static uint32_t deps_of_text(const char *t) {
  uint32_t d = 0;
  if (!t) return 0;
  if (strstr(t, "{pm25") || strstr(t, "{band")) d |= 1u << NC28_K_PM25;
  if (strstr(t, "{pm10")) d |= 1u << NC28_K_PM10;
  if (strstr(t, "{temp")) d |= 1u << NC28_K_TEMP;
  if (strstr(t, "{hum")) d |= 1u << NC28_K_HUM;
  if (strstr(t, "{rssi")) d |= 1u << NC28_K_RSSI;
  if (strstr(t, "{clock")) d |= (1u << NC28_K_WIFI) | (1u << NC28_K_AP_COUNTDOWN) | (1u << NC28_K_HOUR) | (1u << NC28_K_MINUTE);
  if (strstr(t, "{device")) d |= 1u << (16 + NC28_S_DEVICE);
  if (strstr(t, "{version")) d |= 1u << (16 + NC28_S_VERSION);
  if (strstr(t, "{ip")) d |= 1u << (16 + NC28_S_IP);
  return d;
}
static uint32_t deps_of_cond(const char *c) {
  if (!c) return 0;
  if (!strncmp(c, "band", 4) || !strncmp(c, "pm25", 4)) return 1u << NC28_K_PM25;
  if (!strncmp(c, "wifi", 4)) return 1u << NC28_K_WIFI;
  if (!strncmp(c, "pm10", 4)) return 1u << NC28_K_PM10;
  if (!strncmp(c, "temp", 4)) return 1u << NC28_K_TEMP;
  if (!strncmp(c, "hum", 3)) return 1u << NC28_K_HUM;
  if (!strncmp(c, "hour", 4)) return 1u << NC28_K_HOUR;
  return 0;
}
/* "band==2", "wifi!=1", "pm25>=75", "nodata" */
static int cond_true(const char *c) {
  if (!c) return 0;
  if (!strcmp(c, "nodata")) return isnan(st->num[NC28_K_PM25]);
  float lhs; int k = 0;
  if (!strncmp(c, "band", 4)) { lhs = (float) (cur_band() + 1); k = 4; }   /* bands are 1..5, 0 = no data */
  else if (!strncmp(c, "wifi", 4)) { lhs = isnan(st->num[NC28_K_WIFI]) ? 1 : st->num[NC28_K_WIFI]; k = 4; }
  else if (!strncmp(c, "pm25", 4)) { lhs = st->num[NC28_K_PM25]; k = 4; }
  else if (!strncmp(c, "pm10", 4)) { lhs = st->num[NC28_K_PM10]; k = 4; }
  else if (!strncmp(c, "temp", 4)) { lhs = st->num[NC28_K_TEMP]; k = 4; }
  else if (!strncmp(c, "hour", 4)) { lhs = st->num[NC28_K_HOUR]; k = 4; }
  else if (!strncmp(c, "hum", 3)) { lhs = st->num[NC28_K_HUM]; k = 3; }
  else return 0;
  const char *o = c + k;
  int op; /* 0 == 1 != 2 < 3 <= 4 > 5 >= */
  if (o[0] == '=' && o[1] == '=') { op = 0; o += 2; } else if (o[0] == '!' && o[1] == '=') { op = 1; o += 2; }
  else if (o[0] == '<' && o[1] == '=') { op = 3; o += 2; } else if (o[0] == '>' && o[1] == '=') { op = 5; o += 2; }
  else if (o[0] == '<') { op = 2; o++; } else if (o[0] == '>') { op = 4; o++; } else return 0;
  float rhs = 0, sc = 0; int neg = 0;
  if (*o == '-') { neg = 1; o++; }
  for (; *o; o++) {
    if (*o == '.') { sc = 1; continue; }
    if (*o < '0' || *o > '9') return 0;
    if (sc) { sc /= 10; rhs += (*o - '0') * sc; } else rhs = rhs * 10 + (*o - '0');
  }
  if (neg) rhs = -rhs;
  if (isnan(lhs)) return op == 1;
  switch (op) { case 0: return lhs == rhs; case 1: return lhs != rhs; case 2: return lhs < rhs;
    case 3: return lhs <= rhs; case 4: return lhs > rhs; default: return lhs >= rhs; }
}

/* template: {pm25} {pm10} {temp} {temp.1} {hum} {rssi} {band} {band_th} {band_en} {clock} {device} {version} {ip} */
static void fmt_num(char *out, int cap, float v, int dec) {
  if (isnan(v)) { lv_snprintf(out, cap, "-"); return; }
  if (dec) { int t = (int) roundf(v * 10); lv_snprintf(out, cap, "%s%d.%d", t < 0 ? "-" : "", (t < 0 ? -t : t) / 10, (t < 0 ? -t : t) % 10); }
  else lv_snprintf(out, cap, "%d", (int) roundf(v));
}
static void render_text(const char *t, char *out, int cap) {
  int n = 0;
  const float *v = st->num;
  while (*t && n < cap - 1) {
    if (*t != '{') { out[n++] = *t++; continue; }
    const char *e = strchr(t, '}');
    if (!e || e - t > 16) { out[n++] = *t++; continue; }
    char key[18]; int kl = (int) (e - t - 1);
    memcpy(key, t + 1, kl); key[kl] = 0;
    char buf[64]; buf[0] = 0;
    int b = cur_band();
    if (!strcmp(key, "pm25")) fmt_num(buf, 64, v[NC28_K_PM25], 0);
    else if (!strcmp(key, "pm10")) fmt_num(buf, 64, v[NC28_K_PM10], 0);
    else if (!strcmp(key, "temp")) fmt_num(buf, 64, v[NC28_K_TEMP], 0);
    else if (!strcmp(key, "temp.1")) fmt_num(buf, 64, v[NC28_K_TEMP], 1);
    else if (!strcmp(key, "hum")) fmt_num(buf, 64, v[NC28_K_HUM], 0);
    else if (!strcmp(key, "rssi")) fmt_num(buf, 64, v[NC28_K_RSSI], 0);
    else if (!strcmp(key, "band")) lv_snprintf(buf, 64, "%d", b + 1);
    else if (!strcmp(key, "band_th")) lv_snprintf(buf, 64, "%s", b < 0 ? "" : band_th[b]);
    else if (!strcmp(key, "band_en")) lv_snprintf(buf, 64, "%s", b < 0 ? "" : band_en[b]);
    else if (!strcmp(key, "device")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_DEVICE]);
    else if (!strcmp(key, "version")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_VERSION]);
    else if (!strcmp(key, "ip")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_IP]);
    else if (!strcmp(key, "clock")) {
      int wifi = isnan(v[NC28_K_WIFI]) ? 1 : (int) v[NC28_K_WIFI];
      int h = isnan(v[NC28_K_HOUR]) ? -1 : (int) v[NC28_K_HOUR], m = isnan(v[NC28_K_MINUTE]) ? 0 : (int) v[NC28_K_MINUTE];
      if (wifi == 2) lv_snprintf(buf, 64, "AP");
      else if (wifi == 0) lv_snprintf(buf, 64, "%ds", isnan(v[NC28_K_AP_COUNTDOWN]) ? 0 : (int) v[NC28_K_AP_COUNTDOWN]);
      else if (h < 0 || h > 23 || m < 0 || m > 59) lv_snprintf(buf, 64, "--:--");
      else lv_snprintf(buf, 64, "%02d:%02d", h, m);
    } else { out[n++] = *t++; continue; }   /* unknown: keep the brace literally */
    for (const char *s = buf; *s && n < cap - 1; s++) out[n++] = *s;
    t = e + 1;
  }
  out[n] = 0;
}

/* ------------------------------------------------------------------ widgets */
#define W_MAX 400
#define PAGE_MAX 12
typedef struct { lv_obj_t *o; int node; uint32_t deps; uint8_t is_text; uint8_t page; int8_t blink, typing; } bind_t;
BIG(bind_t, binds, W_MAX);
static int bind_n, widget_n;
static lv_obj_t *pages[PAGE_MAX];
static int page_node[PAGE_MAX], page_n, wake_page = -1;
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
 *   "typing_ms"  a text: appears one letter at a time each time its page is shown (20..1000 per letter)
 *   "typing_repeat_ms"  with typing_ms: once typed, wait this long, then type it again (300..60000)
 *   type "rain"  falling letters (digital rain) inside the widget's box: "chars", "color" (band works),
 *                "speed" rows a second (2..20), "density" 0..1, "trail" 2..16 letters.
 *                At most RAIN_MAX per design and RAIN_COLS x RAIN_ROWS letters each.
 * Only the page on screen moves; the rest of the design still redraws only when a value changes. */
#define ANIM_TICK_MS 50
#define ANIM_MAX 32
#define TYPE_CAP 192
#define RAIN_MAX 4
#define RAIN_COLS 48
#define RAIN_ROWS 32
#define RAIN_CHARS 48
typedef struct { int bind; uint8_t kind, on; uint16_t period, hold; uint32_t due; uint16_t len, shown; } anim_t;
enum { ANIM_BLINK = 1, ANIM_TYPING = 2 };
typedef struct {
  lv_obj_t *o; uint8_t page, trail, nchars, cw, ch, turn; uint16_t period; uint16_t density; uint32_t due;
  uint32_t chars[RAIN_CHARS];
  int16_t head[RAIN_COLS]; uint8_t slow[RAIN_COLS], skip[RAIN_COLS];
  uint8_t cell[RAIN_COLS * RAIN_ROWS];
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
}
/* A step changes few cells: the new head, the old head (now trail), the cell that turns dim and
 * the one that leaves. Only those cells are redrawn, never the whole box: a full redraw costs
 * ~140 ms on the board, and LVGL redraws the whole screen once it has more than 32 dirty areas. */
#define RAIN_DIM 2   /* the last letters of a trail are dim */
/* What a redraw costs on NC-901 (measured): every dirty area costs ~3..4 ms on top of its pixels
 * (LVGL rotates the screen in software), and while LVGL redraws nothing else runs: no touch, no
 * sensors. A refresh of 22 areas took 89 ms and taps got lost. So a rain step moves only a slice
 * of its columns (2 small areas each: head end, tail end), at most RAIN_FRAME areas per refresh,
 * and the slices take turns; each column still falls at the speed the design asked for. The
 * firmware slows every rain down when the screen gets busy (engine_anim_slow: 100 = the speed the
 * design asked for, 200 = half of it). */
#define RAIN_FRAME 6
static int rain_slow = 100;
static uint32_t rain_area_count;   /* areas dirtied so far: the firmware reports the rate */
static void rain_cells(rain_t *r, int c0, int c1, int row0, int row1, int rows) {   /* columns c0..c1, rows row0..row1 */
  if (row0 < 0) row0 = 0;
  if (row1 >= rows) row1 = rows - 1;
  if (row0 > row1) return;
  lv_area_t a;
  lv_obj_get_content_coords(r->o, &a);
  a.x2 = a.x1 + (c1 + 1) * r->cw - 1;
  a.x1 += c0 * r->cw;
  a.y2 = a.y1 + (row1 + 1) * r->ch - 1;
  a.y1 += row0 * r->ch;
  lv_obj_invalidate_area(r->o, &a);
  rain_area_count++;
}
static int rain_slices(rain_t *r) {   /* how many turns it takes to move every column once */
  int cols, rows;
  rain_grid(r, &cols, &rows);
  return cols <= 0 ? 1 : (2 * cols + RAIN_FRAME - 1) / RAIN_FRAME;
}
static void rain_step(rain_t *r, int slices) {
  int cols, rows;
  rain_grid(r, &cols, &rows);
  if (cols <= 0 || rows <= 0) return;
  int turn = r->turn % slices;
  r->turn = (uint8_t) ((turn + 1) % slices);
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
    rain_cells(r, c, c, h - 1, h, rows);                                 /* new head + old head (now trail colour) */
    rain_cells(r, c, c, h - r->trail, h - (r->trail - RAIN_DIM), rows);  /* the one that leaves + the one that turns dim */
  }
  if (turn == 0) {   /* flicker: one letter of a trail changes, once per full round */
    int c = (int) (rnd() % cols), row = r->head[c] - 1 - (int) (rnd() % r->trail);
    if (row >= 0 && row < rows) {
      r->cell[c * RAIN_ROWS + row] = (uint8_t) (rnd() % r->nchars);
      rain_cells(r, c, c, row, row, rows);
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
    int n = 0;
    for (int row = top; row <= bot; row++) {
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

static int page_shown;
static void anim_tick(lv_timer_t *t) {
  (void) t;
  uint32_t now = lv_tick_get();
  for (int i = 0; i < anim_n; i++) {
    anim_t *a = &anims[i];
    bind_t *b = &binds[a->bind];
    if (b->page != page_shown || !a->period || !due(now, a->due)) continue;
    a->due = now + a->period;
    if (a->kind == ANIM_BLINK) {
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
  if (anim_n >= ANIM_MAX) { fail("too many moving widgets (max 32)", ""); return -1; }
  anims[anim_n] = (anim_t) { bind, (uint8_t) kind, 1, 0, 0, 0, 0, 0 };
  return anim_n++;
}
/* a page comes on screen: its texts start typing again, its blinks start shown */
static void anim_page(int i) {
  uint32_t now = lv_tick_get();
  for (int k = 0; k < anim_n; k++) {
    anim_t *a = &anims[k];
    bind_t *b = &binds[a->bind];
    if (b->page != i) continue;
    a->due = now + a->period;
    if (a->kind == ANIM_TYPING) { a->shown = 0; typing_show(a, b->o); }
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
static void page_timeout(lv_timer_t *t) { (void) t; page_timer = NULL; show_page(0); }
static int page_index(const char *id) {
  for (int i = 0; i < page_n; i++) if (id && !strcmp(jstr(page_node[i], "id", ""), id)) return i;
  return -1;
}
static void go_page(int i) {
  show_page(i);
  int to = page_node[i] < 0 ? 4000 : (int) jnum(page_node[i], "timeout_ms", 0, 0, 600000);   /* <0: the engine's own wake page */
  if (i > 0 && to > 0) { page_timer = lv_timer_create(page_timeout, (uint32_t) to, NULL); lv_timer_set_repeat_count(page_timer, 1); }
}

static void on_click(lv_event_t *e) {
  int node = (int) (intptr_t) lv_event_get_user_data(e);
  const char *a = jstr(node, "on_click", "");
  if (!strcmp(a, "settings")) skin_emit(NC28_ACT_SETTINGS);
  else if (!strcmp(a, "home")) show_page(0);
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
  JFOR(c, jget(n, "when")) {
    if (!cond_true(jstr(c, "if", NULL))) continue;
    x = jnum(c, "x", x, -2000, 2000); y = jnum(c, "y", y, -2000, 2000);
    w = jnum(c, "w", w, -1, 640); h = jnum(c, "h", h, -1, 640);
    bw = jnum(c, "border_w", bw, 0, 50);
    bg = jstr(c, "bg", bg); col = jstr(c, "color", col); bc = jstr(c, "border_color", bc);
    txt = jstr(c, "text", txt);
    hidden = (int) jnum(c, "hidden", hidden, 0, 1);
    blink = jnum(c, "blink_ms", blink, 0, 5000);
  }
  if (b->blink >= 0) {
    anim_t *a = &anims[b->blink];
    uint16_t p = blink <= 0 ? 0 : blink < 150 ? 150 : (uint16_t) blink;
    if (p != a->period) {
      a->period = p;
      a->due = lv_tick_get() + p;
      a->on = 1;
      lv_obj_set_style_opa(o, LV_OPA_COVER, 0);
    }
  }
  if (w >= 0) lv_obj_set_width(o, (int32_t) w);
  if (h >= 0) lv_obj_set_height(o, (int32_t) h);
  lv_align_t al = align_of(jstr(n, "align", NULL));
  if (al != LV_ALIGN_DEFAULT) lv_obj_align(o, al, (int32_t) x, (int32_t) y);
  else lv_obj_set_pos(o, (int32_t) x, (int32_t) y);
  uint32_t c;
  if (color_of(bg, &c)) { lv_obj_set_style_bg_color(o, lv_color_hex(c), 0); lv_obj_set_style_bg_opa(o, (lv_opa_t) jnum(n, "bg_opa", 255, 0, 255), 0); }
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
    if (++widget_n > W_MAX) { fail("too many widgets (max 400)", ""); return; }
    const char *type = jstr(n, "type", "box");
    lv_obj_t *o;
    int is_text = 0;
    if (!strcmp(type, "text")) {
      o = lv_label_create(parent);
      lv_label_set_text(o, "");
      is_text = 1;
      const char *ta = jstr(n, "text_align", NULL);
      if (ta) lv_obj_set_style_text_align(o, !strcmp(ta, "center") ? LV_TEXT_ALIGN_CENTER : !strcmp(ta, "right") ? LV_TEXT_ALIGN_RIGHT : LV_TEXT_ALIGN_LEFT, 0);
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
    JFOR(c, jget(n, "when")) { b->deps |= deps_of_cond(jstr(c, "if", NULL)) | deps_of_text(jstr(c, "text", NULL)); }
    build(o, jget(n, "children"), depth + 1);
  }
}

/* ------------------------------------------------------------------ sponsor logos
 * Every page shows the sponsors' logos, top left, on a white plate. The engine adds them itself
 * after the design's widgets, so they are drawn on top; the picture is compiled in
 * (sponsor_logos.inc), not taken from the bundle. A design cannot remove, cover or replace them. */
#include "sponsor_logos.inc"
#define SPONSOR_X 6
#define SPONSOR_Y 6
static lv_image_dsc_t sponsor_dsc;
static void sponsor_badge(lv_obj_t *page) {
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
    if (page_n >= PAGE_MAX) { fail("too many pages (max 12)", ""); break; }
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
  bind_n = widget_n = page_n = 0; wake_page = -1; page_shown = 0;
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
uint32_t engine_anim_areas(void) { return rain_area_count; }
#endif
