// T7. Old code meets new data, a rollback after one new write, and what the version stamp does not cover.
import { it } from "@effect/vitest";
import { Effect, Schema } from "effect";
import { expect } from "vitest";

import { type Disk, disk, layerDisk } from "../../../contenders/eventlog/journals.ts";
import { connect, emit, event, fold, Journal, program, read, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import { Brief } from "../../../contenders/eventlog/programs/brief.ts";
import { active, Archived, Found, Note, Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { broken } from "./law.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));
const eventNames = (d: Disk, id: string) =>
  (d.lines.get(id) ?? []).flatMap((line) => JSON.parse(line).events.map((e: { name: string }) => e.name));

/** Notes, next version: the same program, and `save` says `notes/kept` where it said `notes/saved`. */
const Kept = event("notes/kept", Note, { was: ["notes/saved"] });
const next = (version: number) =>
  program(
    "notes",
    { ...Notes.steps, save: step(Schema.Struct({ text: Schema.String }), ({ text }) => emit(Kept({ id: `k-${text}`, text }))) },
    { version },
  );
const kept = fold("notes/active", [] as ReadonlyArray<Note>)
  .on(Kept, (notes, note) => [...notes, note])
  .on(Archived, (notes, { id }) => notes.filter((n) => n.id !== id));

it.effect("E1 rollback without the stamp: old code gives a WRONG ANSWER with full confidence, and stores it", () =>
  Effect.gen(function* () {
    const d = disk();
    yield* Effect.gen(function* () {
      const v2 = yield* spawn(next(1), "n");
      yield* v2.send("save", { text: "tea" });
    }).pipe(on(d));
    yield* Effect.gen(function* () {
      const v1 = yield* spawn(Notes, "n");
      yield* v1.send("archive", { id: "k-tea" }); // the note exists
    }).pipe(on(d));
    broken(eventNames(d, "n").at(-1), { law: "notes/archived", observed: "notes/missing" });
    // What the model does keep: nothing was dropped from the log, so going forward again shows the note.
    yield* Effect.gen(function* () {
      const v2 = yield* spawn(next(1), "n");
      expect(yield* v2.query(read(kept))).toEqual([{ id: "k-tea", text: "tea" }]);
    }).pipe(on(d));
  }),
);

it.effect("E2 rollback with the stamp: one QUESTION asked of the new code locks the old code out of every process it touched", () =>
  Effect.gen(function* () {
    const d = disk();
    yield* Effect.gen(function* () {
      const v1 = yield* spawn(Notes, "n");
      yield* v1.send("save", { text: "tea" });
    }).pipe(on(d));
    yield* Effect.gen(function* () {
      const v2 = yield* spawn(next(2), "n");
      yield* v2.send("find", { text: "" }); // writes `notes/found` only: an event old code reads perfectly well
    }).pipe(on(d));
    // The stamp is on the commit, not on the event that needs it. So it cannot tell this commit is harmless.
    const back = yield* Effect.exit(spawn(Notes, "n")).pipe(on(d));
    broken(back._tag, { law: "Success", observed: "Failure" });
  }),
);

it.effect("E3 the stamp does not guard a connection: a reader on old code skips a newer sender's event, in silence", () =>
  Effect.gen(function* () {
    const d = disk();
    // The sender raised its version, as the report asks. It renamed the event Brief is connected to.
    const Listed = event("notes/listed", Found.schema, { was: ["notes/found"] });
    const Notes2 = program(
      "notes",
      { list: step(Schema.Struct({}), () => emit(Listed({ text: "", notes: [{ id: "n1", text: "a.md" }] }))) },
      { version: 2 },
    );
    const outcome = yield* Effect.gen(function* () {
      const notes = yield* spawn(Notes2, "notes");
      yield* notes.send("list", {});
      const brief = yield* spawn(Brief, "brief"); // Brief and its connection were not deployed yet
      const old = connect({ from: "notes", event: Found, to: brief, input: "heard" });
      return yield* Effect.exit(old.pump);
    }).pipe(on(d));
    const got = outcome._tag === "Failure" ? "refused" : `delivered ${outcome.value}, no error`;
    broken(got, { law: "refused", observed: "delivered 0, no error" });
  }),
);

it.effect("E4 and when the reader is deployed, the skipped message arrives late, after newer ones: Brief goes back in time", () =>
  Effect.gen(function* () {
    const d = disk();
    const Listed = event("notes/listed", Found.schema, { was: ["notes/found"] });
    const list = (id: string) => ({ text: "", notes: [{ id, text: "a.md" }] });
    yield* Effect.gen(function* () {
      const sender = yield* spawn(program("notes", {}), "notes");
      const brief = yield* spawn(Brief, "brief");
      const old = connect({ from: "notes", event: Found, to: brief, input: "heard" });
      yield* sender.transact(emit(Listed(list("n1")))); // the new sender
      yield* old.pump; // skipped
      yield* sender.transact(emit(Found(list("n2")))); // a rollback of the sender: an old event again, newer list
      yield* old.pump; // delivered
    }).pipe(on(d));
    yield* Effect.gen(function* () {
      const brief = yield* spawn(Brief, "brief");
      yield* connect({ from: "notes", event: Listed, to: brief, input: "heard" }).pump; // starts from 0, finds n1
    }).pipe(on(d));
    const lastHeard = JSON.parse(d.lines.get("brief")!.at(-1)!).events[0].payload.notes[0].id;
    broken(lastHeard, { law: "n2", observed: "n1" }); // n2 is the newest list
  }),
);

it.effect("E5 a new required field is not refused at the start: reading steps fail one by one, writing steps go on", () =>
  Effect.gen(function* () {
    const d = disk();
    yield* Effect.gen(function* () {
      const v1 = yield* spawn(Notes, "n");
      yield* v1.send("save", { text: "tea" });
    }).pipe(on(d));
    const Saved2 = event("notes/saved", Schema.Struct({ id: Schema.String, text: Schema.String, pinned: Schema.Boolean }));
    const active2 = fold("notes/active", 0).on(Saved2, (n) => n + 1);
    const outcome = yield* Effect.gen(function* () {
      const v2 = yield* spawn(
        program("notes", {
          save: step(Schema.Struct({}), () => emit(Saved2({ id: "n2", text: "new", pinned: true }))),
          count: step(Schema.Struct({}), () => Effect.asVoid(read(active2))),
        }),
        "n",
      );
      const save = yield* Effect.exit(v2.send("save", {}));
      const count = yield* Effect.exit(v2.send("count", {}));
      return { spawned: true, save: save._tag, count: count._tag };
    }).pipe(on(d), Effect.catch(() => Effect.succeed({ spawned: false, save: "Failure", count: "Failure" })));
    broken(outcome, {
      law: { spawned: false, save: "Failure", count: "Failure" }, // "code that cannot read a state stops"
      observed: { spawned: true, save: "Success", count: "Failure" },
    });
  }),
);

it.effect("E6 a log has no owner: another program opens it, reads nothing it knows, and writes into it", () =>
  Effect.gen(function* () {
    const d = disk();
    yield* Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      yield* notes.send("save", { text: "tea" });
    }).pipe(on(d));
    const exit = yield* Effect.exit(
      Effect.gen(function* () {
        const brief = yield* spawn(Brief, "n"); // the wrong id
        yield* brief.send("heard", { text: "", notes: [] });
      }),
    ).pipe(on(d));
    broken(exit._tag, { law: "Failure", observed: "Success" });
  }),
);

/**
 * The repair this review proposes, on the public surface: the program names the events it knows, and a log that holds
 * any other name is refused at the start. No author has to remember to raise a number, and harmless commits pass.
 */
const spawnStrict = <Steps extends Record<string, any>>(
  prog: Parameters<typeof spawn<Steps>>[0],
  id: string,
  knows: ReadonlyArray<string>,
) =>
  Effect.gen(function* () {
    const journal = yield* Journal;
    const known = new Set([...knows, "kalfa/retracted", "kalfa/restored"]);
    for (const line of yield* journal.read(id, 0))
      for (const entry of JSON.parse(line).events) if (!known.has(entry.name)) return yield* Effect.fail(`unknown event ${entry.name}`);
    return yield* spawn(prog, id);
  });

it.effect("E7 the repair: declaring the known event names catches E1 and E6 and lets E2 through, with no version number", () =>
  Effect.gen(function* () {
    const knows = ["notes/saved", "notes/found", "notes/archived", "notes/missing", "sequence/noteIds/took", "undo/undid", "undo/redid", "undo/nothing"];
    const open = (d: Disk) => Effect.exit(spawnStrict(Notes, "n", knows)).pipe(on(d), Effect.map((e) => e._tag));
    const write = (send: "save" | "find") =>
      Effect.gen(function* () {
        const d = disk();
        yield* Effect.gen(function* () {
          const v2 = yield* spawn(next(1), "n");
          yield* v2.send(send, { text: "tea" });
        }).pipe(on(d));
        return d;
      });
    expect(yield* open(yield* write("save"))).toBe("Failure"); // E1
    expect(yield* open(yield* write("find"))).toBe("Success"); // E2
    const d = disk();
    yield* spawn(Brief, "n").pipe(
      Effect.andThen((brief) => brief.send("heard", { text: "", notes: [] })),
      on(d),
    );
    expect(yield* open(d)).toBe("Failure"); // E6
    void active;
  }),
);
