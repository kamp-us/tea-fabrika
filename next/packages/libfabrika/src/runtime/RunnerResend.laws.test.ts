// Ticket 2753, next/: a resent letter reads its inbox as few times as its answer needs. Real runner,
// mailbox, checkpoint and in-memory SQLite, as P34 in RunnerRecovery.laws.test.ts. The ledger is
// the real one inside a Recorder, so a law reads the list of inbox reads (`after` values), never SQL
// text or wall time.
import { DatabaseSync } from "node:sqlite";
import { Machine } from "@demlik/tea/effect";
import { expect, it } from "@effect/vitest";
import { Recorder, runsFor } from "@kampus/vitest";
import { Arbitrary, Context, Effect, Layer, Option, Result, Schema } from "effect";
import * as Arr from "effect/Array";
import * as Str from "effect/String";
import { Mailbox, ProcessManager, ProcessStore, Writer } from "../coordination/index.ts";
import { processId } from "../Id.test-support.ts";
import { Doorbell, Ledger } from "../ledger/Ledger.ts";
import * as LedgerSql from "../ledger/LedgerSql.ts";
import * as LedgerTransactionSql from "../ledger/LedgerTransactionSql.ts";
import { InputId } from "../ledger/Log.ts";
import { nodeSql } from "../ledger/NodeSqlite.ts";
import { Owner, Recipient, Start } from "../processes/Process.ts";
import { mailChunk } from "../settings/Declarations.ts";
import { Archive } from "../telemetry/Archive.ts";
import { RecordManager } from "../telemetry/Records.ts";
import { SpanSink } from "../telemetry/Sink.ts";
import { Alarm, CheckedWriter, ProgramLoader, Recording, WatcherManager } from "./Entry.ts";
import { workerExecution } from "./Execution.ts";
import { stepper } from "./Program.ts";
import { ProgramRunner } from "./Runner.ts";

/** The key of each Msg and answer these laws write or expect, made by a schema (0569, 0562). */
const Tag = Schema.TaggedUnion({
  save: {},
  put: {},
});

const PID = Effect.runSync(processId);

/** An earlier life of the same name, with its own process id. */
const EARLIER = Effect.runSync(processId);

const NAME = "counter:1";

const INBOX = `${NAME}/inbox`;

const BUILD = "test";

const TRACE = "4bf92f3577b34da6a3ce929d0e0e4736";

const Model = Schema.Struct({ count: Schema.Int });

const Save = Schema.TaggedStruct("save", { body: Schema.String });

const program = {
  name: "counter",
  machine: Machine.make({
    model: Model,
    msg: Save,
    cmds: [],
    init: (saved) => [saved ?? { count: 0 }, []],
    update: { save: (s) => [{ count: s.count + 1 }, []] },
  }),
  state: { v: 1, schema: Model, upgrades: [] },
  msg: Save,
  view: { data: Model, select: (s: typeof Model.Type) => s },
  refuse: () => null,
  inputs: { save: { _tag: "write", schema: Save, description: "Save a body", personOnly: false } },
  outputs: {},
  writes: {},
  wake: () => null,
} as const;

const OWNER = Writer.cases.person.make({ key: "SHA256:fixture", for: "person-test" });

/** Another writer: its key, or the person it writes for, differs from the owner's. */
const other = (change: "by" | "for") =>
  change === "by"
    ? Writer.cases.person.make({ key: "SHA256:other", for: OWNER.for })
    : Writer.cases.person.make({ key: OWNER.key, for: "person-other" });

type Person = typeof OWNER;

const inputId = (n: number) =>
  Schema.decodeUnknownSync(InputId)(`input_0000000000e008${Str.padStart(12, "0")(n.toString(16))}`);

const letterId = (n: number) => `letter_${n}`;

/** A letter as the door hands it to the runner. */
const delivery = (id: string, n: number, body: string, by: Person) => ({
  id,
  envelope: { id: inputId(n), by, arrivedAt: n, input: { ...Tag.cases.save.make({}), body } },
  sentAt: "2026-11-08T00:00:00Z",
  seen: 0,
  span: { traceId: TRACE, spanId: "00f067aa0ba902b7" },
});

type Delivery = ReturnType<typeof delivery>;

const memory = Effect.acquireRelease(
  Effect.sync(() => new DatabaseSync(":memory:")),
  (db) => Effect.sync(() => db.close()),
);

/**
 * A runner over a recorded ledger, with its inbox seeded by `seed` and its placings saved before it
 * opens. `steps` counts every fresh step the program takes.
 */
const world = Effect.fnUntraced(function* () {
  const sql = nodeSql(yield* memory);
  const managerSql = nodeSql(yield* memory);
  const quiet = Layer.succeed(Doorbell, { ring: () => Effect.void });
  const pure = yield* Effect.fromResult(stepper(program));
  const count = { steps: 0 };

  const execution = workerExecution({
    init: async (saved) => pure.init(saved),
    admit: async () => true,
    fresh: async (model, msg) => Result.getOrThrow(pure.fresh(model, msg)),
    update: async (model, msg) => {
      count.steps++;

      return Result.getOrThrow(pure.update(model, msg));
    },
    audit: async () => ({ _tag: "ok", value: Tag.cases.put.make({}) }),
    step: async (model, msg) => {
      count.steps++;

      return pure.step(model, msg);
    },
    fold: async (model, msg) => pure.fold(model, msg),
    upgrade: async (saved) => ({ saved, ran: [] }),
    reply: async () => null,
  });

  // The real ledger, every call recorded: the laws read the inbox reads back.
  const ledger = Layer.unwrap(Ledger.pipe(Effect.map((real) => Recorder.layer(Ledger, real)))).pipe(
    Layer.provide(LedgerSql.layer(sql, { reader: PID }).pipe(Layer.provide(quiet))),
  );

  const base = Layer.mergeAll(
    ledger,
    RecordManager.memory(1_000_000_000),
    Archive.memory,
    SpanSink.layer(sql, { object: PID }),
  );

  const dependencies = Layer.mergeAll(
    Mailbox.layer,
    ProcessStore.layer(sql, { process: PID }),
    Layer.succeed(ProgramLoader, {
      load: () =>
        Effect.succeed({
          stepper: pure,
          execution,
          declaration: {
            name: "counter",
            v: 1,
            inputs: { save: { write: true, personOnly: false } },
            writes: {},
            cmds: [],
          },
          handler: () => Option.none(),
        }),
    }),
    Layer.succeed(Alarm, { set: () => Effect.void }),
    Layer.succeed(WatcherManager, { publish: () => Effect.void }),
    Layer.succeed(Recording, { flush: Effect.void }),
    Layer.succeed(CheckedWriter, {
      sign: () => Effect.die("no write declared"),
      append: () => Effect.die("these laws send no fresh letter"),
      commit: () => Effect.die("no write declared"),
      own: () => Effect.die("no write declared"),
    }),
  ).pipe(Layer.provideMerge(base));

  const manager = Layer.effectDiscard(
    ProcessManager.use((m) =>
      m.start(Start.cases.first.make({ id: "boot:counter:1", name: NAME, code: { program: "counter", hash: BUILD } }), {
        by: "SHA256:brain",
        for: "brain",
        sentAt: "2026-11-08T00:00:00Z",
        seen: 0,
        parent: null,
        traceId: TRACE,
        build: BUILD,
      }),
    ).pipe(Effect.orDie),
  ).pipe(
    Layer.provideMerge(
      ProcessManager.layer(
        {
          by: "SHA256:brain",
          owner: Owner.cases.brain.make({}),
          recipient: Recipient.cases.client.make({ client: "brain", session: PID }),
        },
        Effect.succeed(PID),
      ),
    ),
    Layer.provide(LedgerTransactionSql.layer(managerSql).pipe(Layer.provide(quiet))),
  );

  // Built once in the law's scope, so the seed, the runner and the reads share one Recorder.
  const context = yield* Layer.build(Layer.mergeAll(dependencies, manager));
  const mailbox = Context.get(context, Mailbox);
  const store = Context.get(context, ProcessStore);

  /** Appends a letter to the inbox, as the door does before a first step. */
  const seed = Effect.fnUntraced(function* (d: Delivery) {
    const appended = yield* mailbox.send(NAME, d.id, d.envelope.input, {
      by: d.envelope.by.key,
      for: d.envelope.by.for,
      sentAt: d.sentAt,
      seen: 0,
      parent: d.envelope.id,
      traceId: TRACE,
      build: BUILD,
    });

    if (appended._tag !== "placed") {
      return yield* Effect.die(`the seed was not appended: ${appended._tag}`);
    }

    return { id: d.id, rev: appended.rev, pos: appended.pos };
  });

  /** Saves the placings as accepted, then opens a runner, which folds every saved letter. */
  const open = Effect.fnUntraced(function* (placed: ReadonlyArray<{ id: string; rev: number; pos: number }>) {
    yield* store.save({ saved: { v: 1, build: BUILD, model: { count: 0 }, after: 0 }, turn: null, cmds: [] }, placed);

    const built = yield* Layer.build(
      ProgramRunner.layer(
        { id: PID, name: NAME, program: "counter", build: BUILD, owner: OWNER },
        { recovery: { sql, name: NAME, capacity: 1024 ** 3 }, chunk: mailChunk.default },
      ).pipe(Layer.provide(Layer.succeedContext(context))),
    );
    const runner = Context.get(built, ProgramRunner);
    yield* runner.open("watcher");

    return runner;
  });

  /** The inbox reads `during` makes, as the `after` of each, with its answer and steps taken. */
  const reads = <A, E>(during: Effect.Effect<A, E>) =>
    Effect.gen(function* () {
      const recorded = Recorder.calls(Ledger, "read").pipe(Effect.provideContext(context));
      const before = (yield* recorded).length;
      const steps = count.steps;
      const answer = yield* during;
      const after = Arr.filterMap((yield* recorded).slice(before), ([stream, rev]) =>
        stream === INBOX ? Result.succeed(rev) : Result.failVoid,
      );

      return { answer, reads: after, steps: count.steps - steps };
    });

  /** Saves a placing as an earlier life of this name accepted it, in its own process's rows. */
  const earlier = Effect.fnUntraced(function* (placing: { id: string; rev: number; pos: number }) {
    const life = yield* store.select(EARLIER);
    yield* life.save({ saved: { v: 1, build: BUILD, model: { count: 0 }, after: 0 }, turn: null, cmds: [] }, [placing]);
  });

  return { seed, open, reads, earlier };
});

const Body = Schema.String.check(Schema.isMaxLength(64));

/** Generator (c): 1 to 12 seeded letters, and which one is resent. */
const Seeded = {
  bodies: Arbitrary.schema(Schema.Array(Body).check(Schema.isMinLength(1), Schema.isMaxLength(12))),
  pick: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1000 }))),
};

/** Seeds every body as the owner's letter and opens the runner with all of them accepted. */
const seeded = Effect.fnUntraced(function* (bodies: ReadonlyArray<string>) {
  const w = yield* world();
  const letters = Arr.map(bodies, (body, i) => delivery(letterId(i + 1), i + 1, body, OWNER));
  const placed = [];

  for (const d of letters) {
    placed.push(yield* w.seed(d));
  }

  const runner = yield* w.open(placed);
  // The catch-up reads past the newest folded letter.
  const last = Math.max(...Arr.map(placed, (p) => p.rev));

  return { w, letters, placed, runner, last };
});

const choose = <A>(items: ReadonlyArray<A>, pick: number): A => {
  const item = items[pick % items.length];

  if (item === undefined) {
    throw new Error("a pick chose from an empty list");
  }

  return item;
};

const options = {
  arbitrary: { seed: 119120, runs: runsFor({ fast: 10, full: 60 }), concurrency: 1 },
  timeout: 120_000,
};

it.effect.prop(
  "L3: an accepted letter resent unchanged answers its first placing and reads its inbox twice: at rev - 1, then the catch-up",
  Seeded,
  ({ bodies, pick }) =>
    Effect.gen(function* () {
      const { w, letters, placed, runner, last } = yield* seeded(bodies);
      const k = pick % letters.length;
      const letter = choose(letters, k);
      const first = choose(placed, k);

      const { answer, reads, steps } = yield* w.reads(runner.msg(letter));

      expect(answer).toEqual({ _tag: "accepted", rev: first.rev, pos: first.pos });
      expect(reads).toEqual([first.rev - 1, last]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L4: a resend with another body is refused id_reused, steps nothing, and reads its inbox once",
  { ...Seeded, body: Arbitrary.schema(Body) },
  ({ bodies, pick, body }) =>
    Effect.gen(function* () {
      const { w, letters, placed, runner } = yield* seeded(bodies);
      const k = pick % letters.length;
      const letter = choose(letters, k);
      const first = choose(placed, k);
      const changed = body === letter.envelope.input.body ? `${body}!` : body;

      const { answer, reads, steps } = yield* w.reads(
        runner.msg(delivery(letter.id, k + 1, changed, letter.envelope.by)),
      );

      expect(answer).toEqual({ _tag: "refused", reason: "id_reused" });
      expect(reads).toEqual([first.rev - 1]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L5: a resend with another writer is refused id_reused, steps nothing, and reads its inbox twice",
  { ...Seeded, change: Arbitrary.schema(Schema.Literals(["by", "for"])) },
  ({ bodies, pick, change }) =>
    Effect.gen(function* () {
      const { w, letters, placed, runner, last } = yield* seeded(bodies);
      const k = pick % letters.length;
      const letter = choose(letters, k);
      const first = choose(placed, k);

      const { answer, reads, steps } = yield* w.reads(
        runner.msg(delivery(letter.id, k + 1, letter.envelope.input.body, other(change))),
      );

      expect(answer).toEqual({ _tag: "refused", reason: "id_reused" });
      expect(reads).toEqual([first.rev - 1, last]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L6: a placing whose first read finds nothing still answers that placing, and reads rev - 1 again: 3 reads",
  {
    bodies: Seeded.bodies,
    past: Arbitrary.schema(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 6 }))),
    body: Arbitrary.schema(Body),
  },
  ({ bodies, past, body }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const letters = Arr.map(bodies, (b, i) => delivery(letterId(i + 1), i + 1, b, OWNER));
      const placed = [];

      for (const d of letters) {
        placed.push(yield* w.seed(d));
      }

      const last = Math.max(...Arr.map(placed, (p) => p.rev));
      // A placing past the inbox's end: a read at rev - 1 finds no letter.
      const ghost = { id: "letter_ghost", rev: last + past, pos: placed.length + past };
      const runner = yield* w.open([...placed, ghost]);

      const { answer, reads, steps } = yield* w.reads(runner.msg(delivery(ghost.id, 99, body, OWNER)));

      expect(answer).toEqual({ _tag: "accepted", rev: ghost.rev, pos: ghost.pos });
      expect(reads).toEqual([ghost.rev - 1, last, ghost.rev - 1]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L7: a placing whose first read finds another letter answers that placing, with no id_reused, in 2 reads",
  {
    bodies: Arbitrary.schema(Schema.Array(Body).check(Schema.isMinLength(2), Schema.isMaxLength(12))),
    a: Seeded.pick,
    b: Seeded.pick,
    change: Arbitrary.schema(Schema.Literals(["by", "for"])),
  },
  ({ bodies, a, b, change }) =>
    Effect.gen(function* () {
      const w = yield* world();
      const ia = a % bodies.length;
      // B is any other letter, written by another writer.
      const ib = (ia + 1 + (b % (bodies.length - 1))) % bodies.length;
      const letters = Arr.map(bodies, (body, i) =>
        delivery(letterId(i + 1), i + 1, body, i === ib ? other(change) : OWNER),
      );
      const placed = [];

      for (const d of letters) {
        placed.push(yield* w.seed(d));
      }

      const last = Math.max(...Arr.map(placed, (p) => p.rev));
      const atB = choose(placed, ib);
      // A's placing names B's rev, which the runner itself never writes.
      const runner = yield* w.open(Arr.map(placed, (p, i) => (i === ia ? { ...atB, id: p.id } : p)));

      const { answer, reads, steps } = yield* w.reads(runner.msg(choose(letters, ia)));

      expect(answer).toEqual({ _tag: "accepted", rev: atB.rev, pos: atB.pos });
      expect(reads).toEqual([atB.rev - 1, last]);
      expect(steps).toBe(0);
    }),
  options,
);

it.effect.prop(
  "L11: a letter an earlier life placed at another rev is read again at this life's own placing, and answers that placing",
  // Generator (j): seeded letters; an earlier life's placing for a new letter at one of their revs;
  // the letter then arrives after the open, so this life places it at a later rev.
  { ...Seeded, body: Arbitrary.schema(Body) },
  ({ bodies, pick, body }) =>
    Effect.gen(function* () {
      expect(EARLIER).not.toBe(PID);
      const { w, placed, runner, last } = yield* seeded(bodies);
      const atX = choose(placed, pick);
      const letter = delivery("letter_late", 99, body, OWNER);
      yield* w.earlier({ id: letter.id, rev: atX.rev, pos: atX.pos });
      const atY = yield* w.seed(letter);

      const { answer, reads, steps } = yield* w.reads(runner.msg(letter));

      // msg checks the earlier life's placing at X; the catch-up folds the letter and this life places
      // it at Y, so accept's placing differs and its letter is read again there.
      expect(answer).toEqual({ _tag: "accepted", rev: atY.rev, pos: atY.pos });
      expect(reads).toEqual([atX.rev - 1, last, atY.rev - 1]);
      expect(steps).toBe(0);
    }),
  options,
);
