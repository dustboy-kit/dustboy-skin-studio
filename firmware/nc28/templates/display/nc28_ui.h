// NC28 UI helpers shared by the device build and the simulator (included via esphome: includes).
#pragma once
#include <string>
#include "lvgl.h"

// Simulator only: -1 = use the real Wi-Fi state; 0 / 1 = force Wi-Fi down / up so the proof tour
// can show the countdown, AP blink and connected states without a radio.
inline int nc28_sim_wifi = -1;

// nc28_skin (components/nc28_skin): set by the component when `ui_hook: true`, so shared YAML
// (the wake word's ui_hi) can reach a downloadable skin without depending on the component.
inline void (*nc28_skin_event_hook)(int ev) = nullptr;

// nc28_skin: the designs listed on the Studio's site, for the Skins page (set when `ui_hook: true`;
// all null in the simulator, where the page then says so).
struct Nc28SkinList {
  void (*refresh)() = nullptr;               // download the list
  int (*count)() = nullptr;
  std::string (*title)(int) = nullptr;
  std::string (*pick)(int) = nullptr;        // start downloading design i: "" = started, else why not
  std::string (*status)() = nullptr;         // one line: what is happening now
};
inline Nc28SkinList nc28_skin_list;
inline Nc28SkinList nc28_ww_list;                     // the wake words (Wake word page), same hooks
inline Nc28SkinList *nc28_sk_src = &nc28_skin_list;   // the list the open page shows
inline std::string nc28_sk_sig;                       // its titles as shown (a change rebuilds the buttons)

// ---- the Skins page: a scrolling list of the site's designs; a tap downloads and shows one.
// While the page is open a timer (every 600 ms) shows the status line and builds the buttons as soon
// as the list has arrived. The design then appears over the screen, like any upload.
inline lv_obj_t *nc28_sk_list = nullptr, *nc28_sk_status = nullptr;
inline uint32_t nc28_sk_surf = 0, nc28_sk_line = 0, nc28_sk_text = 0, nc28_sk_muted = 0;
inline bool nc28_sk_open = false;
inline int nc28_sk_built = -1;   // how many buttons the list shows now (-1 = not built)

inline void nc28_skins_tick() {
  if (!nc28_sk_open || nc28_sk_list == nullptr || nc28_sk_status == nullptr) return;
  Nc28SkinList &src = *nc28_sk_src;
  if (src.count == nullptr) {
    lv_label_set_text(nc28_sk_status, "Not available on this build");
    return;
  }
  std::string st = src.status ? src.status() : "";
  lv_label_set_text(nc28_sk_status, st.c_str());
  int n = src.count();
  std::string sig;
  for (int i = 0; i < n; i++) { sig += src.title(i); sig += '\n'; }
  if (n == nc28_sk_built && sig == nc28_sk_sig) return;
  nc28_sk_built = n;
  nc28_sk_sig = sig;
  lv_obj_clean(nc28_sk_list);
  for (int i = 0; i < n; i++) {
    lv_obj_t *b = lv_button_create(nc28_sk_list);
    lv_obj_set_size(b, 294, 40);
    lv_obj_set_pos(b, 0, i * 44);
    lv_obj_set_style_radius(b, 8, 0);
    lv_obj_set_style_bg_color(b, lv_color_hex(nc28_sk_surf), 0);
    lv_obj_set_style_bg_opa(b, LV_OPA_COVER, 0);
    lv_obj_set_style_bg_color(b, lv_color_hex(nc28_sk_line), LV_STATE_PRESSED);
    lv_obj_set_style_border_width(b, 1, 0);
    lv_obj_set_style_border_color(b, lv_color_hex(nc28_sk_line), 0);
    lv_obj_set_style_shadow_width(b, 0, 0);
    lv_obj_t *t = lv_label_create(b);
    lv_label_set_text(t, src.title(i).c_str());
    lv_label_set_long_mode(t, LV_LABEL_LONG_DOT);
    lv_obj_set_width(t, 274);
    lv_obj_set_style_text_color(t, lv_color_hex(nc28_sk_text), 0);
    lv_obj_align(t, LV_ALIGN_LEFT_MID, 8, 0);
    lv_obj_add_event_cb(b, [](lv_event_t *e) {
      if (nc28_sk_src->pick == nullptr) return;
      int idx = (int) (intptr_t) lv_event_get_user_data(e);
      std::string why = nc28_sk_src->pick(idx);   // "" = the download started
      if (!why.empty() && nc28_sk_status) lv_label_set_text(nc28_sk_status, why.c_str());
    }, LV_EVENT_CLICKED, (void *) (intptr_t) i);
  }
  if (n == 0) {
    lv_obj_t *t = lv_label_create(nc28_sk_list);
    lv_label_set_text(t, "No list yet");
    lv_obj_set_style_text_color(t, lv_color_hex(nc28_sk_muted), 0);
  }
}

inline void nc28_skins_open(lv_obj_t *list, lv_obj_t *status, uint32_t surf, uint32_t line, uint32_t text, uint32_t muted,
                            Nc28SkinList *src = &nc28_skin_list) {
  static lv_timer_t *timer = nullptr;
  nc28_sk_list = list; nc28_sk_status = status;
  nc28_sk_surf = surf; nc28_sk_line = line; nc28_sk_text = text; nc28_sk_muted = muted;
  nc28_sk_src = src;
  nc28_sk_open = true;
  nc28_sk_built = -1;
  nc28_sk_sig.clear();
  if (src->refresh) src->refresh();
  if (timer == nullptr) timer = lv_timer_create([](lv_timer_t *) { nc28_skins_tick(); }, 600, nullptr);
  nc28_skins_tick();
}
inline void nc28_skins_close() { nc28_sk_open = false; nc28_sk_built = -1; }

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
