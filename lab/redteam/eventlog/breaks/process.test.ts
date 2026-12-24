// T4, T5, T6, T8, T11, T12: turns, copies, hosts, connections and names.
import { it } from "@effect/vitest";
import { SqliteClient } from "@effect/sql-sqlite-node";
import { Deferred, Effect, Fiber, Layer, Schema } from "effect";
import { SqlClient } from "effect/sql";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect } from "vitest";

import { type Disk, disk, layerDisk, layerSql } from "../../../contenders/eventlog/journals.ts";
import type { Process } from "../../../contenders/eventlog/kernel.ts";
import { connect, emit, event, fold, program, read, spawn, step } from "../../../contenders/eventlog/kernel.ts";
import * as Sequence from "../../../contenders/eventlog/lib/sequence.ts";
import { active, Notes } from "../../../contenders/eventlog/programs/notes.ts";
import { type Change, Changed, Host, Watch } from "../../../contenders/eventlog/programs/watch.ts";
import { broken } from "./law.ts";

const on = (d: Disk) => Effect.provide(layerDisk(d));
const Item = Schema.Struct({ id: Schema.String });

it.effect("P1 a slow scan that ends late tells OLD news as new: `gather` reads the world outside the turn", () =>
  Effect.gen(function* () {
    const d = disk();
    const gate = yield* Deferred.make<void>();
    const entered = yield* Deferred.make<void>();
    let call = 0;
    const host = Layer.succeed(
      Host,
      Host.of({
        changedFiles: () =>
          Effect.gen(function* () {
            call++;
            if (call === 1) {
              const seen: ReadonlyArray<Change> = [{ path: "a.md", change: "modified" }]; // what the disk held then
              yield* Deferred.succeed(entered, undefined);
              yield* Deferred.await(gate);
              return seen;
            }
            return [{ path: "a.md", change: "deleted" }]; // and ever since
          }),
      }),
    );
    yield* Effect.gen(function* () {
      const watch = yield* spawn(Watch, "w");
      const slow = yield* Effect.forkChild(watch.send("scan", { folder: "docs" }));
      yield* Deferred.await(entered);
      yield* watch.send("scan", { folder: "docs" });
      yield* Deferred.succeed(gate, undefined);
      yield* Fiber.join(slow);
      yield* watch.send("scan", { folder: "docs" });
    }).pipe(on(d), Effect.provide(host));
    const told = d.lines
      .get("w")!
      .flatMap((line) => JSON.parse(line).events)
      .filter((e: any) => Changed.is(e))
      .map((e: any) => e.payload.change);
    broken<ReadonlyArray<string>>(told, { law: ["deleted"], observed: ["deleted", "modified", "deleted"] });
  }),
);

it.effect("P2 the same input twice AT ONCE asks the host twice (one commit, two calls to the world)", () =>
  Effect.gen(function* () {
    let asked = 0;
    const host = Layer.succeed(
      Host,
      Host.of({ changedFiles: () => Effect.andThen(Effect.yieldNow, Effect.sync(() => (asked++, []))) }),
    );
    const watch = yield* spawn(Watch, "w");
    yield* Effect.all([1, 2].map(() => watch.send("scan", { folder: "docs" }, "m1")), { concurrency: "unbounded" }).pipe(
      Effect.provide(host),
    );
    broken(asked, { law: 1, observed: 2 });
  }).pipe(on(disk())),
);

it.effect("P3 a copy that lost its place is not told to stop: it answers questions from old state for ever", () =>
  Effect.gen(function* () {
    const one = yield* spawn(Notes, "n");
    const two = yield* spawn(Notes, "n");
    yield* one.send("save", { text: "from one" });
    expect((yield* Effect.flip(two.send("save", { text: "from two" })))._tag).toBe("Stale");
    expect((yield* Effect.flip(two.send("save", { text: "from two" })))._tag).toBe("Stale"); // it never catches up
    broken((yield* two.query(read(active))).length, { law: 1, observed: 0 });
  }).pipe(on(disk())),
);

it.effect("P4 every SQL failure is reported as `Stale`, so a lost table reads as `another writer got there first`", () =>
  Effect.gen(function* () {
    const file = join(mkdtempSync(join(tmpdir(), "redteam-")), "j.sqlite");
    const client = SqliteClient.layer({ filename: file });
    const tag = yield* Effect.gen(function* () {
      const notes = yield* spawn(Notes, "n");
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DROP TABLE journal`;
      return (yield* Effect.flip(notes.send("save", { text: "x" })))._tag;
    }).pipe(Effect.provide(Layer.provideMerge(layerSql, client)));
    expect(tag).toBe("Stale");
    broken(tag === "Stale", { law: false, observed: true });
  }),
);

it.effect("P5 one message the receiver refuses blocks its connection for ever, and all that come after it", () =>
  Effect.gen(function* () {
    const Said = event("a/said", Schema.Struct({ n: Schema.Number }));
    const Got = event("b/got", Schema.Struct({ n: Schema.Number }));
    const got = fold("got", [] as ReadonlyArray<number>).on(Got, (s, { n }) => [...s, n]);
    const a = yield* spawn(program("a", {}), "a");
    const b = yield* spawn(
      program("b", { take: step(Said.schema, ({ n }) => (n === 2 ? Effect.fail("no" as const) : emit(Got({ n })))) }),
      "b",
    );
    for (const n of [1, 2, 3]) yield* a.transact(emit(Said({ n })));
    const wire = connect({ from: "a", event: Said, to: b, input: "take" });
    for (let i = 0; i < 5; i++) yield* Effect.exit(wire.pump);
    // Whether to skip, park or stop is a choice. The model has none: the caller of `pump` sees only the error.
    broken<ReadonlyArray<number>>(yield* b.query(read(got)), { law: [1, 3], observed: [1] });
  }).pipe(on(disk())),
);

it.effect("P6 a step input whose stored and in-memory types differ is refused: the types say number, the kernel wants text", () =>
  Effect.gen(function* () {
    const Got = event("b/got", Schema.Struct({ n: Schema.Number }));
    const p = yield* spawn(
      program("b", { take: step(Schema.Struct({ n: Schema.NumberFromString }), ({ n }) => emit(Got({ n }))) }),
      "b",
    );
    const exit = yield* Effect.exit(p.send("take", { n: 1 })); // compiles, since `InputOf` is the decoded type
    broken(exit._tag, { law: "Success", observed: "Failure" });
  }).pipe(on(disk())),
);

it.effect("P7 a step that sends to its own process waits for itself for ever", () =>
  Effect.gen(function* () {
    const Got = event("b/got", Item);
    let self: Process<any>;
    const p = yield* spawn(program("b", { inner: step(Item, (i) => emit(Got(i))) }), "b");
    self = p;
    const fiber = yield* Effect.forkChild(p.transact(Effect.asVoid(self.send("inner", { id: "x" }) as Effect.Effect<any>)));
    for (let i = 0; i < 1_000; i++) yield* Effect.yieldNow;
    const ended = fiber.pollUnsafe() !== undefined;
    yield* Fiber.interrupt(fiber);
    broken(ended, { law: true, observed: false });
  }).pipe(on(disk())),
);

it.effect("P8 two Sequences with one name share one counter in silence (the first round's pattern 1)", () =>
  Effect.gen(function* () {
    const mine = Sequence.make("ids"); // in one library
    const yours = Sequence.make("ids"); // in another
    const p = yield* spawn(program("p", {}), "p");
    const got: Array<number> = [];
    yield* p.transact(Effect.map(mine.next, (n) => void got.push(n)));
    yield* p.transact(Effect.map(yours.next, (n) => void got.push(n)));
    broken(got, { law: [1, 1], observed: [1, 2] });
  }).pipe(on(disk())),
);
