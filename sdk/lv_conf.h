/* lv_conf.h for NC28 skins (LVGL v9.6, freestanding wasm32, no OS, no display driver).
 * Only the settings that differ from LVGL's defaults; lv_conf_internal.h fills the rest.
 * Every widget LVGL enables by default stays enabled, so skin authors have the full set. */
#ifndef LV_CONF_H
#define LV_CONF_H

#define LV_COLOR_DEPTH 16                       /* RGB565, same as the panel */

#ifdef NC28_NATIVE_HEAP   /* desktop native harness: system malloc, like the firmware (PSRAM) */
#define LV_USE_STDLIB_MALLOC LV_STDLIB_CLIB
#else
#define LV_USE_STDLIB_MALLOC LV_STDLIB_BUILTIN  /* LVGL's own heap inside wasm memory */
#endif
#define LV_USE_STDLIB_STRING LV_STDLIB_BUILTIN
#define LV_USE_STDLIB_SPRINTF LV_STDLIB_BUILTIN
#define LV_MEM_SIZE (384 * 1024)

#define LV_USE_OS LV_OS_NONE
#define LV_DEF_REFR_PERIOD 30
#define LV_DPI_DEF 130

#define LV_USE_LOG 0
#define LV_USE_ASSERT_NULL 0
#define LV_USE_ASSERT_MALLOC 0
#define LV_USE_ASSERT_STYLE 0

/* TTF fonts packed in the skin, rendered at any size */
#define LV_USE_TINY_TTF 1
#define LV_TINY_TTF_FILE_SUPPORT 0
#define LV_TINY_TTF_CACHE_GLYPH_CNT 96

#define LV_FONT_MONTSERRAT_14 1
#define LV_FONT_MONTSERRAT_18 1
#define LV_FONT_DEFAULT &lv_font_montserrat_14

#define LV_BUILD_EXAMPLES 0
#define LV_BUILD_DEMOS 0
#define LV_USE_DEMO_WIDGETS 0

#endif /*LV_CONF_H*/
