// What the inbox laws share: a memory ledger that lists Program's live-name admission, a stand-in `RemoteLedger` over it that counts the reads of
// each inbox, runs a hook between a sender's read of the facts and its append, drops or delays the wakes of an inbox and fails one call, a
// place of processes over it with the services every law needs, made-up programs that note what each step read, and the plan's generators.
// Every helper runs in memory on every pull request: no host, no port, no disk.
import {
  AdmissionRefused,
  BadRow,
  EntryId,
  LedgerMiddleware,
  type NewEntry,
  RemoteLedger,
  Revision,
  StorageFailed,
  Unreachable,
} from "@kalfa/ledger";
import * as MemoryLedger from "@kalfa/ledger/memory";
import {
  Arbitrary,
  Cause,
  Context,
  Effect,
  Exit,
  Fiber,
  Layer,
  Option,
  Queue,
  Redacted,
  Schema,
  Stream,
} from "effect";
import { Base64Url } from "effect/encoding";
import { TestClock } from "effect/testing";

import { peek } from "./Facts.test-support.ts";
import { Journal, Process, Program, type Supervisor } from "./index.ts";
import { registries } from "./internal/registry.ts";
import { InboxLedger, JournalLedger, ProcessLedger } from "./ledger.ts";
import {
  between,
  calm,
  kid,
  Lab,
  makeLab,
  nameOf,
  notesOf,
  open,
  Poke,
  pick,
  policyOf,
  send,
  settle,
  until,
  untilEffect,
} from "./Process.test-support.ts";
import { gatedPolicy } from "./Send.test-support.ts";
import { SupervisorMemory } from "./SupervisorMemory.ts";

type Service = RemoteLedger["Service"];

/** The shared seed: a fixed seed makes a red run repeat. */
const SEED = 214301;

export { between, pick };

// ---- the ledger

/** One memory ledger with Program's live-name admission in its list, built in the law's scope. */
export const admittingLedger = Effect.map(
  Layer.build(
    MemoryLedger.layer(undefined, [InboxLedger.LiveNameAdmission]).pipe(
      Layer.provide(InboxLedger.admission),
    ),
  ),
  (built) => Context.get(built, RemoteLedger),
);

/** Every entry of a stream, oldest first. */
export const entriesOf = (ledger: Service, stream: string) =>
  Stream.runCollect(ledger.read(stream, Revision.make(0))).pipe(Effect.orDie);

/** Every entry of a process's inbox, oldest first. */
export const inboxOf = (ledger: Service, name: string) =>
  entriesOf(ledger, InboxLedger.streamOf(nameOf(name)));

// ---- the stand-in

/** A failure the stand-in gives. */
type FailureTag = "Unreachable" | "StorageFailed" | "BadRow";

export const FAILURES: ReadonlyArray<FailureTag> = ["Unreachable", "StorageFailed", "BadRow"];

export const failureOf = (tag: FailureTag) => {
  const cause = Redacted.make("the stand-in's failure");

  switch (tag) {
    case "Unreachable":
      return new Unreachable({ cause });
    case "StorageFailed":
      return new StorageFailed({ cause });
    case "BadRow":
      return new BadRow({ cause });
  }
};

/** How the wakes of an inbox go: as the ledger gives them, never, only after `late`, or a failure on the first wait. */
export type Wakes =
  | { readonly _tag: "given" }
  | { readonly _tag: "never" }
  | { readonly _tag: "late"; readonly after: `${number} millis` }
  | { readonly _tag: "failOnce" };

/** One call the stand-in fails once: which call, on which kind of stream, and with what. */
interface Fault {
  readonly call: "read" | "append" | "wait";
  readonly kind: "inbox" | "processes";
  readonly failure: FailureTag | "OtherAdmission";
}

const isRefused = Schema.is(AdmissionRefused);

const kindOf = (stream: string): "inbox" | "processes" | "other" =>
  stream.startsWith("inbox/") ? "inbox" : stream.startsWith("processes/") ? "processes" : "other";

/**
 * A stand-in over `ledger`: it counts the reads of each inbox, runs the armed hook once right after a read of `processes/<name>` answered and
 * before the next append, gives the wakes of every inbox as `wakes` says, and fails the calls `fault` names. Everything else passes through.
 */
const standIn = (ledger: Service, options: { readonly wakes?: Wakes } = {}) => {
  const inboxReads: Array<{ readonly stream: string; readonly after: number }> = [];
  const waits: Array<string> = [];
  let hook: { readonly name: string; readonly run: Effect.Effect<void> } | undefined;
  let fault: Fault | undefined;
  let failedWaits = 0;

  const faulty = (call: Fault["call"], stream: string) => {
    const armed = fault;

    if (armed === undefined || armed.call !== call || armed.kind !== kindOf(stream)) {
      return undefined;
    }

    fault = undefined;

    return armed.failure === "OtherAdmission"
      ? new AdmissionRefused({ admission: "app/Other", reason: "the other admission says no" })
      : failureOf(armed.failure);
  };

  const service = RemoteLedger.of({
    ...ledger,
    read: (stream, after, readOptions) =>
      Stream.unwrap(
        Effect.gen(function* () {
          if (kindOf(stream) === "inbox") {
            inboxReads.push({ stream, after });
          }

          const failure = faulty("read", stream);

          if (failure !== undefined) {
            return isRefused(failure) ? Stream.die(failure) : Stream.fail(failure);
          }

          const entries = yield* Stream.runCollect(ledger.read(stream, after, readOptions));
          const armed = hook;

          if (armed !== undefined && stream === `processes/${armed.name}`) {
            hook = undefined;
            yield* armed.run;
          }

          return Stream.fromIterable(entries);
        }),
      ),
    append: (stream, id, entry, appendOptions) =>
      Effect.suspend(() => {
        const failure = faulty("append", stream);

        return failure === undefined
          ? ledger.append(stream, id, entry, appendOptions)
          : Effect.fail(failure);
      }),
    wait: (stream, after) =>
      Effect.suspend(() => {
        const failure = faulty("wait", stream);

        if (failure !== undefined) {
          return isRefused(failure) ? Effect.die(failure) : Effect.fail(failure);
        }

        if (kindOf(stream) !== "inbox") {
          return ledger.wait(stream, after);
        }

        waits.push(stream);

        const wakes = options.wakes ?? { _tag: "given" };

        switch (wakes._tag) {
          case "given":
            return ledger.wait(stream, after);
          case "never":
            return Effect.never;
          case "late":
            return Effect.andThen(Effect.sleep(wakes.after), ledger.wait(stream, after));
          case "failOnce":
            failedWaits += 1;

            return failedWaits === 1
              ? Effect.fail(failureOf("Unreachable"))
              : ledger.wait(stream, after);
        }
      }),
  });

  return {
    service,
    inboxReads,
    waits,
    /** Arms the hook: it runs once, right after the next read of `processes/<name>` answered. */
    arm: (name: string, run: Effect.Effect<void>) => {
      hook = { name, run };
    },
    armed: () => hook !== undefined,
    /** Fails the next call of this kind on this kind of stream, once: with `Unreachable` unless told. */
    failNext: (
      call: Fault["call"],
      kind: Fault["kind"],
      failure: Fault["failure"] = "Unreachable",
    ) => {
      fault = { call, kind, failure };
    },
  };
};

// ---- a place over the ledger

/** The settings a law gives its place, as text. */
interface PlaceSettings {
  readonly recheck?: string;
  readonly answer?: string;
}

/**
 * A place of processes over `ledger`, built in the law's scope: the memory journal, or the journal on the ledger when `journal` says so, the
 * memory records, a lab, and the ledger as the `RemoteLedger` the programs may use. `run` provides them all.
 */
const placeOver = (
  ledger: Service,
  options: PlaceSettings & { readonly place?: string; readonly journal?: "memory" | "ledger" } = {},
) =>
  Effect.gen(function* () {
    const lab = makeLab();
    const remote = Layer.succeed(RemoteLedger, ledger);
    const { place, journal, ...settings } = options;
    const journalLayer =
      journal === "ledger"
        ? JournalLedger.layer().pipe(Layer.provide(remote))
        : Journal.layerMemory;
    const built = yield* Layer.build(
      Layer.mergeAll(
        journalLayer,
        SupervisorMemory.layer,
        lab.layer,
        remote,
        ProcessLedger.layer({ place: Process.Place.make(place ?? "tab-1"), ...settings }).pipe(
          Layer.provide(remote),
        ),
      ),
    );
    const run = <A, E, R extends Process | Journal | Supervisor | Lab | RemoteLedger>(
      effect: Effect.Effect<A, E, R>,
    ) => Effect.provideContext(effect, built);

    return { lab, run, process: Context.get(built, Process), built };
  });

/** A ledger wrapped with Program's stamp, as an app wraps its own. */
const stamped = (ledger: Service) =>
  Effect.map(
    Layer.build(
      LedgerMiddleware.wrapRemote(InboxLedger.Stamp).pipe(
        Layer.provide(InboxLedger.stamp),
        Layer.provide(Layer.succeed(RemoteLedger, ledger)),
      ),
    ),
    (built) => Context.get(built, RemoteLedger),
  );

// ---- the programs

/** How a hearer runs: the lab key it notes under, the label whose first run dies, and the label whose step waits at the gate `<key>/hold`. */
const HearerArgs = Schema.Struct({
  key: Schema.String,
  dieOn: Schema.String,
  holdOn: Schema.String,
});

/** What a hearer noted for one step: the poke's label, the step's delivery id and its metadata. */
interface Heard {
  readonly label: string;
  readonly id: string;
  readonly metadata: unknown;
}

/**
 * A program whose step notes the label, delivery id and metadata it read under `heard/<key>`, after it dies on the first run of `dieOn` and
 * waits at the gate `<key>/hold` on `holdOn`. Each run of a label is counted under `<key>/<label>`.
 */
export const hearer = Program.make("hearer", { args: HearerArgs }).pipe(
  Program.inputs(Poke, function* (poke, { args }) {
    const lab = yield* Lab;
    const step = yield* Program.Step;
    const runs = yield* lab.tick(`${args.key}/${poke.label}`);

    if (poke.label === args.holdOn) {
      yield* lab.note(`${args.key}/entered`, poke.label);
      yield* lab.gate(`${args.key}/hold`);
    }

    if (poke.label === args.dieOn && runs === 1) {
      return yield* Effect.die(new Error("the hearer died on its first run of this label"));
    }

    yield* lab.note(`heard/${args.key}`, {
      label: poke.label,
      id: step.id,
      metadata: step.metadata,
    } satisfies Heard);
  }),
);

/** A hearer, supervised: three restarts, no wait. */
const hearerSupervised = Program.supervise(hearer, { restart: policyOf(3) });

/** The args of a hearer that never dies and never waits. */
export const plain = (key: string) => ({ key, dieOn: "", holdOn: "" });

/** What a hearer noted, in order. */
export const heardOf = (lab: ReturnType<typeof makeLab>, key: string): ReadonlyArray<Heard> =>
  notesOf(lab.bench, `heard/${key}`) as ReadonlyArray<Heard>;

/** Waits until the hearer `key` noted `count` steps. */
export const untilHeard = (lab: ReturnType<typeof makeLab>, key: string, count: number) =>
  until(() => heardOf(lab, key).length >= count, `${key} heard ${count}`, 5_000);

/** What a teller is told: send a poke labelled `label` to `to`. */
export const Tell = Schema.TaggedStruct("tell", { to: Schema.String, label: Schema.String });

/** A program whose step sends one poke to the name its message gives, and notes how the send answered under `told/<label>`. */
export const teller = Program.make("teller").pipe(
  Program.inputs(Tell, function* (tell) {
    const lab = yield* Lab;
    const answer = yield* Process.send(nameOf(tell.to), Poke.make({ label: tell.label })).pipe(
      Effect.as("sent"),
      Effect.catchTag("NoProcess", () => Effect.succeed("NoProcess")),
    );

    yield* lab.note(`told/${tell.label}`, answer);
  }),
);

// ---- (a): inbox runs

/** Who writes one entry: a teller's step, the app's plain send, or a press, a direct append. */
const WRITERS = ["teller:1", "teller:2", "app", "press"] as const;

/** The metadata a press carries: none, a sender slot, a garbage `program` slot, or a trace slot well-formed, malformed or with empty ids. */
const SLOTS = ["none", "sender", "program", "trace", "badTrace", "emptyTrace"] as const;

type Slot = (typeof SLOTS)[number];

/** A well-formed trace slot: a trace id, a span id and the sampled flag. */
export const traceSlot = (n: number) => ({
  traceId: `trace${n.toString(16).padStart(27, "0")}`,
  spanId: `span${n.toString(16).padStart(12, "0")}`,
  sampled: true,
});

/** The metadata of a drawn slot, for the press numbered `n`. */
export const metadataOf = (
  slot: Slot,
  n: number,
  json: Schema.Json,
): Record<string, Schema.Json> => {
  switch (slot) {
    case "none":
      return {};
    case "sender":
      return { sender: json };
    case "program":
      return { program: json };
    case "trace":
      return { trace: traceSlot(n) };
    case "badTrace":
      return { trace: { traceId: n, spanId: [json] } };
    case "emptyTrace":
      return { trace: { traceId: "", spanId: "", sampled: true } };
  }
};

/** (a) 1 to 20 entries for one live process, each from a drawn writer, a press with drawn metadata. */
export const inboxRuns = Arbitrary.array(
  Arbitrary.all({ writer: pick(WRITERS), slot: pick(SLOTS), json: Arbitrary.schema(Schema.Json) }),
  { minLength: 1, maxLength: 20 },
);

/** Appends one press to `name`'s inbox, as a page does: a direct append with a new id. */
export const press = (
  ledger: Service,
  name: string,
  label: string,
  metadata: Record<string, Schema.Json> = {},
) =>
  ledger.append(InboxLedger.streamOf(nameOf(name)), EntryId.make(`press-${label}`), {
    type: "message",
    body: { _tag: "poke", label },
    metadata,
  } satisfies NewEntry);

// ---- (b): target fates

export const FATES = [
  "neverStarted",
  "starting",
  "live",
  "downYes",
  "downNo",
  "owed",
  "normal",
  "shutdown",
  "killed",
  "unsupervisedDefect",
  "ranOut",
  "killedWhileOwed",
  "startedAgain",
] as const;

type Fate = (typeof FATES)[number];

/** What a send to a name of each fate answers once its fate is settled: kept for live and owed, after a yes; refused for the rest. */
export const KEPT: ReadonlySet<Fate> = new Set(["live", "downYes", "owed", "startedAgain"]);

// ---- arranging a fate

/** What a law runs a fate with: its place's process service, its `run` and its lab. */
type Place = Pick<Effect.Success<ReturnType<typeof placeOver>>, "process" | "run" | "lab">;

/** A kid's own label, from the name: its steps note there and its runs are counted there. */
const kidOf = (name: string) => `kid-${name}`;

/** The number of steps the kid under `name` ran, died or not. */
const kidRuns = (lab: ReturnType<typeof makeLab>, name: string) =>
  lab.bench.runs.get(`${kidOf(name)}/step`) ?? 0;

/**
 * Puts the name `name` in the drawn fate on `place`, as a kid program: never started, its init held at a gate, live, down with its policy held
 * at the gate `policy`, owed a restart for ten minutes, ended each way, out of restarts, killed while owed, or ended and started again. `answer`
 * lets the policy of a down name answer; `restart` moves the clock past an owed restart.
 */
export const arrange = (fate: Fate, name: string, place: Place) =>
  Effect.gen(function* () {
    const { process, run, lab } = place;
    const target = nameOf(name);
    const label = kidOf(name);
    const start = (
      program: Parameters<Process["Service"]["startChild"]>[0]["program"],
      over = {},
    ) =>
      run(
        process.startChild(
          { name: target, program, args: calm(label, over), shutdown: "1 second" } as never,
          {
            id: `start-${name}-${lab.bench.runs.size}`,
          },
        ),
      );
    const killStep = Effect.gen(function* () {
      yield* run(send(target, Poke.make({ label: "dies" })));
      yield* until(() => kidRuns(lab, name) >= 1, "the kid's step died", 5_000);
      yield* settle();
    });

    switch (fate) {
      case "neverStarted":
        return;
      case "starting":
        yield* Effect.forkChild(start(kid, { initHold: true }));
        yield* until(
          () => (lab.bench.runs.get(`${label}/init`) ?? 0) >= 1,
          "the init is held",
          5_000,
        );
        return;
      case "live":
        yield* start(kid);
        return;
      case "downYes":
        yield* start(Program.supervise(kid, { restart: gatedPolicy("yes") }), { stepDies: 1 });
        yield* killStep;
        return;
      case "downNo":
        yield* start(Program.supervise(kid, { restart: gatedPolicy("no") }), { stepDies: 1 });
        yield* killStep;
        return;
      case "owed":
        yield* start(Program.supervise(kid, { restart: policyOf(1, "10 minutes") }), {
          stepDies: 1,
        });
        yield* killStep;
        return;
      case "normal": {
        yield* start(kid);

        const mailbox = registries.get(process)?.mailbox(target);

        if (mailbox !== undefined) {
          yield* Queue.end(mailbox);
        }

        yield* untilEffect(run(peek(target)), Option.isNone, "the run ended", 5_000);
        return;
      }
      case "shutdown":
        yield* start(kid);
        yield* run(process.terminateChild(target, { id: `end-${name}` }));
        return;
      case "killed": {
        const answer = yield* start(kid);

        if (answer._tag === "started") {
          yield* run(process.exit(answer.pid, "kill", { id: `kill-${name}` }));
        }

        yield* untilEffect(run(peek(target)), Option.isNone, "the kill landed", 5_000);
        yield* settle();
        return;
      }
      case "unsupervisedDefect":
        yield* start(kid, { stepDies: 1 });
        yield* killStep;
        yield* untilEffect(run(peek(target)), Option.isNone, "the run ended", 5_000);
        return;
      case "ranOut":
        yield* start(Program.supervise(kid, { restart: policyOf(0) }), { stepDies: 1 });
        yield* killStep;
        yield* untilEffect(run(peek(target)), Option.isNone, "the run ended", 5_000);
        yield* settle();
        return;
      case "killedWhileOwed": {
        yield* start(Program.supervise(kid, { restart: policyOf(1, "10 minutes") }), {
          stepDies: 1,
        });
        yield* killStep;

        const stopping = yield* Effect.forkChild(
          run(process.terminateChild(target, { id: `end-${name}` })),
        );

        yield* settle();
        yield* TestClock.adjust("1 second");
        yield* Fiber.join(stopping);
        yield* settle();
        return;
      }
      case "startedAgain":
        yield* start(kid);
        yield* run(process.terminateChild(target, { id: `end-${name}` }));
        yield* start(kid);
        return;
    }
  });

/** Lets a down name's policy answer, or moves the clock past an owed restart's wait: what a kept send to it waits on. */
export const answerFate = (fate: Fate, place: Place) =>
  Effect.gen(function* () {
    if (fate === "downYes" || fate === "downNo") {
      yield* open(place.lab.bench, "policy");
    }

    yield* settle();

    if (fate === "owed" || fate === "downYes") {
      yield* TestClock.adjust("10 minutes");
    }

    yield* settle();
  });

/** What a kid under `name` noted for the poke labelled `label`: each count it noted it with. */
export const kidHeard = (lab: ReturnType<typeof makeLab>, label: string) =>
  notesOf(lab.bench, label);

// ---- a world for the law files

export const check = (runs: number) => ({ arbitrary: { runs, seed: SEED } });

/** The typed error an exit failed with, or none. */
export const errorOf = (exit: Exit.Exit<unknown, unknown>) =>
  Exit.isFailure(exit) ? Option.getOrUndefined(Cause.findErrorOption(exit.cause)) : undefined;

const b64 = (text: string) => Base64Url.encode(new TextEncoder().encode(text));

/** The entry id of an in-step send: `send:<base64url of the sender>:<key>`. */
export const sendId = (sender: string, key: string) => `send:${b64(sender)}:${key}`;

/** A world, for the law files of the inbox: an admitting memory ledger, a stand-in over it, and one place of processes over the stand-in. */
export const world = (
  options: {
    readonly wakes?: Wakes;
    readonly recheck?: string;
    readonly answer?: string;
    readonly stamp?: boolean;
    readonly journal?: "memory" | "ledger";
  } = {},
) =>
  Effect.gen(function* () {
    const raw = yield* admittingLedger;
    const stood = standIn(raw, options.wakes === undefined ? {} : { wakes: options.wakes });
    const ledger = options.stamp === true ? yield* stamped(stood.service) : stood.service;
    const place = yield* placeOver(ledger, {
      ...(options.recheck === undefined ? {} : { recheck: options.recheck }),
      ...(options.answer === undefined ? {} : { answer: options.answer }),
      ...(options.journal === undefined ? {} : { journal: options.journal }),
    });

    return { raw, stood, ledger, ...place };
  });

type World = Effect.Success<ReturnType<typeof world>>;

/** Starts a hearer under `name` with `args`, supervised or not. */
export const startHearer = (
  w: World,
  name: string,
  args: typeof plain extends (k: string) => infer A ? A : never,
  supervised = false,
) =>
  w.run(
    w.process.startChild(
      { name: nameOf(name), program: supervised ? hearerSupervised : hearer, args },
      { id: `start-${name}` },
    ),
  );

/** The app's plain send, with a drawn id, on the world's service. */
export const appSend = (w: World, name: string, message: unknown, id: string) =>
  w.process.send(nameOf(name), message, { id });
