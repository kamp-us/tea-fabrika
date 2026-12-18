// A small binding around libghostty-vt's WebAssembly module (tag vt-1.1.0).
// Plain ES module, no dependencies, same file in Node and in a browser.
// Throwaway prototype: it wraps only what the checks need.
//
//   const g = await loadGhostty(bytesOrUrl)
//   const t = g.terminal({ cols: 80, rows: 24, scrollbackLines: 1000 })
//   t.write('hello\r\n'); t.resize(40, 24)
//   t.row('screen', 0)  -> { text, cells, wrap, wrapContinuation, prompt }
//   t.onUnknownSequence(seq => ...); t.track('screen', 0, 12) -> mark

// A 3-argument, no-result wasm function that only calls a JS import. We put it
// in the module's function table so the C side can call it back.
const TRAMPOLINE = new Uint8Array([
  0x00,
  0x61,
  0x73,
  0x6d,
  0x01,
  0x00,
  0x00,
  0x00, // magic, version
  0x01,
  0x07,
  0x01,
  0x60,
  0x03,
  0x7f,
  0x7f,
  0x7f,
  0x00, // type: (i32 i32 i32) -> ()
  0x02,
  0x07,
  0x01,
  0x01,
  0x65,
  0x01,
  0x66,
  0x00,
  0x00, // import e.f
  0x07,
  0x05,
  0x01,
  0x01,
  0x66,
  0x00,
  0x00, // export f (the import itself)
]);

const decoder = new TextDecoder();
const encoder = new TextEncoder();

// `source` is wasm bytes (ArrayBuffer or Uint8Array) or a URL string to fetch.
export async function loadGhostty(source) {
  let bytes = source;
  if (typeof source === "string" || source instanceof URL) {
    bytes = await (await fetch(source)).arrayBuffer();
  }
  const { instance } = await WebAssembly.instantiate(bytes, {});
  return new Ghostty(instance.exports);
}

class Ghostty {
  constructor(exports) {
    this.x = exports;
    // The library describes its own layout: enum values and struct sizes.
    const p = exports.ghostty_type_json();
    const mem = new Uint8Array(exports.memory.buffer);
    let end = p;
    while (mem[end] !== 0) end++;
    const json = JSON.parse(decoder.decode(mem.subarray(p, end)));
    this.layout = json;
    this.types = json.types;
    this.version = json.library_version;
    this.exportNames = Object.keys(exports);
    // One scratch block for calls: [0..24) point, [32..40) ref, [40..48) cell,
    // [48..64) style, [64..128) codepoints, [128..136) usize, [136..144) coord,
    // [144..152) opaque slot, [160..296) unknown sequence, [296..300) u32.
    this.scratch = exports.ghostty_wasm_alloc(512);
    this.slot = exports.ghostty_wasm_alloc_opaque();
  }

  enumValue(type, name) {
    return this.types[type].values[name];
  }

  // Fresh views every time: wasm memory may grow during any call.
  get dv() {
    return new DataView(this.x.memory.buffer);
  }
  get u8() {
    return new Uint8Array(this.x.memory.buffer);
  }

  ok(result, what) {
    if (result !== 0) throw new Error(`${what} failed: ${result}`);
  }

  terminal(options) {
    return new Terminal(this, options);
  }

  // Put a JS function in the module's function table. Returns its table index,
  // which is what a C function pointer is in WebAssembly.
  tableFunction(fn) {
    const mod = new WebAssembly.Module(TRAMPOLINE);
    const inst = new WebAssembly.Instance(mod, { e: { f: fn } });
    const table = this.x.__indirect_function_table;
    const index = table.grow(1);
    table.set(index, inst.exports.f);
    return index;
  }
}

const POINT_TAGS = { active: "ACTIVE", viewport: "VIEWPORT", screen: "SCREEN", history: "HISTORY" };

class Terminal {
  constructor(
    g,
    { cols = 80, rows = 24, scrollbackLines = 0, scrollbackBytes = 64 * 1024 * 1024 } = {},
  ) {
    this.g = g;
    const x = g.x;
    g.ok(x.ghostty_terminal_new(0, g.slot, cols, rows), "terminal_new");
    this.ptr = x.ghostty_wasm_take_opaque(g.slot);
    this.setU32("SCROLLBACK_MAX_BYTES", scrollbackBytes);
    // 0 means no limit for the lines option.
    if (scrollbackLines > 0) this.setU32("SCROLLBACK_MAX_LINES", scrollbackLines);
    this.marks = new Set();
  }

  setU32(option, value) {
    const g = this.g;
    g.dv.setUint32(g.scratch + 296, value, true);
    g.ok(
      g.x.ghostty_terminal_set(
        this.ptr,
        g.enumValue("GhosttyTerminalOption", option),
        g.scratch + 296,
      ),
      `set ${option}`,
    );
  }

  getU32(data) {
    const g = this.g;
    g.ok(
      g.x.ghostty_terminal_get(this.ptr, g.enumValue("GhosttyTerminalData", data), g.scratch + 296),
      `get ${data}`,
    );
    return g.dv.getUint32(g.scratch + 296, true);
  }

  get cols() {
    return this.getU32("COLS") & 0xffff;
  }
  get rows() {
    return this.getU32("ROWS") & 0xffff;
  }
  // Rows that have scrolled into history.
  get historyLength() {
    return this.getU32("SCROLLBACK_ROWS");
  }
  // History plus the active area.
  get totalRows() {
    return this.getU32("TOTAL_ROWS");
  }

  write(data) {
    const g = this.g;
    const bytes = typeof data === "string" ? encoder.encode(data) : data;
    const ptr = g.x.ghostty_wasm_alloc(bytes.length);
    g.u8.set(bytes, ptr); // after alloc: memory may have grown
    g.x.ghostty_terminal_vt_write(this.ptr, ptr, bytes.length);
    g.x.ghostty_wasm_free(ptr, bytes.length);
  }

  resize(cols, rows) {
    this.g.ok(this.g.x.ghostty_terminal_resize(this.ptr, cols, rows, 0, 0), "resize");
  }

  // Report sequences the library does not know. Needs a nonzero max bytes, or
  // the library reports nothing.
  onUnknownSequence(fn, maxBytes = 4096) {
    const g = this.g;
    const index = g.tableFunction((_terminal, _userdata, seq) => {
      const dv = g.dv;
      const tag = dv.getInt32(seq, true);
      if (tag === g.enumValue("GhosttyTerminalUnknownSequenceTag", "OSC")) {
        const ptr = dv.getUint32(seq + 12, true);
        const len = dv.getUint32(seq + 16, true);
        fn({
          kind: "osc",
          truncated: dv.getUint8(seq + 8) !== 0,
          // Copy now: the library only lends the bytes during this call.
          content: decoder.decode(g.u8.slice(ptr, ptr + len)),
          terminator: dv.getInt32(seq + 20, true) === 1 ? "BEL" : "ST",
        });
      } else {
        fn({ kind: "apc", tag });
      }
    });
    g.ok(
      g.x.ghostty_terminal_set(
        this.ptr,
        g.enumValue("GhosttyTerminalOption", "UNKNOWN_SEQUENCE"),
        index,
      ),
      "set UNKNOWN_SEQUENCE",
    );
    this.setU32("UNKNOWN_MAX_BYTES", maxBytes);
  }

  // Write a GhosttyPoint (24 bytes: tag at 0, x at 8, y at 12) into scratch.
  point(space, x, y) {
    const g = this.g;
    const dv = g.dv;
    dv.setInt32(g.scratch, g.enumValue("GhosttyPointTag", POINT_TAGS[space]), true);
    dv.setUint16(g.scratch + 8, x, true);
    dv.setUint32(g.scratch + 12, y, true);
    return g.scratch;
  }

  // Read one row: text plus a style for each cell. `space` is 'active',
  // 'viewport', 'screen' (history then active) or 'history'.
  row(space, y) {
    const g = this.g;
    const x = g.x;
    const cols = this.cols;
    const cells = [];
    let text = "";
    let wrap = false;
    let wrapContinuation = false;
    let prompt = "none";
    const ref = g.scratch + 32;
    for (let col = 0; col < cols; col++) {
      if (x.ghostty_terminal_grid_ref(this.ptr, this.point(space, col, y), ref) !== 0) {
        if (col === 0) return null; // no such row
        throw new Error(`grid_ref ${space} ${col},${y} failed`);
      }
      if (col === 0) {
        const rowOut = g.scratch + 40;
        x.ghostty_grid_ref_row(ref, rowOut);
        const row = g.dv.getBigUint64(rowOut, true);
        const rd = (name) => {
          x.ghostty_row_get(row, g.enumValue("GhosttyRowData", name), g.scratch + 296);
          return g.dv.getUint8(g.scratch + 296) !== 0;
        };
        wrap = rd("WRAP");
        wrapContinuation = rd("WRAP_CONTINUATION");
        // OSC 133 marks: the row is a prompt row, a continuation of one, or neither.
        x.ghostty_row_get(row, g.enumValue("GhosttyRowData", "SEMANTIC_PROMPT"), g.scratch + 296);
        prompt = ["none", "prompt", "prompt-continuation"][g.dv.getInt32(g.scratch + 296, true)];
      }
      cells.push(this.cellAt(ref));
    }
    for (const c of cells) text += c.ch;
    // `text` trims blank cells at the end, as a terminal does when it copies a
    // row. `full` keeps them: a wrapped row is always full.
    return { text: text.replace(/ +$/, ""), full: text, cells, wrap, wrapContinuation, prompt };
  }

  // Read the cell a grid ref points at: its text, width kind and style.
  cellAt(ref) {
    const g = this.g;
    const x = g.x;
    const cellOut = g.scratch + 40;
    g.ok(x.ghostty_grid_ref_cell(ref, cellOut), "grid_ref_cell");
    const cell = g.dv.getBigUint64(cellOut, true);
    const get = (name, size = 4) => {
      g.dv.setUint32(g.scratch + 296, 0, true);
      x.ghostty_cell_get(cell, g.enumValue("GhosttyCellData", name), g.scratch + 296);
      return size === 1 ? g.dv.getUint8(g.scratch + 296) : g.dv.getUint32(g.scratch + 296, true);
    };
    const wideValue = get("WIDE");
    const wide = ["narrow", "wide", "tail", "head"][wideValue];
    let ch = " ";
    if (get("HAS_TEXT", 1)) {
      const buf = g.scratch + 64;
      const out = g.scratch + 128;
      const r = x.ghostty_grid_ref_graphemes(ref, buf, 16, out);
      g.ok(r, "graphemes");
      const n = g.dv.getUint32(out, true);
      const cps = [];
      for (let i = 0; i < n; i++) cps.push(g.dv.getUint32(buf + i * 4, true));
      ch = String.fromCodePoint(...cps);
    }
    // A wide character takes two cells. The second holds no text.
    if (wide === "tail" || wide === "head") ch = "";
    let style = null;
    if (get("HAS_STYLING", 1)) style = this.styleAt(ref);
    // OSC 8 link target, if the cell has one.
    let link = null;
    if (get("HAS_HYPERLINK", 1)) {
      const buf = g.scratch + 304;
      const out = g.scratch + 128;
      g.ok(x.ghostty_grid_ref_hyperlink_uri(ref, buf, 200, out), "hyperlink_uri");
      link = decoder.decode(g.u8.slice(buf, buf + g.dv.getUint32(out, true)));
    }
    return { ch, wide, style, link };
  }

  styleAt(ref) {
    const g = this.g;
    const out = g.scratch + 48;
    g.ok(g.x.ghostty_grid_ref_style(ref, out), "grid_ref_style");
    const dv = g.dv;
    const color = (at) => {
      const tag = dv.getUint8(at);
      if (tag === 1) return { palette: dv.getUint8(at + 1) };
      if (tag === 2)
        return { rgb: [dv.getUint8(at + 1), dv.getUint8(at + 2), dv.getUint8(at + 3)] };
      return null;
    };
    const flags = dv.getUint16(out + 12, true);
    return {
      fg: color(out),
      bg: color(out + 4),
      bold: !!(flags & 1),
      italic: !!(flags & 2),
      faint: !!(flags & 4),
      blink: !!(flags & 8),
      inverse: !!(flags & 16),
      invisible: !!(flags & 32),
      strikethrough: !!(flags & 64),
      overline: !!(flags & 128),
      underline: (flags >> 8) & 7,
    };
  }

  // Keep a marker on a cell. It follows the cell through scroll, resize and
  // reflow. Free it with mark.free().
  track(space, x, y) {
    const g = this.g;
    g.ok(
      g.x.ghostty_terminal_grid_ref_track(this.ptr, this.point(space, x, y), g.slot),
      "grid_ref_track",
    );
    const mark = new Mark(this, g.x.ghostty_wasm_take_opaque(g.slot));
    this.marks.add(mark);
    return mark;
  }

  free() {
    for (const m of this.marks) m.free(); // deleting while iterating a Set is safe;
    this.g.x.ghostty_terminal_free(this.ptr);
    this.ptr = 0;
  }
}

class Mark {
  constructor(term, ptr) {
    this.term = term;
    this.ptr = ptr;
  }

  get hasValue() {
    return !!this.term.g.x.ghostty_tracked_grid_ref_has_value(this.ptr);
  }

  // Where the marker is now, in one coordinate space. null when it has no
  // value, or when the cell has no place in that space (history vs active).
  point(space = "screen") {
    const g = this.term.g;
    const out = g.scratch + 136;
    const r = g.x.ghostty_tracked_grid_ref_point(
      this.ptr,
      g.enumValue("GhosttyPointTag", POINT_TAGS[space]),
      out,
    );
    if (r !== 0) return null;
    return { x: g.dv.getUint16(out, true), y: g.dv.getUint32(out + 4, true) };
  }

  // The cell under the marker, read through a snapshot of the tracked ref.
  cell() {
    const g = this.term.g;
    const ref = g.scratch + 32;
    const r = g.x.ghostty_tracked_grid_ref_snapshot(this.ptr, ref);
    if (r === -8) {
      // UNSUPPORTED: this build left out the snapshot feature, which that call
      // needs. Go through the marker's position instead.
      const p = this.point("screen");
      if (!p) return null;
      if (
        g.x.ghostty_terminal_grid_ref(this.term.ptr, this.term.point("screen", p.x, p.y), ref) !== 0
      )
        return null;
      return this.term.cellAt(ref);
    }
    if (r !== 0) return null;
    return this.term.cellAt(ref);
  }

  free() {
    if (!this.ptr) return;
    this.term.g.x.ghostty_tracked_grid_ref_free(this.ptr);
    this.term.marks.delete(this);
    this.ptr = 0;
  }
}
