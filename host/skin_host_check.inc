// skin_host_check.inc: part of nc28_skin_host.cpp (the static pass: what a .skin.wasm may import and export). Not compiled on its own:
// nc28_skin_host.cpp includes it at this place.
// ---------------------------------------------------------------------------------- static pass
bool SkinHost::static_check(const uint8_t *b, size_t n) {
  if (n == 0) { fail("empty file"); return false; }
  if (n > lim_.max_module) { fail(fmt("file is %zu bytes, limit %u", n, lim_.max_module)); return false; }
  if (n < 8 || memcmp(b, "\0asm", 4) != 0) { fail("not a wasm module (bad magic)"); return false; }
  if (b[4] != 1 || b[5] || b[6] || b[7]) { fail("unsupported wasm version"); return false; }
  Reader r{b + 8, b + n};
  bool memory_seen = false;
  while (r.ok && r.p < r.end) {
    uint8_t id = r.u8();
    uint32_t size = r.leb();
    if (!r.ok || (size_t) (r.end - r.p) < size) { fail("truncated or malformed section table"); return false; }
    Reader s{r.p, r.p + size};
    r.p += size;
    if (id == 2) {  // imports
      uint32_t count = s.leb();
      if (count > 0) {
        std::string mod = s.name(), field = s.name();
        fail(fmt("has %u import(s), first %s.%s - a skin must import nothing", count, mod.c_str(), field.c_str()));
        return false;
      }
    } else if (id == 5) {  // memory
      uint32_t count = s.leb();
      if (count != 1) { fail(fmt("%u memories, need exactly 1", count)); return false; }
      uint32_t flags = s.leb();
      if (flags & 0x04) { fail("64-bit memory not allowed"); return false; }
      if (flags & 0x02) { fail("shared memory not allowed"); return false; }
      uint32_t min = s.leb();
      if (!(flags & 0x01)) { fail("memory has no declared max (required, <= 32 pages)"); return false; }
      uint32_t max = s.leb();
      if (!s.ok) { fail("malformed memory section"); return false; }
      if (max > lim_.max_pages) { fail(fmt("memory max %u pages, limit %u (%u KB)", max, lim_.max_pages, lim_.max_pages * 64)); return false; }
      if (min > max) { fail("memory min > max"); return false; }
      memory_seen = true;
    } else if (id == 4) {  // tables: a declared max, and a small one (table.fill/copy/grow cost)
      uint32_t count = s.leb();
      for (uint32_t t = 0; t < count && s.ok; t++) {
        s.u8();  // element type
        uint32_t flags = s.leb(), min = s.leb();
        if (!(flags & 0x01)) { fail("table has no declared max"); return false; }
        uint32_t max = s.leb();
        if (s.ok && (max > lim_.max_table || min > max)) { fail(fmt("table max %u entries, limit %u", max, lim_.max_table)); return false; }
      }
    } else if (id == 8) {  // start function: would run inside instantiate, before any budget
      fail("has a start function (not allowed: it would run before the host can limit it)");
      return false;
    }
    if (!s.ok) { fail(fmt("malformed section %u", id)); return false; }
  }
  if (!r.ok) { fail("truncated module"); return false; }
  if (!memory_seen) { fail("no memory section"); return false; }
  return true;
}
