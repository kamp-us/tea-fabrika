/** The three programs and the two libraries, as a reader would first try them. */
import { it } from "@effect/vitest";
import { Effect, Stream } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Brief, BriefLive } from "../programs/Brief.ts";
import { NotesLive } from "../programs/Notes.ts";
import { Change, WatchLive, Worktree } from "../programs/Watch.ts";
import { Connection, Process } from "../program/index.ts";
import { Store } from "../state/index.ts";
import { life, quiet } from "./kit.ts";

const tags = (events: ReadonlyArray<{ readonly _tag: string }>) => events.map((event) => event._tag);

it.effect("Notes: save, find, archive, undo, redo, and a restart between each", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    const send: Process.Process<typeof import("../programs/Notes.ts").Notes>["send"] = (input, payload) =>
      life(disk, Effect.flatMap(Process.make(NotesLive, { id: "mine" }), (notes) => notes.send(input, payload))) as any;
    const texts = Effect.map(send("find", { text: "" }), (events) => (events[0] as any).notes.map((note: any) => `${note.id} ${note.text}`));
    yield* send("save", { text: "Buy tea" });
    yield* send("save", { text: "Buy milk" });
    expect(tags(yield* send("archive", { id: 1 }))).toEqual(["archived"]);
    expect(tags(yield* send("archive", { id: 1 }))).toEqual(["missing"]);
    expect(yield* texts).toEqual(["2 Buy milk"]);
    expect(yield* send("undo", {})).toMatchObject([{ _tag: "undone", input: "archive" }]);
    expect(yield* texts).toEqual(["1 Buy tea", "2 Buy milk"]);
    expect(yield* send("undo", {})).toMatchObject([{ _tag: "undone", input: "save" }]);
    expect(yield* texts).toEqual(["1 Buy tea"]);
    expect(tags([...(yield* send("redo", {})), ...(yield* send("redo", {})), ...(yield* send("redo", {}))])).toEqual(["redone", "redone", "nothing-to-redo"]);
    expect(yield* texts).toEqual(["2 Buy milk"]);
    yield* send("undo", {});
    yield* send("undo", {});
    expect(yield* send("save", { text: "Buy oats" })).toMatchObject([{ note: { id: 3 } }]);
    expect(tags(yield* send("redo", {}))).toEqual(["nothing-to-redo"]);
  }));

it.effect("Watch tells each change once, by itself and over a restart; Brief puts notes beside it", () =>
  Effect.gen(function* () {
    const disk = new Store.Disk();
    let changes = [new Change({ path: "a.md", change: "c1" })];
    const world = Effect.gen(function* () {
      const notes = yield* Process.make(NotesLive, { id: "notes" });
      const watch = yield* Process.make(WatchLive({ folder: "repo", every: "5 minutes" }), { id: "watch" });
      const brief = yield* Process.make(BriefLive, { id: "brief" });
      yield* Connection.make(notes, brief, { found: "heard" });
      yield* Connection.make(watch, brief, { changed: "changed" });
      return { notes, watch, brief };
    }).pipe(Effect.provideService(Worktree, Worktree.of({ changes: () => Effect.sync(() => changes) })));
    const said = (process: Process.Any) =>
      Stream.runCollect(process.events()).pipe(Effect.map((all) => all.map((each) => each.event._tag)));

    yield* life(disk, Effect.gen(function* () {
      const { brief, notes, watch } = yield* world;
      yield* notes.send("save", { text: "check a.md" });
      yield* notes.send("find", { text: "" });
      yield* quiet;
      expect(yield* watch.ask("scan", {})).toMatchObject([{ _tag: "scanned", changes: [{ path: "a.md" }] }]);
      expect(yield* said(watch)).toEqual(["changed", "scanned"]);
      yield* TestClock.adjust("5 minutes");
      yield* quiet;
      expect(yield* said(watch)).toEqual(["changed", "scanned"]);
      expect((yield* said(brief)).length).toBe(1);
    }));
    changes = [...changes, new Change({ path: "b.md", change: "c1" })];
    yield* life(disk, Effect.gen(function* () {
      const { brief, watch } = yield* world;
      yield* quiet;
      expect(yield* said(watch)).toEqual(["changed", "scanned"]);
      yield* TestClock.adjust("5 minutes");
      yield* quiet;
      expect(yield* said(watch)).toEqual(["changed", "scanned", "changed"]);
      expect((yield* said(brief)).length).toBe(2);
    }));
  }));
