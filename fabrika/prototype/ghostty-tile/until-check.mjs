// Can a wrapper hear a block's note and pin its row in one step, using ghostty_terminal_vt_write_until?
// Run: node fabrika/prototype/ghostty-tile/until-check.mjs [wasm file name in ./wasm ...]
// With no names it runs the prebuilt small module, then our trimmed one.
// Each check prints PASS or FAIL and the values it saw.
// Throwaway prototype. It touches no file but this one. It uses core.mjs as it is.
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { loadGhostty } from "./core.mjs";

const names =
  process.argv.length > 2
    ? process.argv.slice(2)
    : ["ghostty-vt-1.1.0-small.wasm", "ghostty-vt-1.1.0-ours-trimmed.wasm"];

const enc = new TextEncoder();
const dec = new TextDecoder();
const bytesOf = (s) => (typeof s === "string" ? enc.encode(s) : s);
const cat = (...parts) => {
  const bs = parts.map(bytesOf);
  const out = new Uint8Array(bs.reduce((n, b) => n + b.length, 0));
  let at = 0;
  for (const b of bs) {
    out.set(b, at);
    at += b.length;
  }
  return out;
};
const q = (s) => JSON.stringify(s);
const pad = (n, w = 3) => String(n).padStart(w, "0");
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];
const ms = (n) => `${n.toFixed(2)} ms`;
const rng = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const NOTE_OSC = "7770;";
const noteSt = (n, from = "w", loud = "say") =>
  `\x1b]7770;block=${n};from=${from};loud=${loud}\x1b\\`;
const noteBel = (n, from = "w", loud = "say") =>
  `\x1b]7770;block=${n};from=${from};loud=${loud}\x07`;

for (const name of names) await runModule(name);

async function runModule(name) {
  const file = fileURLToPath(new URL(`./wasm/${name}`, import.meta.url));
  console.log(`\n=== node ${process.version}, module ${name} ===`);
  const g = await loadGhostty(readFileSync(file));
  const results = [];
  const check = async (title, fn) => {
    try {
      const r = await fn();
      results.push(r.ok);
      console.log(`${r.ok ? "PASS" : "FAIL"}  ${title}`);
      for (const line of [].concat(r.detail)) console.log(`      ${line}`);
    } catch (e) {
      results.push(false);
      console.log(
        `FAIL  ${title}\n      threw: ${e && e.stack ? e.stack.split("\n").slice(0, 3).join(" | ") : e}`,
      );
    }
  };

  // ---- the library's own names ----
  const B = g.types.GhosttyTerminalBoundary.values;
  const FLAGS = { START: B.OSC_START, END: B.OSC_END, BOTH: B.OSC_START | B.OSC_END };
  const nameOf = (type, v) =>
    Object.entries(g.types[type].values).find(([, x]) => x === v)?.[0] ?? `?${v}`;
  const flagNames = (v) =>
    Object.entries(B)
      .filter(([k, x]) => k !== "MAX_VALUE" && v & x)
      .map(([k]) => k)
      .join("|") || "none";
  const SF = g.types.GhosttyTerminalWriteStop.fields;
  const R = g.types.GhosttyResult?.values ?? { SUCCESS: 0, NO_VALUE: -4 };
  const OK = R.SUCCESS ?? 0;
  const NO_VALUE = R.NO_VALUE ?? -4;
  const stopPtr = g.x.ghostty_wasm_alloc(g.types.GhosttyTerminalWriteStop.size);

  // One call of the library's write_until on bytes already in wasm memory. Returns the result and the stop.
  const untilCall = (t, ptr, len, flags) => {
    new DataView(g.x.memory.buffer).setUint32(
      stopPtr + SF.size.offset,
      g.types.GhosttyTerminalWriteStop.size,
      true,
    );
    const r = g.x.ghostty_terminal_vt_write_until(t.ptr, ptr, len, flags, stopPtr);
    const dv = new DataView(g.x.memory.buffer);
    const u32 = (f) => dv.getUint32(stopPtr + SF[f].offset, true);
    return {
      r,
      consumed: u32("consumed"),
      reached: u32("reached"),
      kind: u32("kind"),
      introducer: u32("introducer"),
      end: u32("end"),
      byte: dv.getUint8(stopPtr + SF.byte.offset),
    };
  };
  const describe = (s) =>
    s.r === NO_VALUE
      ? `NO_VALUE consumed=${s.consumed}`
      : `consumed=${s.consumed} reached=${flagNames(s.reached)} kind=${nameOf("GhosttyTerminalStringKind", s.kind)}` +
        `${s.reached & B.OSC_END || s.reached & B.OSC_START ? "" : ""}` +
        `${s.reached & (B.OSC_START | B.APC_START | B.DCS_START) ? ` intro=${nameOf("GhosttyTerminalStringIntroducer", s.introducer)}` : ""}` +
        `${s.reached & (B.OSC_END | B.APC_END | B.DCS_END) ? ` end=${nameOf("GhosttyTerminalStringEnd", s.end)}` : ""}` +
        ` byte=0x${s.byte.toString(16)}`;

  const withBytes = (bytes, fn) => {
    const ptr = g.x.ghostty_wasm_alloc(bytes.length || 1);
    g.u8.set(bytes, ptr);
    try {
      return fn(ptr);
    } finally {
      g.x.ghostty_wasm_free(ptr, bytes.length || 1);
    }
  };

  // Raw loop: stop at every boundary asked for, return every stop. No parsing.
  const rawStops = (t, bytes, flags, between) =>
    withBytes(bytes, (ptr) => {
      const stops = [];
      let off = 0;
      while (off < bytes.length) {
        const s = untilCall(t, ptr + off, bytes.length - off, flags);
        s.at = off + s.consumed;
        stops.push(s);
        if (s.r !== OK) break;
        off = s.at;
        between?.(s, off);
      }
      return stops;
    });

  // ---- the wrapper's write loop, as it would really be ----
  // It stops at the start and the end of every OSC. Between the stops it carries the note's bytes. At the end stop of a
  // note that is ours, it calls onNote, and the terminal may be touched there: no write is running.
  const NOTE_CAP = 512;
  const makeWriter = (t, { onNote, trace } = {}) => {
    const S = { inOsc: false, parts: [], size: 0, over: false, dropped: 0, orphans: 0, stops: 0 };
    const keep = (bytes, from, to) => {
      if (to <= from) return;
      const room = NOTE_CAP - S.size;
      if (room <= 0) return void (S.over = true);
      const piece = bytes.slice(from, Math.min(to, from + room));
      if (from + room < to) S.over = true;
      S.parts.push(piece);
      S.size += piece.length;
    };
    const write = (bytes) => {
      const len = bytes.length;
      withBytes(bytes, (ptr) => {
        let off = 0;
        let segStart = 0; // where this chunk's part of the open note begins
        while (off < len) {
          const s = untilCall(t, ptr + off, len - off, FLAGS.BOTH);
          S.stops++;
          trace?.push({ ...s, at: off + s.consumed, off });
          if (s.r !== OK) {
            if (S.inOsc) keep(bytes, segStart, len); // cut inside the note: carry what we saw
            break;
          }
          const at = off + s.consumed;
          if (s.reached & B.OSC_END) {
            if (!S.inOsc) S.orphans++;
            else {
              keep(bytes, segStart, at - 1); // the ending byte is at at-1; it is not content
              S.inOsc = false;
              const text = dec.decode(cat(...S.parts));
              const clean = s.end === 0 || s.end === 1 || s.end === 4; // ST_ESC, ST_C1, BEL
              if (clean && !S.over && text.startsWith(NOTE_OSC)) onNote?.(text, s);
              else if (!clean) S.dropped++;
              S.parts = [];
              S.size = 0;
              S.over = false;
            }
          }
          if (s.reached & B.OSC_START) {
            S.inOsc = true;
            S.parts = [];
            S.size = 0;
            S.over = false;
            segStart = at;
          }
          off = at;
        }
      });
    };
    return { write, S };
  };
  const parseNote = (text) =>
    Object.fromEntries(
      text
        .split(";")
        .slice(1)
        .map((kv) => kv.split("=")),
    );
  const pinHere = (t) => t.track("active", 0, t.cursor.y);

  // ---- test helpers ----
  const mk = (opts = {}) => g.terminal({ cols: 80, rows: 24, scrollbackLines: 200000, ...opts });
  const dump = (t) => {
    const rows = [];
    for (let y = 0; ; y++) {
      const r = t.row("screen", y);
      if (!r) break;
      rows.push(`${r.wrap ? "~" : ""}${r.text}`);
    }
    return rows;
  };
  const pinInfo = (t, m) => {
    const p = m.point("screen");
    if (!p) return null;
    const r = t.row("screen", p.y);
    return { x: p.x, y: p.y, text: r.text, cont: r.wrapContinuation };
  };

  // ======================================================================
  // 1. The export exists and one call works.
  await check("1  export exists, one call works, stops are where the guide says", () => {
    const have = g.exportNames.includes("ghostty_terminal_vt_write_until");
    const t = mk();
    const head = "hello\r\n";
    const note = "\x1b]7770;block=1\x1b\\";
    const tail = "world\r\n";
    const all = cat(head, note, tail);
    const stops = rawStops(t, all, FLAGS.BOTH);
    const [s1, s2, s3] = stops;
    const startAt = head.length + 2; // right after ESC ]
    const endAt = head.length + note.length - 1; // right after the ESC of the ST, the backslash is not consumed
    const lines = stops.map((s, i) => `call ${i + 1}: ${describe(s)} (at ${s.at})`);
    const same = mk();
    same.write(all);
    const equal = JSON.stringify(dump(t)) === JSON.stringify(dump(same));
    const ok =
      have &&
      s1.r === OK &&
      s1.reached === B.OSC_START &&
      s1.at === startAt &&
      s1.byte === 0x5d &&
      s2.r === OK &&
      s2.reached === B.OSC_END &&
      s2.at === endAt &&
      s2.end === 0 &&
      s2.byte === 0x1b &&
      s3.r === NO_VALUE &&
      s3.consumed === all.length - endAt &&
      equal;
    lines.push(
      `export present: ${have}; screen after the loop equals one plain write: ${equal}; note shows on screen: ${dump(t).some((l) => l.includes("7770"))}`,
    );
    lines.push(
      `expected: START at ${startAt} (byte ']'), END at ${endAt} (ESC of ST, the backslash comes with the rest), then NO_VALUE for the ${all.length - endAt} bytes left`,
    );
    t.free();
    same.free();
    return { ok, detail: lines };
  });

  // ======================================================================
  // 2. Pin at the stop, between two writes.
  await check(
    "2  pin at the stop: marker lands on the first row of the text after the note",
    () => {
      const t = mk();
      // Fill past one screen first so the active area has scrolled: active and screen coordinates differ.
      let pre = "";
      for (let i = 0; i < 40; i++) pre += `before ${pad(i)}\r\n`;
      let after = "";
      for (let i = 0; i < 60; i++) after += `after ${pad(i)}\r\n`;
      const bytes = cat(pre, noteSt(1), "FIRST row of block\r\nsecond row\r\n", after);
      let pin = null;
      let cursorAtStop = null;
      const w = makeWriter(t, {
        onNote: () => {
          cursorAtStop = { ...t.cursor, history: t.historyLength };
          pin = pinHere(t); // between two writes: nothing is running
        },
      });
      w.write(bytes);
      const info = pinInfo(t, pin);
      // The control: the same pin made after the whole write lands somewhere else, so this check can fail.
      const late = pinHere(t);
      const lateInfo = pinInfo(t, late);
      const ok =
        !!info &&
        info.text === "FIRST row of block" &&
        info.x === 0 &&
        !info.cont &&
        lateInfo.text !== info.text;
      t.free();
      return {
        ok,
        detail: [
          `cursor at the stop: ${JSON.stringify(cursorAtStop)} (screen had already scrolled)`,
          `marker after the whole write: ${JSON.stringify(info)}`,
          `control, pin made after the whole write instead: ${JSON.stringify(lateInfo)} (must differ)`,
        ],
      };
    },
  );

  // ======================================================================
  // 3. Read the note without the callback.
  await check(
    "3  read the note from the bytes; callback stays silent; core still swallows it",
    () => {
      const text = (n) => `${noteSt(n, "agent-" + n, "loud")}`;
      const bytes = cat(
        "AB",
        text(1),
        "CD\r\n",
        noteBel(2, "b", "say"),
        "EF\r\n",
        "\x1b]2;a title\x07",
        "GH\r\n",
      );
      // A: our loop. A callback is installed but the byte limit stays 0, so it must never fire.
      const A = mk();
      let aCalls = 0;
      A.onUnknownSequence(() => aCalls++, 0);
      const seenA = [];
      makeWriter(A, { onNote: (s) => seenA.push(s) }).write(bytes);
      // A2: no callback installed at all.
      const A2 = mk();
      const seenA2 = [];
      makeWriter(A2, { onNote: (s) => seenA2.push(s) }).write(bytes);
      // B: the old way, callback with a limit, plain write.
      const Bt = mk();
      const seenB = [];
      Bt.onUnknownSequence((e) => e.kind === "osc" && seenB.push(e.content), 4096);
      Bt.write(bytes);
      const screenA = dump(A).slice(0, 4);
      const screenB = dump(Bt).slice(0, 4);
      const swallowed = !dump(A).some((l) => /7770|block=|a title/.test(l));
      const sameContent =
        JSON.stringify(seenA) === JSON.stringify(seenB.filter((c) => c.startsWith("7770;")));
      const fields = seenA.map(parseNote);
      const ok =
        aCalls === 0 &&
        swallowed &&
        sameContent &&
        seenA.length === 2 &&
        JSON.stringify(seenA) === JSON.stringify(seenA2) &&
        fields[0].block === "1" &&
        fields[0].from === "agent-1" &&
        fields[0].loud === "loud" &&
        fields[1].block === "2" &&
        JSON.stringify(screenA) === JSON.stringify(screenB) &&
        screenA[0] === "ABCD";
      const d = [
        `heard by our loop: ${q(seenA)}; parsed: ${q(fields)}`,
        `callback calls with limit 0: ${aCalls}; heard with no callback installed: ${seenA2.length}`,
        `old way (callback, limit 4096) heard the same bytes: ${sameContent}`,
        `screen rows 0..3 ours ${q(screenA)}, old way ${q(screenB)}; nothing of the note on screen: ${swallowed}`,
      ];
      A.free();
      A2.free();
      Bt.free();
      return { ok, detail: d };
    },
  );

  // ======================================================================
  // 4a. A note cut in two chunks, at every cut point, then one byte at a time.
  await check("4a note cut across chunks: every cut point, plus one byte per chunk", () => {
    const run = (term) => {
      const msg = cat("pre\r\n", term, "post line\r\nmore\r\n");
      const want = "7770;block=7;from=w;loud=hi";
      const noteStart = 5; // "pre\r\n"
      let bad = [];
      let n = 0;
      const attempt = (chunks, label) => {
        const t = mk();
        const seen = [];
        let pin = null;
        const w = makeWriter(t, {
          onNote: (s) => {
            seen.push(s);
            pin = pinHere(t);
          },
        });
        for (const c of chunks) w.write(c);
        const info = pin && pinInfo(t, pin);
        const plain = mk();
        plain.write(msg);
        const good =
          seen.length === 1 &&
          seen[0] === want &&
          info &&
          info.text === "post line" &&
          !w.S.inOsc &&
          JSON.stringify(dump(t)) === JSON.stringify(dump(plain));
        n++;
        if (!good) bad.push(`${label}: heard ${q(seen)} pin ${q(info)}`);
        t.free();
        plain.free();
      };
      for (let i = 0; i <= msg.length; i++)
        attempt([msg.subarray(0, i), msg.subarray(i)], `cut@${i}`);
      attempt(
        [...msg].map((b) => Uint8Array.of(b)),
        "one byte per chunk",
      );
      return { bad, n, msg, noteStart };
    };
    const st = run(noteSt(7, "w", "hi"));
    const bel = run(noteBel(7, "w", "hi"));
    // The trace of the three named cuts, for the notes.
    const traceFor = (label, i) => {
      const msg = cat("pre\r\n", noteSt(7, "w", "hi"), "post line\r\n");
      const t = mk();
      const tr1 = [];
      const w1 = makeWriter(t, { trace: tr1 });
      w1.write(msg.subarray(0, i));
      const carried = w1.S.inOsc
        ? `carrying ${w1.S.size} bytes ${q(dec.decode(cat(...w1.S.parts)))}`
        : "no open note";
      const tr2 = [];
      const w2 = makeWriter(t, { trace: tr2 });
      w2.S.inOsc = w1.S.inOsc;
      w2.S.parts = w1.S.parts;
      w2.S.size = w1.S.size;
      let heard = null;
      const w3 = makeWriter(t, { trace: tr2, onNote: (s) => (heard = s) });
      Object.assign(w3.S, { inOsc: w1.S.inOsc, parts: w1.S.parts, size: w1.S.size });
      w3.write(msg.subarray(i));
      t.free();
      return `${label} (cut at ${i}): first half -> [${tr1.map((s) => (s.r === OK ? `${flagNames(s.reached)}@${s.at}` : `NO_VALUE(${s.consumed})`)).join(", ")}], ${carried}; second half -> [${tr2.map((s) => (s.r === OK ? `${flagNames(s.reached)}${s.reached & B.OSC_END ? ":" + nameOf("GhosttyTerminalStringEnd", s.end) : ""}@${s.at}` : `NO_VALUE(${s.consumed})`)).join(", ")}], heard ${q(heard)}`;
    };
    const base = 5; // start of ESC ] in msg
    const d = [
      `ST-ended note: ${st.n} splits, ${st.bad.length} bad${st.bad.length ? ": " + st.bad.slice(0, 3).join(" | ") : ""}`,
      `BEL-ended note: ${bel.n} splits, ${bel.bad.length} bad${bel.bad.length ? ": " + bel.bad.slice(0, 3).join(" | ") : ""}`,
      traceFor("inside the number, after ESC ] 77", base + 4),
      traceFor("inside the payload", base + 2 + 12),
      traceFor("between ESC and backslash", base + 2 + 27 + 1),
      traceFor("between ESC and ]", base + 1),
    ];
    return { ok: !st.bad.length && !bel.bad.length, detail: d };
  });

  // 4b. BEL in place of ST.
  await check("4b note ended by BEL", () => {
    const t = mk();
    const bytes = cat("x\r\n", noteBel(3, "b", "say"), "y\r\n");
    const stops = rawStops(t, bytes, FLAGS.BOTH);
    const endStop = stops.find((s) => s.reached & B.OSC_END);
    const ok =
      endStop &&
      endStop.end === 4 &&
      endStop.byte === 7 &&
      endStop.at === 3 + noteBel(3, "b", "say").length;
    const d = stops.map((s, i) => `call ${i + 1}: ${describe(s)} (at ${s.at})`);
    t.free();
    return { ok, detail: d };
  });

  // 4c. Two notes back to back.
  await check("4c two notes back to back, no text between", () => {
    const t = mk();
    const bytes = cat("top\r\n", noteSt(1), noteBel(2), "text\r\n");
    const seen = [];
    const pins = [];
    const w = makeWriter(t, {
      onNote: (s) => {
        seen.push(s);
        pins.push(pinHere(t));
      },
    });
    w.write(bytes);
    const infos = pins.map((m) => pinInfo(t, m));
    const stops = rawStops(mk(), bytes, FLAGS.BOTH).map((s) => `${flagNames(s.reached)}@${s.at}`);
    const ok = seen.length === 2 && infos.every((i) => i.text === "text" && i.x === 0);
    t.free();
    return {
      ok,
      detail: [`stops: ${stops.join(" ")}`, `heard ${q(seen)}`, `both pins: ${q(infos)}`],
    };
  });

  // 4d. Sequences the core knows.
  await check("4d known sequences (OSC 2 title, OSC 8 link): boundaries report them too", () => {
    const t = mk();
    const bytes = cat(
      "A",
      "\x1b]2;my title\x07",
      "B",
      "\x1b]8;;http://example.test/x\x1b\\",
      "link",
      "\x1b]8;;\x1b\\",
      "C",
      noteSt(5),
      "D\r\n",
    );
    const stops = rawStops(t, bytes, FLAGS.BOTH);
    const ends = stops.filter((s) => s.reached & B.OSC_END).length;
    const starts = stops.filter((s) => s.reached & B.OSC_START).length;
    // Tell them apart by number, from the bytes between the stops.
    const heard = [];
    const t2 = mk();
    const w = makeWriter(t2, { onNote: (s) => heard.push(s) });
    // the wrapper sees every OSC end; count them via a second pass that records the leading number
    const numbers = [];
    withBytes(bytes, (ptr) => {
      const t3 = mk();
      let off = 0;
      let seg = 0;
      while (off < bytes.length) {
        const s = untilCall(t3, ptr + off, bytes.length - off, FLAGS.BOTH);
        if (s.r !== OK) break;
        const at = off + s.consumed;
        if (s.reached & B.OSC_START) seg = at;
        if (s.reached & B.OSC_END)
          numbers.push(dec.decode(bytes.subarray(seg, at - 1)).split(";")[0]);
        off = at;
      }
      t3.free();
    });
    w.write(bytes);
    const row = t2.row("screen", 0);
    const linkCells = row.cells.filter((c) => c.link).length;
    const title = (() => {
      try {
        const g2 = t2.g;
        const r = g2.x.ghostty_terminal_get(
          t2.ptr,
          g2.enumValue("GhosttyTerminalData", "TITLE"),
          g2.work,
        );
        if (r !== 0) return `get returned ${r}`;
        const dv = g2.dv;
        const p = dv.getUint32(g2.work, true),
          n = dv.getUint32(g2.work + 4, true);
        return dec.decode(g2.u8.slice(p, p + n));
      } catch (e) {
        return `n/a (${e.message})`;
      }
    })();
    const ok =
      starts === 4 &&
      ends === 4 &&
      numbers.join() === "2,8,8,7770" &&
      heard.length === 1 &&
      linkCells === 4;
    const d = [
      `starts ${starts}, ends ${ends}; numbers at the ends: ${numbers.join(",")}`,
      `wrapper heard only the note: ${q(heard)}; link still applied (cells with a link on row 0): ${linkCells}; row 0 text ${q(row.text)}; title read back: ${q(title)}`,
    ];
    t.free();
    t2.free();
    return { ok, detail: d };
  });

  // 4g. Notes that do not end cleanly.
  await check("4g a note cut short by CAN, or by ESC and something else", () => {
    const cases = {
      "CAN inside": cat("a", "\x1b]7770;block=9;from=w", "\x18", "bcd\r\n"),
      "ESC [ inside": cat("a", "\x1b]7770;block=9;from=w", "\x1b[1mbcd\x1b[0m\r\n"),
      "SUB inside": cat("a", "\x1b]7770;block=9;from=w", "\x1a", "bcd\r\n"),
    };
    const d = [];
    let ok = true;
    for (const [label, bytes] of Object.entries(cases)) {
      const t = mk();
      const stops = rawStops(t, bytes, FLAGS.BOTH);
      const seen = [];
      const t2 = mk();
      const w = makeWriter(t2, { onNote: (s) => seen.push(s) });
      w.write(bytes);
      const e = stops.find((s) => s.reached & B.OSC_END);
      const plain = mk();
      plain.write(bytes);
      d.push(
        `${label}: END ${e ? nameOf("GhosttyTerminalStringEnd", e.end) + " byte=0x" + e.byte.toString(16) : "none"}; wrapper heard ${q(seen)}, dropped ${w.S.dropped}; row 0 ${q(t2.row("screen", 0).text)} (plain write ${q(plain.row("screen", 0).text)}); equal screens ${JSON.stringify(dump(t2)) === JSON.stringify(dump(plain))}`,
      );
      ok = ok && JSON.stringify(dump(t2)) === JSON.stringify(dump(plain));
      t.free();
      t2.free();
      plain.free();
    }
    return { ok, detail: d };
  });

  // ======================================================================
  // 4e. Timing.
  await check("4e 5,000 short lines with a note before each: time", () => {
    const N = 5000;
    let s = "";
    for (let i = 0; i < N; i++)
      s += `\x1b]7770;block=${i};from=bench;loud=say\x1b\\line ${i} some short text\r\n`;
    const bytes = enc.encode(s);
    const mkBig = () => mk({ scrollbackLines: 100000 });

    const plain = (t) => t.write(bytes);
    const loopOnly = (t) => {
      const stops = withBytes(bytes, (ptr) => {
        let off = 0,
          n = 0;
        while (off < bytes.length) {
          const st = untilCall(t, ptr + off, bytes.length - off, FLAGS.BOTH);
          n++;
          if (st.r !== OK) break;
          off += st.consumed;
        }
        return n;
      });
      return stops;
    };
    const endOnly = (t) => {
      const pins = [];
      withBytes(bytes, (ptr) => {
        let off = 0;
        while (off < bytes.length) {
          const st = untilCall(t, ptr + off, bytes.length - off, FLAGS.END);
          if (st.r !== OK) break;
          off += st.consumed;
          pins.push(pinHere(t));
        }
      });
      return pins;
    };
    const parseOnly = (t) => {
      makeWriter(t, {
        onNote: (text) => {
          parseNote(text);
        },
      }).write(bytes);
    };
    const full = (t) => {
      const pins = [];
      makeWriter(t, {
        onNote: (text) => {
          parseNote(text);
          pins.push(pinHere(t));
        },
      }).write(bytes);
      return pins;
    };
    // The tile's way today, lifted from view.mjs: split in JS at each private OSC, write the piece, pin after.
    const OSC = enc.encode("\x1b]7770;");
    const indexOf = (buf, pat, from = 0) => {
      outer: for (let i = from; i <= buf.length - pat.length; i++) {
        for (let j = 0; j < pat.length; j++) if (buf[i + j] !== pat[j]) continue outer;
        return i;
      }
      return -1;
    };
    const oscEnd = (buf, from) => {
      for (let i = from; i < buf.length; i++) {
        if (buf[i] === 7) return i + 1;
        if (buf[i] === 0x1b && i + 1 < buf.length && buf[i + 1] === 0x5c) return i + 2;
      }
      return -1;
    };
    const tileWay = (t) => {
      const heard = [];
      const pins = [];
      t.onUnknownSequence((e) => heard.push(e), 4096);
      let buf = bytes;
      const writeAndListen = (b) => {
        if (!b.length) return;
        t.write(b);
        while (heard.length) {
          const e = heard.shift();
          if (e.kind === "osc" && e.content.startsWith("7770;")) {
            parseNote(e.content);
            pins.push(pinHere(t));
          }
        }
      };
      for (;;) {
        const i = indexOf(buf, OSC);
        if (i < 0) {
          writeAndListen(buf);
          break;
        }
        const end = oscEnd(buf, i + OSC.length);
        if (end < 0) {
          writeAndListen(buf.subarray(0, i));
          break;
        }
        writeAndListen(buf.subarray(0, end));
        buf = buf.subarray(end);
      }
      return pins;
    };
    const variants = [
      ["plain vt_write, notes ignored (floor)", plain],
      ["until loop, start+end stops, no parse, no pin", loopOnly],
      ["until loop, end stops only, pin, no parse", endOnly],
      ["until loop, start+end, parse, no pin", parseOnly],
      ["until loop, start+end, parse, pin (the new wrapper)", full],
      ["tile's way today: JS split + callback + pin", tileWay],
    ];
    const out = [];
    const times = {};
    const checks = {};
    for (const [label, fn] of variants) {
      const runs = [];
      for (let k = 0; k < 6; k++) {
        const t = mkBig();
        const t0 = performance.now();
        const r = fn(t);
        runs.push(performance.now() - t0);
        if (k === 5 && Array.isArray(r)) {
          // The pins must be right: spot check the first, a middle one, the last.
          const rows = [0, 2500, 4999].map((i) => pinInfo(t, r[i])?.text);
          checks[label] = { pins: r.length, rows };
        }
        t.free();
      }
      runs.shift(); // first run warms up
      times[label] = median(runs);
      out.push(`${label.padEnd(54)} median ${ms(median(runs))}  min ${ms(Math.min(...runs))}`);
    }
    for (const [label, c] of Object.entries(checks))
      out.push(`  pins from "${label.slice(0, 30)}": ${c.pins}, rows ${q(c.rows)}`);
    out.push(`${(bytes.length / 1024).toFixed(0)} KB, ${N} notes, ${N * 2} stops for start+end`);
    const wantRows = (i) => `line ${i} some short text`;
    const rightRows = Object.values(checks).every((c) =>
      c.rows.every((r, k) => r === wantRows([0, 2500, 4999][k])),
    );
    return { ok: rightRows, detail: out };
  });

  // ======================================================================
  // 4f. Resize between the stop and the rest of the write.
  await check("4f resize between the stop and the rest: allowed, pin still right", () => {
    const d = [];
    let ok = true;
    // Long lines first, so that narrowing reflows a lot above the pin.
    let pre = "";
    for (let i = 0; i < 30; i++) pre += `before ${pad(i)} ${"x".repeat(120)}\r\n`;
    const rest =
      "TARGET first row of the block, and it is long enough to wrap at forty columns for sure\r\nnext\r\n" +
      "tail\r\n".repeat(40);
    const scenarios = [
      ["at the START stop (note still open)", FLAGS.START, noteSt(1)],
      ["at the END stop, BEL (stream at ground)", FLAGS.END, noteBel(1)],
      ["at the END stop, ST (parser holds an ESC)", FLAGS.END, noteSt(1)],
    ];
    for (const [label, flag, note] of scenarios) {
      for (const [from, to] of [
        [80, 40],
        [80, 120],
        [80, 7],
      ]) {
        const bytes = cat(pre, note, rest);
        const t = mk();
        let pin = null;
        let resized = false;
        let err = null;
        withBytes(bytes, (ptr) => {
          let off = 0;
          for (;;) {
            const s = untilCall(t, ptr + off, bytes.length - off, flag);
            if (s.r !== OK) break;
            off += s.consumed;
            if (!pin) {
              // For the START stop the note is not over yet, so the cursor is already where the text will start.
              pin = pinHere(t);
              try {
                t.resize(to, 24);
                resized = true;
              } catch (e) {
                err = e.message;
              }
            }
          }
        });
        const info = pin && pinInfo(t, pin);
        const good =
          resized && info && info.text.startsWith("TARGET") && info.x === 0 && !info.cont;
        ok = ok && !!good;
        d.push(
          `${label}, ${from}->${to}: resized ${resized}${err ? " err " + err : ""}, pin ${q(info)}`,
        );
        t.free();
      }
    }
    // The negative control: the service try's way. The callback notes the cursor's place in screen space, a resize comes,
    // and the pin is made at that place afterwards.
    {
      const bytes = cat(pre, noteSt(1), rest);
      const t = mk();
      let recorded = null;
      t.onUnknownSequence((e) => {
        if (e.content.startsWith("7770;"))
          recorded = { x: t.cursor.x, y: t.historyLength + t.cursor.y };
      }, 4096);
      t.write(bytes);
      const before = t.track("screen", 0, recorded.y);
      const rowBefore = pinInfo(t, before)?.text.slice(0, 24);
      t.resize(40, 24);
      const after = t.track("screen", 0, recorded.y);
      d.push(
        `control, the callback's way: place ${q(recorded)}; pinned before any resize it reads ${q(rowBefore)}; pinned after a resize to 40 it reads ${q(pinInfo(t, after)?.text.slice(0, 24))} (that is the stale_place problem)`,
      );
      t.free();
    }
    return { ok, detail: d };
  });

  // 4h and 4i. Findings that apply to any pin at the cursor.
  await check("4h pin at a cursor in pending wrap, and on the alternate screen (findings)", () => {
    const d = [];
    // pending wrap: a row filled to the last column, then a note, then text that wraps to the next row
    const t = mk({ cols: 20, rows: 6 });
    let pin = null,
      pw = null;
    makeWriter(t, {
      onNote: () => {
        pw = t.getRaw("CURSOR_PENDING_WRAP", 1);
        pin = pinHere(t);
      },
    }).write(cat("short\r\n", "x".repeat(20), noteSt(1), "NEXT\r\n"));
    const info = pinInfo(t, pin);
    d.push(
      `pending wrap at the stop: ${pw}; pin row text ${q(info.text)}; the text after the note is on the row below ${q(t.row("screen", info.y + 1).text)} (the old callback way reads the same cursor, so it has the same limit)`,
    );
    // alternate screen
    const t2 = mk();
    let alt = null;
    makeWriter(t2, { onNote: () => (alt = t2.activeScreen) }).write(
      cat("\x1b[?1049h", noteSt(2), "in alt\r\n"),
    );
    d.push(
      `on the alternate screen the stop reports activeScreen ${q(alt)}, so the wrapper can skip the pin`,
    );
    t.free();
    t2.free();
    return { ok: pw === 1 && alt === "alternate", detail: d };
  });

  // 4j. Pruning during one big write: the callback's recorded place goes stale inside the same write.
  await check(
    "4j scrollback pruning inside one write: place recorded in the callback vs pin at the stop",
    () => {
      const BLOCKS = 400;
      let s = "";
      for (let b = 0; b < BLOCKS; b++) {
        s += noteSt(b);
        for (let j = 0; j < 8; j++) s += `[B${pad(b)}.${j}] row\r\n`;
      }
      const bytes = enc.encode(s);
      const limited = () => mk({ scrollbackLines: 100 });
      // old way: callback records screen-space place, pin after the write returns
      const A = limited();
      const places = [];
      A.onUnknownSequence((e) => {
        if (e.content.startsWith("7770;"))
          places.push({ b: Number(parseNote(e.content).block), y: A.historyLength + A.cursor.y });
      }, 4096);
      A.write(bytes);
      let oldRight = 0,
        oldWrong = 0,
        oldNone = 0;
      for (const p of places) {
        let m;
        try {
          m = A.track("screen", 0, p.y);
        } catch {
          oldNone++;
          continue;
        }
        const info = pinInfo(A, m);
        if (info && info.text.startsWith(`[B${pad(p.b)}.0]`)) oldRight++;
        else oldWrong++;
      }
      // new way: pin at the stop
      const Bt = limited();
      const pins = new Map();
      makeWriter(Bt, {
        onNote: (text) => pins.set(Number(parseNote(text).block), pinHere(Bt)),
      }).write(bytes);
      let newRight = 0,
        newWrong = 0,
        newLost = 0;
      for (const [b, m] of pins) {
        if (!m.hasValue) {
          newLost++;
          continue;
        }
        const info = pinInfo(Bt, m);
        if (info && info.text.startsWith(`[B${pad(b)}.0]`)) newRight++;
        else newWrong++;
      }
      const d = [
        `${BLOCKS} blocks of 9 rows in one write, scrollback limit 100 lines; history after: ${A.historyLength} rows`,
        `callback place, pinned after the write: right ${oldRight}, wrong row ${oldWrong}, no such row ${oldNone}`,
        `pin at the stop: right ${newRight}, wrong row ${newWrong}; pins that lost their row to pruning later (has_value false): ${newLost}`,
      ];
      A.free();
      Bt.free();
      return { ok: newWrong === 0 && newRight > 0, detail: d };
    },
  );

  // ======================================================================
  // 5. Many blocks, then the real test.
  await check("5  300 blocks pinned at their stops, then resize 80 > 40 > 100 > 80", () => {
    const r = rng(7);
    const t = mk({ cols: 80, rows: 24, scrollbackLines: 100000 });
    const BLOCKS = 300;
    let s = "";
    const longLines = [];
    for (let b = 1; b <= BLOCKS; b++) {
      s += b % 2 ? noteSt(b, "chk", "say") : noteBel(b, "chk", "say");
      if (b % 17 === 0) s += "\x1b]2;title " + b + "\x07"; // a known OSC in between
      const n = 1 + Math.floor(r() * 3);
      for (let j = 1; j <= n; j++) {
        const long = r() < 0.3;
        const len = long ? 90 + Math.floor(r() * 170) : 8 + Math.floor(r() * 40);
        let body = "";
        for (let k = 0; body.length < len; k++) body += `w${k} `;
        s += `[B${pad(b)}.${j}] ${body.slice(0, len)}\r\n`;
        if (long && j === 1) longLines.push(b);
      }
    }
    const bytes = enc.encode(s);
    // Feed in random chunk sizes so some notes are cut.
    const pins = new Map();
    const w = makeWriter(t, {
      onNote: (text) => {
        const f = parseNote(text);
        pins.set(Number(f.block), pinHere(t));
      },
    });
    const rr = rng(99);
    let off = 0,
      chunks = 0;
    while (off < bytes.length) {
      const n = 1 + Math.floor(rr() * 3000);
      w.write(bytes.subarray(off, off + n));
      off += n;
      chunks++;
    }
    const verify = (label) => {
      let held = 0,
        wrongCol = 0,
        cont = 0,
        lost = 0,
        wrongText = 0,
        order = 0,
        prevY = -1;
      const firstBad = [];
      for (let b = 1; b <= BLOCKS; b++) {
        const m = pins.get(b);
        const info = m && m.hasValue ? pinInfo(t, m) : null;
        if (!info) {
          lost++;
          continue;
        }
        const want = `[B${pad(b)}.1] `;
        const okText = info.text.startsWith(want.trimEnd());
        if (info.x !== 0) wrongCol++;
        if (info.cont) cont++;
        if (!okText) {
          wrongText++;
          if (firstBad.length < 3) firstBad.push(`B${b} -> ${q(info.text.slice(0, 20))}`);
        }
        if (info.y <= prevY) order++;
        prevY = info.y;
        if (okText && info.x === 0 && !info.cont) held++;
      }
      return {
        label,
        held,
        lost,
        wrongText,
        wrongCol,
        cont,
        order,
        firstBad,
        cols: t.cols,
        total: t.totalRows,
      };
    };
    const steps = [verify("after writes, 80 cols")];
    for (const [c, label] of [
      [40, "40"],
      [100, "100"],
      [80, "back to 80"],
    ]) {
      t.resize(c, 24);
      steps.push(verify(`resize to ${label}`));
    }
    const d = [
      `${bytes.length} bytes in ${chunks} random chunks; ${w.S.stops} stops; ${pins.size} pins; blocks with a long first line: ${longLines.length}; open notes at end ${w.S.inOsc}`,
      ...steps.map(
        (v) =>
          `${v.label}: ${v.held}/${BLOCKS} held (lost ${v.lost}, wrong text ${v.wrongText}, not col 0 ${v.wrongCol}, on a continuation row ${v.cont}, out of order ${v.order}) cols ${v.cols}, ${v.total} rows${v.firstBad.length ? " e.g. " + v.firstBad.join("; ") : ""}`,
      ),
    ];
    const ok = pins.size === BLOCKS && steps.every((v) => v.held === BLOCKS && v.order === 0);
    t.free();
    return { ok, detail: d };
  });

  const failed = results.filter((x) => !x).length;
  console.log(`\n${name}: ${results.length - failed} passed, ${failed} failed`);
  if (failed) process.exitCode = 1;
}
