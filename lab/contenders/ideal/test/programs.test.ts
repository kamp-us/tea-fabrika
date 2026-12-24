import { it } from "@effect/vitest";
import { Duration, Effect, Layer } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Process } from "../kalfa/index.ts";
import { Brief, Matched, Repeated, Unmatched } from "../programs/Brief.ts";
import { Archived, Found, Missing, Note, Notes, Saved } from "../programs/Notes.ts";
import * as Watch from "../programs/Watch.ts";
import { host, journal, worktree } from "./kit.ts";

it.effect("Notes: save, find, archive, and the notes survive a restart", () =>
  Effect.gen(function* () {
    const store = new Map();
    const first = yield* Process.make(Notes, { id: "notes-1" }).pipe(Effect.provide(journal(store)));
    expect(yield* first.send.save({ text: "tea at four" })).toEqual([
      new Saved({ note: new Note({ id: 1, text: "tea at four", archived: false }) }),
    ]);
    yield* first.send.save({ text: "buy milk" });
    expect(yield* first.send.archive({ id: 1 })).toEqual([
      new Archived({ note: new Note({ id: 1, text: "tea at four", archived: true }) }),
    ]);
    expect(yield* first.send.archive({ id: 1 })).toEqual([new Missing({ id: 1 })]);

    const second = yield* Process.make(Notes, { id: "notes-1" }).pipe(Effect.provide(journal(store)));
    expect(yield* second.send.find({ text: "" })).toEqual([
      new Found({ text: "", notes: [new Note({ id: 2, text: "buy milk", archived: false })] }),
    ]);
    const [saved] = yield* second.send.save({ text: "after the restart" });
    expect(saved?.note.id).toBe(3);
  }),
);

it.effect("Watch, Notes and Brief, joined by two connections", () =>
  Effect.gen(function* () {
    const store = new Map();
    const scripted = host([{ path: "src/a.ts", change: "c1" }]);
    const layers = Layer.mergeAll(journal(store), worktree(scripted));
    const notes = yield* Process.make(Notes, { id: "notes-1" }).pipe(Effect.provide(layers));
    const watch = yield* Process.make(Watch.make({ folder: ".", every: Duration.seconds(5) }), { id: "watch-1" }).pipe(
      Effect.provide(layers),
    );
    const brief = yield* Process.make(Brief, { id: "brief-1" }).pipe(Effect.provide(layers));
    yield* Process.connect(notes, brief, { found: "heard" });
    yield* Process.connect(watch, brief, { changed: "changed" });

    expect(yield* watch.send.scan({})).toEqual([new Watch.Scanned({ changes: [new Watch.Change({ path: "src/a.ts", change: "c1" })] })]);
    yield* watch.send.poll({});
    yield* settle(brief, 1);
    yield* notes.send.save({ text: "rework src/a.ts" });
    yield* notes.send.find({ text: "" });
    yield* settle(brief, 2);
    scripted.changes = [{ path: "src/a.ts", change: "c2" }];
    yield* watch.send.poll({}, { id: "early" }); // not due yet: says nothing
    yield* TestClock.adjust("5 seconds");
    yield* watch.send.poll({});
    yield* settle(brief, 3);
    yield* brief.send.changed(new Watch.Changed({ path: "src/a.ts", change: "c2" }));

    const said = (yield* brief.history).flatMap((step) => step.events.map((event) => (event as { _tag: string })._tag));
    expect(said).toEqual(["unmatched", "matched", "repeated"]);
    expect([Matched, Unmatched, Repeated].length).toBe(3);
  }).pipe(Effect.scoped),
);

/** Waits until a process has committed `count` steps. */
export const settle = (process: Process.Any, count: number) =>
  Effect.gen(function* () {
    while ((yield* process.history).length < count) yield* Effect.yieldNow;
  });
