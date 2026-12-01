// skin_host_calls.inc: part of nc28_skin_host.cpp (calls into the skin with a time budget, and loading it). Not compiled on its own:
// nc28_skin_host.cpp includes it at this place.
// ---------------------------------------------------------------------------------- calls
bool SkinHost::mem_range(Instance *in, uint32_t off, uint32_t len, uint8_t **native) {
  wasm_memory_inst_t mem = wasm_runtime_get_default_memory(in->inst);
  if (!mem) return false;
  uint64_t size = (uint64_t) wasm_memory_get_cur_page_count(mem) * wasm_memory_get_bytes_per_page(mem);
  if ((uint64_t) off + len > size) return false;
  uint8_t *base = (uint8_t *) wasm_memory_get_base_address(mem);
  if (!base) return false;
  if (native) *native = base + off;
  return true;
}

bool SkinHost::call(Instance *in, int f, uint32_t argc, void *args, uint32_t nres, void *res, uint32_t budget_ms) {
  uint64_t limit = (uint64_t) budget_ms * lim_.instr_per_ms;
  wasm_runtime_set_instruction_count_limit(in->env, limit > 0x7fffffff ? 0x7fffffff : (int) limit);
  uint32_t t0 = now();
  wd_.arm(in->inst, budget_ms);
  bool ok = wasm_runtime_call_wasm_a(in->env, in->fn[f], nres, (wasm_val_t *) res, argc, (wasm_val_t *) args);
  bool fired = wd_.disarm();
  uint32_t dt = now() - t0;
  last_call_ms_ = dt;
  if (dt > worst_call_ms_) worst_call_ms_ = dt;
  if (fired) {  // deadline passed: over budget even if the call happened to return
    fail(fmt("%s over budget: stopped by the watchdog after %u ms (budget %u ms)", kSig[f].name, dt, budget_ms));
    return false;
  }
  if (!ok) {
    const char *ex = wasm_runtime_get_exception(in->inst);
    std::string e = ex ? ex : "unknown error";
    if (e.find("instruction limit") != std::string::npos)
      fail(fmt("%s over budget: stopped at the instruction limit after %u ms (budget %u ms)", kSig[f].name, dt, budget_ms));
    else
      fail(fmt("%s trapped: %s", kSig[f].name, e.c_str()));
    wasm_runtime_clear_exception(in->inst);
    return false;
  }
  if (dt > budget_ms) {
    fail(fmt("%s took %u ms, budget %u ms", kSig[f].name, dt, budget_ms));
    return false;
  }
  // memory.grow is capped by the declared max (checked <= max_pages), so this can't exceed it;
  // check anyway, it is cheap.
  wasm_memory_inst_t mem = wasm_runtime_get_default_memory(in->inst);
  if (!mem || wasm_memory_get_cur_page_count(mem) > lim_.max_pages) {
    fail("memory above the page limit");
    return false;
  }
  return true;
}

static wasm_val_t I(int32_t v) { wasm_val_t x; memset(&x, 0, sizeof(x)); x.kind = WASM_I32; x.of.i32 = v; return x; }
static wasm_val_t F(float v) { wasm_val_t x; memset(&x, 0, sizeof(x)); x.kind = WASM_F32; x.of.f32 = v; return x; }

// ---------------------------------------------------------------------------------- loading
Verdict SkinHost::try_load(const uint8_t *bytes, size_t len, Instance *&out) {
  out = nullptr;
  if (!runtime_ready()) { fail("wasm runtime failed to initialise"); return Verdict::REJECTED_LOAD; }
  if (!bytes && len) { fail("no data"); return Verdict::REJECTED_LOAD; }
  if (!static_check(bytes, len)) return Verdict::REJECTED_LOAD;

  if (!fb_.p) { fail("no memory for the framebuffer"); return Verdict::REJECTED_LOAD; }
  Instance *in = new Instance();
  if (!in->bytes.assign(bytes, len)) { fail(fmt("no memory for a %zu byte module", len)); delete in; return Verdict::REJECTED_LOAD; }
  char err[128] = "";
  in->module = wasm_runtime_load(in->bytes.p, (uint32_t) in->bytes.n, err, sizeof(err));
  if (!in->module) { fail(fmt("invalid module: %s", err)); destroy(in); return Verdict::REJECTED_LOAD; }

  // exports: every required function with its exact signature, and "memory"
  bool has_memory = false;
  bool seen[F_COUNT] = {};
  int32_t n = wasm_runtime_get_export_count(in->module);
  for (int32_t i = 0; i < n; i++) {
    wasm_export_t e;
    memset(&e, 0, sizeof(e));
    wasm_runtime_get_export_type(in->module, i, &e);
    if (!e.name) continue;
    if (e.kind == WASM_IMPORT_EXPORT_KIND_MEMORY && strcmp(e.name, "memory") == 0) has_memory = true;
    if (e.kind != WASM_IMPORT_EXPORT_KIND_FUNC) continue;
    for (int f = 0; f < F_COUNT; f++) {
      if (strcmp(e.name, kSig[f].name) != 0) continue;
      char p[8] = "", r[8] = "";
      uint32_t np = wasm_func_type_get_param_count(e.u.func_type), nr = wasm_func_type_get_result_count(e.u.func_type);
      for (uint32_t k = 0; k < np && k < 7; k++) p[k] = kind_char(wasm_func_type_get_param_valkind(e.u.func_type, k));
      for (uint32_t k = 0; k < nr && k < 7; k++) r[k] = kind_char(wasm_func_type_get_result_valkind(e.u.func_type, k));
      if (np > 7 || nr > 7 || strcmp(p, kSig[f].params) || strcmp(r, kSig[f].results)) {
        fail(fmt("export %s has signature (%s)->(%s), expected (%s)->(%s)", kSig[f].name, p, r, kSig[f].params, kSig[f].results));
        destroy(in);
        return Verdict::REJECTED_LOAD;
      }
      seen[f] = true;
    }
  }
  if (!has_memory) { fail("no exported \"memory\""); destroy(in); return Verdict::REJECTED_LOAD; }
  for (int f = 0; f < F_REQUIRED; f++)
    if (!seen[f]) { fail(fmt("missing export %s", kSig[f].name)); destroy(in); return Verdict::REJECTED_LOAD; }

  in->inst = wasm_runtime_instantiate(in->module, lim_.wasm_stack, 0, err, sizeof(err));
  if (!in->inst) { fail(fmt("instantiate failed: %s", err)); destroy(in); return Verdict::REJECTED_LOAD; }
  in->env = wasm_runtime_create_exec_env(in->inst, lim_.wasm_stack);
  if (!in->env) { fail("no memory for the execution environment"); destroy(in); return Verdict::REJECTED_LOAD; }
  for (int f = 0; f < F_COUNT; f++) in->fn[f] = seen[f] ? wasm_runtime_lookup_function(in->inst, kSig[f].name) : nullptr;
  for (int f = 0; f < F_REQUIRED; f++)
    if (!in->fn[f]) { fail(fmt("cannot resolve %s", kSig[f].name)); destroy(in); return Verdict::REJECTED_LOAD; }

  // constructors, then the static facts: abi, info, buffers
  if (in->fn[F_CTORS] && !call(in, F_CTORS, 0, nullptr, 0, nullptr, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  wasm_val_t r[1];
  if (!call(in, F_ABI, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  if (r[0].of.i32 != NC28_SKIN_ABI) { fail(fmt("skin_abi() = %d, this host speaks %d", r[0].of.i32, NC28_SKIN_ABI)); destroy(in); return Verdict::REJECTED_LOAD; }

  if (!call(in, F_INFO, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  {
    uint32_t off = (uint32_t) r[0].of.i32;
    std::string info;
    bool terminated = false;
    for (uint32_t k = 0; k < lim_.max_info; k++) {
      uint8_t *c;
      if (!mem_range(in, off + k, 1, &c) || off + k < off) break;
      if (*c == 0) { terminated = true; break; }
      info.push_back((char) *c);
    }
    if (!terminated) { fail(fmt("skin_info() at 0x%x is not a NUL-terminated string inside memory and under %u bytes", off, lim_.max_info)); destroy(in); return Verdict::REJECTED_LOAD; }
    in->info.swap(info);
  }
  if (!call(in, F_STRBUF, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  in->strbuf = (uint32_t) r[0].of.i32;
  if (!mem_range(in, in->strbuf, NC28_STR_LEN, nullptr)) { fail(fmt("skin_strbuf() 0x%x + %d bytes is outside memory", in->strbuf, NC28_STR_LEN)); destroy(in); return Verdict::REJECTED_LOAD; }
  if (!call(in, F_FB, 0, nullptr, 1, r, lim_.call_ms)) { destroy(in); return Verdict::REJECTED_LOAD; }
  in->fb = (uint32_t) r[0].of.i32;
  uint32_t fb_bytes = lim_.width * lim_.height * 2;
  if (!mem_range(in, in->fb, fb_bytes, nullptr)) { fail(fmt("skin_fb() 0x%x + %u bytes is outside memory", in->fb, fb_bytes)); destroy(in); return Verdict::REJECTED_LOAD; }
  out = in;
  return Verdict::ACCEPTED;
}
