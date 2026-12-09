/* engine_json.inc: part of engine_core.c (the design file read: a small JSON reader, the bands, the design's info). Not compiled on its own:
 * engine_core.c includes it at this place, so the engine is still one C file. */
typedef struct { uint8_t type; int32_t child, next; const char *key; const char *str; float num; } jn_t;
#ifndef JN_MAX
#define JN_MAX 3000
#endif
#ifndef JS_MAX
#define JS_MAX 32768
#endif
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
static const uint32_t band_color0[5] = { 0x00BFF3, 0x00A651, 0xFDC04E, 0xF26522, 0xCD0000 };
static const char *const band_th0[5] = { "ดีมาก", "ดี", "ปานกลาง", "เริ่มมีผลกระทบ", "มีผลกระทบ" };
static const char *const band_en0[5] = { "Excellent", "Good", "Moderate", "Unhealthy", "Very Unhealthy" };
static const float band_lim0[4] = { 15, 25, 37.5f, 75 };
static uint32_t band_color[5] = { 0x00BFF3, 0x00A651, 0xFDC04E, 0xF26522, 0xCD0000 };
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
