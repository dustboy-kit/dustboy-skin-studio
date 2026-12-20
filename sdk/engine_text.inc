/* engine_text.inc: part of engine_core.c (values: the sensor state, colours, "when" conditions, text with {placeholders}). Not compiled on its own:
 * engine_core.c includes it at this place, so the engine is still one C file. */
static const nc28_state_t *st;
static int cur_band(void) {
  float pm = st ? st->num[NC28_K_PM25] : NAN;
  if (isnan(pm)) return -1;
  for (int i = 0; i < 4; i++) if (pm <= band_lim[i]) return i;
  return 4;
}

/* "slide": {"by": "pm25", "x": [[value, x], ...]}: the sensor key it follows, -1 if not one */
static int slide_key(const char *by) {
  static const struct { const char *n; int k; } m[] = {
    { "pm25", NC28_K_PM25 }, { "pm10", NC28_K_PM10 }, { "pm1", NC28_K_PM1 }, { "temp", NC28_K_TEMP }, { "hum", NC28_K_HUM },
    { "peer_pct", NC28_K_PEER_PCT }, { "peer_rssi", NC28_K_PEER_RSSI }, { "peer_pm25", NC28_K_PEER_PM25 },
    { "pin_pm25", NC28_K_PIN_PM25 }, { "own_pm25", NC28_K_OWN_PM25 } };
  for (unsigned i = 0; by && i < sizeof(m) / sizeof(m[0]); i++) if (!strcmp(by, m[i].n)) return m[i].k;
  return -1;
}
/* x for value v from the stops (ascending values), straight lines between them, held at both ends */
static int slide_x(int stops, float v, float *x) {
  float pv = 0, px = 0; int n = 0;
  JFOR(p, stops) {
    int a = jt[p].type == J_ARR ? jt[p].child : -1, b = a >= 0 ? jt[a].next : -1;
    if (a < 0 || b < 0 || jt[a].type != J_NUM || jt[b].type != J_NUM) continue;
    float sv = (float) jt[a].num, sx = (float) jt[b].num;
    if (!n && v <= sv) { *x = sx; return 1; }
    if (n && v <= sv) { *x = sv > pv ? px + (sx - px) * (v - pv) / (sv - pv) : sx; return 1; }
    pv = sv; px = sx; n++;
  }
  if (n) *x = px;
  return n > 0;
}

/* "#RRGGBB", "band" (current band), "band1".."band5", "peer_band" (the peer's band), "$name" (design palette) */
static int color_of(const char *s, uint32_t *out) {
  if (!s) return 0;
  if (s[0] == '#') { *out = strtoul_hex(s + 1); return 1; }
  if (strcmp(s, "band") == 0) {   /* no reading yet: neutral grey, never "Excellent" blue */
    int b = cur_band(); *out = b < 0 ? 0x9AA5AE : band_color[b]; return 1;
  }
  if (strcmp(s, "pin_band") == 0 || strcmp(s, "own_band") == 0) {   /* the pinned kit's / this board's own band */
    float pp = st ? st->num[s[0] == 'p' ? NC28_K_PIN_PM25 : NC28_K_OWN_PM25] : NAN; int pb = -1;
    if (!isnan(pp)) { pb = 4; for (int i = 0; i < 4; i++) if (pp <= band_lim[i]) { pb = i; break; } }
    *out = pb < 0 ? 0x9AA5AE : band_color[pb]; return 1;
  }
  if (strcmp(s, "peer_band") == 0) {   /* the band of the peer's PM2.5 (fusion pages), grey without one */
    float pp = st ? st->num[NC28_K_PEER_PM25] : NAN; int pb = -1;
    if (!isnan(pp)) { pb = 4; for (int i = 0; i < 4; i++) if (pp <= band_lim[i]) { pb = i; break; } }
    *out = pb < 0 ? 0x9AA5AE : band_color[pb]; return 1;
  }
  if (strncmp(s, "band", 4) == 0 && s[4] >= '1' && s[4] <= '5' && !s[5]) { *out = band_color[s[4] - '1']; return 1; }
  if (s[0] == '$' && root >= 0) {
    const char *v = jstr(jget(root, "palette"), s + 1, NULL);
    if (v && v[0] == '#') { *out = strtoul_hex(v + 1); return 1; }
  }
  return 0;
}

/* dependencies: bit k = NC28_K_k, bit 24+k = string k (NC28_DEP_STR) */
static uint32_t deps_of_text(const char *t) {
  uint32_t d = 0;
  if (!t) return 0;
  if (strstr(t, "{pm25") || strstr(t, "{band")) d |= 1u << NC28_K_PM25;
  if (strstr(t, "{pm10")) d |= 1u << NC28_K_PM10;
  if (strstr(t, "{pm1}")) d |= 1u << NC28_K_PM1;
  if (strstr(t, "{temp")) d |= 1u << NC28_K_TEMP;
  if (strstr(t, "{hum")) d |= 1u << NC28_K_HUM;
  if (strstr(t, "{rssi")) d |= 1u << NC28_K_RSSI;
  if (strstr(t, "{clock")) d |= (1u << NC28_K_WIFI) | (1u << NC28_K_AP_COUNTDOWN) | (1u << NC28_K_HOUR) | (1u << NC28_K_MINUTE);
  if (strstr(t, "{time}")) d |= (1u << NC28_K_HOUR) | (1u << NC28_K_MINUTE);
  if (strstr(t, "{countdown}")) d |= (1u << NC28_K_WIFI) | (1u << NC28_K_AP_COUNTDOWN);
  if (strstr(t, "{device")) d |= NC28_DEP_STR(NC28_S_DEVICE);
  if (strstr(t, "{version")) d |= NC28_DEP_STR(NC28_S_VERSION);
  if (strstr(t, "{ip")) d |= NC28_DEP_STR(NC28_S_IP);
  if (strstr(t, "{peer}")) d |= NC28_DEP_STR(NC28_S_PEER);
  if (strstr(t, "{peer_rssi}")) d |= 1u << NC28_K_PEER_RSSI;
  if (strstr(t, "{peer_pct}")) d |= 1u << NC28_K_PEER_PCT;
  if (strstr(t, "{peer_pm25}") || strstr(t, "{peer_band")) d |= 1u << NC28_K_PEER_PM25;
  if (strstr(t, "{pin}")) d |= NC28_DEP_STR(NC28_S_PIN);
  if (strstr(t, "{pin_pm25}") || strstr(t, "{pin_band")) d |= 1u << NC28_K_PIN_PM25;
  if (strstr(t, "{pin_pm10}")) d |= 1u << NC28_K_PIN_PM10;
  if (strstr(t, "{pin_age}")) d |= 1u << NC28_K_PIN_AGE;
  if (strstr(t, "{own_pm25}") || strstr(t, "{own_band")) d |= 1u << NC28_K_OWN_PM25;
  if (strstr(t, "{co2}") || strstr(t, "{eco2}")) d |= 1u << NC28_K_CO2;   /* eCO2 shares CO2's change bit */
  if (strstr(t, "{tvoc}")) d |= 1u << NC28_K_TVOC;
  if (strstr(t, "{aqi}")) d |= 1u << NC28_K_AQI;
  return d;
}
static uint32_t deps_of_cond(const char *c) {
  if (!c) return 0;
  if (!strncmp(c, "band", 4) || !strncmp(c, "pm25", 4)) return 1u << NC28_K_PM25;
  if (!strncmp(c, "wifi", 4)) return 1u << NC28_K_WIFI;
  if (!strncmp(c, "ble", 3)) return 1u << NC28_K_BLE;
  if (!strncmp(c, "peer_rssi", 9)) return 1u << NC28_K_PEER_RSSI;
  if (!strncmp(c, "peer_pct", 8)) return 1u << NC28_K_PEER_PCT;
  if (!strncmp(c, "peer_pm25", 9)) return 1u << NC28_K_PEER_PM25;
  if (!strncmp(c, "pin_pm25", 8) || !strcmp(c, "pin_nodata")) return 1u << NC28_K_PIN_PM25;
  if (!strncmp(c, "pin_age", 7)) return 1u << NC28_K_PIN_AGE;
  if (!strncmp(c, "pin", 3)) return 1u << NC28_K_PIN;
  if (!strncmp(c, "own_pm25", 8)) return 1u << NC28_K_OWN_PM25;
  if (!strncmp(c, "peer", 4)) return 1u << NC28_K_PEER;
  if (!strncmp(c, "pm10", 4)) return 1u << NC28_K_PM10;
  if (!strncmp(c, "pm1", 3)) return 1u << NC28_K_PM1;   /* after pm10 and pm25 */
  if (!strncmp(c, "temp", 4)) return 1u << NC28_K_TEMP;
  if (!strncmp(c, "hum", 3)) return 1u << NC28_K_HUM;
  if (!strncmp(c, "hour", 4)) return 1u << NC28_K_HOUR;
  if (!strncmp(c, "co2", 3) || !strncmp(c, "eco2", 4)) return 1u << NC28_K_CO2;
  if (!strncmp(c, "tvoc", 4)) return 1u << NC28_K_TVOC;
  if (!strncmp(c, "aqi", 3)) return 1u << NC28_K_AQI;
  return 0;
}
/* pin: "pin==1" (heard) "pin==2" (silent) "pin>=1" (pinned) "pin_age>=60" "pin_pm25>=75" "pin_nodata" "own_pm25>=75" */
/* "band==2", "wifi!=1", "ble>=1", "peer==2", "peer_pct>=50", "pm25>=75", "nodata" */
static int cond_true(const char *c) {
  if (!c) return 0;
  if (!strcmp(c, "nodata")) return isnan(st->num[NC28_K_PM25]);
  if (!strcmp(c, "pin_nodata")) return isnan(st->num[NC28_K_PIN_PM25]);   /* the pinned kit sent no PM2.5 yet */
  /* gas: "co2_wait" "eco2_wait" "tvoc_wait" "aqi_wait" = no reading yet; "co2>=1000" "tvoc>=500" "aqi>=4" */
  if (!strcmp(c, "co2_wait")) return isnan(st->num[NC28_K_CO2]);
  if (!strcmp(c, "eco2_wait")) return isnan(st->num[NC28_K_ECO2]);
  if (!strcmp(c, "tvoc_wait")) return isnan(st->num[NC28_K_TVOC]);
  if (!strcmp(c, "aqi_wait")) return isnan(st->num[NC28_K_AQI]);
  float lhs; int k = 0;
  if (!strncmp(c, "band", 4)) { lhs = (float) (cur_band() + 1); k = 4; }   /* bands are 1..5, 0 = no data */
  else if (!strncmp(c, "wifi", 4)) { lhs = isnan(st->num[NC28_K_WIFI]) ? 1 : st->num[NC28_K_WIFI]; k = 4; }
  else if (!strncmp(c, "ble", 3)) { lhs = isnan(st->num[NC28_K_BLE]) ? 0 : st->num[NC28_K_BLE]; k = 3; }
  else if (!strncmp(c, "peer_rssi", 9)) { lhs = st->num[NC28_K_PEER_RSSI]; k = 9; }
  else if (!strncmp(c, "peer_pct", 8)) { lhs = st->num[NC28_K_PEER_PCT]; k = 8; }
  else if (!strncmp(c, "peer_pm25", 9)) { lhs = st->num[NC28_K_PEER_PM25]; k = 9; }
  else if (!strncmp(c, "pin_pm25", 8)) { lhs = st->num[NC28_K_PIN_PM25]; k = 8; }
  else if (!strncmp(c, "pin_age", 7)) { lhs = st->num[NC28_K_PIN_AGE]; k = 7; }
  else if (!strncmp(c, "pin", 3)) { lhs = isnan(st->num[NC28_K_PIN]) ? 0 : st->num[NC28_K_PIN]; k = 3; }   /* 0 none, 1 heard, 2 silent */
  else if (!strncmp(c, "own_pm25", 8)) { lhs = st->num[NC28_K_OWN_PM25]; k = 8; }
  else if (!strncmp(c, "peer", 4)) { lhs = isnan(st->num[NC28_K_PEER]) ? 0 : st->num[NC28_K_PEER]; k = 4; }   /* 0 none, 1 far, 2 close */
  else if (!strncmp(c, "pm25", 4)) { lhs = st->num[NC28_K_PM25]; k = 4; }
  else if (!strncmp(c, "pm10", 4)) { lhs = st->num[NC28_K_PM10]; k = 4; }
  else if (!strncmp(c, "pm1", 3)) { lhs = st->num[NC28_K_PM1]; k = 3; }
  else if (!strncmp(c, "temp", 4)) { lhs = st->num[NC28_K_TEMP]; k = 4; }
  else if (!strncmp(c, "hour", 4)) { lhs = st->num[NC28_K_HOUR]; k = 4; }
  else if (!strncmp(c, "hum", 3)) { lhs = st->num[NC28_K_HUM]; k = 3; }
  else if (!strncmp(c, "co2", 3)) { lhs = st->num[NC28_K_CO2]; k = 3; }
  else if (!strncmp(c, "eco2", 4)) { lhs = st->num[NC28_K_ECO2]; k = 4; }
  else if (!strncmp(c, "tvoc", 4)) { lhs = st->num[NC28_K_TVOC]; k = 4; }
  else if (!strncmp(c, "aqi", 3)) { lhs = st->num[NC28_K_AQI]; k = 3; }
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

/* template: {pm25} {pm10} {pm1} {temp} {temp.1} {hum} {rssi} {band} {band_th} {band_en} {clock} {device} {version} {ip}
   fusion: {peer} (name) {peer_rssi} {peer_pct} {peer_pm25} {peer_band_th} {peer_band_en}
   pinned kit: {pin} (name) {pin_pm25} {pin_pm10} {pin_age} ("0:45") {pin_band_th} {pin_band_en}; {own_pm25} {own_band_th} {own_band_en}
   gas: {co2} {eco2} {tvoc} {aqi} ("WAIT" until the first reading)
   {clock}: the time online, the Wi-Fi countdown ("42s") offline, "AP" in AP mode.
   {time}: always the time (--:-- before it is set). {countdown}: "42s" / "AP" offline, empty online. */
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
    else if (!strcmp(key, "pm1")) fmt_num(buf, 64, v[NC28_K_PM1], 0);
    else if (!strcmp(key, "temp")) fmt_num(buf, 64, v[NC28_K_TEMP], 0);
    else if (!strcmp(key, "temp.1")) fmt_num(buf, 64, v[NC28_K_TEMP], 1);
    else if (!strcmp(key, "hum")) fmt_num(buf, 64, v[NC28_K_HUM], 0);
    else if (!strcmp(key, "rssi")) fmt_num(buf, 64, v[NC28_K_RSSI], 0);
    else if (!strcmp(key, "co2") || !strcmp(key, "eco2") || !strcmp(key, "tvoc") || !strcmp(key, "aqi")) {
      float g = v[key[0] == 'c' ? NC28_K_CO2 : key[0] == 'e' ? NC28_K_ECO2 : key[0] == 't' ? NC28_K_TVOC : NC28_K_AQI];
      if (isnan(g)) lv_snprintf(buf, 64, "WAIT"); else fmt_num(buf, 64, g, 0);   /* no reading yet (warm-up) */
    }
    else if (!strcmp(key, "band")) lv_snprintf(buf, 64, "%d", b + 1);
    else if (!strcmp(key, "band_th")) lv_snprintf(buf, 64, "%s", b < 0 ? "" : band_th[b]);
    else if (!strcmp(key, "band_en")) lv_snprintf(buf, 64, "%s", b < 0 ? "" : band_en[b]);
    else if (!strcmp(key, "device")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_DEVICE]);
    else if (!strcmp(key, "version")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_VERSION]);
    else if (!strcmp(key, "ip")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_IP]);
    else if (!strcmp(key, "peer")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_PEER]);
    else if (!strcmp(key, "peer_rssi")) fmt_num(buf, 64, v[NC28_K_PEER_RSSI], 0);
    else if (!strcmp(key, "peer_pct")) fmt_num(buf, 64, v[NC28_K_PEER_PCT], 0);
    else if (!strcmp(key, "peer_pm25")) fmt_num(buf, 64, v[NC28_K_PEER_PM25], 0);
    else if (!strcmp(key, "peer_band_th") || !strcmp(key, "peer_band_en")) {
      float pp = v[NC28_K_PEER_PM25]; int pb = -1;
      if (!isnan(pp)) { pb = 4; for (int i = 0; i < 4; i++) if (pp <= band_lim[i]) { pb = i; break; } }
      lv_snprintf(buf, 64, "%s", pb < 0 ? "" : key[10] == 't' ? band_th[pb] : band_en[pb]);
    }
    else if (!strcmp(key, "pin")) lv_snprintf(buf, 64, "%s", st->str[NC28_S_PIN]);
    else if (!strcmp(key, "pin_pm25")) fmt_num(buf, 64, v[NC28_K_PIN_PM25], 0);
    else if (!strcmp(key, "pin_pm10")) fmt_num(buf, 64, v[NC28_K_PIN_PM10], 0);
    else if (!strcmp(key, "own_pm25")) fmt_num(buf, 64, v[NC28_K_OWN_PM25], 0);
    else if (!strcmp(key, "pin_age")) {   /* "0:45", "12:03"; "-" before the first frame */
      float a = v[NC28_K_PIN_AGE];
      if (isnan(a) || a < 0) lv_snprintf(buf, 64, "-"); else { int s = (int) a; lv_snprintf(buf, 64, "%d:%02d", s / 60, s % 60); }
    }
    else if (!strcmp(key, "pin_band_th") || !strcmp(key, "pin_band_en") || !strcmp(key, "own_band_th") || !strcmp(key, "own_band_en")) {
      float pp = v[key[0] == 'p' ? NC28_K_PIN_PM25 : NC28_K_OWN_PM25]; int pb = -1;
      if (!isnan(pp)) { pb = 4; for (int i = 0; i < 4; i++) if (pp <= band_lim[i]) { pb = i; break; } }
      lv_snprintf(buf, 64, "%s", pb < 0 ? "" : key[9] == 't' ? band_th[pb] : band_en[pb]);
    }
    else if (!strcmp(key, "clock")) {
      int wifi = isnan(v[NC28_K_WIFI]) ? 1 : (int) v[NC28_K_WIFI];
      int h = isnan(v[NC28_K_HOUR]) ? -1 : (int) v[NC28_K_HOUR], m = isnan(v[NC28_K_MINUTE]) ? 0 : (int) v[NC28_K_MINUTE];
      if (wifi == 2) lv_snprintf(buf, 64, "AP");
      else if (wifi == 0) lv_snprintf(buf, 64, "%ds", isnan(v[NC28_K_AP_COUNTDOWN]) ? 0 : (int) v[NC28_K_AP_COUNTDOWN]);
      else if (h < 0 || h > 23 || m < 0 || m > 59) lv_snprintf(buf, 64, "--:--");
      else lv_snprintf(buf, 64, "%02d:%02d", h, m);
    } else if (!strcmp(key, "time")) {
      int h = isnan(v[NC28_K_HOUR]) ? -1 : (int) v[NC28_K_HOUR], m = isnan(v[NC28_K_MINUTE]) ? 0 : (int) v[NC28_K_MINUTE];
      if (h < 0 || h > 23 || m < 0 || m > 59) lv_snprintf(buf, 64, "--:--");
      else lv_snprintf(buf, 64, "%02d:%02d", h, m);
    } else if (!strcmp(key, "countdown")) {
      int wifi = isnan(v[NC28_K_WIFI]) ? 1 : (int) v[NC28_K_WIFI];
      if (wifi == 2) lv_snprintf(buf, 64, "AP");
      else if (wifi == 0) lv_snprintf(buf, 64, "%ds", isnan(v[NC28_K_AP_COUNTDOWN]) ? 0 : (int) v[NC28_K_AP_COUNTDOWN]);
      else buf[0] = 0;
    } else { out[n++] = *t++; continue; }   /* unknown: keep the brace literally */
    for (const char *s = buf; *s && n < cap - 1; s++) out[n++] = *s;
    t = e + 1;
  }
  out[n] = 0;
}

/* ------------------------------------------------------------------ widgets */
/* A board profile with a bigger screen builds the engine with bigger limits (build.sh, engine-480). */
#ifndef W_MAX
#define W_MAX 400
#endif
#ifndef PAGE_MAX
#define PAGE_MAX 12
#endif
