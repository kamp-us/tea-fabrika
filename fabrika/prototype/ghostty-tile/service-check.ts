// Run from the worktree root: node fabrika/prototype/ghostty-tile/service-check.ts
// Both drawings run over both layers with the same bytes, and the awkward cases run over both too.
// Each line is PASS, FAIL or DIFF (a difference the fake has on purpose, which is not a failure).
import { readFileSync } from "node:fs";

import { Effect, type Layer, Option, Stream } from "effect";

import { loadGhostty } from "./core.mjs";
import { blocks, type Blocks, lastRows } from "./service-drawings.ts";
import * as FakeCore from "./service-fake.ts";
import * as GhosttyCore from "./service-ghostty.ts";
import { type OscSequence, TerminalCore, type TerminalError } from "./service.ts";

// ---- the wasm module, with its create and free calls counted at the boundary ----

const g = await loadGhostty(
  readFileSync(new URL("./wasm/ghostty-vt-1.1.0-small.wasm", import.meta.url)),
);
const counts: Record<string, number> = {};
const watched = [
  "ghostty_terminal_new",
  "ghostty_terminal_free",
  "ghostty_terminal_grid_ref_track",
  "ghostty_tracked_grid_ref_free",
  "ghostty_terminal_vt_write",
  "ghostty_terminal_vt_write_until",
  "ghostty_wasm_alloc",
  "ghostty_wasm_free",
];
// The exports object is frozen, so copy it and swap in counting functions.
g.x = Object.fromEntries(
  Object.entries(g.x).map(([name, value]) => [
    name,
    watched.includes(name) && typeof value === "function"
      ? (...args: Array<unknown>) => {
          counts[name] = (counts[name] ?? 0) + 1;
          return value(...args);
        }
      : value,
  ]),
);
const now = () => ({ ...counts });
const tableLength = () => g.x.__indirect_function_table.length as number;
const tableAtStart = tableLength();

// ---- the input: the same bytes for every layer ----

const pad = (n: number) => String(n).padStart(4, "0");
const note = (n: number, end: "ST" | "BEL" = "ST") =>
  `\x1b]7770;block=${n}${end === "ST" ? "\x1b\\" : "\x07"}`;
const BLOCKS = new Map([
  [40, 1],
  [130, 2],
  [250, 3],
]);
const LONG = `BLOCK-2-${"0123456789".repeat(6)}`; // 68 chars, no spaces: one row at 80, two at 40
const lineText = (n: number) =>
  n === 130 ? LONG : BLOCKS.has(n) ? `BLOCK-${BLOCKS.get(n)} header` : `L${pad(n)} short line ${n}`;
const line = (n: number) => {
  const id = BLOCKS.get(n);
  return `${id === undefined ? "" : note(id)}${lineText(n)}\r\n`;
};
// Seven lines to a write, so a block's cursor has moved on by the time the write returns.
const chunks = Array.from({ length: Math.ceil(300 / 7) }, (_, c) =>
  Array.from({ length: Math.min(7, 300 - c * 7) }, (_, i) => line(c * 7 + i)).join(""),
);

// ---- small helpers over the service ----

type Layers = Layer.Layer<TerminalCore, TerminalError>;

/** Wait until `ok` holds. True when it did, false when `limit` ran out first. */
const waitFor = (ok: Effect.Effect<boolean>, limit: "3 seconds" | "500 millis" = "3 seconds") =>
  Effect.gen(function* () {
    while (!(yield* ok)) yield* Effect.yieldNow;
  }).pipe(Effect.timeoutOption(limit), Effect.map(Option.isSome));

/** Run a stream in the background and push what it gives into `into`. */
const collect = <A>(stream: Stream.Stream<A>, into: Array<A>) =>
  stream.pipe(
    Stream.runForEach((a) => Effect.sync(() => void into.push(a))),
    Effect.forkScoped,
  );

/** What a call answers: its error's reason, or "ok" when it did not fail. */
const reason = <A>(call: Effect.Effect<A, TerminalError>) =>
  Effect.match(call, { onFailure: (e) => e.reason as string, onSuccess: () => "ok" });

const settle = Effect.forEach(Array.from({ length: 10 }), () => Effect.yieldNow, { discard: true });

const textAt = (y: number) =>
  Effect.gen(function* () {
    const core = yield* TerminalCore;
    return Option.map(yield* core.getLine("screen", y), (l) => l.translateToString(true));
  });

/** What the marker's line holds now: its text, or none when the marker is gone. */
const markerText = (id: number) =>
  Effect.gen(function* () {
    const core = yield* TerminalCore;
    const y = yield* core.markerLine(id);
    return Option.isNone(y) ? Option.none<string>() : yield* textAt(y.value);
  });

/** Every line of the screen as text, history first. */
const dumpScreen = Effect.gen(function* () {
  const core = yield* TerminalCore;
  const total = (yield* core.scrollbackRows) + (yield* core.rows);
  const out: Array<string> = [];
  for (let y = 0; y < total; y++) out.push(Option.getOrElse(yield* textAt(y), () => "!none"));
  return out;
});

/** The library's own plain write, with no loop and no service: the oracle for a screen. */
const libraryScreen = (bytes: Uint8Array | string) => {
  const t = g.terminal({ cols: 80, rows: 24, scrollbackLines: 5000 });
  t.write(bytes);
  const out: Array<string> = [];
  for (let y = 0; ; y++) {
    const row = t.row("screen", y);
    if (row === null) break;
    out.push(row.text);
  }
  t.free();
  return out;
};

const enc = new TextEncoder();

// ---- the main run: one program, over any layer ----

const texts = (lines: ReadonlyArray<{ readonly text: Option.Option<string> }>) =>
  lines.map((l) => Option.getOrElse(l.text, () => "!gone"));

const snap = (view: Blocks) =>
  Effect.gen(function* () {
    return {
      last: yield* lastRows(3),
      blocks: yield* view.render,
      texts: texts(yield* view.read),
    };
  });

const program = Effect.gen(function* () {
  const core = yield* TerminalCore;
  const heard: Array<OscSequence> = [];
  const resizes: Array<{ readonly cols: number; readonly rows: number }> = [];
  const parsed: Array<void> = [];
  const disposed: Array<number> = [];
  yield* collect(yield* core.registerOscHandler(7770), heard);
  yield* collect(yield* core.onResize, resizes);
  yield* collect(yield* core.onWriteParsed, parsed);
  yield* collect(yield* core.onMarkerDispose, disposed);
  const view = yield* blocks;

  for (const chunk of chunks) yield* core.write(chunk);
  yield* waitFor(Effect.map(view.count, (n) => n >= 3));
  const a = yield* snap(view);
  yield* core.resize(40, 24);
  const b = yield* snap(view);
  yield* core.resize(80, 24);
  const c = yield* snap(view);
  yield* waitFor(Effect.sync(() => resizes.length >= 2 && parsed.length >= chunks.length));
  yield* settle;

  const history = yield* core.scrollbackRows;
  return {
    core,
    view,
    a,
    b,
    c,
    heard,
    resizes,
    writes: parsed.length,
    disposed,
    first: Option.map(yield* core.getLine("history", 0), (l) => l.translateToString(true)),
    pastHistory: Option.isNone(yield* core.getLine("history", history)),
    history,
  };
});

/** After the layer is closed: what a caller who kept the service and the drawing gets. */
const afterClose = (run: Effect.Success<typeof program>, id: number) =>
  Effect.gen(function* () {
    return {
      write: yield* reason(run.core.write("x")),
      resize: yield* reason(run.core.resize(10, 10)),
      getLine: yield* reason(run.core.getLine("screen", 0)),
      markerLine: yield* reason(run.core.markerLine(id)),
      disposeMarker: yield* reason(run.core.disposeMarker(id)),
      register: yield* reason(Effect.scoped(run.core.registerOscHandler(7770))),
      view: yield* reason(run.view.read),
    };
  });

const mainRun = (layer: Layers) =>
  Effect.provide(Effect.scoped(program), layer).pipe(
    Effect.flatMap((run) =>
      afterClose(run, run.heard[0]?.markerId ?? 0).pipe(Effect.map((closed) => ({ run, closed }))),
    ),
  );

/** The drawing is slower than the resizes: nothing waits for it until the very end. */
const slowRun = (layer: Layers) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const view = yield* blocks;
      for (const chunk of chunks) yield* core.write(chunk);
      yield* core.resize(40, 24);
      yield* core.resize(100, 24);
      yield* core.resize(80, 24);
      yield* waitFor(Effect.map(view.count, (n) => n >= 3));
      return texts(yield* view.read);
    }),
  ).pipe(Effect.provide(layer));

// ---- a resize between a sequence and the next write ----

const resizeBetween = (layer: Layers, end: "ST" | "BEL", to: number) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const heard: Array<OscSequence> = [];
      yield* collect(yield* core.registerOscHandler(7770), heard);
      // Long lines first, so that narrowing reflows a lot above the marker.
      let pre = "";
      for (let i = 0; i < 30; i++) pre += `before ${pad(i)} ${"x".repeat(120)}\r\n`;
      yield* core.write(pre);
      yield* core.write(note(1, end)); // the sequence is the last thing this write holds
      yield* core.resize(to, 24);
      yield* core.write(
        `TARGET first row of the block, and it is long enough to wrap at forty columns for sure\r\nnext\r\n${"tail\r\n".repeat(40)}`,
      );
      yield* waitFor(Effect.sync(() => heard.length >= 1));
      const first = heard[0];
      const y =
        first === undefined ? Option.none<number>() : yield* core.markerLine(first.markerId);
      const l = Option.isNone(y) ? Option.none() : yield* core.getLine("screen", y.value);
      return {
        events: heard.length,
        text: Option.isNone(l) ? "!none" : l.value.translateToString(true),
        continuation: Option.isSome(l) && l.value.wrapContinuation,
      };
    }),
  ).pipe(Effect.provide(layer));

// ---- a sequence cut across two writes ----

const cutRun = (layer: Layers, parts: ReadonlyArray<Uint8Array>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const heard: Array<OscSequence> = [];
      yield* collect(yield* core.registerOscHandler(7770), heard);
      for (const part of parts) yield* core.write(part);
      yield* waitFor(
        Effect.sync(() => heard.length >= 1),
        "500 millis",
      );
      yield* settle;
      const first = heard[0];
      return {
        heard,
        text: first === undefined ? Option.none<string>() : yield* markerText(first.markerId),
        screen: yield* dumpScreen,
      };
    }),
  ).pipe(Effect.provide(layer));

const cutAll = async (
  layer: Layers,
  end: "ST" | "BEL",
  oracle: (bytes: Uint8Array) => Promise<Array<string>>,
) => {
  const msg = enc.encode(`pre\r\n${note(7, end)}post line\r\nmore\r\n`);
  const want = await oracle(msg);
  const bad: Array<string> = [];
  let runs = 0;
  const attempt = async (parts: ReadonlyArray<Uint8Array>, label: string) => {
    const r = await Effect.runPromise(cutRun(layer, parts));
    runs++;
    const ok =
      r.heard.length === 1 &&
      r.heard[0]?.data === "block=7" &&
      r.heard[0]?.terminator === end &&
      Option.getOrUndefined(r.text) === "post line" &&
      JSON.stringify(r.screen) === JSON.stringify(want);
    if (!ok)
      bad.push(
        `${label}: ${r.heard.length} events, marker text ${JSON.stringify(Option.getOrUndefined(r.text))}`,
      );
  };
  for (let i = 0; i <= msg.length; i++) {
    await attempt([msg.subarray(0, i), msg.subarray(i)], `cut@${i}`);
  }
  await attempt(
    [...msg].map((b) => Uint8Array.of(b)),
    "one byte per write",
  );
  return { runs, bad };
};

// ---- 400 blocks in one write, with a small scrollback ----

const bulk = (layer: Layers) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const heard: Array<OscSequence> = [];
      const disposed: Array<number> = [];
      yield* collect(yield* core.registerOscHandler(7770), heard);
      yield* collect(yield* core.onMarkerDispose, disposed);
      let s = "";
      for (let b = 0; b < 400; b++) {
        s += note(b);
        s += `[B${pad(b)}.0] first row\r\n`;
        for (let j = 1; j < 9; j++) s += `[B${pad(b)}.${j}] row\r\n`;
      }
      const before = now();
      yield* core.write(s);
      const stops =
        (now().ghostty_terminal_vt_write_until ?? 0) -
        (before.ghostty_terminal_vt_write_until ?? 0);
      yield* waitFor(Effect.sync(() => heard.length >= 400));
      let right = 0;
      let wrong = 0;
      let none = 0;
      const wrongSample: Array<string> = [];
      for (const h of heard) {
        const block = Number(/^block=(\d+)$/.exec(h.data)?.[1]);
        const text = yield* markerText(h.markerId);
        if (Option.isNone(text)) none++;
        else if (text.value.startsWith(`[B${pad(block)}.0]`)) right++;
        else {
          wrong++;
          if (wrongSample.length < 3)
            wrongSample.push(`block ${block} -> ${text.value.slice(0, 16)}`);
        }
      }
      yield* waitFor(
        Effect.sync(() => disposed.length >= none),
        "500 millis",
      );
      yield* settle;
      const unique = new Set(disposed);
      const heardIds = new Set(heard.map((h) => h.markerId));
      return {
        events: heard.length,
        right,
        wrong,
        none,
        wrongSample,
        stops,
        disposed: disposed.length,
        once: unique.size === disposed.length && [...unique].every((id) => heardIds.has(id)),
        history: yield* core.scrollbackRows,
      };
    }),
  ).pipe(Effect.provide(layer));

// ---- a gone marker is one state ----

const goneKinds = (layer: Layers) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const heard: Array<OscSequence> = [];
      const disposed: Array<number> = [];
      yield* collect(yield* core.registerOscHandler(7770), heard);
      yield* collect(yield* core.onMarkerDispose, disposed);
      yield* core.write(`${note(1)}first\r\n${note(2)}second\r\n`);
      yield* waitFor(Effect.sync(() => heard.length >= 2));
      const [pruned, removed] = [heard[0]?.markerId ?? -1, heard[1]?.markerId ?? -1];
      yield* core.disposeMarker(removed); // the drawing lets go of the second one
      yield* core.write(
        Array.from({ length: 3000 }, (_, i) => `filler ${i}\r\n`).join("") + `${note(3)}LIVE\r\n`,
      );
      yield* waitFor(Effect.sync(() => heard.length >= 3));
      const live = heard[2]?.markerId ?? -1;
      const unknownId = 99999;
      const result = {
        pruned: yield* markerText(pruned),
        disposed: yield* markerText(removed),
        never: yield* markerText(unknownId),
        live: yield* markerText(live),
        // None of these is an error.
        disposeNever: yield* Effect.result(core.disposeMarker(unknownId)),
        disposeAgain: yield* Effect.result(core.disposeMarker(removed)),
        disposePruned: yield* Effect.result(core.disposeMarker(pruned)),
      };
      yield* settle;
      return { ...result, events: [...disposed], expected: [removed, pruned], unknownId };
    }),
  ).pipe(Effect.provide(layer));

// ---- OSC numbers, told apart; and sequences that end badly or on the other screen ----

const known = (layer: Layers) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const per: Record<number, Array<OscSequence>> = { 2: [], 8: [], 7770: [] };
      for (const ident of [2, 8, 7770]) {
        yield* collect(yield* core.registerOscHandler(ident), per[ident] ?? []);
      }
      const before = now();
      yield* core.write(
        `A\x1b]2;my title\x07B\x1b]8;;http://example.test/x\x1b\\link\x1b]8;;\x1b\\C\x1b]0;unwatched\x07${note(5)}D\r\n`,
      );
      yield* waitFor(
        Effect.sync(
          () => (per[2]?.length ?? 0) + (per[8]?.length ?? 0) + (per[7770]?.length ?? 0) >= 4,
        ),
      );
      yield* settle;
      const lines = [];
      for (const ident of [2, 8, 7770]) {
        for (const h of per[ident] ?? [])
          lines.push(Option.getOrUndefined(yield* markerText(h.markerId)));
      }
      return {
        per,
        row0: Option.getOrUndefined(yield* textAt(0)),
        markerRows: lines,
        made:
          (now().ghostty_terminal_grid_ref_track ?? 0) -
          (before.ghostty_terminal_grid_ref_track ?? 0),
      };
    }),
  ).pipe(Effect.provide(layer));

const oddly = (layer: Layers, bytes: string) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const heard: Array<OscSequence> = [];
      yield* collect(yield* core.registerOscHandler(7770), heard);
      const before = now();
      yield* core.write(bytes);
      yield* settle;
      return {
        events: heard.length,
        row0: Option.getOrUndefined(yield* textAt(0)),
        made:
          (now().ghostty_terminal_grid_ref_track ?? 0) -
          (before.ghostty_terminal_grid_ref_track ?? 0),
      };
    }),
  ).pipe(Effect.provide(layer));

// ---- freed: counted at the wasm boundary, for each close order ----

type Close =
  | "the drawing disposes the markers, then the layer closes"
  | "the layer closes with the markers live";

const lifecycle = (layer: Layers, order: Close) =>
  Effect.gen(function* () {
    const before = now();
    const session = yield* Effect.provide(
      Effect.scoped(
        Effect.gen(function* () {
          const core = yield* TerminalCore;
          const heard: Array<OscSequence> = [];
          yield* collect(yield* core.registerOscHandler(7770), heard);
          yield* core.write([1, 2, 3].map((n) => `${note(n)}row ${n}\r\n`).join(""));
          yield* waitFor(Effect.sync(() => heard.length >= 3));
          const ids = heard.map((h) => h.markerId);
          if (order === "the drawing disposes the markers, then the layer closes") {
            // Twice each: the second does nothing.
            for (const id of ids) {
              yield* core.disposeMarker(id);
              yield* core.disposeMarker(id);
            }
          }
          return { core, ids, mid: now() };
        }),
      ),
      layer,
    );
    const closed = now();
    const refused = yield* Effect.all({
      dispose: reason(session.core.disposeMarker(session.ids[0] ?? 0)),
      line: reason(session.core.markerLine(session.ids[0] ?? 0)),
      write: reason(session.core.write("x")),
    });
    const after = now();
    const n = (from: Record<string, number>, to: Record<string, number>, name: string) =>
      (to[name] ?? 0) - (from[name] ?? 0);
    return {
      made: n(before, after, "ghostty_terminal_new"),
      terminalFrees: n(before, after, "ghostty_terminal_free"),
      markersMade: n(before, after, "ghostty_terminal_grid_ref_track"),
      markerFrees: n(before, after, "ghostty_tracked_grid_ref_free"),
      freedWhenClosed: n(before, closed, "ghostty_tracked_grid_ref_free"),
      freedAfterRefused:
        n(closed, after, "ghostty_tracked_grid_ref_free") +
        n(closed, after, "ghostty_terminal_free"),
      alloc: n(before, after, "ghostty_wasm_alloc"),
      free: n(before, after, "ghostty_wasm_free"),
      plainWrites: n(before, after, "ghostty_terminal_vt_write"),
      untilWrites: n(before, after, "ghostty_terminal_vt_write_until"),
      refused: [refused.dispose, refused.line, refused.write],
    };
  });

// ---- the report ----

let failed = 0;
const say = (kind: "PASS" | "FAIL" | "DIFF" | "NOTE", name: string, detail = "") => {
  if (kind === "FAIL") failed++;
  console.log(
    `${kind}  ${name}${detail === "" ? "" : `\n      ${detail.split("\n").join("\n      ")}`}`,
  );
};
const check = (name: string, ok: boolean, detail = "") => say(ok ? "PASS" : "FAIL", name, detail);
const same = (x: unknown, y: unknown) => JSON.stringify(x) === JSON.stringify(y);
const q = JSON.stringify;
const o = <A>(x: Option.Option<A>) => q(Option.getOrNull(x));

const ghosttyLayer = GhosttyCore.layer(g, { cols: 80, rows: 24, scrollback: 5000 });
const fakeLayer = FakeCore.layer({ cols: 80, rows: 24 });
const small = (scrollback: number) => GhosttyCore.layer(g, { cols: 80, rows: 24, scrollback });
const run = <A>(effect: Effect.Effect<A, TerminalError>) => Effect.runPromise(effect);

const ghostty = await run(mainRun(ghosttyLayer));
const fake = await run(mainRun(fakeLayer));

console.log(
  "== what each drawing printed (same bytes: 300 lines, 3 blocks, 80 -> 40 -> 80 columns) ==",
);
for (const [label, r] of [
  ["Ghostty", ghostty.run],
  ["Fake", fake.run],
] as const) {
  for (const [phase, s] of [
    ["80 columns, after the writes", r.a],
    ["40 columns", r.b],
    ["80 columns again", r.c],
  ] as const) {
    console.log(`\n-- ${label}, ${phase}: drawing one (last 3 rows), drawing two (blocks)`);
    console.log(`${s.last}\n${s.blocks}`);
  }
}
console.log("\n== checks ==");

const both = [ghostty.run, fake.run];
check(
  "both drawings ran over both layers, the drawings unchanged",
  both.every(
    (r) => r.a.last !== "" && r.a.texts.length === 3 && !r.a.texts.some((t) => t.startsWith("!")),
  ),
  "service-drawings.ts imports neither core.mjs nor a layer; only service-check.ts names a layer",
);
check(
  "drawing one prints the same rows over both layers at 80 columns (before, and after 80 -> 40 -> 80)",
  ghostty.run.a.last === fake.run.a.last && ghostty.run.c.last === fake.run.c.last,
  ghostty.run.a.last,
);
check(
  "drawing two prints the same blocks over both layers at 80 columns (before, and after 80 -> 40 -> 80)",
  ghostty.run.a.blocks === fake.run.a.blocks && ghostty.run.c.blocks === fake.run.c.blocks,
  ghostty.run.a.blocks,
);
check(
  "the OSC stream delivered the three block sequences in order, each with its own marker id (both layers)",
  both.every(
    (r) =>
      same(
        r.heard.map((h) => [h.data, h.terminator]),
        [
          ["block=1", "ST"],
          ["block=2", "ST"],
          ["block=3", "ST"],
        ],
      ) && new Set(r.heard.map((h) => h.markerId)).size === 3,
  ),
  `ghostty ${q(ghostty.run.heard)}, fake ${q(fake.run.heard)}`,
);
check(
  "onResize followed each resize with the new size, and onWriteParsed followed each write (both layers)",
  both.every(
    (r) =>
      same(r.resizes, [
        { cols: 40, rows: 24 },
        { cols: 80, rows: 24 },
      ]) && r.writes === chunks.length,
  ),
  `ghostty ${q(ghostty.run.resizes)} and ${ghostty.run.writes} writes, fake ${q(fake.run.resizes)} and ${fake.run.writes} writes`,
);
const [a1, a2, a3] = ghostty.run.a.texts;
const [b1, b2, b3] = ghostty.run.b.texts;
check(
  "Ghostty: markers on short rows name the same text after 80 -> 40, and the long row's marker names its first 40 characters",
  b1 === a1 && b3 === a3 && b2 === LONG.slice(0, 40),
  `block 1 ${q(b1)}, block 3 ${q(b3)}, block 2 ${q(b2)}`,
);
check(
  "Ghostty: after 40 -> 80 every marker names the row text it named at first",
  same(ghostty.run.c.texts, ghostty.run.a.texts) && a2 === LONG,
  `block 2 was ${q(a2)} at 80 columns, ${q(ghostty.run.c.texts[1])} again`,
);
say(
  "DIFF",
  "no reflow in the fake (on purpose): the long row's marker at 40 columns",
  `ghostty: ${(b2 ?? "").length} chars. fake: ${(fake.run.b.texts[1] ?? "").length} chars (the whole line, never wrapped)`,
);
say(
  "DIFF",
  "row numbers in drawing one at 40 columns (the long line takes 2 rows at 40 columns, 1 at 80)",
  `ghostty first row shown: ${ghostty.run.b.last.split("\n")[0]?.trim().slice(0, 4)}, fake: ${fake.run.b.last.split("\n")[0]?.trim().slice(0, 4)}`,
);
check(
  "history: row 0 is the same text and the row just past history is none (both layers)",
  both.every((r) => Option.getOrNull(r.first) === lineText(0) && r.pastHistory) &&
    ghostty.run.history === fake.run.history,
  `history ${ghostty.run.history} rows, history[0] ${q(Option.getOrNull(ghostty.run.first))}`,
);

// The drawing is slow: three resizes go by before it has read one event.
const slowG = await run(slowRun(ghosttyLayer));
const slowF = await run(slowRun(fakeLayer));
check(
  "the drawing reads its events only after three resizes, with no waiting in between: every marker is on its own row (both layers)",
  same(slowG, ghostty.run.a.texts) && same(slowF, fake.run.a.texts),
  `ghostty ${q(slowG)}, fake ${q(slowF)}`,
);

// A resize between a sequence and the next write.
for (const [label, layer] of [
  ["Ghostty", ghosttyLayer],
  ["Fake", fakeLayer],
] as const) {
  const results = [];
  for (const end of ["ST", "BEL"] as const) {
    for (const to of [40, 120, 7]) {
      results.push({ end, to, ...(await run(resizeBetween(layer, end, to))) });
    }
  }
  const bad = results.filter(
    (r) => r.events !== 1 || !r.text.startsWith("TARGET") || r.continuation,
  );
  check(
    `${label}: a resize between a sequence and the next write (${results.length} cases: ST and BEL, 80 -> 40, 120, 7): the marker is on the first row of the text after it`,
    bad.length === 0,
    bad.length === 0
      ? `every marker reads ${q(results[0]?.text.slice(0, 24))} (the old try refused the place)`
      : bad
          .map((r) => `${r.end} ${r.to}: ${r.events} events, ${q(r.text.slice(0, 24))}`)
          .join("\n"),
  );
}

// A sequence cut in half across two writes, at every cut point.
for (const [label, layer, oracle] of [
  ["Ghostty", ghosttyLayer, async (b: Uint8Array) => libraryScreen(b)],
  ["Fake", fakeLayer, async (b: Uint8Array) => (await run(cutRun(fakeLayer, [b]))).screen],
] as const) {
  const st = await cutAll(layer, "ST", oracle);
  const bel = await cutAll(layer, "BEL", oracle);
  check(
    `${label}: a sequence cut in two writes at every cut point (ST and BEL) and fed one byte at a time: one event, the marker on the right row, the screen equal to ${label === "Ghostty" ? "the library's own plain write" : "one write"}`,
    st.bad.length === 0 && bel.bad.length === 0,
    `ST ${st.runs} runs, ${st.bad.length} bad${st.bad.length ? `: ${st.bad.slice(0, 3).join(" | ")}` : ""}; BEL ${bel.runs} runs, ${bel.bad.length} bad${bel.bad.length ? `: ${bel.bad.slice(0, 3).join(" | ")}` : ""}`,
  );
}

// 400 blocks of 9 rows in one write, with a small scrollback.
const bulkG = await run(bulk(small(100)));
const bulkF = await run(bulk(fakeLayer));
check(
  "Ghostty: 400 blocks of 9 rows in one write, scrollback 100: every marker reads its own block's first row or reads as gone, none on a wrong row",
  bulkG.events === 400 &&
    bulkG.wrong === 0 &&
    bulkG.right > 0 &&
    bulkG.none > 0 &&
    bulkG.right + bulkG.none === 400,
  `right ${bulkG.right}, gone ${bulkG.none}, wrong ${bulkG.wrong}${bulkG.wrongSample.length ? ` (${bulkG.wrongSample.join("; ")})` : ""}; ${bulkG.stops} write_until calls; history ${bulkG.history} rows. until-NOTES.md measured 198 on a wrong row here with the old way.`,
);
check(
  "Ghostty: each marker that went gave one onMarkerDispose event, and only those",
  bulkG.disposed === bulkG.none && bulkG.once,
  `${bulkG.disposed} events for ${bulkG.none} gone markers, each id once, each one a marker the stream announced`,
);
check(
  "Fake: the same 400 blocks, no wrong row",
  bulkF.events === 400 && bulkF.wrong === 0 && bulkF.right + bulkF.none === 400,
  `right ${bulkF.right}, gone ${bulkF.none}, wrong ${bulkF.wrong}`,
);
say(
  "DIFF",
  "the fake never prunes (on purpose): the same 400 blocks lose no marker",
  `ghostty: ${bulkG.none} gone, ${bulkG.disposed} dispose events. fake: ${bulkF.none} gone, ${bulkF.disposed} dispose events`,
);

// A gone marker is one state.
const goneG = await run(goneKinds(small(30)));
const goneF = await run(goneKinds(fakeLayer));
for (const [label, r] of [
  ["Ghostty", goneG],
  ["Fake", goneF],
] as const) {
  check(
    `${label}: a marker id that never existed and one that was disposed both read as none, and disposing a gone marker, or one that never existed, is not an error`,
    Option.isNone(r.never) &&
      Option.isNone(r.disposed) &&
      Option.getOrUndefined(r.live) === "LIVE" &&
      [r.disposeNever, r.disposeAgain, r.disposePruned].every((x) => x._tag === "Success"),
    `unknown id ${r.unknownId} ${o(r.never)}, disposed ${o(r.disposed)}, live ${o(r.live)} (null is none)`,
  );
}
check(
  "Ghostty: a marker whose row was pruned reads as none, the same as the other two",
  Option.isNone(goneG.pruned) &&
    Option.isNone(goneG.disposed) &&
    Option.isNone(goneG.never) &&
    same(goneG.events, goneG.expected),
  `pruned ${o(goneG.pruned)}, disposed ${o(goneG.disposed)}, never existed ${o(goneG.never)} (null is none); onMarkerDispose gave ${q(goneG.events)} (the disposed one, then the pruned one; none for the id that never existed)`,
);
say(
  "DIFF",
  "the fake never prunes (on purpose): the marker on the first line reads its text, not none",
  `ghostty ${o(goneG.pruned)}, fake ${o(goneF.pruned)}; fake dispose events ${q(goneF.events)} (id ${goneF.expected[1]} got its event only when the check disposed it by hand)`,
);

// Known sequences, told apart by number.
const knownG = await run(known(ghosttyLayer));
const knownF = await run(known(fakeLayer));
for (const [label, r] of [
  ["Ghostty", knownG],
  ["Fake", knownF],
] as const) {
  check(
    `${label}: OSC 2, 8 (twice) and 7770 in one write are told apart by number, each with its data and its terminator, none left on screen`,
    same(
      r.per[2]?.map((h) => [h.data, h.terminator]),
      [["my title", "BEL"]],
    ) &&
      same(
        r.per[8]?.map((h) => [h.data, h.terminator]),
        [
          [";http://example.test/x", "ST"],
          [";", "ST"],
        ],
      ) &&
      same(
        r.per[7770]?.map((h) => [h.data, h.terminator]),
        [["block=5", "ST"]],
      ) &&
      r.row0 === "ABlinkCD" &&
      r.markerRows.every((t) => t === "ABlinkCD"),
    `row 0 ${q(r.row0)}; ${r.markerRows.length} markers, all on row 0${label === "Ghostty" ? `; ${r.made} tracked refs made` : ""}`,
  );
}
check(
  "Ghostty: only watched numbers get a marker (5 sequences written, 4 of them watched, 4 markers made)",
  knownG.made === 4,
  `markers made ${knownG.made}`,
);

// A cancelled sequence, and the alternate screen.
const cancel = "a\x1b]7770;block=9;from=w\x18bcd\r\n";
const cancelG = await run(oddly(ghosttyLayer, cancel));
const cancelF = await run(oddly(fakeLayer, cancel));
check(
  "Ghostty: a sequence cancelled by CAN gives no event and no marker, and the screen equals the library's own plain write",
  cancelG.events === 0 && cancelG.made === 0 && cancelG.row0 === libraryScreen(cancel)[0],
  `events ${cancelG.events}, markers made ${cancelG.made}, row 0 ${q(cancelG.row0)} (plain write ${q(libraryScreen(cancel)[0])})`,
);
say(
  "DIFF",
  "the fake knows no CAN (on purpose): it keeps waiting for an end and holds the rest of the text back",
  `ghostty row 0 ${q(cancelG.row0)}, fake row 0 ${q(cancelF.row0)}`,
);
const alt = "\x1b[?1049h" + note(2) + "in alt\r\n";
const altG = await run(oddly(ghosttyLayer, alt));
const altF = await run(oddly(fakeLayer, alt));
check(
  "Ghostty: a sequence heard on the alternate screen gives no event and no marker",
  altG.events === 0 && altG.made === 0,
  `events ${altG.events}, markers made ${altG.made}`,
);
say(
  "DIFF",
  "the fake has no alternate screen (on purpose): it reports the sequence",
  `ghostty events ${altG.events}, fake events ${altF.events}`,
);

// Freed, counted at the wasm boundary, in both close orders.
const orders = [
  "the drawing disposes the markers, then the layer closes",
  "the layer closes with the markers live",
] as const;
for (const order of orders) {
  const r = await run(lifecycle(ghosttyLayer, order));
  check(
    `Ghostty, ${order}: the terminal and every marker are freed once each, and every wasm allocation is freed`,
    r.made === 1 &&
      r.terminalFrees === 1 &&
      r.markersMade === 3 &&
      r.markerFrees === 3 &&
      r.alloc === r.free,
    `terminals made ${r.made}, freed ${r.terminalFrees}; markers made ${r.markersMade}, freed ${r.markerFrees} (${r.freedWhenClosed} by the time the layer had closed); wasm alloc ${r.alloc}, free ${r.free}`,
  );
  check(
    `Ghostty, ${order}: a use after the layer closed is refused with disposed, and frees nothing more`,
    same(r.refused, ["disposed", "disposed", "disposed"]) && r.freedAfterRefused === 0,
    `dispose, markerLine, write after close: ${q(r.refused)}; frees after close: ${r.freedAfterRefused}`,
  );
  check(
    `Ghostty, ${order}: write went through write_until only, and made no callback or trampoline`,
    r.plainWrites === 0 && r.untilWrites > 0 && tableLength() === tableAtStart,
    `plain vt_write calls ${r.plainWrites}, write_until calls ${r.untilWrites}; function table length ${tableLength()} (${tableAtStart} before)`,
  );
}
check(
  "after the layer closes every call is refused, not run on freed memory (both layers)",
  [ghostty, fake].every((s) => Object.values(s.closed).every((reason) => reason === "disposed")),
  `ghostty ${q(ghostty.closed)}`,
);

console.log(failed === 0 ? "\nall checks passed" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
