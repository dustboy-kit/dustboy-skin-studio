// nc28_skin: HTTP routes, the pages the board serves, the ESP32 handler and the simulator's server.
#include "skin_component.h"
#include "skin_util.h"

#include <cmath>
#include <cstdio>
#include <cstring>

#include "esphome/core/application.h"
#include "esphome/core/hal.h"
#include "esphome/core/helpers.h"
#include "esphome/core/log.h"
#ifdef USE_WIFI
#include "esphome/components/wifi/wifi_component.h"
#endif
#include "native_engine.h"

#ifdef USE_ESP32
#include "esp_heap_caps.h"
#include "esp_partition.h"
#include "esp_timer.h"
#include "esp_system.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#endif
#ifdef USE_NC28_SKIN_HTTP_IDF
#include "esphome/components/web_server_base/web_server_base.h"
#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "mbedtls/sha256.h"
#endif
#ifdef USE_HOST
#include <arpa/inet.h>
#include <netinet/in.h>
#include <sys/socket.h>
#include <unistd.h>
#include <thread>
#include <chrono>
#endif

namespace esphome {
namespace nc28_skin {

static const char *const TAG = "nc28_skin";

// A page the Gallery opens (http://<board>/skin/install?name=..&path=..&sha256=..): it shows what will
// be installed and asks first; the button POSTs /skin/fetch. GET never changes anything.
static const char INSTALL_HTML[] = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Install a design</title><style>body{font:16px system-ui,sans-serif;background:#111316;color:#eef0f3;max-width:30em;margin:2em auto;padding:0 1em}
button{font:inherit;padding:.6em 1.4em;border-radius:8px;border:0;background:#3bccff;color:#111;font-weight:600}code{color:#9ad;word-break:break-all}
#r{margin-top:1em;white-space:pre-wrap}</style>
<h2>Install <span id=n></span>?</h2><p>This board will download<br><code id=u></code><br>from <b id=w></b>, check its sha256 and the design, then show it.</p>
<button id=b>Install on this board</button><p id=r></p>
<script>const q=new URLSearchParams(location.search),u=q.get("path")||"",s=q.get("sha256")||"",rp=q.get("repo")||"";
n.textContent=q.get("name")||"a design";document.getElementById("u").textContent=u;
document.getElementById("w").textContent=rp?"the repository "+rp:"the DustBoy Skin Studio site";
const R=document.getElementById("r");
b.onclick=async()=>{b.disabled=true;R.textContent="Downloading...";
let j=await(await fetch("/skin/fetch",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({path:u,sha256:s,repo:rp})})).json();
if(!j.ok){R.textContent="Not installed: "+j.reason;b.disabled=false;return}
for(let i=0;i<60;i++){await new Promise(r=>setTimeout(r,1000));const t=(await(await fetch("/skin")).json()).fetch;
if(t.state==="done"){R.textContent="Done. It is on the screen now.";return}
if(t.state==="failed"){R.textContent="Not installed: "+t.reason;b.disabled=false;return}}
R.textContent="Still working; check the screen."}</script>)HTML";

static const char REPOS_HTML[] = R"HTML(<!doctype html><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>Repositories</title><style>body{font:16px system-ui,sans-serif;background:#111316;color:#eef0f3;max-width:32em;margin:2em auto;padding:0 1em}
input{font:inherit;padding:.5em;border-radius:8px;border:1px solid #3d5054;background:#1b2226;color:#eef0f3;width:100%;box-sizing:border-box}
button{font:inherit;padding:.5em 1.1em;border-radius:8px;border:0;background:#3bccff;color:#111;font-weight:600;margin-top:.6em}
button.x{background:#3d5054;color:#eef0f3;margin:0 0 0 .6em;padding:.3em .8em}li{margin:.5em 0;word-break:break-all}small,#r{color:#9ab}code{color:#9ad}
#r{margin-top:1em;white-space:pre-wrap}</style>
<h2>Design repositories</h2>
<p><small>The board lists the designs of the official site and of every repository below. A repository is a GitHub <code>owner/repo</code>
(or <code>owner/repo@branch</code>) with an <code>index.json</code> and the <code>.skin.wasm</code> files it lists.</small></p>
<ul id=l></ul>
<p><b>Add a repository</b><br><input id=a placeholder="owner/repo   or   https://github.com/owner/repo" autocapitalize=off autocorrect=off></p>
<button id=b>Add</button><p id=r></p>
<p><small>Only add repositories you trust: a design from it can be put on this screen. A design is data only (it cannot run code),
and the board checks every file against the sha256 in the repository's index.</small></p>
<script>
const R=document.getElementById("r"),L=document.getElementById("l"),A=document.getElementById("a");
function norm(s){s=s.trim();
let m=s.match(/raw\.githubusercontent\.com\/([^\/\s]+)\/([^\/\s]+)\/([^\/\s#?]+)/);
if(m)return m[1]+"/"+m[2]+(m[3]!=="main"?"@"+m[3]:"");
m=s.match(/github\.com\/([^\/\s]+)\/([^\/\s#?]+?)(?:\.git)?(?:\/(?:tree|blob)\/([^\/\s#?]+))?(?:[\/#?].*)?$/);
if(m)return m[1]+"/"+m[2]+(m[3]&&m[3]!=="main"?"@"+m[3]:"");return s}
async function load(){const j=await(await fetch("/skin/repos.json")).json();L.innerHTML="";
const o=document.createElement("li");o.innerHTML="<b>Factory</b> <small>"+j.official+" (built in: always listed first; yours add to it)</small>";L.appendChild(o);
for(const r of j.repos){const li=document.createElement("li");li.textContent=r.repo+(r.info?"  ("+r.info+")":"");
const x=document.createElement("button");x.className="x";x.textContent="Remove";x.onclick=async()=>{
const k=await(await fetch("/skin/repos/remove",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({repo:r.repo})})).json();
R.textContent=k.ok?"Removed "+r.repo:"Not removed: "+k.reason;load()};li.appendChild(x);L.appendChild(li)}}
async function add(spec){spec=norm(spec);if(!spec)return;
if(/^[a-z]+:\/\//i.test(spec)){R.textContent="Only GitHub repositories work here. Paste the repository's address, like https://github.com/owner/repo";return}
if(!confirm("Add the repository "+spec+"?\n\nDesigns from it can be installed on this board. Only add repositories you trust."))return;
const k=await(await fetch("/skin/repos",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({repo:spec})})).json();
if(!k.ok){R.textContent="Not added: "+k.reason;return}
R.textContent="Added "+spec+". The board is loading its list...";A.value="";
await new Promise(r=>setTimeout(r,4000));load();R.textContent="Added "+spec+". Open Settings > Skins on the board."}
b.onclick=()=>add(A.value);
const q=new URLSearchParams(location.search).get("add");if(q){A.value=q}
load();
</script>)HTML";

HttpReply Nc28Skin::handle_http(const std::string &method, const std::string &path, const uint8_t *body, size_t len,
                                const std::string &query) {
  if (method == "OPTIONS") return {204, ""};
#ifdef USE_NC28_WAKEWORD
  if (path.compare(0, 9, "/wakeword") == 0) return ww_http_(method, path, body, len, query);
#endif
#ifdef USE_HOST
  if (method == "POST" && path == "/skin/sim/wake") { this->event(NC28_EV_WAKE); return {200, "{\"ok\":true}"}; }
  if (method == "POST" && path == "/skin/sim/home") { lvgl_home_request_ = true; return {200, "{\"ok\":true}"}; }
#endif
  if (method == "GET" && (path == "/skin" || path == "/skin/")) return {200, status_json_()};
  if (method == "POST" && path.compare(0, 17, "/skin/index/pick/") == 0) {   // what a tap on the Skins list does
    std::string why = index_pick(atoi(path.c_str() + 17));
    if (!why.empty()) return {400, "{\"ok\":false,\"reason\":" + json_str_(why) + "}"};
    return {200, "{\"ok\":true,\"status\":" + json_str_(index_status()) + "}"};
  }
  if (method == "POST" && path == "/skin/index") { index_refresh(); return {200, "{\"ok\":true,\"poll\":\"GET /skin (list)\"}"}; }
  if (method == "GET" && path == "/skin/install") return {200, INSTALL_HTML, "text/html; charset=utf-8"};
  if (method == "GET" && path == "/skin/repos") return {200, REPOS_HTML, "text/html; charset=utf-8"};
  if (method == "GET" && path == "/skin/repos.json") return {200, repos_json()};
  if (method == "POST" && (path == "/skin/repos" || path == "/skin/repos/remove")) {
    std::string j(body ? (const char *) body : "", body ? (len > 512 ? 512 : len) : 0);
    std::string spec = json_field_(j, "repo");
    std::string why = path == "/skin/repos" ? repo_add(spec) : repo_remove(spec);
    if (!why.empty()) return {400, "{\"ok\":false,\"reason\":" + json_str_(why) + "}"};
    return {200, "{\"ok\":true}"};
  }
  if (method == "POST" && path == "/skin/fetch") {
    std::string j(body ? (const char *) body : "", body ? (len > 1024 ? 1024 : len) : 0);
    std::string why = start_fetch(json_field_(j, "path"), json_field_(j, "sha256"), json_field_(j, "repo"));
    if (!why.empty()) return {400, "{\"ok\":false,\"reason\":" + json_str_(why) + "}"};
    return {200, "{\"ok\":true,\"state\":\"downloading\",\"poll\":\"GET /skin (fetch)\"}"};
  }
  if (method == "POST" && (path == "/skin" || path == "/skin/")) return accept_file_(body, len);
  JobKind kind = JOB_NONE;
  if ((method == "DELETE" && path == "/skin") || (method == "POST" && path == "/skin/remove")) kind = JOB_REMOVE;
  else if (method == "POST" && path == "/skin/enable") kind = JOB_ENABLE;
  if (kind == JOB_NONE)
    return {404, "{\"ok\":false,\"reason\":\"use GET/POST /skin, POST /skin/fetch, POST /skin/index, POST /skin/index/pick/N, GET /skin/repos, POST /skin/repos, POST /skin/repos/remove, GET /skin/install, POST /skin/remove, POST /skin/enable\"}"};

  auto job = std::make_shared<Job>();
  job->kind = kind;
  {
    std::unique_lock<std::mutex> lk(mx_);
    if (job_) return {409, BUSY_409};
    job_ = job;
    if (!cv_.wait_for(lk, std::chrono::seconds(30), [&] { return job->done; })) {
      if (job_ == job) job_.reset();
      return {504, BUSY_504};
    }
  }
  if (kind == JOB_REMOVE) {
    store_erase_();
    pref_pending_ = ST_NONE;
    return {200, "{\"ok\":true,\"state\":\"built-in\"}"};
  }
  // JOB_ENABLE
  if (job->rc == 2) return {404, "{\"ok\":false,\"reason\":\"no stored design\"}"};
  if (job->rc != 0) return {400, "{\"ok\":false,\"reason\":" + json_str_(job->why) + "}"};
  pref_pending_ = ST_TRYING;
  return {200, "{\"ok\":true,\"info\":" + json_str_(job->info) + "}"};
}

// ------------------------------------------------------------------ HTTP: ESP32 (web_server_base, port 80)
#ifdef USE_NC28_SKIN_HTTP_IDF
static void cors_(httpd_req_t *r) {
  httpd_resp_set_hdr(r, "Access-Control-Allow-Origin", "*");
  httpd_resp_set_hdr(r, "Access-Control-Allow-Methods", "GET, POST, DELETE, OPTIONS");
  httpd_resp_set_hdr(r, "Access-Control-Allow-Headers", "Content-Type");
  httpd_resp_set_hdr(r, "Access-Control-Allow-Private-Network", "true");
}
static void send_(httpd_req_t *r, const HttpReply &rep) {
  char status[40];
  const char *txt = rep.code == 200 ? "OK" : rep.code == 204 ? "No Content" : rep.code == 400 ? "Bad Request" : rep.code == 404 ? "Not Found"
                  : rep.code == 409 ? "Conflict" : rep.code == 413 ? "Payload Too Large" : rep.code == 504 ? "Gateway Timeout" : "Error";
  snprintf(status, sizeof(status), "%d %s", rep.code, txt);
  httpd_resp_set_status(r, status);
  cors_(r);
  if (rep.code == 204) { httpd_resp_send(r, nullptr, 0); return; }
  httpd_resp_set_type(r, rep.type);
  httpd_resp_send(r, rep.body.c_str(), rep.body.size());
}

static void register_delete_(httpd_req_t *r);

class SkinWebHandler : public AsyncWebHandler {
 public:
  explicit SkinWebHandler(Nc28Skin *s) : skin_(s) {}
  bool canHandle(AsyncWebServerRequest *req) const override {
    char buf[AsyncWebServerRequest::URL_BUF_SIZE];
    StringRef u = req->url_to(buf);
    return (u.size() >= 5 && strncmp(u.c_str(), "/skin", 5) == 0) || (u.size() >= 9 && strncmp(u.c_str(), "/wakeword", 9) == 0);
  }
  void handleBody(AsyncWebServerRequest *req, uint8_t *data, size_t len, size_t index, size_t total) override {
    if (index == 0) {
      too_big_ = total > NC28_MAX_MODULE;
      body_.clear();
      if (!too_big_ && !body_.resize(total)) too_big_ = true;
    }
    if (!too_big_ && body_.p && index + len <= body_.n) memcpy(body_.p + index, data, len);
  }
  void handleRequest(AsyncWebServerRequest *req) override {
    char buf[AsyncWebServerRequest::URL_BUF_SIZE];
    std::string path = std::string(req->url_to(buf).c_str()), query;
    size_t q = path.find('?');
    if (q != std::string::npos) path.resize(q);
    httpd_req_t *r = *req;
    // url_to() leaves the query string out; the raw request line still has it (POST /wakeword/upload?...)
    if (r && r->uri && (q = std::string(r->uri).find('?')) != std::string::npos) query = std::string(r->uri).substr(q + 1);
    register_delete_(r);
    std::string m = r->method == HTTP_GET ? "GET" : r->method == HTTP_POST ? "POST" : r->method == HTTP_OPTIONS ? "OPTIONS"
                  : r->method == HTTP_DELETE ? "DELETE" : "?";
    HttpReply rep;
    if (m == "POST" && too_big_) rep = {413, "{\"ok\":false,\"reason\":\"file larger than 2 MB\"}"};
    else rep = skin_->handle_http(m, path, body_.p, body_.n, query);
    body_.clear();
    too_big_ = false;
    send_(r, rep);
  }
  bool isRequestHandlerTrivial() const override { return false; }

 protected:
  Nc28Skin *skin_;
  Buf body_;
  bool too_big_ = false;
};

// ESPHome's IDF server registers GET/POST/OPTIONS only; DELETE /skin gets its own URI handler,
// registered on the server handle of the first /skin request (WebServerBase hides its server).
static Nc28Skin *g_skin = nullptr;
static bool g_delete_registered = false;
static esp_err_t delete_handler_(httpd_req_t *r);
static void register_delete_(httpd_req_t *r) {
  if (g_delete_registered || !r) return;
  httpd_uri_t del = {};
  del.uri = "";
  del.method = HTTP_DELETE;
  del.handler = delete_handler_;
  del.user_ctx = nullptr;
  g_delete_registered = httpd_register_uri_handler(r->handle, &del) == ESP_OK;
}
static esp_err_t delete_handler_(httpd_req_t *r) {
  std::string path = r->uri;
  size_t q = path.find('?');
  if (q != std::string::npos) path.resize(q);
  send_(r, g_skin ? g_skin->handle_http("DELETE", path, nullptr, 0) : HttpReply{503, "{}"});
  return ESP_OK;
}

void Nc28Skin::http_register_idf_() {
  auto *base = web_server_base::global_web_server_base;
  if (!base) return;
  if (!g_skin) {
    g_skin = this;
    base->add_handler(new SkinWebHandler(this));
    ESP_LOGI(TAG, "HTTP: POST /skin (upload), POST /skin/fetch (download), GET /skin (status), POST /skin/remove, POST /skin/enable, DELETE /skin");
  }
  http_registered_ = true;
}
#endif

#ifdef USE_HOST
// ------------------------------------------------------------------ HTTP: simulator (127.0.0.1:port)
void Nc28Skin::http_server_start_() {
  std::thread([this] {
    int s = socket(AF_INET, SOCK_STREAM, 0);
    int one = 1;
    setsockopt(s, SOL_SOCKET, SO_REUSEADDR, &one, sizeof(one));
    sockaddr_in a{};
    a.sin_family = AF_INET;
    a.sin_port = htons(http_port_);
    a.sin_addr.s_addr = htonl(INADDR_LOOPBACK);
    if (bind(s, (sockaddr *) &a, sizeof(a)) != 0 || listen(s, 4) != 0) { ESP_LOGE(TAG, "HTTP: cannot listen on %u", http_port_); return; }
    ESP_LOGI(TAG, "HTTP: skin upload on http://127.0.0.1:%u/skin", http_port_);
    for (;;) {
      int c = accept(s, nullptr, nullptr);
      if (c < 0) continue;
      std::string req;
      char buf[4096];
      size_t hdr_end = std::string::npos, clen = 0;
      while (true) {
        ssize_t n = recv(c, buf, sizeof(buf), 0);
        if (n <= 0) break;
        req.append(buf, n);
        if (hdr_end == std::string::npos && (hdr_end = req.find("\r\n\r\n")) != std::string::npos) {
          std::string h = req.substr(0, hdr_end);
          for (auto &ch : h) ch = (char) tolower(ch);
          size_t k = h.find("content-length:");
          if (k != std::string::npos) clen = strtoul(h.c_str() + k + 15, nullptr, 10);
          if (clen > NC28_MAX_MODULE + 1024) break;
        }
        if (hdr_end != std::string::npos && req.size() >= hdr_end + 4 + clen) break;
      }
      HttpReply rep{400, "{\"ok\":false,\"reason\":\"bad request\"}"};
      if (hdr_end != std::string::npos) {
        size_t sp1 = req.find(' '), sp2 = req.find(' ', sp1 + 1);
        std::string method = req.substr(0, sp1), path = req.substr(sp1 + 1, sp2 - sp1 - 1);
        size_t q = path.find('?');
        if (q != std::string::npos) path.resize(q);
        size_t have = req.size() - (hdr_end + 4);
        if (clen > NC28_MAX_MODULE) rep = {413, "{\"ok\":false,\"reason\":\"file larger than 2 MB\"}"};
        else if (have >= clen) rep = this->handle_http(method, path, (const uint8_t *) req.data() + hdr_end + 4, clen);
      }
      const char *txt = rep.code == 200 ? "OK" : rep.code == 204 ? "No Content" : rep.code == 400 ? "Bad Request" : "Error";
      std::string out = "HTTP/1.1 " + std::to_string(rep.code) + " " + txt +
                        "\r\nAccess-Control-Allow-Origin: *\r\nAccess-Control-Allow-Methods: GET, POST, DELETE, OPTIONS"
                        "\r\nAccess-Control-Allow-Headers: Content-Type\r\nAccess-Control-Allow-Private-Network: true"
                        "\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: " +
                        std::to_string(rep.body.size()) + "\r\n\r\n" + rep.body;
      send(c, out.data(), out.size(), 0);
      close(c);
    }
  }).detach();
}
#endif

}  // namespace nc28_skin
}  // namespace esphome
