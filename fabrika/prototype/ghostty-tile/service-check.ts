// Run from the worktree root: node fabrika/prototype/ghostty-tile/service-check.ts
// Both drawings run over both layers with the same bytes. Each line is PASS, FAIL or DIFF (a
// difference the fake has on purpose, which is not a failure).
import { readFileSync } from "node:fs";

import { Effect, type Layer, Option, Result, Stream } from "effect";

import { loadGhostty } from "./core.mjs";
import { blocks, type Blocks, type BlockLine, lastRows } from "./service-drawings.ts";
import * as FakeCore from "./service-fake.ts";
import * as GhosttyCore from "./service-ghostty.ts";
import { TerminalCore, type TerminalError, TerminalEvent } from "./service.ts";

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

// ---- the input: the same bytes for every layer ----

const pad = (n: number) => String(n).padStart(4, "0");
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
  return `${id === undefined ? "" : `\x1b]7770;block=${id}\x1b\\`}${lineText(n)}\r\n`;
};
// Seven lines to a write, so a block's cursor has moved on by the time the write returns.
const chunks = Array.from({ length: Math.ceil(300 / 7) }, (_, c) =>
  Array.from({ length: Math.min(7, 300 - c * 7) }, (_, i) => line(c * 7 + i)).join(""),
);

// ---- the run: one program, over any layer ----

const until = (done: () => boolean) =>
  Effect.gen(function* () {
    while (!done()) yield* Effect.yieldNow;
  }).pipe(Effect.timeout("3 seconds"), Effect.orDie);

const texts = (lines: ReadonlyArray<BlockLine>) =>
  lines.map((l) =>
    Result.match(l.text, {
      onFailure: (e) => `!${e.reason}`,
      onSuccess: Option.getOrElse(() => "!pruned"),
    }),
  );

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
  const log: Array<TerminalEvent> = [];
  yield* (yield* core.events).pipe(
    Stream.runForEach((e) => Effect.sync(() => void log.push(e))),
    Effect.forkScoped,
  );
  const view = yield* blocks;

  for (const chunk of chunks) yield* core.write(chunk);
  yield* view.caughtUp(3);
  const a = yield* snap(view);
  yield* core.resize(40, 24);
  const b = yield* snap(view);
  yield* core.resize(80, 24);
  const c = yield* snap(view);

  yield* until(
    () =>
      log.filter(TerminalEvent.guards.heard).length >= 3 &&
      log.filter((e) => e._tag === "changed" && e.cause === "resize").length >= 2,
  );
  const heard = log.filter(TerminalEvent.guards.heard);
  // A place read before the resizes is refused now.
  const old = heard[0]?.at;
  const stale = old === undefined ? undefined : yield* Effect.result(Effect.scoped(core.mark(old)));
  const history = yield* core.historyLength;
  return {
    core,
    view,
    a,
    b,
    c,
    heardIds: heard.map((e) => e.content),
    resizes: log.filter((e) => e._tag === "changed" && e.cause === "resize").length,
    stale:
      stale === undefined
        ? "no place"
        : Result.match(stale, { onFailure: (e) => e.reason, onSuccess: () => "made" }),
    first: Option.map(yield* core.row("history", 0), (r) => r.text),
    pastHistory: Option.isNone(yield* core.row("history", history)),
    history,
  };
});

type Order = "markers outlive the layer" | "layer outlives the markers";

/** After the layer is closed: what a caller who kept the service and the drawing gets. */
const afterClose = (run: Effect.Success<typeof program>) =>
  Effect.gen(function* () {
    const write = yield* Effect.flip(run.core.write("x"));
    const row = yield* Effect.flip(run.core.row("screen", 0));
    return { write: write.reason, row: row.reason, view: texts(yield* run.view.read) };
  });

const session = (layer: Layer.Layer<TerminalCore, TerminalError>, order: Order) =>
  order === "markers outlive the layer"
    ? Effect.scoped(
        Effect.gen(function* () {
          const run = yield* Effect.provide(program, layer);
          // The layer is closed. The marker scope, this one, is still open.
          const mid = now();
          return { run, closed: yield* afterClose(run), mid };
        }),
      )
    : Effect.provide(Effect.scoped(program), layer).pipe(
        Effect.flatMap((run) =>
          afterClose(run).pipe(Effect.map((closed) => ({ run, closed, mid: now() }))),
        ),
      );

// ---- markers whose row is pruned ----

const pruning = (layer: Layer.Layer<TerminalCore, TerminalError>) =>
  Effect.scoped(
    Effect.gen(function* () {
      const core = yield* TerminalCore;
      const lost: Array<number> = [];
      yield* (yield* core.events).pipe(
        Stream.runForEach((e) =>
          Effect.sync(() => {
            if (e._tag === "markerLost") lost.push(e.marker);
          }),
        ),
        Effect.forkScoped,
      );
      yield* core.write("FIRST-LINE\r\n");
      const marker = yield* core.mark({ x: 0, y: 0, epoch: 0 });
      for (let n = 0; n < 3000; n += 50) {
        yield* core.write(Array.from({ length: 50 }, (_, i) => `filler ${n + i}\r\n`).join(""));
      }
      for (let i = 0; i < 20; i++) yield* Effect.yieldNow;
      return { lost, where: yield* marker.where, row: yield* marker.row };
    }),
  ).pipe(Effect.provide(layer));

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

const ghosttyLayer = GhosttyCore.layer(g, { cols: 80, rows: 24, scrollbackLines: 5000 });
const fakeLayer = FakeCore.layer({ cols: 80, rows: 24 });

const start1 = now();
const ghostty = await Effect.runPromise(session(ghosttyLayer, "markers outlive the layer"));
const start2 = now();
const ghostty2 = await Effect.runPromise(session(ghosttyLayer, "layer outlives the markers"));
const end2 = now();
const fake = await Effect.runPromise(session(fakeLayer, "markers outlive the layer"));

console.log(
  "== what each drawing printed (same bytes: 300 lines, 3 blocks, 80 -> 40 -> 80 columns) ==",
);
for (const [label, run] of [
  ["Ghostty", ghostty.run],
  ["Fake", fake.run],
] as const) {
  for (const [phase, s] of [
    ["80 columns, after the writes", run.a],
    ["40 columns", run.b],
    ["80 columns again", run.c],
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
  "the event stream delivered the three block events in order (both layers)",
  both.every((r) => same(r.heardIds, ["7770;block=1", "7770;block=2", "7770;block=3"])),
  `ghostty ${q(ghostty.run.heardIds)}, fake ${q(fake.run.heardIds)}`,
);
check(
  "a changed event followed each resize (both layers)",
  both.every((r) => r.resizes === 2),
  `ghostty ${ghostty.run.resizes}, fake ${fake.run.resizes}`,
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
  "history: row 0 is the same text and the row just past history is refused (both layers)",
  both.every((r) => Option.getOrNull(r.first) === lineText(0) && r.pastHistory) &&
    ghostty.run.history === fake.run.history,
  `history ${ghostty.run.history} rows, history[0] ${q(Option.getOrNull(ghostty.run.first))}`,
);
check(
  "a place read before the resizes is refused by mark, not marked on a moved row (both layers)",
  both.every((r) => r.stale === "stale_place"),
  `ghostty ${ghostty.run.stale}, fake ${fake.run.stale}`,
);

// Freed: counted at the wasm boundary, for each close order.
const delta = (from: Record<string, number>, to: Record<string, number>, name: string) =>
  (to[name] ?? 0) - (from[name] ?? 0);
for (const [order, from, to] of [
  ["markers outlive the layer", start1, start2],
  ["layer outlives the markers", start2, end2],
] as const) {
  const n = (name: string) => delta(from, to, name);
  check(
    `Ghostty, ${order}: the terminal and every marker are freed, once each`,
    n("ghostty_terminal_new") === 1 &&
      n("ghostty_terminal_free") === 1 &&
      n("ghostty_terminal_grid_ref_track") === 3 &&
      n("ghostty_tracked_grid_ref_free") === 3,
    `terminals made ${n("ghostty_terminal_new")}, freed ${n("ghostty_terminal_free")}; markers made ${n("ghostty_terminal_grid_ref_track")}, freed ${n("ghostty_tracked_grid_ref_free")}`,
  );
}
const freedAtLayerClose = delta(start1, ghostty.mid, "ghostty_tracked_grid_ref_free");
check(
  "Ghostty: closing the layer with markers still open frees them then; closing their scope afterwards frees nothing twice",
  freedAtLayerClose === 3 && delta(start1, start2, "ghostty_tracked_grid_ref_free") === 3,
  `marker frees when the layer closed: ${freedAtLayerClose}; once the marker scope had closed too: ${delta(start1, start2, "ghostty_tracked_grid_ref_free")}`,
);
check(
  "after the scope closes a use is refused, not run on freed memory (both layers, both close orders)",
  [ghostty, ghostty2, fake].every(
    (s) =>
      s.closed.write === "closed" &&
      s.closed.row === "closed" &&
      s.closed.view.every((v) => v === "!marker_released"),
  ),
  `write: ${ghostty.closed.write}, row: ${ghostty.closed.row}, a block read: ${ghostty.closed.view[0]}`,
);

// Pruning: Ghostty tells us, the fake has nothing to tell.
const prunedG = await Effect.runPromise(
  pruning(GhosttyCore.layer(g, { cols: 80, rows: 24, scrollbackLines: 30 })),
);
check(
  "Ghostty: a marker whose row is pruned gives a markerLost event and reads as none",
  same(prunedG.lost, [0]) && Option.isNone(prunedG.where) && Option.isNone(prunedG.row),
  `lost events ${q(prunedG.lost)}, where ${prunedG.where._tag}, row ${prunedG.row._tag}`,
);
const prunedF = await Effect.runPromise(pruning(fakeLayer));
say(
  "DIFF",
  "the fake never prunes (on purpose): the same 3000 lines lose no marker",
  `lost events ${q(prunedF.lost)}, where ${prunedF.where._tag}, row ${q(Option.getOrNull(Option.map(prunedF.row, (r) => r.text)))}`,
);

console.log(failed === 0 ? "\nall checks passed" : `\n${failed} FAILED`);
process.exit(failed === 0 ? 0 : 1);
