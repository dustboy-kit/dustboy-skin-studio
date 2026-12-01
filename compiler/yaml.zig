// nc28c: YAML out (basic block style; the TypeScript reader reads it back). See nc28c.zig.
const std = @import("std");
const Allocator = std.mem.Allocator;
const cm = @import("common.zig");
const Value = cm.Value;
const Field = cm.Field;
const Err = cm.Err;
const isScalar = cm.isScalar;
const inList = cm.inList;
const isName = cm.isName;
const Out = cm.Out;
const jsonStr = cm.jsonStr;
const json_mod = @import("json.zig");
const indent = json_mod.indent;
const xml_in_mod = @import("xml_in.zig");
const isNumText = xml_in_mod.isNumText;

// ------------------------------------------------------------------ YAML out (basic block style; the TypeScript reader reads it back)
pub fn yamlPlainOk(s: []const u8) bool {
    if (s.len == 0) return false;
    if (s[0] == ' ' or s[s.len - 1] == ' ') return false;
    if (std.mem.indexOfScalar(u8, "-?:,[]{}#&*!|>'\"%@`~", s[0]) != null) return false;
    for (s) |ch| if (ch < 0x20 or ch == 0x7F) return false;
    if (std.mem.indexOf(u8, s, ": ") != null or std.mem.indexOf(u8, s, " #") != null or s[s.len - 1] == ':') return false;
    const words = [_][]const u8{ "true", "false", "null", "yes", "no", "on", "off", "y", "n", "True", "False", "Null", "TRUE", "FALSE", "NULL", "Yes", "No", "YES", "NO", "On", "Off", "ON", "OFF", "~" };
    if (inList(&words, s)) return false;
    if (isNumText(s) or std.mem.startsWith(u8, s, "0x") or std.mem.startsWith(u8, s, "0o") or std.mem.startsWith(u8, s, ".")) return false;
    var digits = true;
    for (s) |ch| if (!(std.ascii.isDigit(ch) or ch == '.' or ch == '-' or ch == '+' or ch == 'e' or ch == 'E' or ch == '_')) {
        digits = false;
    };
    return !digits;
}
pub fn yamlScalar(o: *Out, v: Value) Err!void {
    switch (v) {
        .null => try o.s("null"),
        .bool => |b| try o.s(if (b) "true" else "false"),
        .num => |n| try o.s(n),
        .str => |s| if (yamlPlainOk(s)) try o.s(s) else try jsonStr(o, s),
        .arr => try o.s("[]"),
        .obj => try o.s("{}"),
    }
}
pub fn yamlKey(o: *Out, k: []const u8) Err!void {
    if (yamlPlainOk(k) and isName(k)) try o.s(k) else try jsonStr(o, k);
}
pub fn isEmptyColl(v: Value) bool {
    return (v == .arr and v.arr.len == 0) or (v == .obj and v.obj.len == 0);
}
pub fn yamlFields(o: *Out, fields: []const Field, depth: usize, first_inline: bool) Err!void {
    for (fields, 0..) |f, k| {
        if (!(k == 0 and first_inline)) try indent(o, depth);
        try yamlKey(o, f.key);
        try o.c(':');
        try yamlBlock(o, f.val, depth);
    }
}
/// after "key:" or "- ": the value, inline when scalar or empty, else on the next lines
pub fn yamlBlock(o: *Out, v: Value, depth: usize) Err!void {
    if (isScalar(v) or isEmptyColl(v)) {
        try o.c(' ');
        try yamlScalar(o, v);
        try o.c('\n');
        return;
    }
    try o.c('\n');
    switch (v) {
        .obj => |fields| try yamlFields(o, fields, depth + 1, false),
        .arr => |items| try yamlItems(o, items, depth + 1),
        else => unreachable,
    }
}
pub fn yamlItems(o: *Out, items: []const Value, depth: usize) Err!void {
    for (items) |it| {
        try indent(o, depth);
        try o.s("- ");
        switch (it) {
            .obj => |fields| if (fields.len == 0) try o.s("{}\n") else try yamlFields(o, fields, depth + 1, true),
            .arr => |sub| if (sub.len == 0) try o.s("[]\n") else {
                try o.c('\n');
                try yamlItems(o, sub, depth + 1);
            },
            else => {
                try yamlScalar(o, it);
                try o.c('\n');
            },
        }
    }
}
pub fn toYaml(a: Allocator, v: Value) Err![]const u8 {
    var o = Out{ .a = a };
    switch (v) {
        .obj => |fields| if (fields.len == 0) try o.s("{}\n") else try yamlFields(&o, fields, 0, false),
        .arr => |items| if (items.len == 0) try o.s("[]\n") else try yamlItems(&o, items, 0),
        else => {
            try yamlScalar(&o, v);
            try o.c('\n');
        },
    }
    return try o.take();
}
