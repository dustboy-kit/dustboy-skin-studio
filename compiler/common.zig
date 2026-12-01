// nc28c: the value tree, error state and small helpers shared by every reader and writer (see nc28c.zig).
const std = @import("std");
const Allocator = std.mem.Allocator;


pub const Value = union(enum) {
    null,
    bool: bool,
    num: []const u8, // as written: 0.7 stays 0.7
    str: []const u8,
    arr: []Value,
    obj: []Field,
};
pub const Field = struct { key: []const u8, val: Value };
pub const Err = error{ Syntax, OutOfMemory };

// ------------------------------------------------------------------ results and errors
pub var out_text: []const u8 = "";
pub var err_line: u32 = 0;
pub var err_msg_buf: [512]u8 = undefined;
pub var err_pos: usize = 0;

pub fn setErr(comptime fmt: []const u8, args: anytype, pos: usize) Err {
    const m = std.fmt.bufPrint(&err_msg_buf, fmt, args) catch err_msg_buf[0..0];
    out_text = m;
    err_pos = pos;
    return error.Syntax;
}

// ------------------------------------------------------------------ helpers
pub fn isObj(v: Value) bool {
    return v == .obj;
}
pub fn isScalar(v: Value) bool {
    return switch (v) {
        .null, .bool, .num, .str => true,
        else => false,
    };
}
pub fn get(fields: []const Field, key: []const u8) ?Value {
    for (fields) |f| if (std.mem.eql(u8, f.key, key)) return f.val;
    return null;
}
pub fn inList(list: []const []const u8, s: []const u8) bool {
    for (list) |x| if (std.mem.eql(u8, x, s)) return true;
    return false;
}
pub const NUM = [_][]const u8{ "abi", "x", "y", "w", "h", "size", "radius", "border_w", "border_opa", "bg_opa", "blink_ms", "typing_ms", "typing_repeat_ms", "speed", "density", "trail", "ext_click", "timeout_ms", "hidden" };
pub fn isName(s: []const u8) bool { // ^[A-Za-z_][\w.-]*$
    if (s.len == 0) return false;
    if (!(std.ascii.isAlphabetic(s[0]) or s[0] == '_')) return false;
    for (s[1..]) |ch| if (!(std.ascii.isAlphanumeric(ch) or ch == '_' or ch == '.' or ch == '-')) return false;
    return true;
}
pub fn isIdent(s: []const u8) bool { // ^[A-Za-z_$][\w$]*$
    if (s.len == 0) return false;
    if (!(std.ascii.isAlphabetic(s[0]) or s[0] == '_' or s[0] == '$')) return false;
    for (s[1..]) |ch| if (!(std.ascii.isAlphanumeric(ch) or ch == '_' or ch == '$')) return false;
    return true;
}
/// the length JavaScript reports (UTF-16 code units): the writers wrap lines on it, like the TypeScript code
pub fn jsLen(s: []const u8) usize {
    var n: usize = 0;
    for (s) |b| {
        if (b & 0xC0 != 0x80) n += 1;
        if (b >= 0xF0) n += 1;
    }
    return n;
}
pub fn kind(v: Value) u8 {
    return switch (v) {
        .num => 'n',
        .str => 's',
        .bool => 'b',
        else => 'z',
    };
}
pub fn lineOf(src: []const u8, pos: usize) u32 {
    var n: u32 = 1;
    for (src[0..@min(pos, src.len)]) |ch| {
        if (ch == '\n') n += 1;
    }
    return n;
}

pub const Out = struct {
    list: std.ArrayList(u8) = .empty,
    a: Allocator,
    pub fn s(o: *Out, x: []const u8) Err!void {
        try o.list.appendSlice(o.a, x);
    }
    pub fn c(o: *Out, ch: u8) Err!void {
        try o.list.append(o.a, ch);
    }
    pub fn take(o: *Out) Err![]const u8 {
        return try o.list.toOwnedSlice(o.a);
    }
};

/// JSON.stringify of a string
pub fn jsonStr(o: *Out, s: []const u8) Err!void {
    try o.c('"');
    for (s) |ch| switch (ch) {
        '"' => try o.s("\\\""),
        '\\' => try o.s("\\\\"),
        '\n' => try o.s("\\n"),
        '\r' => try o.s("\\r"),
        '\t' => try o.s("\\t"),
        0x08 => try o.s("\\b"),
        0x0C => try o.s("\\f"),
        else => if (ch < 0x20) {
            var b: [6]u8 = undefined;
            try o.s(std.fmt.bufPrint(&b, "\\u{x:0>4}", .{ch}) catch unreachable);
        } else try o.c(ch),
    };
    try o.c('"');
}
