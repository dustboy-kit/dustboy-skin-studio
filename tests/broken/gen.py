#!/usr/bin/env python3
"""Write the broken-skin .wat files and cases.txt.

Every .wat starts from one minimal VALID skin (ok-minimal) and breaks exactly one thing, so a
case tests one rule. Run by tests/run.sh: gen.py <out_dir> <classic.skin.wasm>.
Expected outcome per case: ACCEPT | REJECT_LOAD | REJECT_DRYRUN | UNLOAD_RUNTIME.
"""
import os
import random
import sys

INFO = '{"name":"test","version":"0","author":"tests/broken"}'

# body overrides are full function bodies (WAT instructions)
BASE = {
    "memory": '(memory (export "memory") 4 4)',   # 256 KB; fb at 64 KB needs 150 KB
    "imports": "",
    "extra": "",
    "skin_abi": "(i32.const 1)",
    "skin_info": "(i32.const 16)",
    "skin_strbuf": "(i32.const 256)",
    "skin_fb": "(i32.const 65536)",
    "skin_init": "(i32.const 0)",
    "skin_set_num": "",
    "skin_set_str": "",
    "skin_event": "",
    "skin_touch": "",
    # count ticks, paint a moving bar so the frame really changes
    "skin_tick": """(global.set $ticks (i32.add (global.get $ticks) (i32.const 1)))
      (memory.fill (i32.add (i32.const 65536) (i32.mul (i32.rem_u (global.get $ticks) (i32.const 240)) (i32.const 640)))
                   (i32.const 0x55) (i32.const 640))
      (i32.const 1)""",
    "skin_dirty_rect": """(i32.store (i32.const 512) (i32.const 0)) (i32.store (i32.const 516) (i32.const 0))
      (i32.store (i32.const 520) (i32.const 319)) (i32.store (i32.const 524) (i32.const 239))
      (i32.const 512)""",
    "skin_action": "(i32.const 0)",
    "sig_tick": "(param i32) (result i32)",
    "omit": None,
    "start": "",
}


def wat(over):
    c = dict(BASE)
    c.update(over)

    def fn(name, sig, body):
        if c["omit"] == name:
            return ""
        return f'  (func (export "{name}") {sig}\n      {body})\n'

    return (
        "(module\n"
        f"  {c['imports']}\n"
        f"  {c['memory']}\n"
        "  (global $ticks (mut i32) (i32.const 0))\n"
        f'  (data (i32.const 16) "{INFO.replace(chr(34), chr(92) + chr(34))}\\00")\n'
        f"{c['extra']}\n"
        + fn("skin_abi", "(result i32)", c["skin_abi"])
        + fn("skin_info", "(result i32)", c["skin_info"])
        + fn("skin_strbuf", "(result i32)", c["skin_strbuf"])
        + fn("skin_fb", "(result i32)", c["skin_fb"])
        + fn("skin_init", "(param i32 i32) (result i32)", c["skin_init"])
        + fn("skin_set_num", "(param i32 f32)", c["skin_set_num"])
        + fn("skin_set_str", "(param i32)", c["skin_set_str"])
        + fn("skin_event", "(param i32)", c["skin_event"])
        + fn("skin_touch", "(param i32 i32 i32)", c["skin_touch"])
        + fn("skin_tick", c["sig_tick"], c["skin_tick"])
        + fn("skin_dirty_rect", "(result i32)", c["skin_dirty_rect"])
        + fn("skin_action", "(result i32)", c["skin_action"])
        + f"  {c['start']}\n"
        + ")\n"
    )


LOOP = "(loop $spin (br $spin)) (unreachable)"
TICK_COUNT = "(global.set $ticks (i32.add (global.get $ticks) (i32.const 1)))"

CASES = [
    # name, expected, overrides, runtime ticks
    ("ok-minimal", "ACCEPT", {}, 300),
    ("trap-in-init", "REJECT_DRYRUN", {"skin_init": "(unreachable)"}, 0),
    ("trap-in-tick", "REJECT_DRYRUN", {"skin_tick": "(unreachable)"}, 0),
    ("loop-in-tick", "REJECT_DRYRUN", {"skin_tick": LOOP}, 0),
    ("loop-in-init", "REJECT_DRYRUN", {"skin_init": LOOP}, 0),
    ("loop-in-set-num", "REJECT_DRYRUN", {"skin_set_num": LOOP}, 0),
    ("stack-overflow", "REJECT_DRYRUN", {
        "extra": "  (func $deep (param i32) (result i32) (i32.add (call $deep (i32.add (local.get 0) (i32.const 1))) (i32.const 1)))",
        "skin_init": "(drop (call $deep (i32.const 0))) (i32.const 0)"}, 0),
    ("div-by-zero-in-tick", "REJECT_DRYRUN", {"skin_tick": "(i32.div_s (i32.const 1) (i32.sub (global.get $ticks) (global.get $ticks)))"}, 0),
    ("oob-store-in-tick", "REJECT_DRYRUN", {"skin_tick": "(i32.store (i32.const 0x7ffffff0) (i32.const 1)) (i32.const 1)"}, 0),
    ("fb-out-of-bounds", "REJECT_LOAD", {"skin_fb": "(i32.const 0x3fffff00)"}, 0),
    ("fb-partly-outside", "REJECT_LOAD", {"skin_fb": "(i32.const 200000)"}, 0),   # 200000 + 153600 > 256 KB
    ("strbuf-out-of-bounds", "REJECT_LOAD", {"skin_strbuf": "(i32.const 262140)"}, 0),
    ("dirty-rect-out-of-bounds", "REJECT_DRYRUN", {"skin_dirty_rect": "(i32.const -16)"}, 0),
    ("dirty-rect-huge-coords", "ACCEPT", {"skin_dirty_rect": """(i32.store (i32.const 512) (i32.const -100000)) (i32.store (i32.const 516) (i32.const -5))
      (i32.store (i32.const 520) (i32.const 99999)) (i32.store (i32.const 524) (i32.const 1073741824))
      (i32.const 512)"""}, 300),
    ("dirty-rect-inverted", "ACCEPT", {"skin_dirty_rect": """(i32.store (i32.const 512) (i32.const 300)) (i32.store (i32.const 516) (i32.const 200))
      (i32.store (i32.const 520) (i32.const 10)) (i32.store (i32.const 524) (i32.const 5))
      (i32.const 512)"""}, 100),
    ("wrong-abi", "REJECT_LOAD", {"skin_abi": "(i32.const 2)"}, 0),
    ("missing-export-tick", "REJECT_LOAD", {"omit": "skin_tick"}, 0),
    ("wrong-signature-tick", "REJECT_LOAD", {"sig_tick": "(result i32)", "skin_tick": "(i32.const 1)"}, 0),
    ("has-import", "REJECT_LOAD", {"imports": '(import "env" "host_log" (func $log (param i32)))'}, 0),
    ("memory-no-max", "REJECT_LOAD", {"memory": '(memory (export "memory") 4)'}, 0),
    ("memory-max-64-pages", "REJECT_LOAD", {"memory": '(memory (export "memory") 4 64)'}, 0),
    ("memory-not-exported", "REJECT_LOAD", {"memory": "(memory 4 4)"}, 0),
    ("memory-grow-past-max", "REJECT_DRYRUN", {
        # grow fails (returns -1) because max is 4 pages; then a store at 3 MB traps
        "skin_init": "(drop (memory.grow (i32.const 100))) (i32.store (i32.const 3145728) (i32.const 1)) (i32.const 0)"}, 0),
    ("memory-grow-within-max", "ACCEPT", {
        # legal: 4 -> 32 pages; WAMR may move the memory, the host must re-resolve its pointers
        "memory": '(memory (export "memory") 4 32)',
        "skin_init": "(drop (memory.grow (i32.const 28))) (i32.const 0)"}, 300),
    ("memory-grow-every-tick", "ACCEPT", {
        "memory": '(memory (export "memory") 4 32)',
        "skin_tick": TICK_COUNT + " (drop (memory.grow (i32.const 1))) (i32.const 1)"}, 300),
    ("info-not-terminated", "REJECT_LOAD", {
        "extra": '  (data (i32.const 4096) "' + "A" * 2000 + '")',
        "skin_info": "(i32.const 4096)"}, 0),
    ("info-out-of-bounds", "REJECT_LOAD", {"skin_info": "(i32.const -16)"}, 0),
    ("info-at-memory-end", "REJECT_LOAD", {
        "extra": '  (data (i32.const 262140) "ABCD")',   # last 4 bytes, no NUL after them
        "skin_info": "(i32.const 262140)"}, 0),
    ("start-function-loops", "REJECT_LOAD", {"extra": "  (func $boot " + LOOP + ")", "start": "(start $boot)"}, 0),
    ("data-segment-oob", "REJECT_LOAD", {"extra": '  (data (i32.const 262143) "XY")'}, 0),
    ("trap-after-30-ticks", "REJECT_DRYRUN", {
        "skin_tick": TICK_COUNT + " (if (i32.eq (global.get $ticks) (i32.const 30)) (then (unreachable))) (i32.const 1)"}, 0),
    # passes the dry run (fresh instance restarts the count), then fails while running
    ("trap-after-200-ticks", "UNLOAD_RUNTIME", {
        "skin_tick": TICK_COUNT + " (if (i32.eq (global.get $ticks) (i32.const 200)) (then (unreachable))) (i32.const 1)"}, 400),
    ("loop-after-200-ticks", "UNLOAD_RUNTIME", {
        "skin_tick": TICK_COUNT + " (if (i32.eq (global.get $ticks) (i32.const 200)) (then " + LOOP + ")) (i32.const 1)"}, 400),
    ("slow-tick-finite", "REJECT_DRYRUN", {
        # finite but slow: ~1.5e9 loop iterations, far over the 500 ms tick budget
        "extra": "  (global $n (mut i32) (i32.const 0))",
        "skin_tick": "(global.set $n (i32.const 0)) (loop $l (global.set $n (i32.add (global.get $n) (i32.const 1))) (br_if $l (i32.lt_u (global.get $n) (i32.const 1500000000)))) (i32.const 1)"}, 0),
    # one bulk instruction = one count for the instruction limit, however much it copies:
    # only the wall-clock watchdog stops these
    ("memcopy-loop-in-tick", "REJECT_DRYRUN", {
        "skin_tick": "(loop $l (memory.copy (i32.const 0) (i32.const 4096) (i32.const 200000)) (br $l)) (i32.const 1)"}, 0),
    ("memfill-loop-after-200", "UNLOAD_RUNTIME", {
        "skin_tick": TICK_COUNT + " (if (i32.eq (global.get $ticks) (i32.const 200)) (then (loop $l (memory.fill (i32.const 0) (i32.const 7) (i32.const 260000)) (br $l)))) (i32.const 1)"}, 400),
    ("table-fill-loop-in-tick", "REJECT_DRYRUN", {
        "extra": "  (table $t 16384 16384 funcref)",
        "skin_tick": "(loop $l (table.fill $t (i32.const 0) (ref.null func) (i32.const 16384)) (br $l)) (i32.const 1)"}, 0),
    ("table-huge", "REJECT_LOAD", {"extra": "  (table 10000000 10000000 funcref)"}, 0),
    ("table-no-max", "REJECT_LOAD", {"extra": "  (table 16 funcref)"}, 0),
    ("action-flood", "ACCEPT", {"skin_action": "(i32.const 1)"}, 300),
    ("unknown-actions", "ACCEPT", {"skin_action": "(i32.and (global.get $ticks) (i32.const 0x7fffffff))"}, 300),
]


def main():
    out, classic = sys.argv[1], sys.argv[2]
    os.makedirs(out, exist_ok=True)
    lines = []
    for name, expected, over, rt in CASES:
        with open(os.path.join(out, name + ".wat"), "w") as f:
            f.write(wat(over))
        lines.append(f"{name} {expected} {out}/{name}.wasm {rt}")
    # file-level cases (no .wat)
    data = open(classic, "rb").read()
    open(os.path.join(out, "empty-file.wasm"), "wb").close()
    random.seed(28)
    with open(os.path.join(out, "garbage-bytes.wasm"), "wb") as f:
        f.write(bytes(random.randrange(256) for _ in range(4096)))
    with open(os.path.join(out, "garbage-with-magic.wasm"), "wb") as f:
        f.write(b"\0asm\x01\0\0\0" + bytes(random.randrange(256) for _ in range(4096)))
    with open(os.path.join(out, "truncated-classic.wasm"), "wb") as f:
        f.write(data[: len(data) // 3])
    with open(os.path.join(out, "oversize-2mb.wasm"), "wb") as f:   # valid module + 2 MB custom section
        pad = b"\0" * (2 * 1024 * 1024)
        name = b"pad"
        body = bytes([len(name)]) + name + pad
        size, leb = len(body), b""
        while True:
            b = size & 0x7F
            size >>= 7
            leb += bytes([b | (0x80 if size else 0)])
            if not size:
                break
        f.write(data + b"\x00" + leb + body)
    for name, expected in [("empty-file", "REJECT_LOAD"), ("garbage-bytes", "REJECT_LOAD"),
                           ("garbage-with-magic", "REJECT_LOAD"), ("truncated-classic", "REJECT_LOAD"),
                           ("oversize-2mb", "REJECT_LOAD")]:
        lines.append(f"{name} {expected} {out}/{name}.wasm 0")
    with open(os.path.join(out, "cases.txt"), "w") as f:
        f.write("# generated by tests/broken/gen.py: name EXPECTED path runtime_ticks\n" + "\n".join(lines) + "\n")
    print(f"{len(lines)} cases -> {out}/cases.txt")


if __name__ == "__main__":
    main()
