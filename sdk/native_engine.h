/* native_engine.h — the design engine compiled into the firmware (no wasm on the board).
 *
 * A .skin.wasm made by the Studio is the engine plus a design BUNDLE in a data segment. The
 * board does not run the wasm: nc28n_load() finds the bundle inside the file (or takes a raw
 * bundle), checks it, and builds the design with the firmware's own LVGL under `parent`.
 * A design is data only: it cannot run code, so it cannot hang or crash the board. Anything
 * wrong in it is refused at load with a reason.
 *
 * Every call must come from the LVGL thread (ESPHome's main loop).
 */
#ifndef NC28_NATIVE_ENGINE_H
#define NC28_NATIVE_ENGINE_H
#include <stddef.h>
#include <stdint.h>
#include "lvgl.h"

#ifdef __cplusplus
extern "C" {
#endif

/* 0 = loaded. Otherwise a negative code and `why` says what is wrong. The previous design is
 * always removed first; on failure nothing of the new one is left under `parent`. */
int nc28n_load(const uint8_t *file, size_t len, lv_obj_t *parent, char *why, size_t why_len);
void nc28n_unload(void);
int nc28n_loaded(void);
const char *nc28n_info(void);                 /* JSON {"name","version","author","title","engine"} */
uint32_t nc28n_bundle_bytes(void);

void nc28n_set_num(int key, float v);         /* NC28_K_*  (NaN = no reading) */
void nc28n_set_str(int key, const char *s);   /* NC28_S_* */
void nc28n_event(int ev);                     /* NC28_EV_* */
void nc28n_update(void);                      /* apply changed values to the widgets */
int nc28n_action(void);                       /* NC28_ACT_* queued by the design, 0 = none */
int nc28n_page_count(void);
int nc28n_page_shown(void);                   /* -1 = nothing loaded */
int nc28n_near_on(void);                      /* 1 while the fusion "near" scene is up (peer close) */
void nc28n_show_page(int i);                  /* for the timed render at accept */
void nc28n_anim_slow(int pct);               /* rain speed: 100 = as designed, 200 = half (100..1000) */
uint32_t nc28n_anim_areas(void);            /* dirty areas added so far (a counter) */
void nc28n_anim_frame(int areas);           /* rain areas per refresh: 6, up to 10 while the screen is quiet (4..10) */

/* Find a design bundle inside a .skin.wasm (or a raw bundle). Returns its offset or -1. */
long nc28n_find_bundle(const uint8_t *file, size_t len, uint32_t *bundle_len);

#ifdef __cplusplus
}
#endif
#endif
