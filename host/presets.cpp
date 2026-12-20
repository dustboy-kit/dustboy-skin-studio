#include "presets.h"

#include <cstring>

namespace nc28 {
// Presets without a clock in the viewer use the live clock there; here 23:19 so output is stable.
const Preset kPresets[] = {
  {"01-home-excellent", 9, 13, 29.4f, 71, 1, 42, 23, 18, false},
  {"02-home-good", 21, 29, 30.2f, 68, 1, 42, 23, 18, false},
  {"03-home-moderate", 33, 46, 31.0f, 65, 1, 42, 23, 18, false},
  {"04-home-unhealthy", 58, 81, 32.1f, 62, 1, 42, 23, 19, false},
  {"05-home-very-unhealthy", 112, 157, 33.0f, 59, 1, 42, 23, 19, false},
  {"06-home-wifi-countdown", 33, 46, 31.0f, 65, 0, 42, 23, 19, false},
  {"07a-home-ap-blink", 33, 46, 31.0f, 65, 2, 42, 23, 19, false},
  {"14-wake-word-hi", 33, 46, 31.0f, 65, 1, 42, 23, 19, true},
  {"15-home-gas-wait", 33, 46, 31.0f, 65, 1, 42, 23, 19, false},   // CO2 / eCO2 / TVOC / AQI not read yet: "WAIT"
};
const int kPresetCount = sizeof(kPresets) / sizeof(kPresets[0]);

const Preset *find_preset(const char *id) {
  for (int i = 0; i < kPresetCount; i++)
    if (strcmp(kPresets[i].id, id) == 0) return &kPresets[i];
  return nullptr;
}

void apply_preset(SkinHost &h, const Preset &p) {
  h.set_num(NC28_K_PM25, p.pm25);
  h.set_num(NC28_K_PM10, p.pm10);
  h.set_num(NC28_K_TEMP, p.temp);
  h.set_num(NC28_K_HUM, p.hum);
  h.set_num(NC28_K_WIFI, (float) p.wifi);
  h.set_num(NC28_K_AP_COUNTDOWN, (float) p.countdown);
  h.set_num(NC28_K_RSSI, -55);
  h.set_str(NC28_S_DEVICE, "NC-901");
  h.set_str(NC28_S_VERSION, "v26.11.28-web");
  h.set_num(NC28_K_HOUR, (float) p.hour);
  h.set_num(NC28_K_MINUTE, (float) p.minute);
  // gas: rises with the PM band so each preset looks plausible; none in the gas-wait preset
  if (!strstr(p.id, "gas-wait")) {
    h.set_num(NC28_K_CO2, 420.0f + p.pm25 * 6.0f);
    h.set_num(NC28_K_ECO2, 450.0f + p.pm25 * 5.0f);
    h.set_num(NC28_K_TVOC, 60.0f + p.pm25 * 3.0f);
    h.set_num(NC28_K_AQI, p.pm25 <= 15 ? 1.0f : p.pm25 <= 25 ? 2.0f : p.pm25 <= 37.5f ? 3.0f : p.pm25 <= 75 ? 4.0f : 5.0f);
  }
  h.event(p.wake ? NC28_EV_WAKE : NC28_EV_HOME);
}
}  // namespace nc28
