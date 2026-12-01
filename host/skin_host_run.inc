// skin_host_run.inc: part of nc28_skin_host.cpp (starting, frames, falling back to the last good skin, unloading). Not compiled on its own:
// nc28_skin_host.cpp includes it at this place.
bool SkinHost::push_state(Instance *in) {
  for (int k = 1; k < NC28_K_NUM_MAX; k++) {
    wasm_val_t a[2] = {I(k), F(num_[k])};
    if (!call(in, F_SET_NUM, 2, a, 0, nullptr, lim_.call_ms)) return false;
  }
  for (int k = 0; k < NC28_S_MAX; k++) {
    uint8_t *p;
    if (!mem_range(in, in->strbuf, NC28_STR_LEN, &p)) { fail("skin_strbuf moved outside memory"); return false; }
    size_t l = strnlen(str_[k], NC28_STR_LEN - 1);
    memcpy(p, str_[k], l);
    p[l] = 0;
    wasm_val_t a[1] = {I(k)};
    if (!call(in, F_SET_STR, 1, a, 0, nullptr, lim_.call_ms)) return false;
  }
  return true;
}

// skin_init, then (dry run) every key, both events and the frames; (real start) the current state.
bool SkinHost::start(Instance *in, bool dry) {
  wasm_val_t a[3] = {I((int) lim_.width), I((int) lim_.height)}, r[1];
  if (!call(in, F_INIT, 2, a, 1, r, lim_.init_ms)) return false;
  if (r[0].of.i32 != 0) { fail(fmt("skin_init() returned %d", r[0].of.i32)); return false; }
  if (!dry) return push_state(in) && frame(in, 0, true);

  // dry run: every key with a real value, then NaN; strings; events; a tap; frames
  static const float kVal[NC28_K_NUM_MAX] = {0, 33, 46, 31.0f, 65, 1, 42, -55, 23, 18};
  for (int pass = 0; pass < 2; pass++)
    for (int k = 1; k < NC28_K_NUM_MAX; k++) {
      wasm_val_t s[2] = {I(k), F(pass == 0 ? kVal[k] : NAN)};
      if (!call(in, F_SET_NUM, 2, s, 0, nullptr, lim_.call_ms)) return false;
    }
  for (int k = 0; k < NC28_S_MAX; k++) {
    uint8_t *p;
    if (!mem_range(in, in->strbuf, NC28_STR_LEN, &p)) { fail("skin_strbuf moved outside memory"); return false; }
    const char *s = k == 0 ? "NC-901" : k == 1 ? "v0.0.0-dryrun" : "192.168.4.1";
    memcpy(p, s, strlen(s) + 1);
    wasm_val_t e[1] = {I(k)};
    if (!call(in, F_SET_STR, 1, e, 0, nullptr, lim_.call_ms)) return false;
  }
  uint32_t frames = lim_.dryrun_frames;
  for (uint32_t i = 0; i < frames; i++) {
    if (i == 0 || i == frames / 2) {  // WAKE at the start, HOME half way
      wasm_val_t e[1] = {I(i == 0 ? NC28_EV_WAKE : NC28_EV_HOME)};
      if (!call(in, F_EVENT, 1, e, 0, nullptr, lim_.call_ms)) return false;
    }
    if (i == frames / 4 || i == frames / 4 + 2) {  // a tap in the middle of the screen
      wasm_val_t t[3] = {I((int) lim_.width / 2), I((int) lim_.height / 2), I(i == frames / 4)};
      if (!call(in, F_TOUCH, 3, t, 0, nullptr, lim_.call_ms)) return false;
    }
    if (!frame(in, 30, false)) return false;
    if (lim_.yield) lim_.yield();
  }
  return true;
}

// One tick + dirty rect + (optionally) copy the pixels out + drain actions.
bool SkinHost::frame(Instance *in, uint32_t elapsed_ms, bool copy_pixels) {
  wasm_val_t a[1] = {I((int) elapsed_ms)}, r[1];
  if (!call(in, F_TICK, 1, a, 1, r, lim_.call_ms)) return false;
  in->ticks++;
  if (!call(in, F_DIRTY, 0, nullptr, 1, r, lim_.call_ms)) return false;
  uint8_t *p;
  uint32_t off = (uint32_t) r[0].of.i32;
  if (!mem_range(in, off, 16, &p)) { fail(fmt("skin_dirty_rect() 0x%x is outside memory", off)); return false; }
  int32_t d[4];
  memcpy(d, p, sizeof(d));
  Rect rc{d[0], d[1], d[2], d[3]};
  if (rc.x1 < 0) rc.x1 = 0;
  if (rc.y1 < 0) rc.y1 = 0;
  if (rc.x2 > (int) lim_.width - 1) rc.x2 = (int) lim_.width - 1;
  if (rc.y2 > (int) lim_.height - 1) rc.y2 = (int) lim_.height - 1;
  if (copy_pixels) {
    dirty_ = rc;
    if (!rc.empty()) {
      uint8_t *src;
      if (!mem_range(in, in->fb, lim_.width * lim_.height * 2, &src)) { fail("skin_fb moved outside memory"); return false; }
      for (int y = rc.y1; y <= rc.y2; y++)
        memcpy((uint16_t *) fb_.p + (size_t) y * lim_.width + rc.x1, src + ((size_t) y * lim_.width + rc.x1) * 2, (size_t) (rc.x2 - rc.x1 + 1) * 2);
    }
  }
  for (int k = 0; k < 16; k++) {  // a skin can't flood the host: at most 16 actions per frame
    if (!call(in, F_ACTION, 0, nullptr, 1, r, lim_.call_ms)) return false;
    int act = r[0].of.i32;
    if (act == NC28_ACT_NONE) break;
    if (copy_pixels && (act == NC28_ACT_SETTINGS || act == NC28_ACT_CLICK)) queue(act);  // unknown: ignored
  }
  return true;
}

Verdict SkinHost::load(const uint8_t *bytes, size_t len) {
  if (!lim_.keep_active_during_dryrun && active_) {
    destroy(active_);
    state_ = State::FALLBACK;
  }
  // 1. static checks + instantiate + abi/info/buffers
  Instance *cand;
  Verdict v = try_load(bytes, len, cand);
  if (v != Verdict::ACCEPTED) return v;
  // 2. dry run on this throwaway instance
  bool dry_ok = start(cand, true);
  destroy(cand);
  if (lim_.yield) lim_.yield();
  if (!dry_ok) return Verdict::REJECTED_DRYRUN;
  // 3. fresh instance for real use, started with the host's current state
  Instance *in;
  v = try_load(bytes, len, in);
  if (v != Verdict::ACCEPTED || !start(in, false)) {
    destroy(in);
    return Verdict::REJECTED_DRYRUN;
  }
  if (!active_bytes_.empty() && active_bytes_.p != bytes) good_bytes_.assign(active_bytes_.p, active_bytes_.n);
  destroy(active_);
  active_ = in;
  if (active_bytes_.p != bytes) active_bytes_.assign(bytes, len);
  info_ = in->info;
  state_ = State::ACTIVE;
  reason_.clear();
  active_since_ = now();
  dirty_ = Rect{0, 0, (int) lim_.width - 1, (int) lim_.height - 1};
  return Verdict::ACCEPTED;
}

bool SkinHost::restore_last_good() {
  if (good_bytes_.empty()) return false;
  Bytes b;
  if (!b.assign(good_bytes_.p, good_bytes_.n)) return false;
  return load(b.p, b.n) == Verdict::ACCEPTED;
}

void SkinHost::unload(const char *why) {
  destroy(active_);
  if (why) reason_ = why;
  state_ = State::FALLBACK;
}
