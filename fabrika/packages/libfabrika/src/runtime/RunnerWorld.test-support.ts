// The resend world of ticket 2753, moved here in ticket 2852 so more than one law file runs it: a real
// runner, mailbox, checkpoint and in-memory SQLite, with the real ledger inside a Recorder. The
// default world refuses a fresh letter at the door; `append: "send"` puts it in the inbox.
import { DatabaseSync } from "node:sqlite";

import { Machine } from "@demlik/tea/effect";
import { Recorder } from "@kampus/vitest";
import { Context, Effect, Function, Layer, Option, Result, Schema, Stream } from "effect";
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
import type { Accounting } from "../processes/Quotas.ts";
import { mailChunk } from "../settings/Declarations.ts";
import type { Sql } from "../Sql.ts";
import { Archive } from "../telemetry/Archive.ts";
import { RecordManager } from "../telemetry/Records.ts";
import { SpanSink } from "../telemetry/Sink.ts";
import {
  Alarm,
  CheckedWriter,
  type Incoming,
  type Loaded,
  ProgramLoader,
  Recording,
  WatcherManager,
} from "./Entry.ts";
import { workerExecution } from "./Execution.ts";
import { Supervision } from "./internal/supervisor.ts";
import { Step, stepper } from "./Program.ts";
import { recoveryStore } from "./RecoveryStore.ts";
import { ProgramRunner } from "./Runner.ts";
import { type Before, StepFault } from "./StepFault.ts";

/** The key of each Msg and answer these laws write or expect, made by a schema. */
const Tag = Schema.TaggedUnion({
  save: {},
  put: {},
});

export const PID = Effect.runSync(processId);

/** An earlier life of the same name, with its own process id. */
export const EARLIER = Effect.runSync(processId);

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

export const OWNER = Writer.cases.person.make({ key: "SHA256:fixture", for: "person-test" });

/** Another writer: its key, or the person it writes for, differs from the owner's. */
export const other = (change: "by" | "for") =>
  change === "by"
    ? Writer.cases.person.make({ key: "SHA256:other", for: OWNER.for })
    : Writer.cases.person.make({ key: OWNER.key, for: "person-other" });

type Person = typeof OWNER;

const inputId = (n: number) =>
  Schema.decodeUnknownSync(InputId)(`input_0000000000e008${Str.padStart(12, "0")(n.toString(16))}`);

export const letterId = (n: number) => `letter_${n}`;

/** A letter as the door hands it to the runner. */
export const delivery = (id: string, n: number, body: string, by: Person) => ({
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
 * How a world is made: `append` is what the door does with a fresh letter, `die` (the default) for
 * laws that send none or `send` to put it in the inbox. `wrap` wraps the runner's own `Sql`, so a law
 * can count what it is sent. `before` is the trusted step hook, run before every supervised step.
 * `refuseFold` is the 0-based fold call that answers `refused`, as a worker's program may; every
 * other fold folds.
 */
type Options = {
  readonly append?: "die" | "send";
  readonly wrap?: (sql: Sql) => Sql;
  readonly before?: (input: Before) => Effect.Effect<void>;
  readonly refuseFold?: number;
};

/**
 * A runner over a recorded ledger, with its inbox seeded by `seed` and its placings saved before it
 * opens. `steps` counts every fresh step the program takes.
 */
export const world = Effect.fnUntraced(function* (options: Options = {}) {
  const sql = (options.wrap ?? Function.identity)(nodeSql(yield* memory));
  const recovery = { sql, name: NAME, capacity: 1024 ** 3 };
  const managerSql = nodeSql(yield* memory);
  const quiet = Layer.succeed(Doorbell, { ring: () => Effect.void });
  const pure = yield* Effect.fromResult(stepper(program));
  const count = { steps: 0, folds: 0 };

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
    fold: async (model, msg) =>
      count.folds++ === options.refuseFold
        ? Step.cases.refused.make({ reason: "planted" })
        : pure.fold(model, msg),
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

  const loaded: Loaded = {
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
  };

  const dependencies = Layer.mergeAll(
    Mailbox.layer,
    ProcessStore.layer(sql, { process: PID }),
    Layer.succeed(ProgramLoader, { load: () => Effect.succeed(loaded) }),
    Layer.succeed(Alarm, { set: () => Effect.void }),
    Layer.succeed(WatcherManager, { publish: () => Effect.void }),
    Layer.succeed(Recording, { flush: Effect.void }),
    options.before === undefined
      ? Layer.empty
      : Layer.succeed(StepFault, { before: options.before }),
    Layer.effect(
      CheckedWriter,
      Mailbox.useSync((mailbox) => ({
        sign: () => Effect.die("no write declared"),
        append:
          options.append === "send"
            ? (i: Incoming) =>
                mailbox.send(NAME, i.id, i.envelope.input, {
                  by: i.envelope.by.key,
                  for: i.envelope.by.for,
                  sentAt: i.sentAt,
                  seen: i.seen,
                  parent: i.envelope.id,
                  traceId: i.span.traceId,
                  build: BUILD,
                })
            : () => Effect.die("these laws send no fresh letter"),
        commit: () => Effect.die("no write declared"),
        own: () => Effect.die("no write declared"),
      })),
    ).pipe(Layer.provide(Mailbox.layer)),
  ).pipe(Layer.provideMerge(base));

  const manager = Layer.effectDiscard(
    ProcessManager.use((m) =>
      m.start(
        Start.cases.first.make({
          id: "boot:counter:1",
          name: NAME,
          code: { program: "counter", hash: BUILD },
        }),
        {
          by: "SHA256:brain",
          for: "brain",
          sentAt: "2026-11-08T00:00:00Z",
          seen: 0,
          parent: null,
          traceId: TRACE,
          build: BUILD,
        },
      ),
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

  /** Builds a fresh runner over the same rows, without seeding or opening it. */
  const cold = Effect.fnUntraced(function* (measured?: {
    readonly accounting: Accounting;
    readonly loadHash: (requestedBuild: string | undefined) => string;
  }) {
    const initial = { id: PID, name: NAME, program: "counter", build: BUILD, owner: OWNER };
    const layer =
      measured === undefined
        ? ProgramRunner.layer(initial, { recovery, chunk: mailChunk.default })
        : ProgramRunner.withLoader(
            initial,
            {
              load: (_name, build) =>
                Effect.sync(() => ({ ...loaded, hash: measured.loadHash(build) })),
            },
            {
              recovery: { ...recovery, accounting: measured.accounting },
              chunk: mailChunk.default,
            },
          );
    const built = yield* Layer.build(layer.pipe(Layer.provide(Layer.succeedContext(context))));

    return Context.get(built, ProgramRunner);
  });

  /** Saves the placings as accepted, then opens a runner, which folds every saved letter. */
  const open = Effect.fnUntraced(function* (
    placed: ReadonlyArray<{ id: string; rev: number; pos: number }>,
  ) {
    yield* store.save(
      { saved: { v: 1, build: BUILD, model: { count: 0 }, after: 0 }, turn: null, cmds: [] },
      placed,
    );

    const runner = yield* cold();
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
    yield* life.save(
      { saved: { v: 1, build: BUILD, model: { count: 0 }, after: 0 }, turn: null, cmds: [] },
      [placing],
    );
  });

  /** The name's current process state, as its manager reads it: `ended` keeps its exit reason. */
  const state = Context.get(context, ProcessManager)
    .status(NAME)
    .pipe(Effect.map((status) => status.state));

  /** The ids of every letter in the inbox, in order. */
  const inbox = Stream.runCollect(mailbox.receive(NAME, 0)).pipe(
    Effect.map(Arr.map((letter) => letter.id)),
  );

  const savedRecovery = recoveryStore(sql, { ...recovery, schema: Supervision }).load;
  const savedJournal = savedRecovery.pipe(Effect.map((saved) => saved?.journal._tag));

  return { seed, open, cold, reads, earlier, inbox, state, savedJournal, savedRecovery };
});
