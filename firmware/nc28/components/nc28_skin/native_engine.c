/* The native design engine, compiled into the firmware. Its sources live in skin/sdk (one source
 * with the Studio's wasm preview). An ESPHome component compiles every .c it holds, includes every
 * header into main.cpp and cannot add include paths, so __init__.py copies them at build time to
 * <build>/src/nc28_skin_sdk/ with the .c files renamed .inc. */
#define NC28_ENGINE_CORE_FILE "engine_core.inc"
#include "nc28_skin_sdk/native_runtime.inc"
