"""nc28_skin: show a Skin Studio design (skin/ in the DustBoy oracle) on the NC28 screen.

The firmware keeps all logic; the design only decides the look. The board does not run the
uploaded .skin.wasm: the native design engine (skin/sdk/native_runtime.c) builds the design with
the firmware's own LVGL. See skin_component.h.
"""
import os

import esphome.codegen as cg
import esphome.config_validation as cv
from esphome import automation
from esphome.components import sensor
from esphome.const import CONF_ID
from esphome.core import CORE

CODEOWNERS = ["@dustboy-kit"]
DEPENDENCIES = ["lvgl"]


def _auto_load():
    return ["web_server_base"] if CORE.is_esp32 else []


AUTO_LOAD = _auto_load

nc28_skin_ns = cg.esphome_ns.namespace("nc28_skin")
Nc28Skin = nc28_skin_ns.class_("Nc28Skin", cg.Component)
EventAction = nc28_skin_ns.class_("EventAction", automation.Action)

CONF_PM25 = "pm25"
CONF_PM10 = "pm10"
CONF_PM1 = "pm1"
CONF_TEMPERATURE = "temperature"
CONF_HUMIDITY = "humidity"
CONF_RSSI = "rssi"
CONF_AP_COUNTDOWN = "ap_countdown"
CONF_TIME = "time"
CONF_WIFI_STATE = "wifi_state"
CONF_DEVICE_NAME = "device_name"
CONF_HTTP_PORT = "http_port"
CONF_STORE_PATH = "store_path"
CONF_ON_SETTINGS = "on_settings"
CONF_ON_CLICK = "on_click"
CONF_UI_HOOK = "ui_hook"
CONF_EV = "event"
CONF_MICRO_WAKE_WORD = "micro_wake_word"
CONF_BUILTIN_WAKE_WORD = "builtin_wake_word"

micro_wake_word_ns = cg.esphome_ns.namespace("micro_wake_word")
MicroWakeWord = micro_wake_word_ns.class_("MicroWakeWord", cg.Component)
WakeWordModel = micro_wake_word_ns.class_("WakeWordModel")

HERE = os.path.dirname(os.path.abspath(__file__))
SKIN_SDK = os.path.normpath(os.path.join(HERE, "..", "..", "..", "..", "sdk"))
SDK_FILES = [
    ("native_runtime.c", "native_runtime.inc"),
    ("engine_core.c", "engine_core.inc"),
    ("engine_json.inc", "engine_json.inc"),   # engine_core.c includes its parts
    ("engine_text.inc", "engine_text.inc"),   # engine_core.c includes its parts
    ("engine_anim.inc", "engine_anim.inc"),   # engine_core.c includes its parts
    ("engine_pages.inc", "engine_pages.inc"),   # engine_core.c includes its parts
    ("engine_ui.inc", "engine_ui.inc"),   # engine_core.c includes its parts
    ("sponsor_logos.inc", "sponsor_logos.inc"),
    ("native_engine.h", "native_engine.h"),
    ("nc28_skin.h", "nc28_skin.h"),
    ("skin_assets.h", "skin_assets.h"),
    ("ttf_metrics.h", "ttf_metrics.h"),
]

CONFIG_SCHEMA = cv.Schema(
    {
        cv.GenerateID(): cv.declare_id(Nc28Skin),
        cv.Optional(CONF_PM25): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_PM10): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_PM1): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_TEMPERATURE): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_HUMIDITY): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_RSSI): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_AP_COUNTDOWN): cv.use_id(sensor.Sensor),
        cv.Optional(CONF_TIME): cv.use_id(cg.esphome_ns.namespace("time").class_("RealTimeClock")),
        cv.Optional(CONF_WIFI_STATE): cv.returning_lambda,
        cv.Optional(CONF_DEVICE_NAME, default="NC-000"): cv.string,
        cv.Optional(CONF_HTTP_PORT, default=8080): cv.port,
        cv.Optional(CONF_STORE_PATH, default="nc28_skin_store.bin"): cv.string,
        cv.Optional(CONF_UI_HOOK, default=False): cv.boolean,
        cv.Optional(CONF_ON_SETTINGS): automation.validate_automation(single=True),
        cv.Optional(CONF_ON_CLICK): automation.validate_automation(single=True),
        # wake words from a list (wakeword.cpp): the engine, and the compiled-in model used when no other is
        cv.Optional(CONF_MICRO_WAKE_WORD): cv.use_id(MicroWakeWord),
        cv.Optional(CONF_BUILTIN_WAKE_WORD): cv.use_id(WakeWordModel),
    }
).extend(cv.COMPONENT_SCHEMA)


async def to_code(config):
    var = cg.new_Pvariable(config[CONF_ID])
    await cg.register_component(var, config)

    for key, setter in [
        (CONF_PM25, "set_pm25"),
        (CONF_PM10, "set_pm10"),
        (CONF_PM1, "set_pm1"),
        (CONF_TEMPERATURE, "set_temperature"),
        (CONF_HUMIDITY, "set_humidity"),
        (CONF_RSSI, "set_rssi"),
        (CONF_AP_COUNTDOWN, "set_ap_countdown"),
        (CONF_TIME, "set_time"),
    ]:
        if key in config:
            cg.add(getattr(var, setter)(await cg.get_variable(config[key])))
    if CONF_WIFI_STATE in config:
        lam = await cg.process_lambda(config[CONF_WIFI_STATE], [], return_type=cg.int_)
        cg.add(var.set_wifi_state_lambda(lam))
    cg.add(var.set_device_name(config[CONF_DEVICE_NAME]))
    cg.add(var.set_http_port(config[CONF_HTTP_PORT]))
    cg.add(var.set_store_path(config[CONF_STORE_PATH]))
    if CONF_MICRO_WAKE_WORD in config:
        cg.add_define("USE_NC28_WAKEWORD")
        cg.add(var.set_micro_wake_word(await cg.get_variable(config[CONF_MICRO_WAKE_WORD])))
        if CONF_BUILTIN_WAKE_WORD in config:
            cg.add(var.set_builtin_wake_word(await cg.get_variable(config[CONF_BUILTIN_WAKE_WORD])))
    if CONF_ON_SETTINGS in config:
        await automation.build_automation(var.get_settings_trigger(), [], config[CONF_ON_SETTINGS])
    if CONF_ON_CLICK in config:
        await automation.build_automation(var.get_click_trigger(), [], config[CONF_ON_CLICK])
    if config[CONF_UI_HOOK]:
        # templates/display/nc28_ui.h declares nc28_skin_event_hook; ui_hi (wake word) calls it
        cg.add(cg.RawStatement(f"nc28_skin_event_hook = [](int ev) {{ {var}->event(ev); }};"))
        # the board's own Skins page (templates/display/nc28_ui.h: nc28_skins_open) lists the site's designs
        for fn, body in (
            ("refresh", f"{var}->index_refresh();"),
            ("count", f"return {var}->index_count();"),
            ("title", f"return {var}->index_title(i);"),
            ("pick", f"return {var}->index_pick(i);"),
            ("status", f"return {var}->index_status();"),
        ):
            args = "int i" if fn in ("title", "pick") else ""
            cg.add(cg.RawStatement(f"nc28_skin_list.{fn} = []({args}) {{ {body} }};"))
        if CONF_MICRO_WAKE_WORD in config:   # the Wake word page (templates/display/pages/wakeword.yml)
            for fn, body in (
                ("refresh", f"{var}->ww_index_refresh();"),
                ("count", f"return {var}->ww_count();"),
                ("title", f"return {var}->ww_title(i);"),
                ("pick", f"return {var}->ww_pick(i);"),
                ("status", f"return {var}->ww_status();"),
            ):
                args = "int i" if fn in ("title", "pick") else ""
                cg.add(cg.RawStatement(f"nc28_ww_list.{fn} = []({args}) {{ {body} }};"))

    # the design engine lives in skin/sdk (one source with the Studio's wasm preview): copy it
    # into the build as src/nc28_skin_sdk/ (.c -> .inc so nothing compiles it twice)
    from esphome.helpers import write_file_if_changed

    for name, out in SDK_FILES:
        with open(os.path.join(SKIN_SDK, name), encoding="utf-8") as f:
            write_file_if_changed(CORE.relative_src_path("nc28_skin_sdk", out), f.read())
    # fonts come from the design bundle (Kanit / MDI, checked against a list in native_runtime.c)
    cg.add_build_flag("-DLV_USE_TINY_TTF=1")
    if CORE.is_esp32:
        cg.add_define("USE_NC28_SKIN_HTTP_IDF")


@automation.register_action(
    "nc28_skin.event",
    EventAction,
    cv.Schema({cv.GenerateID(): cv.use_id(Nc28Skin), cv.Required(CONF_EV): cv.templatable(cv.int_)}),
)
async def event_action_to_code(config, action_id, template_arg, args):
    var = cg.new_Pvariable(action_id, template_arg)
    await cg.register_parented(var, config[CONF_ID])
    cg.add(var.set_ev(await cg.templatable(config[CONF_EV], args, cg.int_)))
    return var
