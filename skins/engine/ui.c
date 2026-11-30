/* engine — the wasm build of the design engine (sdk/engine_core.c).
 * The Studio writes a BUNDLE (design.json + images + fonts) into this module's memory; a
 * downloadable .skin.wasm is this engine with the bundle added as a data segment.
 * The firmware compiles the same engine_core.c natively (NC28_NATIVE) and never runs this wasm. */
#include "engine_core.c"
