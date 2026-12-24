/** Undo, and what a second stranger's library does to it. */
import { it } from "@effect/vitest";
import { Array as Arr, Duration, Effect, Layer, Schema } from "effect";
import { TestClock } from "effect/testing";
import { expect } from "vitest";
import { Program, State } from "../../../contenders/ideal/kalfa/index.ts";
import * as Sequence from "../../../contenders/ideal/lib/Sequence.ts";
import * as Undo from "../../../contenders/ideal/lib/Undo.ts";
import { Note, Notes, notes, noteIds } from "../../../contenders/ideal/programs/Notes.ts";
import * as Watch from "../../../contenders/ideal/programs/Watch.ts";
import { breaks, start } from "../kit.ts";
import * as Audit from "../lib/Audit.ts";
import * as RateLimit from "../lib/RateLimit.ts";
import * as TakeBack from "../lib/TakeBack.ts";

const limit = RateLimit.make("finds", { limit: 2, window: "1 minute" });
/** Notes, with its reads limited by a stranger's library. */
const LimitedNotes = Program.make("notes", { ...Notes.inputs, find: RateLimit.guard(limit, Notes.inputs.find) });

it.effect("holds: the rate limit composes, its refusal is an event, and it survives a restart", () =>
  Effect.gen(function* () {
    const store = new Map();
    const process = yield* start(LimitedNotes, "n", store);
    yield* process.send.find({ text: "" });
    yield* process.send.find({ text: "" });
    const again = yield* start(LimitedNotes, "n", store);
    expect((yield* again.send.find({ text: "" }))[0]?._tag).toBe("limited");
    yield* TestClock.adjust("1 minute");
    expect((yield* again.send.find({ text: "" }))[0]?._tag).toBe("found");
  }),
);

breaks("U-a: with a stranger's library beside it, undo still takes back the last thing the person did", () =>
  Effect.gen(function* () {
    const process = yield* start(LimitedNotes, "n", new Map());
    yield* process.send.save({ text: "a mistake" });
    yield* process.send.find({ text: "" }); // a search. The limiter counts it, so this step has a write
    yield* process.send.undo({});
    expect(yield* process.query(State.get(notes))).toEqual([]);
  }),
);

breaks("U-b: undo does not hand back the uses a rate limit has counted", () =>
  Effect.gen(function* () {
    const process = yield* start(LimitedNotes, "n", new Map());
    yield* process.send.find({ text: "" });
    yield* process.send.find({ text: "" });
    yield* process.send.undo({});
    expect((yield* process.send.find({ text: "" }))[0]?._tag).toBe("limited");
  }),
);

breaks("U-c: a second sequence that nobody listed in `keep` still never hands out an id twice", () =>
  Effect.gen(function* () {
    const linkIds = Sequence.make("link-ids"); // the maintainer's new sequence. Undo's `keep` list is 40 lines away
    class Linked extends Schema.TaggedClass<Linked>()("linked", { id: Schema.Int }) {}
    const More = Program.make("notes", {
      ...Notes.inputs,
      link: Program.input({ payload: Schema.Struct({}), says: [Linked] }, function* () {
        return new Linked({ id: yield* Sequence.next(linkIds) });
      }),
    });
    const process = yield* start(More, "n", new Map());
    const first = yield* process.send.link({});
    yield* process.send.undo({});
    const second = yield* process.send.link({});
    expect(second[0]).not.toEqual(first[0]);
  }),
);

breaks("U-d: undo in Watch does not make it tell a change twice", () =>
  Effect.gen(function* () {
    const watch = Program.make("watch", { ...Watch.make({ folder: "repo", every: Duration.seconds(5) }).inputs, ...Undo.inputs() });
    const host = Layer.succeed(Watch.Worktree, Watch.Worktree.of({ changes: () => Effect.succeed([new Watch.Change({ path: "a", change: "c1" })]) }));
    const process = yield* start(watch, "w", new Map(), { layer: host });
    expect((yield* process.send.poll({})).length).toBe(1);
    yield* process.send.undo({});
    yield* TestClock.adjust("5 seconds");
    expect((yield* process.send.poll({})).length).toBe(0);
  }),
);

/** Notes with the second Undo beside the first. Input names differ, so both spread in. */
const Both = Program.make("notes", { ...Notes.inputs, ...TakeBack.inputs });

breaks("U-e: taking back an older step touches the note that step changed, or refuses", () =>
  Effect.gen(function* () {
    const Dropping = Program.make("notes", {
      ...Both.inputs,
      drop: Program.input({ payload: Schema.Struct({ id: Schema.Int }), says: [] }, function* ({ id }) {
        yield* State.update(notes, Arr.filter((note) => note.id !== id));
      }),
    });
    const process = yield* start(Dropping, "n", new Map());
    for (const text of ["one", "two", "three"]) yield* process.send.save({ text });
    yield* process.send.archive({ id: 2 }); // step 4: a patch at /v/1/archived
    yield* process.send.archive({ id: 3 }); // step 5
    yield* process.send.drop({ id: 1 }); // step 6: every note moves up by one
    const exit = yield* Effect.exit(process.send.takeBack({ step: 4 }));
    const now = (yield* process.query(State.get(notes))).map((note) => [note.id, note.archived]);
    // Right: note 2 is back and note 3 stays away. Refusing would be right too.
    if (exit._tag === "Success") expect(now).toEqual([[2, false], [3, true]]);
  }),
);

breaks("U-f: `revert` on a patch whose place is gone is a typed error a handler can catch, not a defect", () =>
  Effect.gen(function* () {
    const process = yield* start(Both, "n", new Map());
    yield* process.send.save({ text: "one" }); // step 1
    yield* process.send.save({ text: "two" }); // step 2 adds /v/1
    yield* process.send.undo({});
    yield* process.send.undo({});
    const exit = yield* Effect.exit(process.send.takeBack({ step: 2 }));
    if (exit._tag === "Failure") expect(exit.cause.reasons.map((reason) => reason._tag)).toEqual(["Fail"]);
  }),
);

const entries = State.make("entries", { schema: Schema.Array(Note), initial: [], renamedFrom: ["notes"] });
const Renamed = Program.make("notes", {
  ...Undo.inputs({ keep: [Sequence.state(noteIds)] }),
  add: Program.input({ payload: Schema.Struct({ text: Schema.NonEmptyString }), says: [] }, function* ({ text }) {
    const id = yield* Sequence.next(noteIds);
    yield* State.update(entries, Arr.append(new Note({ id, text, archived: false })));
  }),
});
/** Two notes saved under the old name, one under the new, then undo three times and redo three times. */
const acrossTheRename = (restart: boolean) =>
  Effect.gen(function* () {
    const store = new Map();
    const old = yield* start(Notes, "n", store);
    yield* old.send.save({ text: "one" });
    yield* old.send.save({ text: "two" });
    let process = yield* start(Renamed, "n", store);
    yield* process.send.add({ text: "three" });
    const seen: Array<string> = [];
    for (const what of ["undo", "undo", "undo", "redo", "redo", "redo"] as const) {
      yield* process.send[what]({});
      if (restart) process = yield* start(Renamed, "n", store);
      seen.push((yield* process.query(State.get(entries))).map((note) => note.text).join(" "));
    }
    return seen;
  });
const right = ["one two", "one", "", "one", "one two", "one two three"];

it.effect("holds: undo and redo across a state renamed with `renamedFrom`, when the process restarts after each step", () =>
  Effect.gen(function* () {
    expect(yield* acrossTheRename(true)).toEqual(right);
  }),
);

breaks("U-g: the same with no restart: a stop at any step is the same run as no stop (the first law)", () =>
  Effect.gen(function* () {
    expect(yield* acrossTheRename(false)).toEqual(right);
  }),
);

it.effect("holds, with a reach: an audit trail from history, by folding every patch and knowing the kernel's wrapping", () =>
  Effect.gen(function* () {
    const process = yield* start(Notes, "n", new Map());
    yield* process.send.save({ text: "one" });
    yield* process.send.archive({ id: 1 });
    yield* process.send.undo({});
    const trail = yield* process.query(Audit.trail(notes));
    expect(trail.map((entry) => [entry.step, entry.input, (entry.value as any)[0].archived])).toEqual([
      [1, "save", false],
      [2, "archive", true],
      [3, "undo", false],
    ]);
  }),
);
