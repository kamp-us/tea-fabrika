// What the sync laws share: both programs in the real process registry over one Ledger in memory, a provider that a law answers for, and
// a model that says from the moves alone what is owed.
import * as updates from "@kalfa/fabrika/tickets/pending_updates";
import * as local from "@kalfa/fabrika/tickets/providers/local";
import * as log from "@kalfa/fabrika/tickets/sync_log";
import type { Link, Receipt, Update, Why } from "@kalfa/fabrika/tickets/sync_log";
import { EntryId, Ledger, RemoteLedger, Revision } from "@kalfa/ledger";
import * as Memory from "@kalfa/ledger/memory";
import { ProgramVersion } from "@kalfa/os/version";
import { Process, Program } from "@kalfa/program";
import { JournalLedger, ProcessLedger, SupervisorLedger } from "@kalfa/program/ledger";
import {
  Deferred,
  Duration,
  Effect,
  Exit,
  Fiber,
  Layer,
  Result,
  Schema,
  Scope,
  Stream,
} from "effect";
import { TestClock } from "effect/testing";

import { connectCriteria, proof, verified } from "./Criteria.test-support.ts";
import { bindLocal, type localBoard } from "./LocalBoard.ts";
import type { MayPublish } from "./TicketSync.ts";
import { key, memory, plan, project, request, world } from "./Tracker.test-support.ts";
import { TicketAdmission, tracker } from "./Tracker.ts";
import { member, operations } from "./Work.test-support.ts";

type Update = typeof Update.Type;
type Receipt = typeof Receipt.Type;
type Store = Effect.Success<typeof memory>;
export const syncing = "tracker-sync/" + project;
export const provider = Process.Id.make("00000000-0000-4000-8000-0000000000b1");
/** Another process, which a law starts under the name the first one had. */
export const replacement = Process.Id.make("00000000-0000-4000-8000-0000000000b2");
export const pace = {
  look: Duration.seconds(1),
  retry: Duration.minutes(1),
  retryAtMost: Duration.hours(1),
  offerAtMost: 100,
};
export const writer = ProgramVersion.make("c".repeat(64));
const names = {
  updates: Process.Name.make("updates"),
  log: Process.Name.make("log"),
  board: Process.Name.make("board"),
};
type Which = keyof typeof names;
const waiting = Result.getOrThrow(
  Program.bind({ declaration: updates.declaration, implementation: updates.implementation }),
);
const settling = Result.getOrThrow(
  Program.bind({ declaration: log.declaration, implementation: log.implementation }),
);

const applying = Result.getOrThrow(
  Program.bind({ declaration: local.declaration, implementation: local.implementation }),
);
/** The real local provider, for a law that starts it beside the two. The script then holds it as its provider. */
export interface Local {
  readonly board: Effect.Success<ReturnType<typeof localBoard>>;
  readonly mayPublish: MayPublish;
}

/** The outside ticket this provider gives a ticket. */
export const linkOf = (ticket: number, by: string = provider): typeof Link.Type => ({
  provider: by,
  id: "outside-" + ticket,
  address: "board/" + ticket,
});
export const receiptOf = ({ id, ticket, revision }: Update, by: string = provider): Receipt => ({
  id: "receipt-" + id,
  update: id,
  revision,
  link: linkOf(ticket, by),
  at: 7,
});

/** One change as a law's moves made it. The model never reads a row. */
interface Owed {
  readonly kind: "create" | "edit" | "criterion";
  readonly id: string;
  readonly ticket: number;
  readonly revision: number;
  readonly line?: { readonly criterion: number; readonly opening: number };
}
/** The update a change must go out as. */
export const updateFor = ({ kind, line, ...at }: Owed, by: string = provider): Update =>
  kind === "create"
    ? { _tag: "create", ...at, provider: by }
    : line
      ? { _tag: "criterion", ...at, link: linkOf(at.ticket, by), ...line }
      : { _tag: "edit", ...at, link: linkOf(at.ticket, by) };

const kinds = ["file", "assign", "plan", "add", "reword", "settle", "meet"] as const;
/** A drawn move: what to do, on which of the tickets and lines there are then. */
export const Move = Schema.Struct({
  kind: Schema.Literals(kinds),
  at: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 59 })),
});
/** A change of a ticket that is not a new one. */
export const Later = Schema.Struct({
  kind: Schema.Literals(["assign", "plan", "add", "reword", "settle", "meet"]),
  at: Move.fields.at,
});
interface Line {
  opening: number;
  version: number;
  words: string;
  open: boolean;
}
interface Ticket {
  revision: number;
  assignments: number;
  assigned: boolean;
  readonly lines: Line[];
}

export const bench = Effect.fnUntraced(function* (given?: Store) {
  const env = yield* world(false);
  const store = given ?? (yield* memory);
  const api = connectCriteria(env, store);
  const work = operations(env, store);
  const { computer } = env.origin;
  const owed: Owed[] = [];
  const tickets: Ticket[] = [];
  let count = 0;

  const file = Effect.fnUntraced(function* (lines = 1) {
    const local = "move-" + ++count;
    const words = Array.from({ length: lines }, (_, n) => "line " + n);
    yield* api.fileTicket(request(local), { title: "Help", body: "secret", criteria: words });
    tickets.push({
      revision: 1,
      assignments: 1,
      assigned: false,
      lines: words.map((each) => ({ opening: 1, version: 1, words: each, open: true })),
    });
    const id = key(request(local));
    const made: Owed = { kind: "create", id, ticket: tickets.length, revision: 1 };
    owed.push(made);
    return made;
  });
  /** Makes one saved change of a ticket, one its state allows, and says what the provider owes for it. */
  const change = Effect.fnUntraced(function* ({ kind, at }: typeof Move.Type) {
    if (kind === "file" || !tickets.length) return yield* file((at % 2) + 1);
    const ticket = (at % tickets.length) + 1;
    const model = tickets[ticket - 1]!;
    const local = "move-" + ++count;
    const criterion = (at % model.lines.length) + 1;
    const line = model.lines[criterion - 1]!;
    const target = { ticket, criterion, opening: line.opening };
    let moved: Owed["line"];
    if (kind === "assign") {
      const { assigned, assignments: assignmentVersion } = model;
      const on = {
        ticket,
        expected: { assignmentVersion, ...(assigned ? { assignee: member } : {}) },
      };
      yield* work.edit(
        local,
        assigned ? { _tag: "unassign", ...on } : { _tag: "assign", ...on, assignee: member },
      );
      model.assigned = !assigned;
      model.assignments++;
    } else if (kind === "plan") {
      yield* api.record(request(local), ticket, model.revision, plan(local));
    } else if (kind === "add") {
      yield* api.edit(local, { _tag: "add", ticket, expected: model.revision, words: local });
      model.lines.push({ opening: 1, version: 1, words: local, open: true });
      moved = { criterion: model.lines.length, opening: 1 };
    } else {
      if (kind === "reword") {
        yield* api.edit(local, { _tag: "reword", ...target, version: line.version, words: local });
        line.opening++;
        line.version++;
        line.words = local;
        line.open = true;
      } else if (!line.open) {
        yield* api.reopen(local, target);
        line.opening++;
        line.open = true;
      } else {
        const evidence = { ...proof(target, local), version: line.version };
        yield* kind === "meet"
          ? api.meet(local, target, evidence, verified(evidence, line.words))
          : api.drop(local, target);
        line.open = false;
      }
      moved = { criterion, opening: line.opening };
    }
    const made: Owed = {
      kind: moved ? "criterion" : "edit",
      id: key(request(local)),
      ticket,
      revision: ++model.revision,
      ...(moved ? { line: moved } : {}),
    };
    owed.push(made);
    return made;
  });

  const rowsOf = (stream: string) =>
    Effect.orDie(Stream.runCollect(store.ledger.read(stream, Revision.make(0))));
  /** The saved sync facts. */
  const facts = Effect.map(rowsOf(syncing), (rows) =>
    rows.map(({ body }) => Schema.decodeUnknownSync(Row)(body)),
  );
  /** How many rows the whole Ledger holds. */
  const size = Effect.gen(function* () {
    const streams = yield* Effect.forEach(
      ["processes/", "journal/", "inbox/", "tracker", "os/"],
      (prefix) => Stream.runCollect(store.ledger.streams(prefix)),
    );
    return (yield* Effect.forEach(streams.flat(), rowsOf)).flat().length;
  }).pipe(Effect.orDie);
  const standings = store.ledger
    .transaction((tx) => store.host.sync.standings(tx, { project, computer }))
    .pipe(Effect.flatMap(Effect.fromResult));
  const standing = (id: string) =>
    Effect.map(standings, (all) => all.find((each) => each.id === id)!.standing);

  /** The names of the processes a law starts besides the first two. */
  const others = new Map<string, typeof Process.Name.Type>();
  let board: typeof Process.Id.Type | undefined;
  /** One life of the project. It ends with `close`, and the next one opens on the same rows. */
  const open = Effect.fnUntraced(function* ({
    by = provider,
    at = pace,
    wrap = (ledger) => ledger,
    local: provided,
  }: {
    readonly by?: typeof Process.Id.Type;
    readonly at?: typeof pace;
    /** What the hosts' own calls reach, for a law that stops them. */
    readonly wrap?: (ledger: Ledger["Service"], which: Which) => Ledger["Service"];
    readonly local?: Local;
  } = {}) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const boardStarted = yield* Deferred.make<typeof Process.Id.Type>();
    const guard: ProcessLedger.InstallationGuard = {
      claim: () => Effect.die("unexpected child"),
      forJob: (owner, parked) => ({
        owner,
        parked,
        begin: () => Effect.succeed(true),
        unsaved: () => Effect.succeed("failed"),
        timer: () => Effect.succeed({}),
        input: () => Effect.succeed(true),
        retry: () => Effect.succeed(true),
        handoff: () => Effect.succeed(true),
      }),
    };
    const host = <A, E>(
      which: Which,
      delivery: Program.DeliveryId,
      use: (origin: Origin) => Effect.Effect<A, E, Ledger>,
    ) =>
      Effect.gen(function* () {
        const process = yield* ProcessLedger.Recipient;
        if (!process) return yield* Effect.die("no process");
        const name = others.get(process) ?? names[which];
        // An open step runs again before this life starts its first `local`, so it waits for that one, and the project opens meanwhile.
        const provider = provided
          ? (board ?? (yield* Effect.andThen(ProcessLedger.parked, Deferred.await(boardStarted))))
          : by;
        return yield* use({ project, computer, process, name, delivery, writer, provider });
      }).pipe(Effect.provideService(Ledger, wrap(store.ledger, which)), Effect.orDie);
    const registry = yield* ProcessLedger.recoverOn(store.ledger, {
      programs: [waiting, settling, applying],
      place: computer,
      guard,
    }).pipe(
      Effect.provideService(updates.PendingUpdates, {
        contract: updates.pending,
        call: (input) =>
          host("updates", input.id, (origin) =>
            Effect.flatMap(store.host.sync.bindPending(origin, at), (bound) => bound.call(input)),
          ),
      }),
      Effect.provideService(log.SyncLog, {
        contract: log.log,
        call: (input) =>
          host("log", input.id, (origin) =>
            Effect.flatMap(store.host.sync.bindLog(origin), (bound) => bound.call(input)),
          ),
      }),
      Effect.provideService(local.ApplyLocal, {
        contract: local.local,
        call: (input) =>
          host("board", input.id, ({ provider: _provider, ...origin }) =>
            provided
              ? Effect.flatMap(
                  bindLocal(store.host.sync, provided.board, origin, provided.mayPublish),
                  (bound) => bound.call(input),
                )
              : Effect.never,
          ),
      }),
      Effect.provide(Layer.merge(JournalLedger.layer(), SupervisorLedger.layer)),
      Effect.provideService(RemoteLedger, store.ledger),
      Scope.provide(scope),
    );
    /** Starts a program under this name. Asked again with the same id, it gives the process it started then. */
    const start = Effect.fnUntraced(function* (
      which: Which,
      name = names[which],
      id: string = name,
    ) {
      const program = { updates: waiting, log: settling, board: applying }[which];
      const started = yield* registry.start({ name, program }, { id });
      if (started._tag !== "started" || !started.id) return yield* Effect.die(started);
      if (name !== names[which]) others.set(started.id, name);
      return started.id;
    }, Effect.orDie);
    if (provided) {
      board = yield* start("board");
      yield* Deferred.succeed(boardStarted, board);
    }
    yield* start("updates");
    yield* start("log");
    return {
      start,
      /** Starts a second process of `pending_updates` beside the first, as a new start of its script does. */
      another: (name: typeof Process.Name.Type) => start("updates", name),
      /** Ends a process for good, with the five seconds it gives an open step. */
      end: Effect.fnUntraced(function* (name: typeof Process.Name.Type) {
        const ending = yield* Effect.forkChild(
          registry.terminateChild(name, { id: "end-" + name }),
        );
        yield* TestClock.adjust("6 seconds");
        yield* Fiber.join(ending);
      }, Effect.orDie),
      /** The process that is the local provider. */
      board,
      apply: (update: Update, id = "apply-" + ++count) =>
        registry.send(names.board, { _tag: "apply", data: { update } }, { id }).pipe(Effect.orDie),
      confirm: (update: Update, receipt: Receipt, id = "confirm-" + ++count, to = names.log) =>
        registry
          .send(to, { _tag: "confirm", data: { update, receipt } }, { id })
          .pipe(Effect.orDie),
      fail: (update: Update, why: typeof Why.Type, id = "fail-" + ++count, to = names.log) =>
        registry
          .send(to, { _tag: "record_failure", data: { update, why } }, { id })
          .pipe(Effect.orDie),
      close: Scope.close(scope, Exit.void),
    };
  });
  /** What a program told, over all its lives. */
  const events = Effect.fnUntraced(function* (which: Which, name = names[which]) {
    const [first] = yield* rowsOf(ProcessLedger.streamOf(name));
    const { journal } = Schema.decodeUnknownSync(Schema.Struct({ journal: Schema.String }))(
      first!.body,
    );
    return (yield* rowsOf("journal/" + journal)).flatMap(({ body }) => {
      const saved = decodeStep(body);
      return Result.isSuccess(saved) ? (saved.success.record.msg.value.events ?? []) : [];
    });
  });
  /** Every update that left, in order. */
  const sent = Effect.map(events("updates"), (all) =>
    all.flatMap(({ name, data }) => (name === "pending" ? [decodeSent(data).update] : [])),
  );
  /** The provider's own host saves what its provider did. */
  const answer = (
    update: Update,
    outcome: Parameters<Store["host"]["sync"]["recordAnswer"]>[2],
    by = provider,
    step = "answer-" + ++count,
  ) => {
    const name = Process.Name.make("board");
    const delivery = Program.DeliveryId.make(step);
    return store.host.sync
      .recordAnswer({ project, computer, process: by, name, delivery, writer }, update, outcome)
      .pipe(Effect.provideService(Ledger, store.ledger));
  };
  /** The provider applies an update, saves its answer, and the event reaches the log. */
  const apply = Effect.fnUntraced(function* (app: Life, update: Update, by = provider) {
    const receipt = receiptOf(update, by);
    yield* answer(update, { _tag: "applied", receipt }, by);
    yield* app.confirm(update, receipt);
    return receipt;
  });
  type Life = Effect.Success<ReturnType<typeof open>>;
  return {
    env,
    store,
    api,
    owed,
    file,
    change,
    open,
    events,
    sent,
    answer,
    apply,
    facts,
    size,
    standing,
    standings,
    rowsOf,
    computer,
    names,
  };
});
type Origin = Parameters<Store["host"]["sync"]["bindPending"]>[0];
const Row = Schema.Struct({
  _tag: Schema.String,
  update: Schema.Unknown,
  step: Schema.Struct({ process: Process.Id, delivery: EntryId, at: Schema.Int }),
});
const decodeSent = Schema.decodeUnknownSync(updates.pending.events.pending);
const Event = Schema.Struct({ _tag: Schema.String, name: Schema.String, data: Schema.JsonObject });
const decodeStep = Schema.decodeUnknownResult(
  Schema.Struct({
    record: Schema.Struct({
      msg: Schema.Struct({
        _tag: Schema.Literal("step_ok"),
        value: Schema.Struct({ events: Schema.optionalKey(Schema.Array(Event)) }),
      }),
    }),
  }),
);
/** Ends the host of one program at its first save, just before the save is kept or just after. */
export const cut = (which: Which, moment: "before" | "after") => {
  let done = false;
  return (ledger: Ledger["Service"], by: string) =>
    by !== which
      ? ledger
      : Ledger.of({
          ...ledger,
          transaction: (step) =>
            Effect.suspend(() => {
              if (done) return ledger.transaction(step);
              let saving = false;
              return ledger
                .transaction((tx) =>
                  step({
                    ...tx,
                    append: (...entry) => {
                      saving = true;
                      if (moment === "before") throw new Error("stopped");
                      return tx.append(...entry);
                    },
                  }),
                )
                .pipe(
                  Effect.exit,
                  Effect.flatMap((ended) => {
                    if (!saving) return ended;
                    done = true;
                    return Effect.never;
                  }),
                );
            }),
        });
};
/** A store whose own guard a law can open, to put a row there that only a fault could write. */
export const unguarded = Effect.gen(function* () {
  const host = tracker();
  const door = { open: false };
  const admission = TicketAdmission.of({
    admit: (...entry) => (door.open ? Result.void : host.admission.admit(...entry)),
  });
  const ledger = yield* Ledger.pipe(
    Effect.provide(
      Memory.layer(undefined, [TicketAdmission]).pipe(
        Layer.provide(Layer.succeed(TicketAdmission, admission)),
      ),
    ),
  );
  return { store: { ledger, host }, door };
});
/** One look, and time for every step it leads to: many of them hand over to each other without the clock. */
export const tick = Effect.andThen(
  TestClock.adjust("1 second"),
  Effect.repeat(Effect.yieldNow, { times: 300 }),
);
export type Bench = Effect.Success<ReturnType<typeof bench>>;
export type Life = Effect.Success<ReturnType<Bench["open"]>>;
/** Opens the project while nobody moves the clock. A wait that holds it up is cut off by the machine's own clock. */
export const reopen = (b: Bench, options?: Parameters<Bench["open"]>[0]) =>
  Effect.raceFirst(
    b.open(options),
    TestClock.withLive(Effect.sleep("3 seconds")).pipe(
      Effect.andThen(Effect.die(new Error("the project never opened"))),
    ),
  );
