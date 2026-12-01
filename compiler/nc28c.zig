// nc28c.wasm: the design compiler's core in Zig, built to WebAssembly (compiler/build.sh -> dist/nc28c.wasm).
// A port of studio/src/lib (formats.ts, xmlview.ts, jsview.ts); compiler/nc28c.test.ts checks it gives the same
// results on every design in designs/. Basic first: reads JSON, XML and JS (data only); writes JSON, XML, JS and
// YAML. YAML input stays in the TypeScript compiler for now.
//
// ABI (all lengths in bytes, text is UTF-8):
//   nc28c_alloc(n) -> ptr          memory for the input
//   nc28c_free(ptr, n)
//   nc28c_convert(ptr, len, from, to, scope) -> 0 ok | 1 error     formats: 0 json, 1 xml, 2 yaml, 3 js; scope: 0 page, 1 design
//   nc28c_out_ptr() / nc28c_out_len()   the result text, or the error message
//   nc28c_err_line()                    the line of the error (1-based)
//
// The parts: common.zig (values, errors, helpers), json.zig, xml_out.zig, xml_in.zig, js.zig, yaml.zig.
const std = @import("std");
const cm = @import("common.zig");
const Value = cm.Value;
const Err = cm.Err;
const setErr = cm.setErr;
const lineOf = cm.lineOf;
const Out = cm.Out;
const json_mod = @import("json.zig");
const readJson = json_mod.readJson;
const writeJson = json_mod.writeJson;
const xml_out_mod = @import("xml_out.zig");
const toXml = xml_out_mod.toXml;
const xml_in_mod = @import("xml_in.zig");
const readXml = xml_in_mod.readXml;
const js_mod = @import("js.zig");
const jsLit = js_mod.jsLit;
const readJs = js_mod.readJs;
const yaml_mod = @import("yaml.zig");
const toYaml = yaml_mod.toYaml;

var arena_state = std.heap.ArenaAllocator.init(std.heap.wasm_allocator);

// ------------------------------------------------------------------ exports
export fn nc28c_alloc(n: u32) ?[*]u8 {
    const m = std.heap.wasm_allocator.alloc(u8, n) catch return null;
    return m.ptr;
}
export fn nc28c_free(p: [*]u8, n: u32) void {
    std.heap.wasm_allocator.free(p[0..n]);
}
export fn nc28c_out_ptr() [*]const u8 {
    return cm.out_text.ptr;
}
export fn nc28c_out_len() u32 {
    return @intCast(cm.out_text.len);
}
export fn nc28c_err_line() u32 {
    return cm.err_line;
}
export fn nc28c_convert(src_ptr: [*]const u8, len: u32, from: u32, to: u32, scope: u32) u32 {
    _ = arena_state.reset(.free_all);
    const a = arena_state.allocator();
    const src = src_ptr[0..len];
    cm.err_line = 0;
    const design = scope == 1;
    const value: Value = (switch (from) {
        0 => readJson(a, src),
        1 => readXml(a, src, design),
        3 => readJs(a, src),
        else => setErr("reading YAML is not in nc28c.wasm yet: use the TypeScript compiler (tools/nc28c.ts)", .{}, 0),
    }) catch |e| return fail(e, src);
    const text: []const u8 = (switch (to) {
        0 => blk: {
            var o = Out{ .a = a };
            writeJson(&o, value, 0, true) catch |e| break :blk e;
            o.c('\n') catch |e| break :blk e;
            break :blk o.take();
        },
        1 => toXml(a, value, design),
        2 => toYaml(a, value),
        3 => blk: {
            var o = Out{ .a = a };
            o.s("export default ") catch |e| break :blk e;
            jsLit(&o, value, "") catch |e| break :blk e;
            o.s(";\n") catch |e| break :blk e;
            break :blk o.take();
        },
        else => setErr("unknown output format {d}", .{to}, 0),
    }) catch |e| return fail(e, src);
    cm.out_text = text;
    return 0;
}
fn fail(e: Err, src: []const u8) u32 {
    if (e == error.OutOfMemory) cm.out_text = "out of memory";
    cm.err_line = lineOf(src, cm.err_pos);
    return 1;
}
