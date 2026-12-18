// The tile, in the browser. Throwaway prototype (phase 2). It draws a libghostty-vt terminal as DOM text, one element
// per row, scrolls over the whole history by itself, folds blocks (rows it does not draw), and sends keys, paste and
// the wheel to a program on the other end of a WebSocket.
import { loadGhostty } from "./core.mjs";

const PAD = 18; // left gutter in px: holds the fold marker
const RH = 18; // row height in px
const OVER = 15; // display rows drawn above and below the visible ones
const LOUD = { hum: "none", note: "polite", say: "polite", ask: "assertive" }; // block loudness -> live region
const OSC = new TextEncoder().encode("\x1b]7770;");
const esc = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join(" ");
const show = (bytes) =>
  JSON.stringify(new TextDecoder().decode(bytes)).slice(1, -1).replace(/\x7f/g, "\\x7f");

export async function startTile({ tile, sizer, rowsEl, cursorEl, panel, regions, wasm, flags }) {
  const g = await loadGhostty(`./wasm/${wasm}`);

  // The width of one cell, from the font itself.
  const probe = document.createElement("span");
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--mono") || "ui-monospace,Menlo,Monaco,monospace";
  probe.style.cssText = `position:absolute;visibility:hidden;white-space:pre;font:14px ${mono}`;
  probe.textContent = "M".repeat(200);
  document.body.append(probe);
  const CW = probe.getBoundingClientRect().width / 200;
  probe.remove();
  document.documentElement.style.setProperty("--cw", `${CW}px`);
  const fit = () => ({
    cols: Math.max(10, Math.floor((tile.clientWidth - PAD - 4) / CW + 1e-6)),
    rows: Math.max(4, Math.floor(tile.clientHeight / RH + 1e-6)),
  });

  const setCols = (n) => {
    const sb = tile.offsetWidth - tile.clientWidth - 2; // the scrollbar, if it takes room
    tile.style.width = `${Math.ceil(PAD + n * CW + 4 + sb + 2) + 1}px`; // a pixel of slack: widths are whole pixels
  };
  setCols(80);
  setCols(80);
  let { cols, rows } = fit();
  const term = g.terminal({ cols, rows, scrollbackLines: 20000 });
  const renderer = term.renderer();
  const keys = term.keyEncoder();
  const mouse = term.mouseEncoder();
  const heard = [];
  term.onUnknownSequence((e) => heard.push(e));

  const S = {
    blocks: [], // every block heard, oldest first: { id, from, loud, mark, lost, start, end, announced }
    byId: new Map(),
    byStart: new Map(), // screen row -> block that starts there
    folds: new Set(), // ids of folded blocks
    droppedFolds: 0,
    following: true,
    blocksDirty: true,
    held: new Uint8Array(0), // the start of a marker sequence that the chunk cut short
    ignoredOnAlt: 0,
    lastSent: null,
    lastAction: "",
    child: null,
    exit: null,
    said: [],
    saidCount: { none: 0, polite: 0, assertive: 0 },
    saidBy: {}, // loud value -> { region: count }
    skippedAnnounce: 0,
    lastDraw: { items: 0, rows: 0 },
    stats: null,
    lastItems: [],
    styleMemo: new Map(),
    defaults: { bg: [0, 0, 0], fg: [255, 255, 255] },
  };
  const resetStats = () => {
    S.stats = {
      feeds: 0,
      feedMs: 0,
      feedBytes: 0,
      frames: 0,
      drawLastMs: 0,
      drawMaxMs: 0,
      drawTotalMs: 0,
      refreshMaxMs: 0,
      blocksMade: 0,
      markMs: 0,
    };
  };
  resetStats();

  // ---- the program on the other end ----
  const ws = new WebSocket(
    `ws://${location.host}/ws?cols=${cols}&rows=${rows}${flags.map((f) => `&${f}=1`).join("")}`,
  );
  ws.binaryType = "arraybuffer";
  const opened = new Promise((r) => (ws.onopen = r));
  ws.onmessage = (m) => {
    if (typeof m.data !== "string") return feed(new Uint8Array(m.data));
    const c = JSON.parse(m.data);
    if (c.t === "child") S.child = c;
    if (c.t === "exit") S.exit = c.code;
    panelSoon();
  };
  const send = (bytes, label) => {
    if (!bytes.length) return;
    S.lastSent = { label, hex: hex(bytes), text: show(bytes), n: bytes.length };
    if (ws.readyState === 1 && !S.dry) ws.send(bytes);
    panelSoon();
  };
  const sendText = (text, label) => send(new TextEncoder().encode(text), label);
  await opened;

  // ---- bytes in ----
  // A marker sequence is a private OSC: ESC ] 7770 ; block=N;from=WHO;loud=LEVEL ST. The library tells us about it from
  // inside the write, where we may not touch the terminal. So the bytes are written in pieces that each end right
  // after a marker sequence. When such a write returns, the cursor is on the first row of the block that follows, and
  // that is where the tracked marker goes.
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
  const partialTail = (buf) => {
    for (let k = Math.min(OSC.length - 1, buf.length); k > 0; k--) {
      let same = true;
      for (let j = 0; j < k; j++) if (buf[buf.length - k + j] !== OSC[j]) same = false;
      if (same) return k;
    }
    return 0;
  };
  const writeAndListen = (bytes) => {
    if (!bytes.length) return;
    term.write(bytes);
    while (heard.length) onSequence(heard.shift());
  };
  function feed(data) {
    const t0 = performance.now();
    let buf = data;
    if (S.held.length) {
      buf = new Uint8Array(S.held.length + data.length);
      buf.set(S.held);
      buf.set(data, S.held.length);
      S.held = new Uint8Array(0);
    }
    for (;;) {
      const i = indexOf(buf, OSC);
      if (i < 0) {
        const keep = partialTail(buf);
        writeAndListen(buf.subarray(0, buf.length - keep));
        S.held = buf.slice(buf.length - keep);
        break;
      }
      const end = oscEnd(buf, i + OSC.length);
      if (end < 0) {
        writeAndListen(buf.subarray(0, i));
        S.held = buf.slice(i);
        break;
      }
      writeAndListen(buf.subarray(0, end));
      buf = buf.subarray(end);
    }
    S.stats.feeds++;
    S.stats.feedBytes += data.length;
    S.stats.feedMs += performance.now() - t0;
    S.blocksDirty = true;
    drawSoon();
    clearTimeout(S.settle);
    S.settle = setTimeout(() => announceDue(true), 150);
  }
  function onSequence(e) {
    if (e.kind !== "osc" || !e.content.startsWith("7770;")) return;
    if (term.activeScreen === "alternate") return void S.ignoredOnAlt++; // a marker is for the main screen's history
    const t0 = performance.now();
    const f = Object.fromEntries(
      e.content
        .split(";")
        .slice(1)
        .map((kv) => kv.split("=")),
    );
    const mark = term.track("active", 0, term.cursor.y);
    const b = {
      id: Number(f.block),
      from: f.from ?? "?",
      loud: f.loud ?? "say",
      mark,
      lost: false,
      start: null,
      end: null,
      announced: false,
    };
    S.blocks.push(b);
    S.byId.set(b.id, b);
    S.stats.blocksMade++;
    S.stats.markMs += performance.now() - t0;
  }

  // ---- blocks: where each one is now, read from its marker ----
  function refreshBlocks() {
    const t0 = performance.now();
    S.byStart.clear();
    let alive = [];
    for (const b of S.blocks) {
      if (b.lost) continue;
      const p = b.mark.hasValue ? b.mark.point("screen") : null;
      if (!p) {
        b.lost = true; // its row was pruned. The marker lets go and never points at the wrong row.
        if (S.folds.delete(b.id)) S.droppedFolds++;
        b.mark.free();
        continue;
      }
      b.start = p.y;
      alive.push(b);
    }
    alive.sort((a, b) => a.start - b.start);
    alive.forEach((b, i) => {
      b.end = alive[i + 1]?.start ?? null; // a block runs to the next block's marker
      b.count = b.end === null ? null : b.end - b.start;
      b.foldable = b.end !== null && b.count >= 2;
      S.byStart.set(b.start, b);
    });
    S.alive = alive;
    S.blocksDirty = false;
    const ms = performance.now() - t0;
    S.stats.refreshMaxMs = Math.max(S.stats.refreshMaxMs, ms);
  }

  function toggleFold(id) {
    refreshBlocks();
    const b = S.byId.get(id);
    if (!b || b.lost) return (S.lastAction = `fold #${id}: the marker is lost`);
    if (!b.foldable)
      return (S.lastAction = `fold #${id}: ${b.end === null ? "still open" : "one row, nothing to hide"}`);
    if (S.folds.has(id)) S.folds.delete(id);
    else S.folds.add(id);
    S.lastAction = `${S.folds.has(id) ? "folded" : "opened"} #${id} (${b.count - 1} rows hidden)`;
    drawSoon();
    return S.lastAction;
  }
  const foldOldest = () => {
    refreshBlocks();
    const b = S.alive.find((x) => x.foldable && !S.folds.has(x.id));
    return b ? toggleFold(b.id) : (S.lastAction = "fold the oldest: no block with 2 or more rows");
  };

  // ---- drawing ----
  // Display rows are the screen rows with the folded ones left out and one fold row in each fold's place.
  function layout(total) {
    const segs = [];
    let pos = 0;
    let d = 0;
    const folded = S.alive
      .filter((b) => S.folds.has(b.id) && b.foldable)
      .sort((a, b) => a.start - b.start);
    for (const b of folded) {
      segs.push({ kind: "rows", from: pos, to: b.start + 1, d });
      d += b.start + 1 - pos;
      segs.push({ kind: "fold", block: b, d, hidden: b.count - 1 });
      d += 1;
      pos = b.end;
    }
    segs.push({ kind: "rows", from: pos, to: total, d });
    d += total - pos;
    return { segs, count: d };
  }
  const displayIndexOf = (segs, y) => {
    for (const s of segs)
      if (s.kind === "rows" && y >= s.from && y < s.to) return s.d + (y - s.from);
    return null; // a hidden row
  };

  function styleOf(key, st) {
    let m = S.styleMemo.get(key);
    if (m) return m;
    let fg = st.fg;
    let bg = st.bg;
    if (st.inverse) [fg, bg] = [bg ?? S.defaults.bg, fg ?? S.defaults.fg];
    const rgb = (c) => `rgb(${c.join(",")})`;
    const deco = [];
    if (st.underline)
      deco.push("underline", ["", "solid", "double", "wavy", "dotted", "dashed"][st.underline]);
    if (st.strike) deco.push("line-through");
    if (st.overline) deco.push("overline");
    m = {
      cls: `${st.bold ? " b" : ""}${st.italic ? " i" : ""}${st.faint ? " f" : ""}`,
      css: `${st.invisible ? "color:transparent;" : fg ? `color:${rgb(fg)};` : ""}${bg ? `background:${rgb(bg)};` : ""}${deco.length ? `text-decoration:${deco.join(" ")};` : ""}`,
    };
    S.styleMemo.set(key, m);
    return m;
  }
  function rowHtml(row, styles) {
    const b = S.byStart.get(row.y);
    let inner = "";
    for (const s of row.segs) {
      const m = s.key ? styleOf(s.key, styles[s.key]) : null;
      const text = esc(s.text);
      if (s.w)
        inner += `<span class="c${m?.cls ?? ""}" style="width:calc(var(--cw)*${s.w});${m?.css ?? ""}">${text}</span>`;
      else if (m) inner += `<span class="${m.cls.trim()}" style="${m.css}">${text}</span>`;
      else inner += text;
    }
    const cls = b ? ` blk${b.foldable ? " can" : ""}${S.folds.has(b.id) ? " folded" : ""}` : "";
    const attrs = b
      ? ` data-b="${b.id}" data-from="${esc(b.from)}" data-loud="${esc(b.loud)}"`
      : "";
    return `<div class="row${cls}" data-y="${row.y}" data-wrap="${row.wrap ? 1 : 0}"${attrs}>${inner}</div>`;
  }

  let drawQueued = false;
  function drawSoon() {
    if (drawQueued) return;
    drawQueued = true;
    requestAnimationFrame(draw);
  }
  function draw() {
    drawQueued = false;
    const t0 = performance.now();
    const alt = term.activeScreen === "alternate";
    if (S.blocksDirty && !alt) refreshBlocks();
    const items = []; // one html string per drawn row, so that only rows that changed are replaced
    let d0 = 0;
    let count;
    let segs = null;
    let nrows = 0;
    if (alt) {
      count = term.rows;
      const res = renderer.read(0, term.rows);
      S.defaults = { bg: res.bg, fg: res.fg };
      for (const r of res.rows) items.push(rowHtml({ ...r, y: -1 - r.y }, res.styles));
      nrows = res.rows.length;
    } else {
      const total = term.totalRows;
      ({ segs, count } = layout(total));
      sizer.style.height = `${count * RH}px`;
      if (S.following) tile.scrollTop = Math.max(0, count * RH - tile.clientHeight);
      d0 = Math.max(0, Math.floor(tile.scrollTop / RH) - OVER);
      const d1 = Math.min(count, Math.ceil((tile.scrollTop + tile.clientHeight) / RH) + OVER);
      for (const s of segs) {
        const len = s.kind === "fold" ? 1 : s.to - s.from;
        const a = Math.max(d0, s.d);
        const z = Math.min(d1, s.d + len);
        if (z <= a) continue;
        if (s.kind === "fold") {
          items.push(
            `<div class="fold" data-b="${s.block.id}" role="button" aria-label="${s.hidden} rows hidden, activate to open">⋯ ${s.hidden} rows hidden (${s.block.from})</div>`,
          );
          continue;
        }
        const res = renderer.read(s.from + (a - s.d), z - a);
        S.defaults = { bg: res.bg, fg: res.fg };
        for (const r of res.rows) items.push(rowHtml(r, res.styles));
        nrows += res.rows.length;
      }
    }
    if (alt) sizer.style.height = `${count * RH}px`;
    items.forEach((html, i) => {
      if (S.lastItems[i] === html) return;
      const t = document.createElement("template");
      t.innerHTML = html;
      if (i < rowsEl.children.length) rowsEl.children[i].replaceWith(t.content.firstElementChild);
      else rowsEl.append(t.content.firstElementChild);
    });
    while (rowsEl.children.length > items.length) rowsEl.lastElementChild.remove();
    S.lastItems = items;
    rowsEl.style.transform = `translateY(${d0 * RH}px)`;
    // the cursor, when it is on a row that is drawn
    const cur = term.cursor;
    const y = alt ? cur.y : term.totalRows - term.rows + cur.y;
    const di = alt ? cur.y : displayIndexOf(segs, y);
    cursorEl.style.display = cur.visible && di !== null ? "block" : "none";
    cursorEl.style.transform = `translate(${PAD + cur.x * CW}px, ${(di ?? 0) * RH}px)`;
    const ms = performance.now() - t0;
    S.stats.frames++;
    S.stats.drawLastMs = ms;
    S.stats.drawMaxMs = Math.max(S.stats.drawMaxMs, ms);
    S.stats.drawTotalMs += ms;
    S.lastDraw = { items: count, rows: nrows };
    announceDue(false);
    renderPanel();
  }

  tile.addEventListener("scroll", () => {
    S.following = tile.scrollTop + tile.clientHeight >= tile.scrollHeight - 2;
    drawSoon();
  });
  new ResizeObserver(() => {
    const f = fit();
    if (f.cols === cols && f.rows === rows) return;
    ({ cols, rows } = f);
    term.resize(cols, rows);
    ws.send(JSON.stringify({ t: "size", cols, rows }));
    S.blocksDirty = true;
    drawSoon();
  }).observe(tile);

  // ---- live regions: a block's first line goes to the region its loudness names ----
  function firstLine(b) {
    let out = "";
    for (const r of renderer.read(b.start, 8).rows) {
      out += r.segs.map((s) => s.text).join("");
      if (!r.wrap) break;
    }
    return out.trim();
  }
  function announceDue(includeNewest) {
    if (term.activeScreen !== "primary") return;
    if (S.blocksDirty) refreshBlocks();
    const due = S.alive.filter((b) => !b.announced && (b.end !== null || includeNewest));
    // A flood is not read out: only the newest few are said, and the rest are counted.
    for (const b of due.slice(0, -5)) {
      b.announced = true;
      S.skippedAnnounce++;
    }
    for (const b of due.slice(-5)) {
      b.announced = true;
      const region = LOUD[b.loud] ?? "polite";
      const text = firstLine(b);
      const el = document.createElement("div");
      el.textContent = text;
      regions[region].append(el);
      while (regions[region].children.length > 3) regions[region].firstChild.remove();
      S.saidCount[region]++;
      S.saidBy[b.loud] ??= {};
      S.saidBy[b.loud][region] = (S.saidBy[b.loud][region] ?? 0) + 1;
      S.said.push({ id: b.id, loud: b.loud, region, text });
      if (S.said.length > 40) S.said.shift();
    }
  }

  // ---- the panel ----
  let panelQueued = false;
  const panelSoon = () => {
    if (panelQueued) return;
    panelQueued = true;
    queueMicrotask(renderPanel);
  };
  function snapshot() {
    const alt = term.activeScreen === "alternate";
    const live = S.blocks.filter((b) => !b.lost);
    return {
      cols: term.cols,
      rows: term.rows,
      cellPx: [CW, RH],
      history: term.historyLength,
      totalRows: term.totalRows,
      screen: term.activeScreen,
      following: S.following,
      scrollTop: tile.scrollTop,
      modes: {
        bracketedPaste: term.mode(2004),
        alternateScroll: term.mode(1007),
        cursorKeys: term.mode(1),
        mouseTracking: term.mouseTracking,
      },
      blocks: S.blocks.map((b) => ({
        id: b.id,
        from: b.from,
        loud: b.loud,
        row: b.lost ? null : b.start,
        lost: b.lost,
        count: b.count ?? null,
        folded: S.folds.has(b.id),
      })),
      heard: S.blocks.length,
      alive: live.length,
      lost: S.blocks.length - live.length,
      folds: [...S.folds],
      droppedFolds: S.droppedFolds,
      ignoredOnAlt: S.ignoredOnAlt,
      lastSent: S.lastSent,
      lastAction: S.lastAction,
      stats: S.stats,
      lastDraw: S.lastDraw,
      said: S.saidCount,
      saidBy: S.saidBy,
      skippedAnnounce: S.skippedAnnounce,
      lastSaid: S.said.slice(-3),
      program:
        S.exit === null
          ? S.child
            ? `running, pid ${S.child.pid}`
            : "starting"
          : `exited with ${S.exit}`,
      alt,
    };
  }
  function renderPanel() {
    panelQueued = false;
    const s = snapshot();
    const f = (n) => n.toFixed(2);
    const list = (bs) =>
      bs
        .map(
          (b) =>
            `#${b.id} ${b.from}/${b.loud} ${b.lost ? "LOST" : `row ${b.row}${b.count ? ` x${b.count}` : ""}`}${b.folded ? " FOLDED" : ""}`,
        )
        .join("\n    ");
    const shown = [
      ...s.blocks.slice(0, 3),
      ...s.blocks.filter((b) => b.folded && b.id > s.blocks[2]?.id),
      ...s.blocks.slice(-4),
    ];
    panel.textContent = [
      `tile      ${s.cols} cols x ${s.rows} rows   cell ${f(CW)} x ${RH} px   drawn ${s.lastDraw.rows} of ${s.lastDraw.items} display rows`,
      `screen    ${s.screen}   history ${s.history} rows   total ${s.totalRows}   scroll ${Math.round(s.scrollTop)} px ${s.following ? "(following)" : "(reading back)"}`,
      `modes     bracketed paste ${s.modes.bracketedPaste ? "on" : "off"}   mouse tracking ${s.modes.mouseTracking ? "on" : "off"}   alt scroll ${s.modes.alternateScroll ? "on" : "off"}   app cursor keys ${s.modes.cursorKeys ? "on" : "off"}`,
      `blocks    heard ${s.heard}   alive ${s.alive}   lost ${s.lost}   folded ${s.folds.length}   dropped folds ${s.droppedFolds}   ignored on alt ${s.ignoredOnAlt}`,
      `    ${list(shown)}`,
      `action    ${s.lastAction || "-"}`,
      `sent      ${s.lastSent ? `${s.lastSent.label}: ${s.lastSent.text}   [${s.lastSent.hex.slice(0, 80)}]` : "-"}`,
      `draw      last ${f(s.stats.drawLastMs)} ms   max ${f(s.stats.drawMaxMs)} ms   frames ${s.stats.frames}   feed ${f(s.stats.feedMs)} ms for ${s.stats.feedBytes} bytes (${s.stats.feeds} chunks)`,
      `          markers made ${s.stats.blocksMade} in ${f(s.stats.markMs)} ms   block refresh max ${f(s.stats.refreshMaxMs)} ms`,
      `live      none ${s.said.none}   polite ${s.said.polite}   assertive ${s.said.assertive}   not read (flood) ${s.skippedAnnounce}`,
      ...s.lastSaid.map((x) => `    #${x.id} ${x.loud} -> ${x.region}: ${x.text.slice(0, 60)}`),
      `program   ${s.program}`,
    ].join("\n");
  }

  // ---- keys, paste, copy, wheel, click ----
  const MODIFIERS = new Set(["Shift", "Control", "Alt", "Meta", "CapsLock", "NumLock"]);
  tile.addEventListener("keydown", (e) => {
    if (e.isComposing || MODIFIERS.has(e.key)) return;
    // Copy and paste belong to the browser (Cmd+C, Cmd+V, Ctrl+Shift+C, Ctrl+Shift+V). Ctrl+C is the program's.
    if (e.metaKey || (e.ctrlKey && e.shiftKey && (e.code === "KeyC" || e.code === "KeyV"))) return;
    e.preventDefault();
    S.following = true; // typing brings the screen back to the program
    send(
      keys.encode(e),
      `key ${e.ctrlKey ? "Ctrl+" : ""}${e.altKey ? "Alt+" : ""}${e.shiftKey ? "Shift+" : ""}${e.key}`,
    );
  });
  tile.addEventListener("paste", (e) => {
    e.preventDefault();
    const text = e.clipboardData.getData("text/plain");
    const r = term.encodePaste(text);
    S.following = true;
    send(
      r.bytes,
      `paste ${r.bracketed ? "bracketed" : "plain"}${r.safe ? "" : ", unsafe (newline), sent anyway"}`,
    );
  });
  document.addEventListener("copy", (e) => {
    const sel = getSelection();
    if (!sel.rangeCount || sel.isCollapsed || !tile.contains(sel.anchorNode)) return;
    const range = sel.getRangeAt(0);
    const els = [...rowsEl.querySelectorAll(".row")].filter((el) => range.intersectsNode(el));
    let out = "";
    els.forEach((el, i) => {
      const r = document.createRange();
      r.selectNodeContents(el);
      if (range.compareBoundaryPoints(Range.START_TO_START, r) > 0)
        r.setStart(range.startContainer, range.startOffset);
      if (range.compareBoundaryPoints(Range.END_TO_END, r) < 0)
        r.setEnd(range.endContainer, range.endOffset);
      const text = r.toString();
      if (!text && (i === 0 || i === els.length - 1)) return;
      out += text;
      // A row that wraps into the next one is one line: no newline between them.
      if (i < els.length - 1) out += el.dataset.wrap === "1" ? "" : "\n";
    });
    e.clipboardData.setData("text/plain", out);
    e.preventDefault();
  });
  tile.addEventListener(
    "wheel",
    (e) => {
      const alt = term.activeScreen === "alternate";
      const tracking = term.mouseTracking;
      if (!alt && !tracking) return; // the main screen: the tile's own scroll over history
      e.preventDefault();
      const up = e.deltaY < 0;
      const n = Math.max(1, Math.round((Math.abs(e.deltaY) / 100) * 3));
      const r = tile.getBoundingClientRect();
      let bytes = new Uint8Array(0);
      let how;
      if (tracking) {
        const geometry = {
          width: tile.clientWidth,
          height: tile.clientHeight,
          cellW: CW,
          cellH: RH,
        };
        const one = mouse.encode({
          button: up ? "FOUR" : "FIVE",
          px: Math.max(0, e.clientX - r.left - PAD),
          py: Math.max(0, e.clientY - r.top),
          geometry,
        });
        how = "mouse report";
        bytes = new Uint8Array(one.length * n);
        for (let i = 0; i < n; i++) bytes.set(one, i * one.length);
      } else if (term.mode(1007)) {
        const one = keys.encode({
          code: up ? "ArrowUp" : "ArrowDown",
          key: up ? "ArrowUp" : "ArrowDown",
        });
        how = "arrow keys (alternate scroll)";
        bytes = new Uint8Array(one.length * n);
        for (let i = 0; i < n; i++) bytes.set(one, i * one.length);
      }
      send(bytes, `wheel ${up ? "up" : "down"} x${n}: ${how ?? "nothing, program wants none"}`);
    },
    { passive: false },
  );
  tile.addEventListener("click", (e) => {
    if (!getSelection().isCollapsed) return; // a drag that selected text is not a click on a block
    const el = e.target.closest(".row.blk, .fold");
    if (el && el.dataset.b) toggleFold(Number(el.dataset.b));
  });

  // ---- what the buttons and the check use ----
  const api = {
    focus: () => tile.focus(),
    resetStats,
    // for the check only: bytes straight into the terminal, as if the program had written them, and a switch that
    // keeps what the tile would send from reaching the program
    feedLocal: (text) => (writeAndListen(new TextEncoder().encode(text)), drawSoon()),
    dry: (on) => (S.dry = on),
    said: () => S.said,
    // a hash of the text and wrap flags of screen rows from..to, read from the terminal
    digest(from, to) {
      let h = 0;
      for (let y = from; y < to;) {
        const res = renderer.read(y, Math.min(300, to - y));
        if (!res.rows.length) break;
        for (const r of res.rows) {
          const t = `${r.segs.map((x) => x.text).join("")}${r.wrap ? "\\" : "|"}`;
          for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
        }
        y += res.rows.length;
      }
      return h;
    },
    bench(from, n, times) {
      const t0 = performance.now();
      for (let i = 0; i < times; i++) renderer.read(from, n);
      const render = (performance.now() - t0) / times / n;
      const t1 = performance.now();
      for (let i = 0; i < Math.min(times, 3); i++)
        for (let y = from; y < from + n; y++) term.row("screen", y);
      return {
        renderMsPerRow: render,
        gridMsPerRow: (performance.now() - t1) / Math.min(times, 3) / n,
      };
    },
    typeLine: (text) => sendText(`${text}\r`, `button: ${text}`),
    foldOldest,
    toggleFold,
    setCols,
    prune(lines) {
      const before = term.historyLength;
      term.setScrollbackLines(lines);
      S.blocksDirty = true;
      refreshBlocks();
      S.lastAction = `scrollback limit ${lines} lines: history ${before} -> ${term.historyLength} rows, ${S.blocks.filter((b) => b.lost).length} blocks lost`;
      drawSoon();
    },
    limit: (lines) => term.setScrollbackLines(lines), // for the check: raise the limit again after prune
    state: snapshot,
    // the text of the rows now in the DOM
    text: () =>
      [...rowsEl.children].map((el) => ({
        cls: el.className,
        y: el.dataset.y ? Number(el.dataset.y) : null,
        b: el.dataset.b ? Number(el.dataset.b) : null,
        text: el.textContent,
        lit: !!el.querySelector('[style*="background"]'),
      })),
    // all rows of a block, read from the terminal (not from the DOM), and the logical text they make
    blockRows(id) {
      refreshBlocks();
      const b = S.byId.get(id);
      if (!b || b.lost) return null;
      const end = b.end ?? term.totalRows;
      const out = [];
      for (let y = b.start; y < end;) {
        const res = renderer.read(y, Math.min(300, end - y));
        if (!res.rows.length) break;
        out.push(...res.rows);
        y += res.rows.length;
      }
      const lines = [];
      for (const r of out) {
        const t = r.segs.map((s) => s.text).join("");
        if (r.cont && lines.length) lines[lines.length - 1] += t;
        else lines.push(t);
      }
      return {
        start: b.start,
        end,
        rows: out.map((r) => ({ y: r.y, wrap: r.wrap, text: r.segs.map((s) => s.text).join("") })),
        lines,
      };
    },
    // the screen as the terminal holds it, bottom rows, as plain text (for the prompt)
    bottom: (n = 6) =>
      renderer
        .read(Math.max(0, term.totalRows - n), n)
        .rows.map((r) => r.segs.map((s) => s.text).join("")),
    displayIndexOfBlock(id) {
      const b = S.byId.get(id);
      const { segs } = layout(term.totalRows);
      return b ? displayIndexOf(segs, b.start) : null;
    },
    scrollToDisplay(d) {
      tile.scrollTop = d * RH;
    },
    selectRows(fromY, toY) {
      const els = [...rowsEl.querySelectorAll(".row")];
      const a = els.find((el) => Number(el.dataset.y) === fromY);
      const z = els.find((el) => Number(el.dataset.y) === toY);
      const r = document.createRange();
      r.setStart(a.firstChild ?? a, 0);
      const lastNode = z.lastChild ?? z;
      r.setEnd(lastNode, lastNode.nodeType === 3 ? lastNode.length : lastNode.childNodes.length);
      const sel = getSelection();
      sel.removeAllRanges();
      sel.addRange(r);
    },
    cellRects(y) {
      // left edge, in cells, of each non-space character in the DOM row, to compare with the terminal's own columns
      const el = [...rowsEl.querySelectorAll(".row")].find((x) => Number(x.dataset.y) === y);
      const out = [];
      const base = el.getBoundingClientRect().left + PAD;
      const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
      for (let n = walker.nextNode(); n; n = walker.nextNode()) {
        let i = 0;
        for (const ch of n.data) {
          const r = document.createRange();
          r.setStart(n, i);
          r.setEnd(n, i + ch.length);
          const rect = r.getBoundingClientRect();
          if (ch !== " ") out.push({ ch, col: Math.round(((rect.left - base) / CW) * 100) / 100 });
          i += ch.length;
        }
      }
      return out;
    },
  };
  drawSoon();
  return api;
}
