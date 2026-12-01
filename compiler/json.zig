// nc28c: JSON in and out (JSON.stringify(v, null, 2) + "\n", and compact). See nc28c.zig.
const std = @import("std");
const Allocator = std.mem.Allocator;
const cm = @import("common.zig");
const Value = cm.Value;
const Field = cm.Field;
const Err = cm.Err;
const setErr = cm.setErr;
const Out = cm.Out;
const jsonStr = cm.jsonStr;

// ------------------------------------------------------------------ JSON in
pub const JsonParser = struct {
    src: []const u8,
    i: usize = 0,
    a: Allocator,
    pub fn ws(p: *JsonParser) void {
        while (p.i < p.src.len and (p.src[p.i] == ' ' or p.src[p.i] == '\t' or p.src[p.i] == '\n' or p.src[p.i] == '\r')) p.i += 1;
    }
    pub fn value(p: *JsonParser) Err!Value {
        p.ws();
        if (p.i >= p.src.len) return setErr("JSON ends too early", .{}, p.i);
        const ch = p.src[p.i];
        if (ch == '{') {
            p.i += 1;
            var fields: std.ArrayList(Field) = .empty;
            p.ws();
            if (p.i < p.src.len and p.src[p.i] == '}') {
                p.i += 1;
                return .{ .obj = try fields.toOwnedSlice(p.a) };
            }
            while (true) {
                p.ws();
                if (p.i >= p.src.len or p.src[p.i] != '"') return setErr("expected a key in quotes", .{}, p.i);
                const k = try p.string();
                p.ws();
                if (p.i >= p.src.len or p.src[p.i] != ':') return setErr("expected : after a key", .{}, p.i);
                p.i += 1;
                const v = try p.value();
                try fields.append(p.a, .{ .key = k, .val = v });
                p.ws();
                if (p.i < p.src.len and p.src[p.i] == ',') {
                    p.i += 1;
                    continue;
                }
                if (p.i < p.src.len and p.src[p.i] == '}') {
                    p.i += 1;
                    return .{ .obj = try fields.toOwnedSlice(p.a) };
                }
                return setErr("expected , or }}", .{}, p.i);
            }
        }
        if (ch == '[') {
            p.i += 1;
            var items: std.ArrayList(Value) = .empty;
            p.ws();
            if (p.i < p.src.len and p.src[p.i] == ']') {
                p.i += 1;
                return .{ .arr = try items.toOwnedSlice(p.a) };
            }
            while (true) {
                try items.append(p.a, try p.value());
                p.ws();
                if (p.i < p.src.len and p.src[p.i] == ',') {
                    p.i += 1;
                    continue;
                }
                if (p.i < p.src.len and p.src[p.i] == ']') {
                    p.i += 1;
                    return .{ .arr = try items.toOwnedSlice(p.a) };
                }
                return setErr("expected , or ]", .{}, p.i);
            }
        }
        if (ch == '"') return .{ .str = try p.string() };
        if (std.mem.startsWith(u8, p.src[p.i..], "true")) {
            p.i += 4;
            return .{ .bool = true };
        }
        if (std.mem.startsWith(u8, p.src[p.i..], "false")) {
            p.i += 5;
            return .{ .bool = false };
        }
        if (std.mem.startsWith(u8, p.src[p.i..], "null")) {
            p.i += 4;
            return .null;
        }
        return .{ .num = try p.number() };
    }
    pub fn number(p: *JsonParser) Err![]const u8 {
        const start = p.i;
        if (p.i < p.src.len and p.src[p.i] == '-') p.i += 1;
        if (p.i >= p.src.len or !std.ascii.isDigit(p.src[p.i])) return setErr("unexpected character", .{}, start);
        if (p.src[p.i] == '0') p.i += 1 else while (p.i < p.src.len and std.ascii.isDigit(p.src[p.i])) p.i += 1;
        if (p.i < p.src.len and p.src[p.i] == '.') {
            p.i += 1;
            if (p.i >= p.src.len or !std.ascii.isDigit(p.src[p.i])) return setErr("a number needs digits after the dot", .{}, p.i);
            while (p.i < p.src.len and std.ascii.isDigit(p.src[p.i])) p.i += 1;
        }
        if (p.i < p.src.len and (p.src[p.i] == 'e' or p.src[p.i] == 'E')) {
            p.i += 1;
            if (p.i < p.src.len and (p.src[p.i] == '+' or p.src[p.i] == '-')) p.i += 1;
            if (p.i >= p.src.len or !std.ascii.isDigit(p.src[p.i])) return setErr("bad exponent", .{}, p.i);
            while (p.i < p.src.len and std.ascii.isDigit(p.src[p.i])) p.i += 1;
        }
        return p.src[start..p.i];
    }
    pub fn hex4(p: *JsonParser) Err!u21 {
        if (p.i + 4 > p.src.len) return setErr("bad \\u escape", .{}, p.i);
        const v = std.fmt.parseInt(u21, p.src[p.i .. p.i + 4], 16) catch return setErr("bad \\u escape", .{}, p.i);
        p.i += 4;
        return v;
    }
    pub fn string(p: *JsonParser) Err![]const u8 {
        const start = p.i;
        p.i += 1;
        var o = Out{ .a = p.a };
        while (true) {
            if (p.i >= p.src.len) return setErr("a string is not closed", .{}, start);
            const ch = p.src[p.i];
            if (ch == '"') {
                p.i += 1;
                return try o.take();
            }
            if (ch < 0x20) return setErr("control character in a string", .{}, p.i);
            if (ch != '\\') {
                try o.c(ch);
                p.i += 1;
                continue;
            }
            p.i += 1;
            if (p.i >= p.src.len) return setErr("a string is not closed", .{}, start);
            const e = p.src[p.i];
            p.i += 1;
            switch (e) {
                '"' => try o.c('"'),
                '\\' => try o.c('\\'),
                '/' => try o.c('/'),
                'b' => try o.c(0x08),
                'f' => try o.c(0x0C),
                'n' => try o.c('\n'),
                'r' => try o.c('\r'),
                't' => try o.c('\t'),
                'u' => {
                    var cp = try p.hex4();
                    if (cp >= 0xD800 and cp <= 0xDBFF and p.i + 6 <= p.src.len and p.src[p.i] == '\\' and p.src[p.i + 1] == 'u') {
                        p.i += 2;
                        const lo = try p.hex4();
                        if (lo >= 0xDC00 and lo <= 0xDFFF) cp = 0x10000 + ((cp - 0xD800) << 10) + (lo - 0xDC00);
                    }
                    var b: [4]u8 = undefined;
                    const n = std.unicode.utf8Encode(cp, &b) catch return setErr("bad character in \\u escape", .{}, p.i);
                    try o.s(b[0..n]);
                },
                else => return setErr("bad escape in a string", .{}, p.i - 2),
            }
        }
    }
};

pub fn readJson(a: Allocator, src: []const u8) Err!Value {
    var p = JsonParser{ .src = src, .a = a };
    const v = try p.value();
    p.ws();
    if (p.i < src.len) return setErr("extra text after the JSON", .{}, p.i);
    return v;
}

// ------------------------------------------------------------------ JSON out (JSON.stringify(v, null, 2) + "\n", and compact)
pub fn writeJson(o: *Out, v: Value, depth: usize, pretty: bool) Err!void {
    switch (v) {
        .null => try o.s("null"),
        .bool => |b| try o.s(if (b) "true" else "false"),
        .num => |n| try o.s(n),
        .str => |s| try jsonStr(o, s),
        .arr => |items| {
            if (items.len == 0) return o.s("[]");
            try o.c('[');
            for (items, 0..) |it, k| {
                if (k > 0) try o.c(',');
                if (pretty) {
                    try o.c('\n');
                    try indent(o, depth + 1);
                }
                try writeJson(o, it, depth + 1, pretty);
            }
            if (pretty) {
                try o.c('\n');
                try indent(o, depth);
            }
            try o.c(']');
        },
        .obj => |fields| {
            if (fields.len == 0) return o.s("{}");
            try o.c('{');
            for (fields, 0..) |f, k| {
                if (k > 0) try o.c(',');
                if (pretty) {
                    try o.c('\n');
                    try indent(o, depth + 1);
                }
                try jsonStr(o, f.key);
                try o.s(if (pretty) ": " else ":");
                try writeJson(o, f.val, depth + 1, pretty);
            }
            if (pretty) {
                try o.c('\n');
                try indent(o, depth);
            }
            try o.c('}');
        },
    }
}
pub fn indent(o: *Out, depth: usize) Err!void {
    var k: usize = 0;
    while (k < depth) : (k += 1) try o.s("  ");
}
