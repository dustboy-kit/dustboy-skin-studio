// nc28c: JS out and in (data only, never run), a port of studio/src/lib/jsview.ts. See nc28c.zig.
const std = @import("std");
const Allocator = std.mem.Allocator;
const cm = @import("common.zig");
const Value = cm.Value;
const Field = cm.Field;
const Err = cm.Err;
const setErr = cm.setErr;
const isIdent = cm.isIdent;
const jsLen = cm.jsLen;
const Out = cm.Out;
const jsonStr = cm.jsonStr;
const xml_out_mod = @import("xml_out.zig");
const joinPad = xml_out_mod.joinPad;
const xml_in_mod = @import("xml_in.zig");
const XmlParser = xml_in_mod.XmlParser;
const put = xml_in_mod.put;

// ------------------------------------------------------------------ JS out / in (port of jsview.ts)
pub fn jsLit(o: *Out, v: Value, pad: []const u8) Err!void {
    switch (v) {
        .null => try o.s("null"),
        .bool => |b| try o.s(if (b) "true" else "false"),
        .num => |n| try o.s(n),
        .str => |s| try jsonStr(o, s),
        .arr => |items| {
            if (items.len == 0) return o.s("[]");
            const inner = try joinPad(o.a, pad, "  ");
            var flat_ok = true;
            for (items) |it| if (it == .arr or it == .obj) {
                flat_ok = false;
            };
            if (flat_ok) {
                var f = Out{ .a = o.a };
                try f.c('[');
                for (items, 0..) |it, k| {
                    if (k > 0) try f.s(", ");
                    try jsLit(&f, it, inner);
                }
                try f.c(']');
                if (jsLen(f.list.items) + jsLen(pad) <= 100) return o.s(f.list.items);
            }
            try o.s("[\n");
            for (items) |it| {
                try o.s(inner);
                try jsLit(o, it, inner);
                try o.s(",\n");
            }
            try o.s(pad);
            try o.c(']');
        },
        .obj => |fields| {
            if (fields.len == 0) return o.s("{}");
            const inner = try joinPad(o.a, pad, "  ");
            try o.s("{\n");
            for (fields) |f| {
                try o.s(inner);
                if (isIdent(f.key)) try o.s(f.key) else try jsonStr(o, f.key);
                try o.s(": ");
                try jsLit(o, f.val, inner);
                try o.s(",\n");
            }
            try o.s(pad);
            try o.c('}');
        },
    }
}

pub const JsParser = struct {
    src: []const u8,
    i: usize = 0,
    a: Allocator,
    pub fn ws(p: *JsParser) Err!void {
        while (true) {
            while (p.i < p.src.len and XmlParser.isWs(p.src[p.i])) p.i += 1;
            if (std.mem.startsWith(u8, p.src[p.i..], "//")) {
                p.i = std.mem.indexOfScalarPos(u8, p.src, p.i, '\n') orelse p.src.len;
                continue;
            }
            if (std.mem.startsWith(u8, p.src[p.i..], "/*")) {
                const e = std.mem.indexOfPos(u8, p.src, p.i + 2, "*/") orelse return setErr("comment /* is not closed", .{}, p.i);
                p.i = e + 2;
                continue;
            }
            return;
        }
    }
    pub fn str(p: *JsParser) Err![]const u8 {
        const q = p.src[p.i];
        const start = p.i;
        p.i += 1;
        var o = Out{ .a = p.a };
        while (p.i < p.src.len and p.src[p.i] != q) {
            const ch = p.src[p.i];
            if (ch == '\n') return setErr("a string cannot span lines (use \\n)", .{}, start);
            if (ch == '\\') {
                p.i += 1;
                if (p.i >= p.src.len) break;
                const e = p.src[p.i];
                if (e == 'u') {
                    if (p.i + 5 > p.src.len) return setErr("bad \\u escape", .{}, p.i);
                    const cp = std.fmt.parseInt(u21, p.src[p.i + 1 .. p.i + 5], 16) catch return setErr("bad \\u escape", .{}, p.i);
                    var b: [4]u8 = undefined;
                    const n = std.unicode.utf8Encode(cp, &b) catch return setErr("bad \\u escape", .{}, p.i);
                    try o.s(b[0..n]);
                    p.i += 5;
                    continue;
                }
                try o.c(switch (e) {
                    'n' => '\n',
                    't' => '\t',
                    'r' => '\r',
                    'b' => 0x08,
                    'f' => 0x0C,
                    '0' => 0,
                    else => e,
                });
                p.i += 1;
                continue;
            }
            try o.c(ch);
            p.i += 1;
        }
        if (p.i >= p.src.len) return setErr("string is not closed", .{}, start);
        p.i += 1;
        return try o.take();
    }
    pub fn value(p: *JsParser) Err!Value {
        try p.ws();
        if (p.i >= p.src.len) return setErr("unexpected end: only data (objects, lists, text, numbers) is read here", .{}, p.i);
        const ch = p.src[p.i];
        if (ch == '{') {
            p.i += 1;
            var fields: std.ArrayList(Field) = .empty;
            while (true) {
                try p.ws();
                if (p.i < p.src.len and p.src[p.i] == '}') {
                    p.i += 1;
                    break;
                }
                var k: []const u8 = undefined;
                if (p.i < p.src.len and (p.src[p.i] == '"' or p.src[p.i] == '\'')) k = try p.str() else {
                    const s = p.i;
                    if (p.i >= p.src.len or !(std.ascii.isAlphabetic(p.src[p.i]) or p.src[p.i] == '_' or p.src[p.i] == '$')) return setErr("expected a key", .{}, p.i);
                    while (p.i < p.src.len and (std.ascii.isAlphanumeric(p.src[p.i]) or p.src[p.i] == '_' or p.src[p.i] == '$')) p.i += 1;
                    k = p.src[s..p.i];
                }
                try p.ws();
                if (p.i >= p.src.len or p.src[p.i] != ':') return setErr("expected : after {s}", .{k}, p.i);
                p.i += 1;
                const v = try p.value();
                try put(p.a, &fields, k, v);
                try p.ws();
                if (p.i < p.src.len and p.src[p.i] == ',') {
                    p.i += 1;
                    continue;
                }
                if (p.i < p.src.len and p.src[p.i] == '}') {
                    p.i += 1;
                    break;
                }
                return setErr("expected , or }}", .{}, p.i);
            }
            return .{ .obj = try fields.toOwnedSlice(p.a) };
        }
        if (ch == '[') {
            p.i += 1;
            var items: std.ArrayList(Value) = .empty;
            while (true) {
                try p.ws();
                if (p.i < p.src.len and p.src[p.i] == ']') {
                    p.i += 1;
                    break;
                }
                try items.append(p.a, try p.value());
                try p.ws();
                if (p.i < p.src.len and p.src[p.i] == ',') {
                    p.i += 1;
                    continue;
                }
                if (p.i < p.src.len and p.src[p.i] == ']') {
                    p.i += 1;
                    break;
                }
                return setErr("expected , or ]", .{}, p.i);
            }
            return .{ .arr = try items.toOwnedSlice(p.a) };
        }
        if (ch == '"' or ch == '\'') return .{ .str = try p.str() };
        const rest = p.src[p.i..];
        if (std.mem.startsWith(u8, rest, "true")) {
            p.i += 4;
            return .{ .bool = true };
        }
        if (std.mem.startsWith(u8, rest, "false")) {
            p.i += 5;
            return .{ .bool = false };
        }
        if (std.mem.startsWith(u8, rest, "null")) {
            p.i += 4;
            return .null;
        }
        const s = p.i;
        if (p.i < p.src.len and p.src[p.i] == '-') p.i += 1;
        while (p.i < p.src.len and (std.ascii.isDigit(p.src[p.i]) or p.src[p.i] == '.')) p.i += 1;
        if (p.i < p.src.len and (p.src[p.i] == 'e' or p.src[p.i] == 'E')) {
            p.i += 1;
            if (p.i < p.src.len and (p.src[p.i] == '+' or p.src[p.i] == '-')) p.i += 1;
            while (p.i < p.src.len and std.ascii.isDigit(p.src[p.i])) p.i += 1;
        }
        if (p.i == s or (p.i == s + 1 and p.src[s] == '-')) {
            if (ch == '`') return setErr("template strings are code: use \"…\"", .{}, s);
            return setErr("unexpected \"{c}\": only data (objects, lists, text, numbers) is read here", .{ch}, s);
        }
        return .{ .num = p.src[s..p.i] };
    }
};
pub fn readJs(a: Allocator, src: []const u8) Err!Value {
    var p = JsParser{ .src = src, .a = a };
    try p.ws();
    if (std.mem.startsWith(u8, src[p.i..], "export")) {
        p.i += 6;
        while (p.i < src.len and XmlParser.isWs(src[p.i])) p.i += 1;
        if (!std.mem.startsWith(u8, src[p.i..], "default")) return setErr("only one export default {{ … }} is read", .{}, p.i);
        p.i += 7;
    } else if (std.mem.startsWith(u8, src[p.i..], "module.exports")) {
        p.i += 14;
        while (p.i < src.len and XmlParser.isWs(src[p.i])) p.i += 1;
        if (p.i >= src.len or src[p.i] != '=') return setErr("expected = after module.exports", .{}, p.i);
        p.i += 1;
    }
    const v = try p.value();
    try p.ws();
    if (p.i < src.len and src[p.i] == ';') p.i += 1;
    try p.ws();
    if (p.i < src.len) return setErr("only one export default {{ … }} is read; this looks like code (use tools/nc28c.ts --run)", .{}, p.i);
    return v;
}
