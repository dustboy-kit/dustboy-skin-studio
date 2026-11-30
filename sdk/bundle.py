#!/usr/bin/env python3
"""Turn a Studio design folder into a .skin.wasm without a compiler.

  design folder:  design.json + assets/ (png/jpg -> RGB565A8, ttf/otf -> raw)
  engine:         dist/engine.skin.wasm (skins/engine, built once by build.sh)
  output:         the engine with the bundle added as one active data segment at the
                  address its skin_bundle_ptr() returns

usage: bundle.py <design_dir> <engine.skin.wasm> <out.skin.wasm> [--bundle out.bin]

The browser Studio does the same in JavaScript (studio/bundle.js); both write identical bytes.
"""
import json
import os
import struct
import sys
import zlib

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from pack import FONT, IMG, rgb565a8  # noqa: E402

KIND_IMAGE, KIND_FONT, KIND_BLOB = 1, 2, 3
REC = 68


def build_bundle(design_dir):
    design = open(os.path.join(design_dir, "design.json"), "rb").read()
    json.loads(design)  # must parse
    entries = [("design.json", KIND_BLOB, 0, 0, design)]
    adir = os.path.join(design_dir, "assets")
    for name in sorted(os.listdir(adir)) if os.path.isdir(adir) else []:
        if name.startswith("."):
            continue
        ext = os.path.splitext(name)[1].lower()
        path = os.path.join(adir, name)
        if ext in IMG:
            w, h, data = rgb565a8(path)
            entries.append((name, KIND_IMAGE, w, h, data))
        else:
            entries.append((name, KIND_FONT if ext in FONT else KIND_BLOB, 0, 0, open(path, "rb").read()))
    return pack_entries(entries)


def pack_entries(entries):
    if len(entries) > 64:
        sys.exit("more than 64 assets")
    off = 24 + REC * len(entries)
    table, blobs = b"", b""
    for name, kind, w, h, data in entries:
        nb = name.encode()
        if len(nb) > 47:
            sys.exit(f"asset name too long (max 47 bytes): {name}")
        off = (off + 3) & ~3
        table += nb.ljust(48, b"\0") + struct.pack("<5I", kind, w, h, off, len(data))
        blobs += b"\0" * (off - (24 + REC * len(entries) + len(blobs))) + data
        off += len(data)
    body = table + blobs
    total = 24 + len(body)
    return b"NC28BNDL" + struct.pack("<3I", 1, total, len(entries)) + struct.pack("<I", zlib.crc32(body)) + body


# ---------------------------------------------------------------- wasm patching
def uleb(b, i):
    r = s = 0
    while True:
        x = b[i]; i += 1
        r |= (x & 0x7F) << s; s += 7
        if not x & 0x80:
            return r, i


def sleb(b, i):
    r = s = 0
    while True:
        x = b[i]; i += 1
        r |= (x & 0x7F) << s; s += 7
        if not x & 0x80:
            if x & 0x40:
                r -= 1 << s
            return r, i


def enc_uleb(v):
    out = bytearray()
    while True:
        x = v & 0x7F; v >>= 7
        out.append(x | (0x80 if v else 0))
        if not v:
            return bytes(out)


def enc_sleb(v):
    out = bytearray()
    while True:
        x = v & 0x7F; v >>= 7
        done = (v == 0 and not x & 0x40) or (v == -1 and x & 0x40)
        out.append(x | (0 if done else 0x80))
        if done:
            return bytes(out)


def sections(w):
    if w[:8] != b"\0asm\1\0\0\0":
        sys.exit("not a wasm module")
    i, out = 8, []
    while i < len(w):
        sid = w[i]
        size, j = uleb(w, i + 1)
        out.append((sid, j, j + size, i))
        i = j + size
    return out


def const_func(w, secs, export):
    """value of an exported function whose body is just `i32.const N; end`"""
    imports = 0
    func_index = None
    for sid, a, b, *_ in secs:
        if sid == 2:   # imports: count function imports (engine has none, but be correct)
            n, i = uleb(w, a)
            for _ in range(n):
                l, i = uleb(w, i); i += l
                l, i = uleb(w, i); i += l
                kind = w[i]; i += 1
                if kind == 0: _, i = uleb(w, i); imports += 1
                elif kind == 1: i += 1; f, i = uleb(w, i); _, i = uleb(w, i); i = i if not f & 1 else uleb(w, i)[1]
                elif kind == 2: f, i = uleb(w, i); _, i = uleb(w, i); i = i if not f & 1 else uleb(w, i)[1]
                elif kind == 3: i += 2
        if sid == 7:
            n, i = uleb(w, a)
            for _ in range(n):
                l, i = uleb(w, i); name = w[i:i + l]; i += l
                kind = w[i]; idx, i = uleb(w, i + 1)
                if kind == 0 and name == export.encode():
                    func_index = idx
    if func_index is None:
        sys.exit(f"engine has no export {export}")
    for sid, a, b, *_ in secs:
        if sid == 10:
            n, i = uleb(w, a)
            for k in range(n):
                size, j = uleb(w, i)
                if k == func_index - imports:
                    body = w[j:j + size]
                    nloc, p = uleb(body, 0)
                    if nloc != 0 or body[p] != 0x41:
                        sys.exit(f"{export} is not a constant function")
                    v, p = sleb(body, p + 1)
                    if body[p] != 0x0B:
                        sys.exit(f"{export} is not a constant function")
                    return v
                i = j + size
    sys.exit("code section missing")


def patch(engine, blob):
    secs = sections(engine)
    addr = const_func(engine, secs, "skin_bundle_ptr")
    cap = const_func(engine, secs, "skin_bundle_cap")
    if len(blob) > cap:
        sys.exit(f"bundle {len(blob)} B is larger than the engine's {cap} B")
    seg = b"\0" + b"\x41" + enc_sleb(addr) + b"\x0b" + enc_uleb(len(blob)) + blob
    out = bytearray(engine[:8])
    have_data = any(s[0] == 11 for s in secs)
    for sid, a, b, head in secs:
        if sid == 11:
            n, i = uleb(engine, a)
            body = enc_uleb(n + 1) + engine[i:b] + seg
        elif sid == 12:
            n, _ = uleb(engine, a)
            body = enc_uleb(n + 1)
        else:
            out += engine[head:b]   # untouched: keep the original header bytes
            if sid == 10 and not have_data:
                out += b"\x0b" + enc_uleb(len(enc_uleb(1) + seg)) + enc_uleb(1) + seg
            continue
        out += bytes([sid]) + enc_uleb(len(body)) + body
    return bytes(out), addr


def main():
    args = sys.argv[1:]
    raw = None
    if "--bundle" in args:
        k = args.index("--bundle"); raw = args[k + 1]; del args[k:k + 2]
    design_dir, engine_path, out_path = args
    blob = build_bundle(design_dir)
    if raw:
        open(raw, "wb").write(blob)
    wasm, addr = patch(open(engine_path, "rb").read(), blob)
    open(out_path, "wb").write(wasm)
    print(f"bundle {len(blob)} B at 0x{addr:x} -> {out_path} ({len(wasm)} B)")


if __name__ == "__main__":
    main()
