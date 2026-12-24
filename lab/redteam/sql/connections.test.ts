// Connections between two files: identity, restored files, poison messages, and what a stale answer does to Watch.
import { it } from "@effect/vitest";
import { Deferred, Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { copyFileSync, rmSync } from "node:fs";
import { expect } from "vitest";

import { Ask, Cell, Connection, Process, Program, say } from "../../contenders/sql/kernel.ts";
import * as Every from "../../contenders/sql/lib/every.ts";
import { Brief } from "../../contenders/sql/programs/brief.ts";
import { Found, Notes } from "../../contenders/sql/programs/notes.ts";
import { Folder, Watch } from "../../contenders/sql/programs/watch.ts";
import { file, inbox, rows, said, turns } from "./support.ts";

const None = Schema.Struct({});
type Changes = ReadonlyArray<{ readonly path: string; readonly change: string }>;

const heard = Connection.make({ from: Notes, event: Found, to: Brief, input: "heard" });

it.effect("BREAKS: two Notes processes connected to one Brief: the second one's messages are dropped in silence", () =>
  Effect.gen(function* () {
    const mine = yield* Process.open(Notes, { filename: file("mine") });
    const yours = yield* Process.open(Notes, { filename: file("yours") });
    const brief = yield* Process.open(Brief, { filename: file("brief") });
    yield* mine.send({ id: "1", input: "find", payload: { text: "" } });
    yield* yours.send({ id: "1", input: "find", payload: { text: "" } });
    expect(yield* Connection.deliver(heard, mine, brief)).toBe(1);
    expect(yield* Connection.deliver(heard, yours, brief)).toBe(1); // it says one was delivered
    // Both are message `notes.found->brief.heard/1`: the name holds the program, never the process.
    expect(yield* inbox(brief)).toEqual(["notes.found->brief.heard/1 handled"]);
    expect((yield* rows(yours, "SELECT seq FROM kalfa_delivery"))[0]).toEqual({ seq: 1 }); // and it will never be sent again
  }).pipe(Effect.scoped));

it.effect("BREAKS: a sender whose file is made anew, or put back from a copy, is ignored until it passes its old count", () =>
  Effect.gen(function* () {
    const filename = file("sender");
    const brief = yield* Process.open(Brief, { filename: file("brief") });
    const findOnce = (id: string, text: string) =>
      Effect.scoped(Effect.gen(function* () {
        const notes = yield* Process.open(Notes, { filename });
        yield* notes.send({ id: `${id}-save`, input: "save", payload: { text } });
        yield* notes.send({ id, input: "find", payload: { text: "" } });
        yield* Connection.deliver(heard, notes, brief);
      }));
    yield* Effect.scoped(Process.open(Notes, { filename })); // an empty, closed file
    copyFileSync(filename, `${filename}.backup`);
    yield* findOnce("before", "old note");
    for (const end of ["", "-wal", "-shm"]) rmSync(filename + end, { force: true });
    copyFileSync(`${filename}.backup`, filename);
    yield* findOnce("after", "new note");
    expect(yield* rows(brief, "SELECT text FROM known")).toEqual([{ text: "old note" }]);
  }).pipe(Effect.scoped));

it.effect("BREAKS: Brief takes the answer to a search for the full list, and forgets every other note", () =>
  Effect.gen(function* () {
    const notes = yield* Process.open(Notes, { filename: file("notes") });
    const brief = yield* Process.open(Brief, { filename: file("brief") });
    yield* notes.send({ id: "1", input: "save", payload: { text: "fix src/a.ts" } });
    yield* notes.send({ id: "2", input: "find", payload: { text: "" } });
    yield* notes.send({ id: "3", input: "find", payload: { text: "zebra" } });
    yield* Connection.deliver(heard, notes, brief);
    const answer = yield* brief.send({ id: "c", input: "changed", payload: { path: "src/a.ts", change: "modified" } });
    expect(answer[0]!.event).toBe("unmatched"); // there is a note about src/a.ts
  }).pipe(Effect.scoped));

it.effect("Watch BREAKS: a host slower than the timer answers out of order, and one change is told twice", () =>
  Effect.gen(function* () {
    // Tick 1 reads the folder at 30 s and answers at 100 s. Tick 2 reads at 60 s and answers at once.
    let call = 0;
    let now: Changes = [{ path: "a", change: "v1" }];
    const folder = Layer.succeed(Folder, {
      changes: () => Effect.suspend(() => { const seen = now; return ++call === 1 ? Effect.as(Effect.sleep("70 seconds"), seen) : Effect.succeed(seen); }),
    });
    const watch = yield* Process.open(Watch({ folder: "src", every: "30 seconds" }), { filename: file("watch") }).pipe(Effect.provide(folder));
    yield* turns;
    yield* TestClock.adjust("30 seconds");
    yield* turns;
    now = [{ path: "a", change: "v2" }];
    for (let i = 0; i < 4; i++) { yield* TestClock.adjust("30 seconds"); yield* turns; }
    yield* watch.settled;
    // The folder went v1, v2 and stayed there. Watch says v2, then the stale v1, then v2 again.
    expect((yield* said(watch)).map((each: any) => each.payload.change)).toEqual(["v2", "v1", "v2"]);
  }).pipe(Effect.scoped));

it.effect("The program the split step makes wrong: an approval that lands on a text nobody approved", () =>
  Effect.gen(function* () {
    const draft = Cell.make("draft", Schema.String, { initial: "" });
    const revision = Cell.make("revision", Schema.Int, { initial: 0 });
    const Published = Program.event("published", { text: Schema.String });
    const Stale = Program.event("stale", {});
    const program = (careful: boolean, gate: Deferred.Deferred<void>) => {
      const review = Ask.make("review", {
        request: Schema.Struct({ text: Schema.String, revision: Schema.Int }),
        answer: Schema.Boolean,
        run: () => Effect.as(Deferred.await(gate), true),
      });
      return Program.make("letter", {
        asks: [review],
        inputs: {
          edit: Program.input(Schema.Struct({ text: Schema.String }), function* ({ text }) {
            yield* Cell.set(draft, text);
            yield* Cell.update(revision, (n) => n + 1);
          }),
          submit: Program.input(None, function* () { yield* review.ask({ text: yield* Cell.get(draft), revision: yield* Cell.get(revision) }); }),
          [review.answered]: review.onAnswer(function* ({ request, answer }) {
            if (!answer) return;
            if (careful && request.revision !== (yield* Cell.get(revision))) return yield* say(Stale, {});
            yield* say(Published, { text: yield* Cell.get(draft) });
          }),
        },
      });
    };
    for (const careful of [false, true]) {
      const gate = yield* Deferred.make<void>();
      const p = yield* Process.open(program(careful, gate), { filename: file("letter") });
      yield* p.sendEncoded({ id: "1", input: "edit", payload: '{"text":"approved words"}' });
      yield* p.sendEncoded({ id: "2", input: "submit", payload: "{}" });
      yield* p.sendEncoded({ id: "3", input: "edit", payload: '{"text":"other words"}' });
      yield* Deferred.succeed(gate, undefined);
      yield* p.settled;
      expect(yield* said(p)).toEqual(careful ? [{ event: "stale", payload: {} }] : [{ event: "published", payload: { text: "other words" } }]);
    }
  }).pipe(Effect.scoped));

it.effect("T12 BREAKS: one tick whose body fails stops the timer for good, a restart included", () =>
  Effect.gen(function* () {
    const filename = file("timer");
    let broken = true;
    let ran = 0;
    const tick = Every.make("pulse", { every: "30 seconds" });
    const program = Program.make("pulse", {
      uses: [tick],
      inputs: { ...tick.on(function* () { ran++; if (broken) yield* Effect.fail("one bad day"); }) },
    });
    const wait = Effect.gen(function* () { for (let i = 0; i < 10; i++) { yield* TestClock.adjust("30 seconds"); yield* turns; } });
    yield* Effect.scoped(Effect.gen(function* () {
      yield* Process.open(program, { filename });
      yield* turns;
      yield* wait;
    }));
    expect(ran).toBe(1);
    broken = false; // the cause is gone
    yield* Effect.scoped(Effect.gen(function* () {
      yield* Process.open(program, { filename });
      yield* turns;
      yield* wait;
    }));
    expect(ran).toBe(1); // never again
  }));

it.effect("BREAKS: a host answer whose step fails is lost: the work is paid for, and a fixed program never sees it", () =>
  Effect.gen(function* () {
    const filename = file("paid");
    let asked = 0;
    const Done = Program.event("done", { answer: Schema.String });
    const version = (broken: boolean) => {
      const host = Ask.make("agent", { request: None, answer: Schema.String, run: () => Effect.sync(() => (asked++, "an hour of work")) });
      return Program.make("p", {
        asks: [host],
        inputs: {
          go: Program.input(None, function* () { yield* host.ask({}); }),
          [host.answered]: host.onAnswer(function* ({ answer }) { if (broken) yield* Effect.fail("a bug"); yield* say(Done, { answer }); }),
        },
      });
    };
    yield* Effect.scoped(Effect.gen(function* () {
      const p = yield* Process.open(version(true), { filename });
      yield* p.sendEncoded({ id: "1", input: "go", payload: "{}" });
      yield* p.settled;
    }));
    const p = yield* Process.open(version(false), { filename });
    yield* p.settled;
    expect(asked).toBe(1);
    expect(yield* said(p)).toEqual([]);
    expect(yield* inbox(p)).toEqual(["1 handled", "ask/1 failed"]); // the answer is still in the row: a retry input could save it
  }).pipe(Effect.scoped));

