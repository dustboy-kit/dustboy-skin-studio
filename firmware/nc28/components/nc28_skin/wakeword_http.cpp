// Wake words: the board's page and its HTTP routes, /wakeword* (see wakeword.cpp).
#include "skin_component.h"

#ifdef USE_NC28_WAKEWORD
#include "skin_util.h"
#include "wakeword_util.h"

#include "esphome/core/application.h"
#include "esphome/core/hal.h"
#include "esphome/core/helpers.h"
#include "esphome/core/log.h"

#include "esp_heap_caps.h"
#include "esp_partition.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"

namespace esphome {
namespace nc28_skin {

static const char *const TAG = "nc28_wakeword";
using micro_wake_word::ModelData;

// ------------------------------------------------------------------ HTTP
static const char WW_HTML[] = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Wake word</title><style>body{font:16px system-ui,sans-serif;background:#111316;color:#eef0f3;max-width:34em;margin:2em auto;padding:0 1em}
button{font:inherit;padding:.45em 1.1em;border-radius:8px;border:0;background:#3bccff;color:#111;font-weight:600;cursor:pointer}
button:disabled{background:#3d5054;color:#9ab;cursor:default}button.s{background:#3d5054;color:#eef0f3}
li{display:flex;justify-content:space-between;align-items:center;gap:1em;padding:.55em 0;border-bottom:1px solid #22303a}
ul{list-style:none;padding:0}small,#r{color:#9ab}code{color:#9ad}input[type=file]{color:#9ab;margin:.3em 0}#r{margin-top:1em;white-space:pre-wrap}
#now{font-size:1.25em}</style>
<h2>Wake word</h2><p>Listening for <b id=now>...</b> <small id=st></small></p>
<p>Sensitivity <select id=se><option value=normal>Normal</option><option value=higher>Higher</option><option value=highest>Highest</option></select>
<small id=cu></small><br><small>Higher hears quieter or farther voices, and wakes by mistake a little more often.</small></p>
<ul id=l></ul><button class=s id=re>Reload the list</button>
<h3>Upload a model</h3>
<p><small>An ESPHome micro_wake_word model: its <code>.json</code> manifest and its <code>.tflite</code> file
(train your own with microWakeWord, or take one from github.com/esphome/micro-wake-word-models).</small></p>
<p>Manifest <input type=file id=mj accept=".json"><br>Model <input type=file id=mt accept=".tflite"></p>
<button id=up>Upload and use</button>
<p id=r></p>
<p><small>The board checks a model before it uses it: sha256, the file, and one test run. If the board crashes while a new
wake word is being tried, it goes back to the built-in one.</small></p>
<script>
const R=document.getElementById("r"),L=document.getElementById("l");let busy=false;
async function st(){return(await fetch("/wakeword.json")).json()}
document.getElementById("se").onchange=async e=>{const k=await(await fetch("/wakeword/sensitivity/"+e.target.value,{method:"POST"})).json();
R.textContent=k.ok?"Sensitivity: "+k.sensitivity:"Not changed: "+k.reason;show(await st())};
function show(j){document.getElementById("se").value=j.sensitivity;document.getElementById("cu").textContent="(cutoff "+j.cutoff+", model "+j.default_cutoff+")";
document.getElementById("now").textContent=j.active.title+" (\""+j.active.wake_word+"\")";
document.getElementById("st").textContent=(j.active.source==="built in"?"built in":"from "+j.active.source)+(j.state==="trying"?", being tried":"")+(j.reason?" - "+j.reason:"");
L.innerHTML="";for(const e of j.list){const li=document.createElement("li"),t=document.createElement("span");
t.innerHTML="<b></b> <small></small>";t.firstChild.textContent=e.title;t.lastChild.textContent=e.source==="built in"?"":(e.source==="site"?"official":e.source)+(e.size?" - "+Math.round(e.size/1024)+" KB":"");
const b=document.createElement("button"),on=(e.name===j.active.name);b.textContent=on?"In use":"Use";b.disabled=on||busy;
b.onclick=()=>pick(e);li.append(t,b);L.appendChild(li)}
if(j.list_state==="loading")R.textContent="Loading the list...";else if(j.list_reason&&!busy)R.textContent="List: "+j.list_reason}
async function follow(){busy=true;for(let i=0;i<90;i++){await new Promise(r=>setTimeout(r,1000));const j=await st();show(j);
const s=j.job.state;if(s==="done"){busy=false;R.textContent="Done: listening for \""+j.active.wake_word+"\". Try saying it.";show(j);return}
if(s==="failed"){busy=false;R.textContent="Not changed: "+j.job.reason;show(j);return}R.textContent=s[0].toUpperCase()+s.slice(1)+" "+j.job.title+"..."}
busy=false;R.textContent="Still working; check again in a moment."}
async function pick(e){if(e.i!==0&&!confirm("Use \""+e.title+"\"? The board downloads it, checks it and listens for it instead."))return;
const k=await(await fetch("/wakeword/pick/"+e.i,{method:"POST"})).json();if(!k.ok){R.textContent="Not changed: "+k.reason;return}
if(e.i===0){R.textContent="Back to the built-in wake word.";setTimeout(async()=>show(await st()),800);return}follow()}
document.getElementById("re").onclick=async()=>{await fetch("/wakeword/index",{method:"POST"});R.textContent="Loading the list...";
for(let i=0;i<20;i++){await new Promise(r=>setTimeout(r,1000));const j=await st();show(j);if(j.list_state!=="loading"){R.textContent=j.list_reason?"List: "+j.list_reason:"";return}}};
document.getElementById("up").onclick=async()=>{const fj=mj.files[0],ft=mt.files[0];if(!fj||!ft){R.textContent="Pick both files first.";return}
let m;try{m=JSON.parse(await fj.text())}catch(x){R.textContent="The manifest is not JSON.";return}const mi=m.micro||{};
const name=(ft.name.replace(/\.tflite$/i,"").toLowerCase().replace(/[^a-z0-9_-]/g,"_")).slice(0,31);
const q=new URLSearchParams({name,title:m.wake_word?m.wake_word.replace(/\b\w/g,c=>c.toUpperCase()):name,word:m.wake_word||name,
cutoff:mi.probability_cutoff,window:mi.sliding_window_size,arena:mi.tensor_arena_size,step:mi.feature_step_size});
R.textContent="Uploading...";const k=await(await fetch("/wakeword/upload?"+q,{method:"POST",headers:{"Content-Type":"application/octet-stream"},body:ft})).json();
if(!k.ok){R.textContent="Not changed: "+k.reason;return}follow()};
st().then(show);fetch("/wakeword/index",{method:"POST"}).then(()=>setTimeout(async()=>show(await st()),3500));
</script>)HTML";

HttpReply Nc28Skin::ww_http_(const std::string &method, const std::string &path, const uint8_t *body, size_t len, const std::string &query) {
  auto fail = [](const std::string &why) { return HttpReply{400, "{\"ok\":false,\"reason\":" + json_str_(why) + "}"}; };
  if (method == "GET" && (path == "/wakeword" || path == "/wakeword/")) return {200, WW_HTML, "text/html; charset=utf-8"};
  if (method == "GET" && path == "/wakeword.json") return {200, ww_status_json_()};
  if (method == "POST" && path == "/wakeword/index") { ww_index_refresh(); return {200, "{\"ok\":true,\"poll\":\"GET /wakeword.json\"}"}; }
  if (method == "POST" && path.compare(0, 15, "/wakeword/pick/") == 0) {
    std::string why = ww_pick(atoi(path.c_str() + 15));
    if (!why.empty()) return fail(why);
    return {200, "{\"ok\":true,\"poll\":\"GET /wakeword.json\"}"};
  }
  if (method == "POST" && path.compare(0, 22, "/wakeword/sensitivity/") == 0) {   // normal | higher | highest, or 0..2
    std::string v = path.substr(22);
    int level = v == "normal" || v == "0" ? 0 : v == "higher" || v == "1" ? 1 : v == "highest" || v == "2" ? 2 : -1;
    if (level < 0) return fail("sensitivity is normal, higher or highest");
    ww_set_sensitivity((uint8_t) level);
    return {200, "{\"ok\":true,\"sensitivity\":" + json_str_(ww_sens_name_((uint8_t) level)) + "}"};
  }
  if (method == "POST" && path == "/wakeword/upload") {
    if (!body || !len) return fail("no model in the request body");
    if (len > WW_MAX) return fail("model larger than 256 KB");
    double cutoff = atof(query_param_(query, "cutoff").c_str()), window = atof(query_param_(query, "window").c_str()),
           arena = atof(query_param_(query, "arena").c_str()), step = atof(query_param_(query, "step").c_str());
    std::string why = params_why_(cutoff, window, arena, step);
    if (!why.empty()) return fail(why + " (from the manifest's \"micro\" part)");
    WwInfo info;
    info.name = query_param_(query, "name");
    info.word = query_param_(query, "word");
    info.title = query_param_(query, "title");
    if (info.word.empty() || info.word.size() > 47) return fail("word (the wake word) missing or too long");
    if (info.title.empty()) info.title = title_case_(info.word);
    if (info.title.size() > 47) info.title.resize(47);
    info.source = "upload";
    info.cutoff = (uint8_t) (cutoff * 255);
    info.window = (uint8_t) window;
    info.arena = (uint32_t) arena;
    info.step = (uint8_t) step;
    std::string sha = query_param_(query, "sha256");
    if (!sha.empty() && !is_hex64_(sha)) return fail("sha256 must be 64 lowercase hex characters");
    why = ww_start_install_(info, "", sha, body, len);
    if (!why.empty()) return fail(why);
    return {200, "{\"ok\":true,\"poll\":\"GET /wakeword.json\"}"};
  }
  return {404, "{\"ok\":false,\"reason\":\"use GET /wakeword, GET /wakeword.json, POST /wakeword/index, POST /wakeword/pick/N (0 = built in), POST /wakeword/sensitivity/normal|higher|highest, POST /wakeword/upload?name=&word=&cutoff=&window=&arena=&step= (body: .tflite)\"}"};
}

}  // namespace nc28_skin
}  // namespace esphome

#endif  // USE_NC28_WAKEWORD
