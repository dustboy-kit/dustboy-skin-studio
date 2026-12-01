// nc28c: XML out, a port of studio/src/lib/xmlview.ts toXml. See nc28c.zig.
const std = @import("std");
const Allocator = std.mem.Allocator;
const cm = @import("common.zig");
const Value = cm.Value;
const Field = cm.Field;
const Err = cm.Err;
const isScalar = cm.isScalar;
const get = cm.get;
const inList = cm.inList;
const NUM = cm.NUM;
const isName = cm.isName;
const jsLen = cm.jsLen;
const kind = cm.kind;
const Out = cm.Out;
const json_mod = @import("json.zig");
const writeJson = json_mod.writeJson;

// ------------------------------------------------------------------ XML out (port of xmlview.ts toXml)
pub fn escAttr(o: *Out, s: []const u8) Err!void {
    for (s) |ch| switch (ch) {
        '&' => try o.s("&amp;"),
        '<' => try o.s("&lt;"),
        '"' => try o.s("&quot;"),
        '\n' => try o.s("&#10;"),
        '\r' => try o.s("&#13;"),
        '\t' => try o.s("&#9;"),
        else => try o.c(ch),
    };
}
pub fn escText(o: *Out, s: []const u8) Err!void {
    for (s) |ch| switch (ch) {
        '&' => try o.s("&amp;"),
        '<' => try o.s("&lt;"),
        '>' => try o.s("&gt;"),
        else => try o.c(ch),
    };
}
pub const Attr = struct { k: []const u8, v: []const u8 };
pub const Split = struct { attrs: []Attr, rest: []Field };

pub fn attrsOf(a: Allocator, fields: []const Field, skip: []const []const u8) Err!Split {
    var attrs: std.ArrayList(Attr) = .empty;
    var rest: std.ArrayList(Field) = .empty;
    var types = Out{ .a = a };
    for (fields) |f| {
        if (inList(skip, f.key)) continue;
        if (!isScalar(f.val) or !isName(f.key) or std.mem.eql(u8, f.key, "types")) {
            try rest.append(a, f);
            continue;
        }
        const want: u8 = if (inList(&NUM, f.key)) 'n' else 's';
        if (kind(f.val) != want) {
            if (types.list.items.len > 0) try types.c(' ');
            try types.s(f.key);
            try types.c(':');
            try types.c(kind(f.val));
        }
        const v: []const u8 = switch (f.val) {
            .null => "",
            .bool => |b| if (b) "true" else "false",
            .num => |n| n,
            .str => |s| s,
            else => unreachable,
        };
        try attrs.append(a, .{ .k = f.key, .v = v });
    }
    if (types.list.items.len > 0) try attrs.append(a, .{ .k = "types", .v = try types.take() });
    return .{ .attrs = try attrs.toOwnedSlice(a), .rest = try rest.toOwnedSlice(a) };
}

pub fn tag(a: Allocator, name: []const u8, attrs: []const Attr, pad: []const u8, close: bool) Err![]const u8 {
    var parts: std.ArrayList([]const u8) = .empty;
    for (attrs) |at| {
        var p = Out{ .a = a };
        try p.s(at.k);
        try p.s("=\"");
        try escAttr(&p, at.v);
        try p.c('"');
        try parts.append(a, try p.take());
    }
    var one = Out{ .a = a };
    try one.s(pad);
    try one.c('<');
    try one.s(name);
    for (parts.items) |p| {
        try one.c(' ');
        try one.s(p);
    }
    try one.s(if (close) "/>" else ">");
    const line = try one.take();
    if (jsLen(line) <= 110 or parts.items.len < 2) return line;
    var many = Out{ .a = a }; // Android style: one attribute per line
    try many.s(pad);
    try many.c('<');
    try many.s(name);
    for (parts.items) |p| {
        try many.c('\n');
        try many.s(pad);
        try many.s("    ");
        try many.s(p);
    }
    try many.s(if (close) "/>" else ">");
    return try many.take();
}

pub fn jsonLine(a: Allocator, k: []const u8, v: Value, pad: []const u8) Err![]const u8 {
    var o = Out{ .a = a };
    try o.s(pad);
    try o.s("<json key=\"");
    try escAttr(&o, k);
    try o.s("\">");
    var j = Out{ .a = a };
    try writeJson(&j, v, 0, false);
    try escText(&o, j.list.items);
    try o.s("</json>");
    return try o.take();
}
pub fn joinPad(a: Allocator, pad: []const u8, more: []const u8) Err![]const u8 {
    return try std.mem.concat(a, u8, &.{ pad, more });
}

pub fn valueEls(a: Allocator, lines: *std.ArrayList([]const u8), key: []const u8, v: Value, pad: []const u8) Err!void {
    switch (v) {
        .arr => |items| {
            var plain = true;
            for (items) |it| if (!(it == .str or it == .num)) {
                plain = false;
            };
            if (plain) {
                if (items.len == 0) {
                    try lines.append(a, try std.mem.concat(a, u8, &.{ pad, "<", key, " list=\"\"/>" }));
                    return;
                }
                try lines.append(a, try std.mem.concat(a, u8, &.{ pad, "<", key, ">" }));
                for (items) |it| {
                    var o = Out{ .a = a };
                    try o.s(pad);
                    const t: []const u8 = if (it == .num) "n" else "s";
                    try o.s("  <");
                    try o.s(t);
                    try o.c('>');
                    try escText(&o, if (it == .num) it.num else it.str);
                    try o.s("</");
                    try o.s(t);
                    try o.c('>');
                    try lines.append(a, try o.take());
                }
                try lines.append(a, try std.mem.concat(a, u8, &.{ pad, "</", key, ">" }));
                return;
            }
            try lines.append(a, try jsonLine(a, key, v, pad));
        },
        .obj => |fields| {
            if (!isName(key)) return lines.append(a, try jsonLine(a, key, v, pad));
            const sp = try attrsOf(a, fields, &.{});
            if (sp.rest.len == 0) return lines.append(a, try tag(a, key, sp.attrs, pad, true));
            try lines.append(a, try tag(a, key, sp.attrs, pad, false));
            const inner = try joinPad(a, pad, "  ");
            for (sp.rest) |f| try valueEls(a, lines, f.key, f.val, inner);
            try lines.append(a, try std.mem.concat(a, u8, &.{ pad, "</", key, ">" }));
        },
        else => try lines.append(a, try jsonLine(a, key, v, pad)),
    }
}

pub const RESERVED = [_][]const u8{ "when", "json", "page", "design", "widget" };
pub fn widgetEls(a: Allocator, lines: *std.ArrayList([]const u8), fields: []const Field, pad: []const u8) Err!void {
    const t = get(fields, "type");
    const name: []const u8 = if (t != null and t.? == .str and isName(t.?.str) and !inList(&RESERVED, t.?.str)) t.?.str else "widget";
    const skip: []const []const u8 = if (std.mem.eql(u8, name, "widget")) &.{ "children", "when" } else &.{ "children", "when", "type" };
    const sp = try attrsOf(a, fields, skip);
    const inner = try joinPad(a, pad, "  ");
    var body: std.ArrayList([]const u8) = .empty;
    for (sp.rest) |f| try body.append(a, try jsonLine(a, f.key, f.val, inner));
    const when = get(fields, "when");
    var simple = false;
    if (when != null and when.? == .arr and when.?.arr.len > 0) {
        simple = true;
        for (when.?.arr) |r| {
            if (r != .obj) {
                simple = false;
                break;
            }
            const s = try attrsOf(a, r.obj, &.{});
            if (s.rest.len > 0) simple = false;
        }
    }
    if (simple) {
        for (when.?.arr) |r| {
            const s = try attrsOf(a, r.obj, &.{});
            try body.append(a, try tag(a, "when", s.attrs, inner, true));
        }
    } else if (when != null) try body.append(a, try jsonLine(a, "when", when.?, inner));
    const kids = get(fields, "children");
    var all_obj = kids != null and kids.? == .arr and kids.?.arr.len > 0;
    if (all_obj) for (kids.?.arr) |k| if (k != .obj) {
        all_obj = false;
    };
    if (all_obj) {
        for (kids.?.arr) |k| try widgetEls(a, &body, k.obj, inner);
    } else if (kids != null) try body.append(a, try jsonLine(a, "children", kids.?, inner));
    if (body.items.len == 0) return lines.append(a, try tag(a, name, sp.attrs, pad, true));
    try lines.append(a, try tag(a, name, sp.attrs, pad, false));
    try lines.appendSlice(a, body.items);
    try lines.append(a, try std.mem.concat(a, u8, &.{ pad, "</", name, ">" }));
}

pub fn pageEls(a: Allocator, lines: *std.ArrayList([]const u8), fields: []const Field, pad: []const u8) Err!void {
    const sp = try attrsOf(a, fields, &.{"widgets"});
    const inner = try joinPad(a, pad, "  ");
    var body: std.ArrayList([]const u8) = .empty;
    for (sp.rest) |f| try body.append(a, try jsonLine(a, f.key, f.val, inner));
    const ws = get(fields, "widgets");
    var all_obj = ws != null and ws.? == .arr;
    if (all_obj) for (ws.?.arr) |w| if (w != .obj) {
        all_obj = false;
    };
    if (all_obj) {
        for (ws.?.arr) |w| try widgetEls(a, &body, w.obj, inner);
    } else try body.append(a, try jsonLine(a, "widgets", ws orelse .null, inner));
    if (body.items.len == 0) return lines.append(a, try tag(a, "page", sp.attrs, pad, true));
    try lines.append(a, try tag(a, "page", sp.attrs, pad, false));
    try lines.appendSlice(a, body.items);
    try lines.append(a, try std.mem.concat(a, u8, &.{ pad, "</page>" }));
}

pub fn toXml(a: Allocator, v: Value, design: bool) Err![]const u8 {
    const empty: []const Field = &.{};
    const fields: []const Field = if (v == .obj) v.obj else empty;
    var lines: std.ArrayList([]const u8) = .empty;
    if (!design) {
        try pageEls(a, &lines, fields, "");
    } else {
        const sp = try attrsOf(a, fields, &.{"pages"});
        try lines.append(a, try tag(a, "design", sp.attrs, "", false));
        for (sp.rest) |f| try valueEls(a, &lines, f.key, f.val, "  ");
        if (get(fields, "pages")) |pages| if (pages == .arr) for (pages.arr) |p| try pageEls(a, &lines, if (p == .obj) p.obj else empty, "  ");
        try lines.append(a, "</design>");
    }
    var o = Out{ .a = a };
    for (lines.items, 0..) |l, k| {
        if (k > 0) try o.c('\n');
        try o.s(l);
    }
    try o.c('\n');
    return try o.take();
}
