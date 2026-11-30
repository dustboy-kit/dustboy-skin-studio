// presets.h — the firmware proof-tour states, same values as viewer/index.html PRESETS.
#pragma once
#include "nc28_skin_host.h"

namespace nc28 {
struct Preset {
  const char *id;
  float pm25, pm10, temp, hum;
  int wifi, countdown, hour, minute;
  bool wake;
};
extern const Preset kPresets[];
extern const int kPresetCount;
const Preset *find_preset(const char *id);
// Push a preset into a host the way the viewer does (all keys, device NC-901, then HOME/WAKE).
void apply_preset(SkinHost &h, const Preset &p);
}  // namespace nc28
