// The checks, shared by Node (check-core.mjs) and the browser page
// (check-browser.mjs). Each check reports PASS or FAIL plus what it saw.

const pad = (n, w = 4) => String(n).padStart(w, "0");
const filler = (n, len) => {
  let s = "";
  for (let i = 0; s.length < len; i++) s += `w${pad(n)}-${pad(i, 3)} `;
  return s.slice(0, len).trimEnd();
};
const isLong = (n) => n % 25 === 7;
// The plain text of line n (what a person would see if the line did not wrap).
export const expectedLine = (n) =>
  isLong(n) ? `LONG-${pad(n)} ${filler(n, 230)}` : `L${pad(n)} short line ${n}`;
const short = (s, n = 36) => (s.length > n ? `${s.slice(0, n)}...(${s.length})` : s);
const q = (s) => JSON.stringify(s);

export async function runChecks(g, log) {
  const results = [];
  const report = (ok, name, detail) => {
    results.push(ok);
    log(`${ok ? "PASS" : "FAIL"}  ${name}\n      ${detail}`);
  };
  // Run one check. A throw is a FAIL with the error text, never a crash.
  const check = async (name, fn) => {
    try {
      const r = await fn();
      report(r.ok, name, r.detail);
    } catch (e) {
      report(false, name, `threw: ${e && e.message ? e.message : e}`);
    }
  };

  // ---- 1. The module loads. ----
  await check("1  module loads and describes itself", () => ({
    ok: g.version === "1.1.0" && g.exportNames.includes("ghostty_terminal_new"),
    detail: `library_version=${g.version}, ${g.exportNames.length} exports, abi=${JSON.stringify(g.layout.abi)}`,
  }));

  // ---- Setup: a few hundred lines, the real shapes. ----
  const events = [];
  let t;
  const marks = {};
  const lineBytes = (n) => {
    if (n === 40)
      return "\x1b[1mBOLD\x1b[0m \x1b[38;5;208mC256\x1b[0m \x1b[38;2;10;200;30mTRUE\x1b[0m \x1b[3;4mIT-UL\x1b[0m\r\n";
    if (n === 41) return "宽字 emoji 😀 ok\r\n";
    return `${expectedLine(n)}\r\n`;
  };
  const state = { written: 0 };
  const writeLines = (from, to) => {
    for (let n = from; n < to; n++) {
      if (n === 7) t.write("\x1b]7400;block=12\x1b\\"); // private OSC, ST terminator
      if (n === 100) t.write("\x1b]7400;block=13\x07"); // BEL terminator
      if (n === 101) t.write("\x1b]2;a known title\x07"); // known OSC: must not be reported
      if (n === 102) {
        t.write("\x1b]7400;blo"); // cut across two writes
        t.write("ck=14\x07");
      }
      t.write(lineBytes(n));
      if (n === 7) {
        // The block's first line is on screen now. Pin three cells of it.
        const y = findRow("screen", (r) => r.text.startsWith("LONG-0007"));
        marks.A = t.track("screen", 0, y); // start of the line
        marks.B = t.track("screen", 60, y); // 60 cells in
        marks.C = t.track("screen", 5, y + 1); // on its second wrapped row
        marks.expect = { A: 0, B: 60, C: 85 };
      }
    }
    state.written = to;
  };
  const findRow = (space, pred, from = 0) => {
    const total = space === "history" ? t.historyLength : t.totalRows;
    for (let y = from; y < total; y++) if (pred(t.row(space, y))) return y;
    return -1;
  };

  try {
    t = g.terminal({ cols: 80, rows: 24, scrollbackLines: 5000 });
    t.onUnknownSequence((e) => events.push(e));
    writeLines(0, 300);
  } catch (e) {
    report(false, "setup", `threw: ${e.message}`);
    return results;
  }

  // ---- 2. Feed bytes, read the active screen. ----
  await check("2  write bytes, read the active screen", () => {
    const hist = t.historyLength;
    const last = t.row("active", 22);
    const want = expectedLine(299);
    return {
      ok: t.cols === 80 && t.rows === 24 && last.text === want,
      detail: `${t.cols}x${t.rows}, history=${hist}, total=${t.totalRows}; active row 22 = ${q(short(last.text))}; line 299 should be ${q(short(want))}`,
    };
  });
  await check("2b the last written line is exactly where it should be", () => {
    // After "\r\n" the cursor sits on a blank row 23. Line 299 is a plain short line on row 22.
    const r22 = t.row("active", 22).text;
    const r23 = t.row("active", 23).text;
    return {
      ok: r22 === expectedLine(299) && r23 === "",
      detail: `row22=${q(r22)} row23=${q(r23)}`,
    };
  });

  // ---- 3. History. ----
  await check("3  read history rows (oldest, newest, past the end)", () => {
    const h = t.historyLength;
    const first = t.row("history", 0).text;
    const lastH = t.row("history", h - 1).text;
    const beyondScreen = t.row("screen", t.totalRows);
    const act0 = t.row("active", 0).text;
    const scr = t.row("screen", h).text;
    return {
      ok: first === expectedLine(0) && scr === act0 && beyondScreen === null && lastH.length > 0,
      detail: `history=${h} rows; history[0]=${q(first)}; history[${h - 1}]=${q(short(lastH))}; screen[${h}]==active[0]: ${scr === act0}; screen[${t.totalRows}] (one past the end)=${beyondScreen === null ? "no such row" : "EXISTS"}`,
    };
  });
  {
    // Not a pass/fail check: what the library does when asked past the history.
    const h = t.historyLength;
    const raw = t.row("history", h);
    log(
      `NOTE  history[${h}] (one past the last history row): ${raw === null ? "no such row" : `a row exists, text=${q(short(raw.text))}, same as active[0]=${raw.text === t.row("active", 0).text}`}. The header says history ends before the active area.`,
    );
  }

  // ---- 4. Styles. ----
  await check("4  style: bold, 256 color, truecolor, italic+underline", () => {
    const y = findRow("screen", (r) => r.text.startsWith("BOLD"));
    const row = t.row("screen", y);
    const b = row.cells[0].style;
    const c = row.cells[5].style;
    const rgb = row.cells[10].style;
    const iu = row.cells[15].style;
    const plain = row.cells[4].style;
    return {
      ok:
        !!b?.bold &&
        c?.fg?.palette === 208 &&
        rgb?.fg?.rgb?.join() === "10,200,30" &&
        !!iu?.italic &&
        iu?.underline > 0 &&
        plain === null,
      detail: `row ${y} ${q(row.text)}; B bold=${b?.bold}; C fg=${JSON.stringify(c?.fg)}; T fg=${JSON.stringify(rgb?.fg)}; I italic=${iu?.italic} underline=${iu?.underline}; the space between has style=${plain}`,
    };
  });
  await check("4b wide character and emoji take two cells", () => {
    const y = findRow("screen", (r) => r.text.startsWith("宽字"));
    const row = t.row("screen", y);
    const kinds = row.cells
      .slice(0, 14)
      .map((c) => (c.wide === "wide" ? "W" : c.wide === "tail" ? "t" : "n"))
      .join("");
    const emoji = row.cells.find((c) => c.ch === "😀");
    return {
      ok: row.text === "宽字 emoji 😀 ok" && kinds.startsWith("Wt") && emoji?.wide === "wide",
      detail: `text=${q(row.text)}; cell kinds=${kinds} (W wide, t spacer tail, n narrow); emoji cell=${q(emoji?.ch)} ${emoji?.wide}`,
    };
  });

  // ---- 5. Private escape sequences. ----
  await check(
    "5  hear a private OSC (ST end, BEL end, split across writes; known OSC 2 not reported)",
    () => {
      const got = events.map((e) => `${e.content}/${e.terminator}${e.truncated ? "/cut" : ""}`);
      const want = ["7400;block=12/ST", "7400;block=13/BEL", "7400;block=14/BEL"];
      return {
        ok: got.join("|") === want.join("|"),
        detail: `callback saw ${JSON.stringify(got)} (OSC 2 title was written too and is absent)`,
      };
    },
  );
  await check(
    "5b nothing is reported while max bytes is 0 (the default); a small limit cuts the content",
    () => {
      const t2 = g.terminal({ cols: 20, rows: 4 });
      const seen = [];
      t2.onUnknownSequence((e) => seen.push(e), 0);
      t2.write("\x1b]7400;block=1\x07");
      const withZero = seen.length;
      const t3 = g.terminal({ cols: 20, rows: 4 });
      const cut = [];
      t3.onUnknownSequence((e) => cut.push(e), 8);
      t3.write("\x1b]7400;block=123456\x07");
      t2.free();
      t3.free();
      return {
        ok: withZero === 0 && cut.length === 1 && cut[0].truncated && cut[0].content.length === 8,
        detail: `max=0: ${withZero} events; max=8: ${JSON.stringify(cut.map((e) => ({ content: e.content, truncated: e.truncated })))}`,
      };
    },
  );

  // ---- 6. Markers. ----
  // Where is each pinned cell, and does it still sit on the same text?
  const logical = (y) => {
    let s = y;
    while (s > 0 && t.row("screen", s).wrapContinuation) s--;
    let text = "";
    let r = s;
    let row;
    do {
      row = t.row("screen", r);
      text += row.full;
      r++;
    } while (row.wrap);
    return { start: s, text: text.replace(/ +$/, "") };
  };
  const look = (name) => {
    const m = marks[name];
    const p = m.point("screen");
    if (!m.hasValue || !p) return { ok: false, line: `${name}: no value` };
    const lg = logical(p.y);
    // offset into the logical line = cells of the rows before + x
    let off = p.x;
    for (let r = lg.start; r < p.y; r++) off += t.cols;
    const cell = m.cell();
    const sameLine = lg.text === expectedLine(7);
    const sameOff = off === marks.expect[name];
    const sameChar = cell?.ch === expectedLine(7)[marks.expect[name]];
    return {
      ok: sameLine && sameOff && sameChar,
      line: `${name}: screen(${p.x},${p.y}) offset-in-line=${off} cell=${q(cell?.ch)} row=${q(short(t.row("screen", p.y).text, 24))}`,
      sameLine,
      logicalLen: lg.text.length,
      rowsOfLine: (() => {
        let n = 0;
        for (let r = lg.start; ; r++) {
          n++;
          if (!t.row("screen", r).wrap) break;
        }
        return n;
      })(),
    };
  };
  const phase = async (label) => {
    await check(`6  markers A,B,C on the long line 7 ${label}`, () => {
      const rs = ["A", "B", "C"].map(look);
      return {
        ok: rs.every((r) => r.ok),
        detail: `history=${t.historyLength} total=${t.totalRows} cols=${t.cols}; line 7 is ${rs[0].logicalLen} chars on ${rs[0].rowsOfLine} rows; same text=${rs.every((r) => r.sameLine)}\n      ${rs.map((r) => r.line).join("\n      ")}`,
      };
    });
  };
  await phase("after 300 lines (far up in history)");
  writeLines(300, 450);
  await phase("after 150 more lines (scrolled more)");
  t.resize(40, 24);
  await phase("after resize 80 -> 40 (reflow)");
  writeLines(450, 510);
  await phase("after 60 more lines at 40 columns");
  t.resize(100, 24);
  await phase("after resize 40 -> 100 (widened)");
  t.resize(80, 24);
  await phase("after resize 100 -> 80 (back to start)");

  await check("6b a marker made in history space, after the fact, on another long line", () => {
    const y = findRow("history", (r) => r.text.startsWith("LONG-0032"));
    const m = t.track("history", 0, y);
    const before = m.point("history");
    t.resize(33, 24);
    const after = m.point("history");
    const rowText = t.row("history", after.y).text;
    t.resize(80, 24);
    const back = m.point("history");
    const rowBack = t.row("history", back.y).text;
    m.free();
    return {
      ok:
        rowText === expectedLine(32).slice(0, 33) &&
        rowBack.startsWith("LONG-0032") &&
        t.row("history", back.y).full.length === 80,
      detail: `history y ${before.y} at 80 cols -> ${after.y} at 33 cols (row ${q(rowText)}) -> ${back.y} at 80 cols (row ${q(short(rowBack, 20))})`,
    };
  });

  // ---- 7. Links and prompt marks, for the next phase. ----
  await check("7  OSC 8 link target and OSC 133 prompt mark are readable", () => {
    const t8 = g.terminal({ cols: 40, rows: 6 });
    t8.write(
      "\x1b]133;A\x07$ \x1b]133;B\x07ls\r\n\x1b]133;C\x07\x1b]8;;https://example.com/a\x1b\\link text\x1b]8;;\x1b\\ plain\r\nlast",
    );
    const r0 = t8.row("active", 0);
    const r1 = t8.row("active", 1);
    const r2 = t8.row("active", 2);
    const inLink = r1.cells[0].link;
    const after = r1.cells[10].link;
    t8.free();
    return {
      ok:
        r0.prompt === "prompt" &&
        r1.prompt === "none" &&
        inLink === "https://example.com/a" &&
        after === null,
      detail: `row0 ${q(r0.text)} prompt=${r0.prompt}; row1 ${q(r1.text)} prompt=${r1.prompt}; link on "l"=${q(inLink)}; link on a plain cell=${q(after)}; row2 ${q(r2.text)} prompt=${r2.prompt}`,
    };
  });

  // ---- 8. Pruning: the awkward case. ----
  await check("8  a marker whose row is pruned out of a small scrollback limit", () => {
    const tp = g.terminal({ cols: 80, rows: 24, scrollbackLines: 30 });
    tp.write("FIRST-LINE-MARKED\r\n");
    const first = tp.track("screen", 0, 0);
    const trail = [];
    let lostAt = -1;
    let n = 1;
    const batch = 50;
    while (n < 60000 && lostAt < 0) {
      let s = "";
      for (let i = 0; i < batch; i++, n++) s += `filler line ${n}\r\n`;
      tp.write(s);
      if (n % 200 < batch || !first.hasValue)
        trail.push(`n=${n} history=${tp.historyLength} hasValue=${first.hasValue}`);
      if (!first.hasValue) lostAt = n;
    }
    const pointAfter = first.point("screen");
    const snapAfter = first.cell();
    const histAtLoss = tp.historyLength;
    // When it does keep a value, it must still be the right text.
    const stillRight = first.hasValue
      ? tp.row("screen", first.point("screen").y).text === "FIRST-LINE-MARKED"
      : true;
    // A marker made now (a recent row) must still work, and the freed handle must be safe to free.
    const fresh = tp.track("screen", 0, tp.totalRows - 3);
    const freshOk =
      fresh.hasValue && tp.row("screen", fresh.point("screen").y).text.startsWith("filler line");
    first.free();
    fresh.free();
    tp.free();
    return {
      ok: lostAt > 0 && pointAfter === null && snapAfter === null && stillRight && freshOk,
      detail: `limit=30 lines. ${trail.join("; ")}\n      marker lost its value at about line ${lostAt}, history then ${histAtLoss} rows; point()=${JSON.stringify(pointAfter)} cell()=${JSON.stringify(snapAfter)}; handle still safe to free; a new marker made after works=${freshOk}`,
    };
  });

  t.free();
  return results;
}
