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
    // Phase 2: a bigger work area. [0..64) small outs, [64..128) key and mouse values, [256..1024) a text buffer,
    // [1024..1808) the render colors, [1856..) the key and mouse output buffer.
    this.work = exports.ghostty_wasm_alloc(4096);
    // Where each field of a cell sits, read from the library's own description (the guide says never hard-code them).
    const bits = this.types.GhosttyCell.bits;
    this.cellBits = Object.fromEntries(
      ["content_tag", "content", "style_id", "wide", "hyperlink"].map((k) => [k, bits[k]]),
    );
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

  // ---- phase 2: state the tile needs ----
  getRaw(data, bytes = 4) {
    const g = this.g;
    g.dv.setBigUint64(g.work, 0n, true);
    g.ok(
      g.x.ghostty_terminal_get(this.ptr, g.enumValue("GhosttyTerminalData", data), g.work),
      `get ${data}`,
    );
    const dv = g.dv;
    return bytes === 1
      ? dv.getUint8(g.work)
      : bytes === 2
        ? dv.getUint16(g.work, true)
        : dv.getUint32(g.work, true);
  }
  get activeScreen() {
    return this.getRaw("ACTIVE_SCREEN") === this.g.enumValue("GhosttyTerminalScreen", "ALTERNATE")
      ? "alternate"
      : "primary";
  }
  get cursor() {
    return {
      x: this.getRaw("CURSOR_X", 2),
      y: this.getRaw("CURSOR_Y", 2), // in the active area
      visible: !!this.getRaw("CURSOR_VISIBLE", 1),
    };
  }
  get mouseTracking() {
    return !!this.getRaw("MOUSE_TRACKING", 1);
  }
  // A terminal mode, by its number: 2004 bracketed paste, 1007 alternate scroll, 1 cursor keys.
  mode(value, ansi = false) {
    const g = this.g;
    g.dv.setUint16(g.work, (value & 0x7fff) | (ansi ? 0x8000 : 0), true);
    g.dv.setUint8(g.work + 2, 0);
    g.ok(
      g.x.ghostty_terminal_get(this.ptr, g.enumValue("GhosttyTerminalData", "MODE"), g.work),
      `mode ${value}`,
    );
    return g.dv.getUint8(g.work + 2) !== 0;
  }
  // { total, offset, len }: rows in history plus active, where the viewport starts, and its height.
  scrollbar() {
    const g = this.g;
    g.ok(
      g.x.ghostty_terminal_get(this.ptr, g.enumValue("GhosttyTerminalData", "SCROLLBAR"), g.work),
      "scrollbar",
    );
    const dv = g.dv;
    return {
      total: Number(dv.getBigUint64(g.work, true)),
      offset: Number(dv.getBigUint64(g.work + 8, true)),
      len: Number(dv.getBigUint64(g.work + 16, true)),
    };
  }
  // Move the terminal's own viewport so that `row` (a screen row) is its first row. It never changes the history.
  scrollToRow(row) {
    this.scrollViewport("ROW", row);
  }
  scrollToBottom() {
    this.scrollViewport("BOTTOM", 0);
  }
  scrollViewport(tag, row) {
    const g = this.g;
    g.dv.setInt32(g.work, g.enumValue("GhosttyTerminalScrollViewportTag", tag), true);
    g.dv.setUint32(g.work + 8, row, true);
    g.ok(g.x.ghostty_terminal_scroll_viewport(this.ptr, g.work), "scroll_viewport");
  }
  setScrollbackLines(lines) {
    this.setU32("SCROLLBACK_MAX_LINES", lines);
  }
  renderer(overscanBelow = 400) {
    return new Renderer(this, overscanBelow);
  }
  keyEncoder() {
    return new KeyEncoder(this);
  }
  mouseEncoder() {
    return new MouseEncoder(this);
  }
  // What a paste writes to the program: unsafe bytes cleaned, wrapped in bracketed paste when the program asked for it
  // (mode 2004), or newlines turned into carriage returns when not. `safe` is the library's own verdict on the raw text.
  encodePaste(text) {
    const g = this.g;
    const raw = encoder.encode(text);
    const bracketed = this.mode(2004);
    const dataPtr = g.x.ghostty_wasm_alloc(raw.length + 1);
    const outPtr = g.x.ghostty_wasm_alloc(raw.length + 64);
    const writtenPtr = g.x.ghostty_wasm_alloc(8);
    g.u8.set(raw, dataPtr);
    const safe = !!g.x.ghostty_paste_is_safe(dataPtr, raw.length);
    g.ok(
      g.x.ghostty_paste_encode(
        dataPtr,
        raw.length,
        bracketed ? 1 : 0,
        outPtr,
        raw.length + 64,
        writtenPtr,
      ),
      "paste_encode",
    );
    const n = g.dv.getUint32(writtenPtr, true);
    const bytes = g.u8.slice(outPtr, outPtr + n);
    g.x.ghostty_wasm_free(dataPtr, raw.length + 1);
    g.x.ghostty_wasm_free(outPtr, raw.length + 64);
    g.x.ghostty_wasm_free(writtenPtr, 8);
    return { bytes, bracketed, safe };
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

// ---- phase 2: drawing, keys, mouse ----

// The render state is the library's own copy of a frame. Here it is used as a reader of any run of screen rows:
// scroll the terminal's viewport to the first row wanted, update, and read the rows the viewport and the overscan
// below it hold. The viewport is a window on the history, so scrolling it changes nothing the program sees.
class Renderer {
  constructor(term, overscanBelow) {
    const g = term.g;
    const x = g.x;
    this.term = term;
    g.ok(x.ghostty_render_state_new(0, g.slot), "render_state_new");
    this.state = x.ghostty_wasm_take_opaque(g.slot);
    this.iterSlot = x.ghostty_wasm_alloc_opaque();
    g.ok(x.ghostty_render_state_row_iterator_new(0, this.iterSlot), "row_iterator_new");
    this.iter = x.ghostty_wasm_take_opaque(this.iterSlot); // taking empties the slot: it is put back before each use
    this.cellsSlot = x.ghostty_wasm_alloc_opaque();
    g.ok(x.ghostty_render_state_row_cells_new(0, this.cellsSlot), "row_cells_new");
    this.cells = x.ghostty_wasm_take_opaque(this.cellsSlot);
    g.dv.setUint16(g.work, 0, true); // above
    g.dv.setUint16(g.work + 2, overscanBelow, true); // below
    g.ok(
      x.ghostty_render_state_set(
        this.state,
        g.enumValue("GhosttyRenderStateOption", "OVERSCAN"),
        g.work,
      ),
      "overscan",
    );
    this.maxRows = overscanBelow + term.rows;
    const E = (t, n) => g.enumValue(t, n);
    this.k = {
      iter: E("GhosttyRenderStateData", "ROW_ITERATOR"),
      colors: E("GhosttyRenderStateData", "COLORS"),
      vy: E("GhosttyRenderStateRowData", "VIEWPORT_Y"),
      id: E("GhosttyRenderStateRowData", "ID"),
      raw: E("GhosttyRenderStateRowData", "RAW"),
      cells: E("GhosttyRenderStateRowData", "CELLS"),
      cellsRaw: E("GhosttyRenderStateRowData", "CELLS_RAW"),
      wrap: E("GhosttyRowData", "WRAP"),
      cont: E("GhosttyRowData", "WRAP_CONTINUATION"),
      style: E("GhosttyRenderStateRowCellsData", "STYLE"),
      fg: E("GhosttyRenderStateRowCellsData", "FG_COLOR"),
      bg: E("GhosttyRenderStateRowCellsData", "BG_COLOR"),
      utf8: E("GhosttyRenderStateRowCellsData", "GRAPHEMES_UTF8"),
      wideWide: E("GhosttyCellWide", "WIDE"),
      wideTail: E("GhosttyCellWide", "SPACER_TAIL"),
      wideHead: E("GhosttyCellWide", "SPACER_HEAD"),
    };
    const b = g.cellBits;
    this.field = (lo, hi, f) => {
      const { lsb, width } = b[f];
      const mask = width >= 32 ? 0xffffffff : (1 << width) - 1;
      if (lsb + width <= 32) return (lo >>> lsb) & mask;
      if (lsb >= 32) return (hi >>> (lsb - 32)) & mask;
      const lowBits = 32 - lsb;
      return ((lo >>> lsb) | ((hi << lowBits) & 0xffffffff)) & mask;
    };
  }

  // Up to `count` rows starting at screen row `top`. Returns { top, rows, bg, fg } where each row is
  // { y, id, wrap, cont, segs: [{ text, key, w }] }. `key` names a style ("" is the default style) and `style`
  // below it, once per distinct key, says what it means. `w` is 0 for plain ASCII text, else the cell width of one
  // character (1 or 2).
  read(top, count) {
    const g = this.term.g;
    const x = g.x;
    const t = this.term;
    const alt = t.activeScreen === "alternate";
    if (!alt) t.scrollToRow(top);
    const first = alt ? 0 : t.scrollbar().offset;
    g.ok(x.ghostty_render_state_update(this.state, t.ptr), "render_state_update");
    g.dv.setUint32(g.work + 1024, 784, true); // sized struct: it starts with its own size
    g.ok(x.ghostty_render_state_get(this.state, this.k.colors, g.work + 1024), "colors");
    const bg = Array.from(g.u8.subarray(g.work + 1028, g.work + 1031));
    const fg = Array.from(g.u8.subarray(g.work + 1031, g.work + 1034));
    g.dv.setUint32(this.iterSlot, this.iter, true);
    g.ok(x.ghostty_render_state_get(this.state, this.k.iter, this.iterSlot), "row iterator");
    const iter = this.iter;
    const rows = [];
    const styles = {};
    while (rows.length < count && x.ghostty_render_state_row_iterator_next(iter)) {
      x.ghostty_render_state_row_get(iter, this.k.vy, g.work);
      const y = first + g.dv.getInt32(g.work, true);
      if (y < top) continue;
      rows.push(this.readRow(iter, y, styles));
    }
    return { top: first, rows, bg, fg, styles };
  }

  readRow(iter, y, styles) {
    const g = this.term.g;
    const x = g.x;
    const k = this.k;
    const w = g.work;
    x.ghostty_render_state_row_get(iter, k.raw, w);
    const rowRaw = g.dv.getBigUint64(w, true);
    x.ghostty_row_get(rowRaw, k.wrap, w + 16);
    const wrap = g.dv.getUint8(w + 16) !== 0;
    x.ghostty_row_get(rowRaw, k.cont, w + 16);
    const cont = g.dv.getUint8(w + 16) !== 0;
    x.ghostty_render_state_row_get(iter, k.id, w + 32);
    const id = `${g.dv.getBigUint64(w + 32, true)}.${g.dv.getBigUint64(w + 40, true)}`;
    x.ghostty_render_state_row_get(iter, k.cellsRaw, w + 48);
    const ptr = g.dv.getUint32(w + 48, true);
    const len = g.dv.getUint32(w + 52, true);
    const cells = new Uint32Array(g.x.memory.buffer.slice(ptr, ptr + len * 8)); // a copy: lo, hi pairs
    g.dv.setUint32(this.cellsSlot, this.cells, true);
    x.ghostty_render_state_row_get(iter, k.cells, this.cellsSlot);
    const cellsHandle = this.cells;
    const segs = [];
    const keys = new Map(); // style id (page local) -> key, for this row
    for (let col = 0; col < len; col++) {
      const lo = cells[col * 2];
      const hi = cells[col * 2 + 1];
      const wide = this.field(lo, hi, "wide");
      if (wide === k.wideTail || wide === k.wideHead) continue; // the second cell of a wide character holds nothing
      const tag = this.field(lo, hi, "content_tag");
      const styleId = this.field(lo, hi, "style_id");
      let key = "";
      if (styleId !== 0 || tag >= 2) {
        const ck = `${styleId}/${tag >= 2 ? this.field(lo, hi, "content") : 0}`;
        key = keys.get(ck);
        if (key === undefined) {
          key = this.styleKey(cellsHandle, col, styles);
          keys.set(ck, key);
        }
      }
      let ch = " ";
      if (tag === 0) {
        const cp = this.field(lo, hi, "content");
        if (cp) ch = String.fromCodePoint(cp);
      } else if (tag === 1) {
        x.ghostty_render_state_row_cells_select(cellsHandle, col);
        // GhosttyBuffer { ptr, cap, len } lives at +256 (12 bytes), the bytes it fills at +300.
        g.dv.setUint32(w + 256, w + 300, true);
        g.dv.setUint32(w + 260, 120, true);
        g.dv.setUint32(w + 264, 0, true);
        x.ghostty_render_state_row_cells_get(cellsHandle, k.utf8, w + 256);
        ch = decoder.decode(g.u8.subarray(w + 300, w + 300 + g.dv.getUint32(w + 264, true)));
      }
      const isAscii = ch.length === 1 && ch >= " " && ch <= "~";
      const last = segs[segs.length - 1];
      if (isAscii && last && last.w === 0 && last.key === key) last.text += ch;
      else segs.push({ text: ch, key, w: isAscii ? 0 : wide === k.wideWide ? 2 : 1 });
    }
    if (!wrap) {
      // A row that does not wrap loses its blank tail, as a terminal does when it copies.
      while (
        segs.length &&
        segs[segs.length - 1].key === "" &&
        /^ *$/.test(segs[segs.length - 1].text)
      )
        segs.pop();
      const lastSeg = segs[segs.length - 1];
      if (lastSeg && lastSeg.w === 0 && lastSeg.key === "")
        lastSeg.text = lastSeg.text.replace(/ +$/, "");
    }
    return { y, id, wrap, cont, segs };
  }

  // Style of the cell at `col`: flags and resolved colors, filed under a short key.
  styleKey(cellsHandle, col, styles) {
    const g = this.term.g;
    const x = g.x;
    const k = this.k;
    const w = g.work;
    x.ghostty_render_state_row_cells_select(cellsHandle, col);
    x.ghostty_render_state_row_cells_get(cellsHandle, k.style, w + 64);
    const flags = g.dv.getUint16(w + 64 + 12, true);
    const rgb = (kind) => {
      const r = x.ghostty_render_state_row_cells_get(cellsHandle, kind, w + 96);
      return r === 0 ? [g.dv.getUint8(w + 96), g.dv.getUint8(w + 97), g.dv.getUint8(w + 98)] : null;
    };
    const fg = rgb(k.fg);
    const bg = rgb(k.bg);
    const key = `${flags}|${fg ? fg.join(".") : ""}|${bg ? bg.join(".") : ""}`;
    if (!styles[key])
      styles[key] = {
        fg,
        bg,
        bold: !!(flags & 1),
        italic: !!(flags & 2),
        faint: !!(flags & 4),
        inverse: !!(flags & 16),
        invisible: !!(flags & 32),
        strike: !!(flags & 64),
        overline: !!(flags & 128),
        underline: (flags >> 8) & 7,
      };
    return key;
  }
}

// Mods, as the library names them.
export const MODS = { shift: 1, ctrl: 2, alt: 4, super: 8 };

// Turn a browser key event into the bytes the program expects. The encoder follows the terminal's modes (cursor keys,
// kitty keyboard flags) because we copy them in before each key.
class KeyEncoder {
  constructor(term) {
    const g = term.g;
    const x = g.x;
    this.term = term;
    g.ok(x.ghostty_key_encoder_new(0, g.slot), "key_encoder_new");
    this.enc = x.ghostty_wasm_take_opaque(g.slot);
    g.ok(x.ghostty_key_event_new(0, g.slot), "key_event_new");
    this.event = x.ghostty_wasm_take_opaque(g.slot);
    this.keys = g.types.GhosttyKey.values;
  }

  // `e` has the fields of a KeyboardEvent: code, key, shiftKey, ctrlKey, altKey, metaKey, and `repeat`.
  encode(e) {
    const g = this.term.g;
    const x = g.x;
    const w = g.work;
    x.ghostty_key_encoder_set_from_terminal(this.enc, this.term.ptr);
    const name = e.code
      .replace(/^Key([A-Z])$/, "$1")
      .replace(/([a-z])([A-Z0-9])/g, "$1_$2")
      .toUpperCase();
    x.ghostty_key_event_set_action(
      this.event,
      g.enumValue("GhosttyKeyAction", e.repeat ? "REPEAT" : "PRESS"),
    );
    x.ghostty_key_event_set_key(this.event, this.keys[name] ?? 0);
    let mods = 0;
    if (e.shiftKey) mods |= MODS.shift;
    if (e.ctrlKey) mods |= MODS.ctrl;
    if (e.altKey) mods |= MODS.alt;
    if (e.metaKey) mods |= MODS.super;
    x.ghostty_key_event_set_mods(this.event, mods);
    const text = [...e.key].length === 1 ? encoder.encode(e.key) : new Uint8Array(0);
    const textPtr = x.ghostty_wasm_alloc(text.length + 1);
    g.u8.set(text, textPtr);
    g.dv.setUint32(w + 64, textPtr, true); // GhosttyString { ptr, len }
    g.dv.setUint32(w + 68, text.length, true);
    x.ghostty_key_event_set_utf8(this.event, w + 64);
    x.ghostty_key_event_set_unshifted_codepoint(this.event, unshifted(e));
    const r = x.ghostty_key_encoder_encode(this.enc, this.event, w + 1856, 128, w + 80);
    x.ghostty_wasm_free(textPtr, text.length + 1);
    if (r !== 0) return new Uint8Array(0);
    return g.u8.slice(w + 1856, w + 1856 + g.dv.getUint32(w + 80, true));
  }
}

function unshifted(e) {
  const m = e.code.match(/^Key([A-Z])$/);
  if (m) return m[1].toLowerCase().codePointAt(0);
  const d = e.code.match(/^Digit(\d)$/);
  if (d) return d[1].codePointAt(0);
  if (e.code === "Space") return 32;
  const sym = {
    Minus: "-",
    Equal: "=",
    BracketLeft: "[",
    BracketRight: "]",
    Backslash: "\\",
    Semicolon: ";",
    Quote: "'",
    Backquote: "`",
    Comma: ",",
    Period: ".",
    Slash: "/",
  };
  if (sym[e.code]) return sym[e.code].codePointAt(0);
  return [...e.key].length === 1 ? e.key.codePointAt(0) : 0;
}

// Mouse reports. For the wheel: button FOUR is up and FIVE is down. The encoder says nothing (empty) when the program
// has not asked for mouse tracking.
class MouseEncoder {
  constructor(term) {
    const g = term.g;
    const x = g.x;
    this.term = term;
    g.ok(x.ghostty_mouse_encoder_new(0, g.slot), "mouse_encoder_new");
    this.enc = x.ghostty_wasm_take_opaque(g.slot);
    g.ok(x.ghostty_mouse_event_new(0, g.slot), "mouse_event_new");
    this.event = x.ghostty_wasm_take_opaque(g.slot);
  }

  // geometry: { width, height, cellW, cellH } in pixels. (px, py) is the pointer in the tile, in pixels.
  encode({ button, action = "PRESS", px, py, mods = 0, geometry }) {
    const g = this.term.g;
    const x = g.x;
    const w = g.work;
    x.ghostty_mouse_encoder_set_from_terminal(this.enc, this.term.ptr);
    g.dv.setUint32(w + 96, 36, true); // GhosttyMouseEncoderSize, a sized struct
    g.dv.setUint32(w + 100, geometry.width, true);
    g.dv.setUint32(w + 104, geometry.height, true);
    g.dv.setUint32(w + 108, Math.round(geometry.cellW), true);
    g.dv.setUint32(w + 112, Math.round(geometry.cellH), true);
    for (let o = 116; o < 132; o += 4) g.dv.setUint32(w + o, 0, true);
    g.ok(
      x.ghostty_mouse_encoder_set(
        this.enc,
        g.enumValue("GhosttyMouseEncoderOption", "SIZE"),
        w + 96,
      ),
      "mouse size",
    );
    g.dv.setUint8(w + 140, 0);
    x.ghostty_mouse_encoder_set(
      this.enc,
      g.enumValue("GhosttyMouseEncoderOption", "ANY_BUTTON_PRESSED"),
      w + 140,
    );
    x.ghostty_mouse_event_set_action(this.event, g.enumValue("GhosttyMouseAction", action));
    x.ghostty_mouse_event_set_button(this.event, g.enumValue("GhosttyMouseButton", button));
    x.ghostty_mouse_event_set_mods(this.event, mods);
    g.dv.setFloat32(w + 144, px, true);
    g.dv.setFloat32(w + 148, py, true);
    x.ghostty_mouse_event_set_position(this.event, w + 144);
    const r = x.ghostty_mouse_encoder_encode(this.enc, this.event, w + 1856, 128, w + 152);
    if (r !== 0) return new Uint8Array(0);
    return g.u8.slice(w + 1856, w + 1856 + g.dv.getUint32(w + 152, true));
  }
}
