// nc28c: XML in, a port of studio/src/lib/xmlview.ts readXml. See nc28c.zig.
const std = @import("std");
const Allocator = std.mem.Allocator;
const cm = @import("common.zig");
const Value = cm.Value;
const Field = cm.Field;
const Err = cm.Err;
const setErr = cm.setErr;
const inList = cm.inList;
const NUM = cm.NUM;
const Out = cm.Out;
const json_mod = @import("json.zig");
const readJson = json_mod.readJson;
const xml_out_mod = @import("xml_out.zig");
const Attr = xml_out_mod.Attr;
const tag = xml_out_mod.tag;

// ------------------------------------------------------------------ XML in (port of xmlview.ts)
pub const El = struct { name: []const u8, attrs: []Attr, kids: []El, text: []const u8, start: usize };

pub const XmlParser = struct {
    src: []const u8,
    i: usize = 0,
    a: Allocator,
    pub fn isWs(ch: u8) bool {
        return ch == ' ' or ch == '\t' or ch == '\n' or ch == '\r';
    }
    pub fn skipWs(p: *XmlParser) void {
        while (p.i < p.src.len and isWs(p.src[p.i])) p.i += 1;
    }
    pub fn skipMisc(p: *XmlParser) Err!void {
        while (true) {
            p.skipWs();
            if (std.mem.startsWith(u8, p.src[p.i..], "<?")) {
                const e = std.mem.indexOfPos(u8, p.src, p.i, "?>") orelse return setErr("unclosed <?", .{}, p.i);
                p.i = e + 2;
                continue;
            }
            if (std.mem.startsWith(u8, p.src[p.i..], "<!--")) {
                const e = std.mem.indexOfPos(u8, p.src, p.i, "-->") orelse return setErr("unclosed comment <!--", .{}, p.i);
                p.i = e + 3;
                continue;
            }
            return;
        }
    }
    pub fn name(p: *XmlParser) Err![]const u8 {
        const start = p.i;
        if (p.i >= p.src.len or !(std.ascii.isAlphabetic(p.src[p.i]) or p.src[p.i] == '_')) return setErr("expected a tag or attribute name", .{}, p.i);
        while (p.i < p.src.len and (std.ascii.isAlphanumeric(p.src[p.i]) or p.src[p.i] == '_' or p.src[p.i] == '.' or p.src[p.i] == ':' or p.src[p.i] == '-')) p.i += 1;
        return p.src[start..p.i];
    }
    pub fn decode(p: *XmlParser, raw: []const u8, at: usize) Err![]const u8 {
        if (std.mem.indexOfScalar(u8, raw, '&') == null) return raw;
        var o = Out{ .a = p.a };
        var k: usize = 0;
        while (k < raw.len) {
            if (raw[k] != '&') {
                try o.c(raw[k]);
                k += 1;
                continue;
            }
            const semi = std.mem.indexOfScalarPos(u8, raw, k, ';') orelse return setErr("unknown entity", .{}, at);
            const ent = raw[k + 1 .. semi];
            if (ent.len > 1 and ent[0] == '#') {
                const cp = (if (ent[1] == 'x') std.fmt.parseInt(u21, ent[2..], 16) else std.fmt.parseInt(u21, ent[1..], 10)) catch return setErr("bad character reference &{s};", .{ent}, at);
                var b: [4]u8 = undefined;
                const n = std.unicode.utf8Encode(cp, &b) catch return setErr("bad character reference &{s};", .{ent}, at);
                try o.s(b[0..n]);
            } else if (std.mem.eql(u8, ent, "amp")) try o.c('&') else if (std.mem.eql(u8, ent, "lt")) try o.c('<') else if (std.mem.eql(u8, ent, "gt")) try o.c('>') else if (std.mem.eql(u8, ent, "quot")) try o.c('"') else if (std.mem.eql(u8, ent, "apos")) try o.c('\'') else return setErr("unknown entity &{s};", .{ent}, at);
            k = semi + 1;
        }
        return try o.take();
    }
    pub fn element(p: *XmlParser) Err!El {
        const start = p.i;
        if (p.i >= p.src.len or p.src[p.i] != '<') return setErr("expected <", .{}, p.i);
        p.i += 1;
        const nm = try p.name();
        var attrs: std.ArrayList(Attr) = .empty;
        var kids: std.ArrayList(El) = .empty;
        var text = Out{ .a = p.a };
        while (true) {
            p.skipWs();
            if (std.mem.startsWith(u8, p.src[p.i..], "/>")) {
                p.i += 2;
                return .{ .name = nm, .attrs = try attrs.toOwnedSlice(p.a), .kids = &.{}, .text = "", .start = start };
            }
            if (p.i < p.src.len and p.src[p.i] == '>') {
                p.i += 1;
                break;
            }
            if (p.i >= p.src.len) return setErr("<{s}> is not closed", .{nm}, start);
            const at = p.i;
            const k = try p.name();
            for (attrs.items) |x| if (std.mem.eql(u8, x.k, k)) return setErr("{s} appears twice in <{s}>", .{ k, nm }, at);
            p.skipWs();
            if (p.i >= p.src.len or p.src[p.i] != '=') return setErr("{s} needs a value: {s}=\"…\"", .{ k, k }, p.i);
            p.i += 1;
            p.skipWs();
            if (p.i >= p.src.len or (p.src[p.i] != '"' and p.src[p.i] != '\'')) return setErr("the value of {s} needs quotes", .{k}, p.i);
            const q = p.src[p.i];
            const e = std.mem.indexOfScalarPos(u8, p.src, p.i + 1, q) orelse return setErr("the value of {s} is not closed", .{k}, p.i);
            const raw = p.src[p.i + 1 .. e];
            if (std.mem.indexOfScalar(u8, raw, '<') != null) return setErr("write < as &lt; in {s}", .{k}, p.i);
            try attrs.append(p.a, .{ .k = k, .v = try p.decode(raw, p.i) });
            p.i = e + 1;
        }
        while (true) {
            if (p.i >= p.src.len) return setErr("<{s}> has no </{s}>", .{ nm, nm }, start);
            if (std.mem.startsWith(u8, p.src[p.i..], "<!--")) {
                const e = std.mem.indexOfPos(u8, p.src, p.i, "-->") orelse return setErr("unclosed comment <!--", .{}, p.i);
                p.i = e + 3;
                continue;
            }
            if (std.mem.startsWith(u8, p.src[p.i..], "</")) {
                const at = p.i;
                p.i += 2;
                const n = try p.name();
                if (!std.mem.eql(u8, n, nm)) return setErr("expected </{s}>, found </{s}>", .{ nm, n }, at);
                p.skipWs();
                if (p.i >= p.src.len or p.src[p.i] != '>') return setErr("</{s}> is not closed", .{n}, at);
                p.i += 1;
                return .{ .name = nm, .attrs = try attrs.toOwnedSlice(p.a), .kids = try kids.toOwnedSlice(p.a), .text = try text.take(), .start = start };
            }
            if (p.src[p.i] == '<') {
                try kids.append(p.a, try p.element());
                continue;
            }
            const e = std.mem.indexOfScalarPos(u8, p.src, p.i, '<') orelse p.src.len;
            try text.s(try p.decode(p.src[p.i..e], p.i));
            p.i = e;
        }
    }
};

pub fn isNumText(s: []const u8) bool { // ^-?\d+(\.\d+)?(e[-+]?\d+)?$ (case-insensitive e)
    var k: usize = 0;
    if (k < s.len and s[k] == '-') k += 1;
    const d0 = k;
    while (k < s.len and std.ascii.isDigit(s[k])) k += 1;
    if (k == d0) return false;
    if (k < s.len and s[k] == '.') {
        k += 1;
        const d1 = k;
        while (k < s.len and std.ascii.isDigit(s[k])) k += 1;
        if (k == d1) return false;
    }
    if (k < s.len and (s[k] == 'e' or s[k] == 'E')) {
        k += 1;
        if (k < s.len and (s[k] == '+' or s[k] == '-')) k += 1;
        const d2 = k;
        while (k < s.len and std.ascii.isDigit(s[k])) k += 1;
        if (k == d2) return false;
    }
    return k == s.len;
}
pub fn isBlank(s: []const u8) bool {
    for (s) |ch| if (!XmlParser.isWs(ch)) return false;
    return true;
}

pub fn typed(a: Allocator, el: El, into: *std.ArrayList(Field)) Err!void {
    var types_s: []const u8 = "";
    for (el.attrs) |at| if (std.mem.eql(u8, at.k, "types")) {
        types_s = at.v;
    };
    for (el.attrs) |at| {
        if (std.mem.eql(u8, at.k, "types")) continue;
        var t: u8 = if (inList(&NUM, at.k)) 'n' else 's';
        var it = std.mem.tokenizeAny(u8, types_s, " \t\n");
        while (it.next()) |tok| {
            const colon = std.mem.indexOfScalar(u8, tok, ':') orelse continue;
            if (std.mem.eql(u8, tok[0..colon], at.k) and colon + 1 < tok.len) t = tok[colon + 1];
        }
        const v: Value = switch (t) {
            'n' => blk: {
                const trimmed = std.mem.trim(u8, at.v, " \t\n\r");
                if (!isNumText(trimmed)) return setErr("{s} must be a number, not \"{s}\"", .{ at.k, at.v }, el.start);
                break :blk .{ .num = trimmed };
            },
            'b' => .{ .bool = std.mem.eql(u8, at.v, "true") },
            'z' => .null,
            else => .{ .str = at.v },
        };
        try into.append(a, .{ .key = at.k, .val = v });
    }
    const textual = std.mem.eql(u8, el.name, "s") or std.mem.eql(u8, el.name, "n") or std.mem.eql(u8, el.name, "json");
    if (!textual and !isBlank(el.text)) return setErr("text inside <{s}>: put it in an attribute, e.g. text=\"…\"", .{el.name}, el.start);
}
pub fn jsonEl(a: Allocator, el: El, into: *std.ArrayList(Field)) Err!void {
    var key: ?[]const u8 = null;
    for (el.attrs) |at| if (std.mem.eql(u8, at.k, "key")) {
        key = at.v;
    };
    if (key == null) return setErr("<json> needs key=\"…\"", .{}, el.start);
    const v = readJson(a, el.text) catch return setErr("<json key=\"{s}\"> is not valid JSON", .{key.?}, el.start);
    try put(a, into, key.?, v);
}
pub fn put(a: Allocator, into: *std.ArrayList(Field), key: []const u8, v: Value) Err!void {
    for (into.items) |*f| if (std.mem.eql(u8, f.key, key)) {
        f.val = v;
        return;
    };
    try into.append(a, .{ .key = key, .val = v });
}
pub fn valueOf(a: Allocator, el: El) Err!Value {
    for (el.attrs) |at| if (std.mem.eql(u8, at.k, "list")) return .{ .arr = &.{} };
    var plain = el.kids.len > 0;
    for (el.kids) |k| if (!(std.mem.eql(u8, k.name, "s") or std.mem.eql(u8, k.name, "n"))) {
        plain = false;
    };
    if (plain) {
        var items: std.ArrayList(Value) = .empty;
        for (el.kids) |k| {
            if (std.mem.eql(u8, k.name, "s")) try items.append(a, .{ .str = k.text }) else {
                const t = std.mem.trim(u8, k.text, " \t\n\r");
                if (!isNumText(t)) return setErr("<n> must hold a number", .{}, k.start);
                try items.append(a, .{ .num = t });
            }
        }
        return .{ .arr = try items.toOwnedSlice(a) };
    }
    var o: std.ArrayList(Field) = .empty;
    try typed(a, el, &o);
    for (el.kids) |k| {
        if (std.mem.eql(u8, k.name, "json")) try jsonEl(a, k, &o) else try put(a, &o, k.name, try valueOf(a, k));
    }
    return .{ .obj = try o.toOwnedSlice(a) };
}
pub fn widgetOf(a: Allocator, el: El) Err!Value {
    var w: std.ArrayList(Field) = .empty;
    if (!std.mem.eql(u8, el.name, "widget")) try w.append(a, .{ .key = "type", .val = .{ .str = el.name } });
    try typed(a, el, &w);
    var when: std.ArrayList(Value) = .empty;
    var children: std.ArrayList(Value) = .empty;
    var when_at: ?usize = null;
    var kids_at: ?usize = null;
    for (el.kids) |k| {
        if (std.mem.eql(u8, k.name, "when")) {
            var r: std.ArrayList(Field) = .empty;
            try typed(a, k, &r);
            if (when_at == null) {
                when_at = w.items.len;
                try w.append(a, .{ .key = "when", .val = .null });
            }
            try when.append(a, .{ .obj = try r.toOwnedSlice(a) });
        } else if (std.mem.eql(u8, k.name, "json")) {
            try jsonEl(a, k, &w);
        } else if (std.mem.eql(u8, k.name, "page") or std.mem.eql(u8, k.name, "design") or std.mem.eql(u8, k.name, "s") or std.mem.eql(u8, k.name, "n")) {
            return setErr("<{s}> cannot be inside <{s}>", .{ k.name, el.name }, k.start);
        } else {
            if (kids_at == null) {
                kids_at = w.items.len;
                try w.append(a, .{ .key = "children", .val = .null });
            }
            try children.append(a, try widgetOf(a, k));
        }
    }
    if (when_at) |i| w.items[i].val = .{ .arr = try when.toOwnedSlice(a) };
    if (kids_at) |i| w.items[i].val = .{ .arr = try children.toOwnedSlice(a) };
    return .{ .obj = try w.toOwnedSlice(a) };
}
pub fn pageOf(a: Allocator, el: El) Err!Value {
    if (!std.mem.eql(u8, el.name, "page")) return setErr("expected <page>, found <{s}>", .{el.name}, el.start);
    var p: std.ArrayList(Field) = .empty;
    try typed(a, el, &p);
    var widgets: std.ArrayList(Value) = .empty;
    const wi = p.items.len;
    try p.append(a, .{ .key = "widgets", .val = .null });
    var json_widgets = false;
    for (el.kids) |k| {
        if (std.mem.eql(u8, k.name, "json")) {
            try jsonEl(a, k, &p);
            for (k.attrs) |at| if (std.mem.eql(u8, at.k, "key") and std.mem.eql(u8, at.v, "widgets")) {
                json_widgets = true;
            };
        } else if (std.mem.eql(u8, k.name, "when")) {
            return setErr("<when> belongs inside a widget", .{}, k.start);
        } else try widgets.append(a, try widgetOf(a, k));
    }
    if (!json_widgets) p.items[wi].val = .{ .arr = try widgets.toOwnedSlice(a) };
    return .{ .obj = try p.toOwnedSlice(a) };
}
pub fn readXml(a: Allocator, src: []const u8, design: bool) Err!Value {
    var p = XmlParser{ .src = src, .a = a };
    try p.skipMisc();
    if (p.i >= src.len) return setErr("empty: start with <page> or <design>", .{}, 0);
    const root = try p.element();
    try p.skipMisc();
    if (p.i < src.len) return setErr("text after the last closing tag", .{}, p.i);
    if (!design) return pageOf(a, root);
    if (!std.mem.eql(u8, root.name, "design")) return setErr("the whole design starts with <design>, found <{s}>", .{root.name}, root.start);
    var d: std.ArrayList(Field) = .empty;
    try typed(a, root, &d);
    var pages: std.ArrayList(Value) = .empty;
    var pages_at: ?usize = null;
    for (root.kids) |k| {
        if (std.mem.eql(u8, k.name, "page")) {
            if (pages_at == null) {
                pages_at = d.items.len;
                try d.append(a, .{ .key = "pages", .val = .null });
            }
            try pages.append(a, try pageOf(a, k));
        } else if (std.mem.eql(u8, k.name, "json")) try jsonEl(a, k, &d) else try put(a, &d, k.name, try valueOf(a, k));
    }
    const slice = try pages.toOwnedSlice(a);
    if (pages_at) |i| d.items[i].val = .{ .arr = slice } else try d.append(a, .{ .key = "pages", .val = .{ .arr = slice } });
    return .{ .obj = try d.toOwnedSlice(a) };
}
