// NC28 UI helpers shared by the device build and the simulator (included via esphome: includes).
#pragma once
#include "lvgl.h"

// Simulator only: -1 = use the real Wi-Fi state; 0 / 1 = force Wi-Fi down / up so the proof tour
// can show the countdown, AP blink and connected states without a radio.
inline int nc28_sim_wifi = -1;

// nc28_skin (components/nc28_skin): set by the component when `ui_hook: true`, so shared YAML
// (the wake word's ui_hi) can reach a downloadable skin without depending on the component.
inline void (*nc28_skin_event_hook)(int ev) = nullptr;

// Full-screen OTA overlay on LVGL's top layer. state follows ota::OTAState:
// 0 completed, 1 started, 2 in progress, 3 abort, 4 error; 99 = remove (simulator tour).
inline void nc28_ota_ui(int state, int pct, int err, uint32_t bg, uint32_t fg, uint32_t track_c, uint32_t fill_c) {
  static lv_obj_t *box = nullptr, *msg = nullptr, *fill = nullptr;
  static int last = -1;
  if (state == 99) {
    if (box) lv_obj_delete(box);
    box = nullptr; last = -1;
    return;
  }
  if (box == nullptr) {
    box = lv_obj_create(lv_layer_top());
    lv_obj_set_size(box, 320, 240);
    lv_obj_set_pos(box, 0, 0);
    lv_obj_set_style_radius(box, 0, 0);
    lv_obj_set_style_border_width(box, 0, 0);
    lv_obj_set_style_bg_color(box, lv_color_hex(bg), 0);
    lv_obj_set_style_bg_opa(box, LV_OPA_COVER, 0);
    lv_obj_remove_flag(box, LV_OBJ_FLAG_SCROLLABLE);
    msg = lv_label_create(box);
    lv_obj_set_style_text_color(msg, lv_color_hex(fg), 0);
    lv_obj_set_style_text_align(msg, LV_TEXT_ALIGN_CENTER, 0);
    lv_obj_align(msg, LV_ALIGN_CENTER, 0, -24);
    // progress bar from two plain objects (lv_bar is only compiled in when YAML uses a bar)
    lv_obj_t *track = lv_obj_create(box);
    lv_obj_set_size(track, 240, 14);
    lv_obj_align(track, LV_ALIGN_CENTER, 0, 20);
    lv_obj_set_style_radius(track, 7, 0);
    lv_obj_set_style_border_width(track, 0, 0);
    lv_obj_set_style_pad_all(track, 0, 0);
    lv_obj_set_style_bg_color(track, lv_color_hex(track_c), 0);
    lv_obj_remove_flag(track, LV_OBJ_FLAG_SCROLLABLE);
    fill = lv_obj_create(track);
    lv_obj_set_size(fill, 0, 14);
    lv_obj_set_pos(fill, 0, 0);
    lv_obj_set_style_radius(fill, 7, 0);
    lv_obj_set_style_border_width(fill, 0, 0);
    lv_obj_set_style_bg_color(fill, lv_color_hex(fill_c), 0);
  }
  if (state == 1) {
    lv_label_set_text(msg, "Updating firmware...\nkeep the power on");
  } else if (state == 2) {
    if (pct == last) return;
    last = pct;
    lv_label_set_text_fmt(msg, "Updating firmware...  %d%%\nkeep the power on", pct);
    lv_obj_set_width(fill, 240 * pct / 100);
  } else if (state == 0) {
    lv_obj_set_width(fill, 240);
    lv_label_set_text(msg, "Update done - restarting");
  } else {
    lv_label_set_text_fmt(msg, "Update failed (error %d)\nstill running the old firmware", err);
    lv_obj_delete_delayed(box, 5000);
    box = nullptr; last = -1;
  }
}
