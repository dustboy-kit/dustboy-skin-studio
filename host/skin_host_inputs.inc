// skin_host_inputs.inc: part of nc28_skin_host.cpp (values, events and touch from the firmware, the tick). Not compiled on its own:
// nc28_skin_host.cpp includes it at this place.
// ---------------------------------------------------------------------------------- inputs
void SkinHost::set_num(int key, float v) {
  if (key <= 0 || key >= NC28_K_NUM_MAX) return;
  num_[key] = v;
  if (!active_) return;
  wasm_val_t a[2] = {I(key), F(v)};
  if (!call(active_, F_SET_NUM, 2, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

void SkinHost::set_str(int key, const char *s) {
  if (key < 0 || key >= NC28_S_MAX || !s) return;
  strncpy(str_[key], s, NC28_STR_LEN - 1);
  str_[key][NC28_STR_LEN - 1] = 0;
  if (!active_) return;
  uint8_t *p;
  if (!mem_range(active_, active_->strbuf, NC28_STR_LEN, &p)) { unload("skin_strbuf moved outside memory"); return; }
  size_t l = strnlen(str_[key], NC28_STR_LEN - 1);
  memcpy(p, str_[key], l);
  p[l] = 0;
  wasm_val_t a[1] = {I(key)};
  if (!call(active_, F_SET_STR, 1, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

void SkinHost::event(int ev) {
  if (!active_) return;
  wasm_val_t a[1] = {I(ev)};
  if (!call(active_, F_EVENT, 1, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

void SkinHost::touch(int x, int y, bool pressed) {
  // escape: the host owns long holds; once escaped, the skin sees nothing until release
  if (pressed && !touch_down_) { touch_down_ = true; touch_since_ = now(); escaped_ = false; }
  if (!pressed) {
    bool was_escaped = escaped_;
    touch_down_ = false;
    escaped_ = false;
    if (was_escaped) return;
  }
  if (escaped_ || !active_) return;
  if (x < 0) x = 0;
  if (y < 0) y = 0;
  if (x >= (int) lim_.width) x = (int) lim_.width - 1;
  if (y >= (int) lim_.height) y = (int) lim_.height - 1;
  wasm_val_t a[3] = {I(x), I(y), I(pressed ? 1 : 0)};
  if (!call(active_, F_TOUCH, 3, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
}

bool SkinHost::tick(uint32_t elapsed_ms) {
  if (touch_down_ && !escaped_ && now() - touch_since_ >= lim_.escape_hold_ms) {
    escaped_ = true;
    queue(HOST_ACT_ESCAPE);
    if (active_) {  // let the skin see a release so it doesn't stay "pressed"
      wasm_val_t a[3] = {I(0), I(0), I(0)};
      if (!call(active_, F_TOUCH, 3, a, 0, nullptr, lim_.call_ms)) unload(nullptr);
    }
  }
  dirty_ = Rect{0, 0, -1, -1};
  if (!active_) return false;
  if (!frame(active_, elapsed_ms, true)) {
    unload(nullptr);
    return false;
  }
  return !dirty_.empty();
}

bool SkinHost::proven_good() const {
  return state_ == State::ACTIVE && active_ && now() - active_since_ >= lim_.good_after_ms;
}

}  // namespace nc28
