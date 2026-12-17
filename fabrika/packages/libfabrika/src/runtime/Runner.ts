/**
 * The program runner: one process's turns. Under one permit a turn catches the process up on its
 * inbox, finds a resend, steps the fresh input purely, saves that it is about to append, appends
 * through the gateway's checked writer, folds what landed and installs it. Only then do its Cmds
 * run, each saved as dispatched first, each answer saved as a letter before the program sees it. A
 * wake folds saved letters and runs none of their Cmds.
 */
import { applyCell, type Outcome } from "@demlik/tea";
import * as Arr from "effect/Array";
import * as ByteSize from "effect/ByteSize";
import * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Formatter from "effect/Formatter";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Predicate from "effect/Predicate";
import * as Rec from "effect/Record";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import * as Str from "effect/String";
import * as Tracer from "effect/Tracer";

import { type SessionManagerError } from "../access/SessionManager.ts";
import {
  Activity,
  Checkpoint,
  DeadInput,
  Down,
  type Appended,
  brainOnly,
  type From,
  type History,
  inNoticeSpace,
  inRunnerSpace,
  inSignalSpace,
  LedgerError,
  Mailbox,
  MemberEvent,
  NotGranted,
  ParentText,
  type Placed,
  ProcessEvent,
  ProcessStore,
  ProcessManager,
  type ProcessError,
  Recipient,
  RuntimeRecord,
  Rev,
  RunnerMail,
  SessionManager,
  sha256,
  SigningRefused,
  SignRequest,
  type SinkError,
  type Sql,
  type Writer,
} from "../coordination/index.ts";
import { InputId } from "../Id.ts";
import { Children, INPUT_BYTES, Started } from "../processes/Children.ts";
import { ExitReason } from "../processes/ExitReason.ts";
import { Monitors } from "../processes/Monitors.ts";
import { ProcessName } from "../processes/Process.ts";
import { MailRefusal } from "../processes/ProgramMail.ts";
import { QuotasError, RecoveryReserveExhausted, type Accounting } from "../processes/Quotas.ts";
import { Result as TaskResult } from "../tasks/Task.ts";
import * as Chaos from "./Chaos.ts";
import * as Chunk from "./Chunk.ts";
import type { WatcherManager } from "./Entry.ts";
import {
  Alarm,
  CheckedWriter,
  type Event,
  Incoming,
  type Loaded,
  ProgramLoader,
  Recording,
  type View,
} from "./Entry.ts";
import { HandsInput } from "./Hands.ts";
import { HandsTasks } from "./HandsTasks.ts";
import { crashWord, fromFailure } from "./internal/exitReason.ts";
import { handOver, Turn } from "./internal/handoff.ts";
import { handsDelivery, Replied } from "./internal/handsDelivery.ts";
import { type Failure, type Phase, Policy, type Receipt, Work } from "./internal/recovery.ts";
import { firstPast, found, type Found, otherWriter } from "./internal/resend.ts";
import {
  attempting,
  capture,
  checking,
  defaultPolicy,
  deliveryLimit,
  idle,
  Journal,
  stepping,
  supervisor,
  Supervision,
  SupervisorMsg,
  swapping,
} from "./internal/supervisor.ts";
import { MailDelivery } from "./MailDelivery.ts";
import { DemonitorInput, MonitorInput } from "./Monitor.ts";
import { diff, isJsonObject } from "./Patch.ts";
import { Admission, ProgramDown, Refusal, Step, Write } from "./Program.ts";
import { QuotaWaiting, reserveFault } from "./QuotaRunner.ts";
import { recoveryStore, RecoveryStoreError } from "./RecoveryStore.ts";
import { Replies, type RepliesError } from "./Replies.ts";
import * as RepliesSql from "./RepliesSql.ts";
import { Chunked, ChunksInput, Queued, SendInput } from "./Send.ts";
import { ExitInput, StartChildInput, StopChildInput } from "./StartChild.ts";
import { StepFault } from "./StepFault.ts";
import type { WatchersError } from "./Watchers.ts";
import { Watchers } from "./Watchers.ts";
import * as WatchersSql from "./WatchersSql.ts";

export {
  /**
   * The restart policy a new recovery journal gets when neither the program's declaration nor the
   * runner's wiring gives one, and the delivery limit when the wiring's policy leaves it out: 3
   * deliveries of one letter, a restart intensity of 5 over a 5000 ms period, and a backoff from 100
   * ms to 800 ms that resets after 5000 ms.
   *
   * @category models
   */
  defaultPolicy,
  /**
   * Schema for the saved supervision state the runner keeps for one process: its name, restart
   * policy, build, recent restarts and the journal of the one unfinished recovery job.
   *
   * @category schemas
   */
  Supervision,
} from "./internal/supervisor.ts";

/**
 * Schema for what a swap answers: `same` when the process already runs that build, `swapped` with
 * the build it ran before, `refused` with that build and why (`shape`, `newer` or `load`), or
 * `not_now` with the supervision journal's current tag (such as `stepping` or `writing_reply`)
 * while a recovery job is unfinished, which keeps the swap from running yet.
 *
 * @category schemas
 */
export const Swapped = Schema.TaggedUnion({
  same: {},
  swapped: { was: Schema.String },
  refused: { was: Schema.String, reason: Schema.Literals(["shape", "newer", "load"]) },
  not_now: { state: Schema.String },
});

/**
 * What a swap answers, as `Swapped` decodes it.
 *
 * @category schemas
 */
export type Swapped = typeof Swapped.Type;

/**
 * Schema for what `msg` answers: the input's placing in the inbox (`accepted`), or why it was not
 * taken (`refused`).
 *
 * @category schemas
 */
export const Sent = Schema.TaggedUnion({
  accepted: { rev: Schema.Int, pos: Schema.Int },
  refused: Refusal.fields,
});

/**
 * What `msg` answers, as `Sent` decodes it.
 *
 * @category models
 */
export type Sent = typeof Sent.Type;

/**
 * What `open` answers: the inbox position the view was made at, and the view.
 *
 * @category models
 */
export type Opened = { readonly rev: number; readonly view: View };

/**
 * The process a runner steps: its id, its registered name (its inbox), its program, the build of
 * the code stepping it, and its checked owner, the writer of its own writes.
 *
 * @category models
 */
export type Descriptor = {
  readonly id: string;
  readonly name: string;
  readonly program: string;
  readonly build: string;
  readonly owner: Writer;
};

/** A Cmd the runner has saved as dispatched and not yet seen answered. Its id is stable: the
 *  process, the inbox position of the letter whose step made it, and its index there. */
const CommandFields = {
  id: Schema.NonEmptyString,
  cmd: Schema.Json,
  parent: Schema.NullOr(ParentText),
  traceId: Schema.String,
  build: Schema.String,
  /** A host Cmd this life owes until it is answered, kept under its first name from when only Send
   *  was one; a replayed letter's was the life before's. */
  mail: Schema.optionalKey(Schema.Literal(true)),
  /** A start_child, exit or send_chunks whose operands can never fit a row, saved without them so
   *  its row fits: the one refusal it can get, after the loader for a program it kept. */
  oversize: Schema.optionalKey(
    Schema.Literals(["bad_cmd", "no_program", "bad_name", "bad_input", "too_big"]),
  ),
  /** A send_chunks's chunk size when it was dispatched, so every try cuts the same letters. */
  chunk: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(1))),
  /** A hands Cmd's saved delivery, which only its machine changes. Absent reads as `pending`. */
  hands: Schema.optionalKey(
    Schema.TaggedUnion({ pending: {}, waiting: { rev: Rev, arrivedAt: Schema.Int } }),
  ),
};

/** A Cmd is dispatched, or its answer is saved and waits for room to be mailed (0147). */
const Dispatched = Schema.Union([
  Schema.Struct({ ...CommandFields, state: Schema.Literal("dispatched") }),
  Schema.Struct({ ...CommandFields, state: Schema.Literal("waiting_answer"), answer: Schema.Json }),
]);

type Dispatched = typeof Dispatched.Type;

const decodeDispatched = Schema.decodeUnknownResult(Schema.Array(Dispatched));

/** The runtime's own events and lifecycle events a program may never write, even if declared. */
const RESERVED = new Set<string>([
  ...Rec.keys(ProcessEvent.cases),
  ...Rec.keys(MemberEvent.cases),
  ...Rec.keys(RuntimeRecord.cases),
]);

/** The Cmd the runner itself performs: a checked write, signed for its parent or the owner. */
const WRITE = "write";

const WriteCmd = Schema.Struct({ stream: Schema.NonEmptyString, write: Write });

const decodeWriteCmd = Schema.decodeUnknownResult(WriteCmd);

/** The Cmds the runner mails itself, as the sender the host bound: one letter, or a list cut into
 *  chunk letters. */
const SEND = "send";

const SEND_CHUNKS = "send_chunks";

const MAIL = new Set([SEND, SEND_CHUNKS]);

const decodeSendInput = Schema.decodeUnknownResult(SendInput);

const decodeChunksInput = Schema.decodeUnknownResult(ChunksInput);

const decodeTarget = Schema.decodeUnknownOption(
  Schema.Struct({ _tag: Schema.String, to: Schema.String }),
);

const isRefusal = Schema.is(MailRefusal);

/** Whether a journal state is program work; the stores charge recovery by the same schema. */
const isWork = Schema.is(Work);

/** One serial step's view of its name's lifecycle: the last `status` answer it read, if no write of this
 *  runner's has come since, and an `epoch` that every such write moves, so an answer a write overtook is
 *  not kept. `open` is false once the step's permit is released. */
interface Reading {
  seen: Effect.Success<ReturnType<ProcessManager["Service"]["status"]>> | null;
  epoch: number;
  open: boolean;
}

/** The serial step the running fiber is inside, if any. A reference, so a read outside any step, such as
 *  a Cmd's dispatch that holds no permit, never takes a step's snapshot. */
const InStep = Context.Reference<Reading | null>("@kampus/libfabrika/runtime/Runner.InStep", {
  defaultValue: () => null,
});

/** The Cmds a program asks its supervisor for: a child by name, a child's end, and its own. */
const START_CHILD = "start_child";

const STOP_CHILD = "stop_child";

const EXIT = "exit";

/** The Cmd the runner hands to the Project as a task for the person's hands. */
const HANDS = "hands";

/** The Cmds a program watches another process with, by its registered name, and ends that watch. */
const MONITOR = "monitor";

const DEMONITOR = "demonitor";

/** The Cmds the runner performs as the host: each is owed by this life until it is answered. */
const HOST = new Set([SEND, SEND_CHUNKS, START_CHILD, STOP_CHILD, EXIT, HANDS, MONITOR, DEMONITOR]);

/** This life still owes a host Cmd (a send, a send_chunks, a start_child, a stop_child, an exit,
 *  a monitor, a demonitor, or a hands Cmd the Project has not saved yet): the next alarm tries it
 *  again. A hands task that only waits on the hands is owed nothing: a wake or a due asks it again
 *  (0105). */
const owesHostCmd = (cmds: ReadonlyArray<Dispatched>): boolean =>
  Arr.some(
    cmds,
    (cmd) => (cmd.mail === true && cmd.hands?._tag !== "waiting") || cmd.state === "waiting_answer",
  );

/** The name a send or a send_chunks mails, or none for any other Cmd. */
const mailTarget = (job: Dispatched): Option.Option<string> =>
  Option.flatMap(decodeTarget(job.cmd), (c) =>
    MAIL.has(c._tag) ? Option.some(c.to) : Option.none(),
  );

/** A send or send_chunks that an earlier send_chunks to the same name, still owed, holds back: a
 *  chunked send waits on a full inbox, and the letters one writer sends one reader arrive in the
 *  order its Cmds were made, as OTP keeps per pair. */
const behind = (cmds: ReadonlyArray<Dispatched>, job: Dispatched): boolean => {
  const to = Option.getOrUndefined(mailTarget(job));

  const index = Option.getOrElse(
    Arr.findFirstIndex(cmds, (cmd) => cmd.id === job.id),
    () => -1,
  );

  return (
    to !== undefined &&
    index > 0 &&
    Arr.some(
      cmds.slice(0, index),
      (cmd) =>
        cmd.mail === true && cmdType(cmd) === SEND_CHUNKS && Option.contains(mailTarget(cmd), to),
    )
  );
};

/**
 * A Cmd's operands, without the `_tag` its maker adds, when its input schema names every one. The
 * names are checked before the strict decode, since an empty struct takes any field.
 */
const operands = (
  cmd: unknown,
  fields: Readonly<Record<string, unknown>>,
): Option.Option<Record<string, unknown>> => {
  if (!Predicate.isObject(cmd)) {
    return Option.none();
  }

  const { _tag: _case, ...rest } = cmd;

  return Arr.every(Rec.keys(rest), (key) => Rec.has(fields, key))
    ? Option.some(rest)
    : Option.none();
};

const strictStartChild = Schema.decodeUnknownOption(StartChildInput, { onExcessProperty: "error" });

const strictExit = Schema.decodeUnknownOption(ExitInput, { onExcessProperty: "error" });

const strictStopChild = Schema.decodeUnknownOption(StopChildInput, { onExcessProperty: "error" });

const decodeStartChild = (cmd: unknown) =>
  Option.flatMap(operands(cmd, StartChildInput.fields), strictStartChild);

const decodeExit = (cmd: unknown) => Option.flatMap(operands(cmd, ExitInput.fields), strictExit);

const decodeStopChild = (cmd: unknown) =>
  Option.flatMap(operands(cmd, StopChildInput.fields), strictStopChild);

const strictHands = Schema.decodeUnknownOption(HandsInput, { onExcessProperty: "error" });

const decodeHands = (cmd: unknown) => Option.flatMap(operands(cmd, HandsInput.fields), strictHands);

const strictMonitor = Schema.decodeUnknownOption(MonitorInput, { onExcessProperty: "error" });

const decodeMonitor = (cmd: unknown) =>
  Option.flatMap(operands(cmd, MonitorInput.fields), strictMonitor);

const strictDemonitor = Schema.decodeUnknownOption(DemonitorInput, { onExcessProperty: "error" });

const decodeDemonitor = (cmd: unknown) =>
  Option.flatMap(operands(cmd, DemonitorInput.fields), strictDemonitor);

const encodeResult = Schema.encodeSync(TaskResult);

const isName = Schema.is(ProcessName);

const encoder = new TextEncoder();

/** A start_child's operands without its input: what every `ok` answer echoes, so no row holds the
 *  first letter twice. */
const withoutInput = (cmd: Schema.Json): Schema.Json => {
  if (!isJsonObject(cmd) || !Object.hasOwn(cmd, "input")) {
    return cmd;
  }

  const { input: _input, ...rest } = cmd;

  return rest;
};

const fitsText = (value: string): boolean => value.length <= 256;

const bytes = (value: unknown): number => encoder.encode(JSON.stringify(value) ?? "").length;

const decodeAddress = Schema.decodeUnknownOption(
  Schema.Struct({ to: Schema.String, as: Schema.String }),
);

/** A send_chunks's operands without its items: what every answer echoes, `{_tag, to, as}`, so the
 *  answer's row stays small however close to the input cap the items came. A `to` or `as` that is
 *  not short text stays out too, as an oversize start_child's long name does. */
const withoutItems = (
  cmd: unknown,
): { readonly _tag: string; readonly to?: string; readonly as?: string } => {
  const address = Option.getOrUndefined(decodeAddress(cmd));

  return {
    _tag: SEND_CHUNKS,
    ...(address !== undefined && fitsText(address.to) ? { to: address.to } : {}),
    ...(address !== undefined && fitsText(address.as) ? { as: address.as } : {}),
  };
};

const decodeKept = Schema.decodeUnknownOption(Schema.Struct({ program: Schema.String }));

/** Keeps oversized invalid operands out of the checkpoint and answer. A valid first letter stays
 *  whole in the split checkpoint and reaches the ledger's row check. Refusals keep a start's own
 *  order: `no_program`, then `bad_name`, then `bad_input`. */
const oversized = (cmd: unknown): Option.Option<Pick<Dispatched, "cmd" | "oversize">> => {
  const type = Option.getOrUndefined(Option.map(decodeTyped(cmd), (c) => c._tag));

  if (
    (type !== START_CHILD && type !== EXIT && type !== SEND_CHUNKS) ||
    bytes(cmd) <= INPUT_BYTES
  ) {
    return Option.none();
  }

  // A chunked send's operands are its letters to be: past the input cap, it cannot be sent at all.
  // It keeps its short `to` and `as`, so it waits behind an earlier send to that name and its
  // answer echoes them; only the items are dropped.
  if (type === SEND_CHUNKS) {
    return Option.some({ cmd: withoutItems(cmd), oversize: "too_big" });
  }

  const input = type === START_CHILD ? decodeStartChild(cmd) : Option.none();

  if (Option.isNone(input)) {
    return Option.some({ cmd: { _tag: type }, oversize: "bad_cmd" });
  }

  const { program, name } = input.value;

  // Checkpoint rows can split. The ledger judges the first letter, not the whole Cmd.
  if (fitsText(program) && fitsText(name) && bytes(input.value.input) <= INPUT_BYTES) {
    return Option.none();
  }

  const kept = {
    _tag: type,
    ...(fitsText(program) ? { program } : {}),
    ...(fitsText(name) ? { name } : {}),
  };

  return Option.some({
    cmd: kept,
    oversize: !fitsText(program)
      ? "no_program"
      : fitsText(name) && isName(name)
        ? "bad_input"
        : "bad_name",
  });
};

/** Pending deliveries keep their original parent, including one saved before input TypeIDs. */
const Delivery = Schema.Struct({
  ...Incoming.fields,
  envelope: Schema.Struct({ ...Incoming.fields.envelope.fields, id: ParentText }),
});

type Delivery = typeof Delivery.Type;

const decodeDelivery = Schema.decodeUnknownEffect(Delivery);

const Typed = Schema.Struct({ _tag: Schema.String });

const decodeTyped = Schema.decodeUnknownOption(Typed);

const decodeJsonObject = Schema.decodeUnknownOption(Schema.JsonObject);

/** The Msg the runner sends a program when the alarm its `wake` asked for fires. */
const Timer = Schema.TaggedStruct("timer", { at: Schema.Number, arrivedAt: Schema.Number });

const decodeDown = Schema.decodeUnknownOption(Down);

const inputDigest = Effect.fnUntraced(function* (input: Delivery) {
  return yield* sha256(
    new TextEncoder().encode(
      Formatter.formatJson([input.envelope.by, input.envelope.input, input.sentAt, input.seen]),
    ),
  );
});

const PROCESS = "fab.process";

const tag = (word: string): string => `fab.runner.${word}`;

/** What a process holds between turns. */
type Live = {
  readonly loaded: Omit<Loaded, "stepper">;
  readonly model: unknown;
  readonly view: View;
  readonly wake: number | null;
  readonly v: number;
  /** The last inbox rev folded, and that letter's inbox position. */
  readonly after: number;
  readonly pos: number;
  readonly cmds: ReadonlyArray<Dispatched>;
};

/** A failed Cmd's settled Msg error: its case is its reason. */
const failure = (reason: string) => Schema.TaggedStruct(reason, {}).make({});

/**
 * What the wiring gives a runner beside its services: the restart policy, where recovery is kept,
 * a hook that cuts a recovery short, and the chunk size of a chunked send.
 *
 * @category models
 */
export type RunnerOptions = {
  /** The trusted wiring's policy. Without `maxDeliveries`, a letter is tried 3 times. */
  readonly policy?: Omit<Policy, "maxDeliveries"> & { readonly maxDeliveries?: number };
  /**
   * The object's SQL for the recovery journal, the terminal replies and the watchers, the
   * registered name the journal is kept under, and the most bytes that database may hold.
   */
  readonly recovery: {
    readonly sql: Sql;
    readonly name: string;
    readonly capacity: number;
    readonly accounting?: Accounting;
  };
  /**
   * Called at each named cut point in recovery, right after a step is saved. A failure it returns
   * stops the turn there, which is how a test cuts a recovery short. Left out, nothing is called.
   */
  readonly fault?: (cut: string) => Effect.Effect<void, LedgerError>;
  /**
   * The most bytes in one letter of a chunked send: the `mail.chunk` setting's value, which the
   * brain reads at its edge. A send_chunks keeps the size it was dispatched with.
   */
  readonly chunk: ByteSize.ByteSize;
};

/**
 * Service that runs one process: it takes each input in turn, steps the program, saves what
 * happened, and only then runs the Cmds the step asked for.
 *
 * **Details**
 *
 * One call is one turn, and turns never overlap. A turn catches the process up on its inbox, finds
 * a resend, steps the fresh input purely, saves that it is about to append, appends through the
 * gateway's checked writer, folds what landed and installs it. A Cmd is saved as dispatched before
 * it runs, and its answer is saved as a letter before the program sees it. The order is the point:
 * nothing runs before the fact it rests on is saved, and a resend of an accepted input answers its
 * first placing.
 *
 * **Gotchas**
 *
 * A wake folds saved letters and runs none of their Cmds again. The process's ended spans are
 * flushed after every call, on success and on failure.
 *
 * @category services
 */
export class ProgramRunner extends Context.Service<
  ProgramRunner,
  {
    /** Registers a watcher and answers the current view. */
    readonly open: (client: string) => Effect.Effect<Opened, RunnerFailure>;
    /**
     * Takes one delivered input: the gateway's internal delivery, never a public request. Answers
     * `accepted` with the input's place in the inbox, or `refused` with the reason.
     */
    readonly msg: (input: unknown) => Effect.Effect<Sent, RunnerFailure>;
    /** Save the one alarm for newly arrived mail, without running or starting the recipient. */
    readonly mailed: Effect.Effect<void, RunnerFailure>;
    /** The object's alarm fired at `at`: the program's timer, if it asked for one by then. */
    readonly due: (at: number) => Effect.Effect<void, RunnerFailure>;
    readonly swap: (request: {
      readonly load: string;
      readonly program: string;
      readonly hash: string;
    }) => Effect.Effect<Swapped, RunnerFailure>;
    /** The new process's first turn, OTP's init/1: loads the program and arms its alarm. Safe to
     *  call again: a live runner only catches up. */
    readonly init: () => Effect.Effect<void, RunnerFailure>;
    /**
     * Restarts the process on request, outside a crash: a live process is ended and a new one
     * starts under the same name, on `build`. A request `id` already taken answers again without a
     * second restart; the same `id` with another `build` fails with `bad_input`.
     */
    readonly restart: (request: {
      readonly id: string;
      readonly build: string;
    }) => Effect.Effect<void, RunnerFailure>;
  }
>()("@kampus/libfabrika/runtime/Runner.ProgramRunner") {
  /** Load in process, keeping the pure stepper available to callers of ProgramLoader. */
  static readonly layer = (
    initial: Descriptor,
    options: RunnerOptions,
  ): Layer.Layer<
    ProgramRunner,
    never,
    | ProgramLoader
    | ProcessStore
    | ProcessManager
    | Mailbox
    | CheckedWriter
    | WatcherManager
    | Alarm
    | Recording
  > =>
    Layer.unwrap(
      Effect.map(ProgramLoader, (loader) => ProgramRunner.withLoader(initial, loader, options)),
    );

  /** Worker programs keep their pure stepper inside the box; the runner needs only execution. */
  static readonly withLoader = (
    initial: Descriptor,
    loader: {
      readonly load: (
        name: string,
        build?: string,
      ) => Effect.Effect<Omit<Loaded, "stepper">, ProgramDown>;
    },
    options: RunnerOptions,
  ): Layer.Layer<
    ProgramRunner,
    never,
    ProcessStore | ProcessManager | Mailbox | CheckedWriter | WatcherManager | Alarm | Recording
  > =>
    Layer.effect(
      ProgramRunner,
      Effect.gen(function* () {
        const rootStore = yield* ProcessStore;
        let store = rootStore;
        let process = initial;
        const base = yield* ProcessManager;
        // The lifecycle is read from its machine once per serial step. A step is one permit-held section, and
        // it keeps the first answer of `status` for its own name. Every write this runner makes to the
        // process table drops that answer, so the runner sees its own writes at once. It has no second
        // writer of this process's normal exit: only its built-in exit writes `normal` (B3), and any other
        // writer's exit is seen at the next step. A read outside a step is always fresh. The writes that
        // drop it are the ones the process table folds into a life's state or restarts: a start, an exit and
        // a down. An ack, a dead letter and a watch write lines that `status` does not read.
        let stepReading: Reading | null = null;

        const forget = Effect.sync(() => {
          if (stepReading !== null) {
            stepReading.seen = null;
            stepReading.epoch += 1;
          }
        });

        const writes =
          <Args extends ReadonlyArray<unknown>, A, E>(
            call: (...args: Args) => Effect.Effect<A, E>,
          ) =>
          (...args: Args) =>
            Effect.ensuring(Effect.andThen(forget, call(...args)), forget);

        const manager: ProcessManager["Service"] = {
          ...base,
          status: (name) =>
            Effect.gen(function* () {
              const step = yield* InStep;
              const epoch = step?.epoch;
              const status = yield* base.status(name);

              // An answer that a write overtook while it was asked is not kept.
              if (step !== null && step.open && step.epoch === epoch && name === initial.name) {
                step.seen = status;
              }

              return status;
            }),
          start: writes(base.start),
          exit: writes(base.exit),
          down: writes(base.down),
        };

        const recovery = recoveryStore(options.recovery.sql, {
          ...options.recovery,
          schema: Supervision,
        });
        const replies = yield* Replies.pipe(
          Effect.provide(RepliesSql.layer(options.recovery.sql, options.recovery)),
        );
        let supervision: Supervision | null = null;
        let woke = false;
        const mailbox = yield* Mailbox;
        const checked = yield* CheckedWriter;

        // The watchers name the build the process runs now, which a load or a swap moves.
        const watched = {
          name: initial.name,
          id: initial.id,
          get build() {
            return process.build;
          },
        };

        const watches = yield* Watchers.pipe(
          Effect.provide(WatchersSql.layer(options.recovery.sql, watched)),
        );
        const alarm = yield* Alarm;
        const recording = yield* Recording;
        const sessions = yield* Effect.serviceOption(SessionManager);
        const delivery = yield* Effect.serviceOption(MailDelivery);
        const handsTasks = yield* Effect.serviceOption(HandsTasks);
        const children = yield* Effect.serviceOption(Children);
        const monitors = yield* Effect.serviceOption(Monitors);

        // The name's status as this step last read it, else a fresh read.
        const lifecycle = Effect.gen(function* () {
          const step = yield* InStep;

          if (step !== null && step.open && step.seen !== null) {
            return step.seen;
          }

          return yield* manager.status(process.name);
        });

        const ended = Effect.map(
          lifecycle,
          ({ state }) =>
            state._tag === "ended" &&
            state.process === process.id &&
            state.reason._tag === "normal",
        );

        /** This life is the live one: the name has one current life, so its state says so. */
        const living = Effect.map(
          lifecycle,
          ({ state }) => state._tag === "live" && state.process === process.id,
        );
        const stepFault = yield* Effect.serviceOption(StepFault);
        /** Sends running now, sends a drain of ordinary mail made, and when a failed send is retried. */
        const sending = new Set<string>();
        let drained: ReadonlyArray<Dispatched> = [];
        let mailRetry: number | null = null;
        let sendRetry: number | null = null;
        const lock = yield* Semaphore.make(1);

        /** One serial step: the permit held, with a lifecycle snapshot that lives exactly as long. */
        const permit = {
          withPermit: <A, E, R>(work: Effect.Effect<A, E, R>) =>
            lock.withPermit(
              Effect.suspend(() => {
                const step: Reading = { seen: null, epoch: 0, open: true };
                stepReading = step;

                return work.pipe(
                  Effect.provideService(InStep, step),
                  Effect.ensuring(
                    Effect.sync(() => {
                      step.open = false;
                      step.seen = null;
                      stepReading = null;
                    }),
                  ),
                );
              }),
            ),
        };

        const commandPermit = yield* Semaphore.make(1);
        let live: Live | null = null;
        let alarmAt: number | null | undefined;
        /** Writes left dispatched by an earlier process life: retried once loaded. */
        let retry: ReadonlyArray<Dispatched> = [];

        const now = Effect.map(DateTime.now, DateTime.formatIso);

        /** The current trace: every runner call runs inside its own span. */
        const traceId = Effect.currentSpan.pipe(
          Effect.map((span) => span.traceId),
          Effect.orDie,
        );

        const from = Effect.fnUntraced(function* (parent: string | null, traceId: string) {
          return {
            by: process.owner.key,
            for: process.owner.for,
            sentAt: yield* now,
            seen: 0,
            parent,
            traceId,
            build: process.build,
          } satisfies From;
        });

        const fault = (cut: string) => options.fault?.(cut) ?? Effect.void;
        const chunkBytes = Number(ByteSize.toBigInt(options.chunk));
        /** The newest inbox pos this life told the brain it read. Only a saved checkpoint moves it. */
        let acked = 0;

        /**
         * Tells the brain this life has read its inbox through `pos`, once that is saved, so a full
         * inbox makes room. A lost ack is only late: the next turn acks again, and a `full` answer
         * wakes this reader, so its failure fails no turn.
         */
        const ack = Effect.fnUntraced(function* (pos: number) {
          if (pos <= acked) {
            return;
          }

          const told = yield* manager
            .ack(process.id, pos, yield* from(null, yield* traceId))
            .pipe(Effect.result);

          if (Result.isSuccess(told)) {
            acked = pos;
          } else {
            yield* Effect.annotateCurrentSpan({ [tag("ack")]: "lost", [tag("ack.pos")]: pos });
          }
        });

        const coordinator = Effect.succeed(manager);

        const currentRecovery = Effect.suspend(() =>
          supervision === null
            ? Effect.fail(new LedgerError({ reason: "bad_row" }))
            : Effect.succeed(supervision),
        );

        /** Steps the journal, saves what it returns, and installs that only once it is saved. */
        const send = Effect.fnUntraced(function* (msg: SupervisorMsg) {
          const s = yield* currentRecovery;

          const next = yield* Effect.try({
            try: () => applyCell(supervisor, s, msg)[0],
            catch: (cause) => new LedgerError({ reason: "bad_row", cause }),
          });

          if (next !== s) {
            yield* recovery.save(next);
            supervision = next;
          }

          return next;
        });

        /** A completion the open work must take: one it refuses is a broken saved journal. */
        const complete = Effect.fnUntraced(function* (msg: SupervisorMsg) {
          const s = supervision;

          if ((yield* send(msg)) === s) {
            return yield* new LedgerError({ reason: "bad_row" });
          }
        });

        /** The journal is replacing its process: no program work runs until it is idle again. The
         *  stores charge their writes to recovery by the same rule. */
        const recovering = (s: Supervision | null): boolean => s !== null && !isWork(s.journal);

        /** When recovery waits: down's own wait, or a successor's start that is not due yet. */
        const waitUntil = (s: Supervision | null): number | null =>
          s === null
            ? null
            : Journal.matchOrElse(
                s.journal,
                {
                  writing_down: ({ recovery }) => recovery.until,
                  waiting_recovery: ({ recovery }) => recovery.until,
                  waiting_start: ({ timing }) =>
                    timing._tag === "scheduled" ? timing.until : null,
                },
                () => null,
              );

        /** One object alarm: program work is eligible only while live. */
        const setAlarm = Effect.fnUntraced(function* (retryAt?: number) {
          // The process table's machine owns normal exit, including after a lost checkpoint.
          if (!recovering(supervision) && (yield* ended)) {
            if (alarmAt !== null) {
              yield* alarm.set(null);
              alarmAt = null;
            }

            return;
          }

          const running = !recovering(supervision) && (supervision === null || (yield* living));
          const waited = waitUntil(supervision);
          const owes = running && live !== null && owesHostCmd(live.cmds);
          const now = yield* Clock.currentTimeMillis;
          const backoff = supervision?.policy.backoff.minMs ?? defaultPolicy.backoff.minMs;
          sendRetry = !owes
            ? null
            : sendRetry !== null && sendRetry > now
              ? sendRetry
              : now + backoff;
          const times = Arr.filter(
            [waited, running ? mailRetry : null, sendRetry],
            (at) => at !== null,
          );
          const until = retryAt ?? (times.length === 0 ? null : Math.min(...times));

          // Loading supplies the live program's wake; do not clear it before then.
          if (running && live === null && until === null) {
            return;
          }

          const wake = running ? (live?.wake ?? null) : null;
          const next =
            retryAt ?? (wake === null ? until : until === null ? wake : Math.min(wake, until));

          if (alarmAt === next) {
            return;
          }

          yield* alarm.set(next);
          alarmAt = next;
        });

        const waitForRoom = Effect.gen(function* () {
          const backoff = supervision?.policy.backoff.minMs ?? defaultPolicy.backoff.minMs;
          yield* setAlarm((yield* Clock.currentTimeMillis) + backoff);
        });

        const adopt = Effect.fnUntraced(function* (id: string, build: string) {
          if (process.id === id && process.build === build) {
            return;
          }

          store = yield* rootStore.select(id);
          process = { ...process, id, build };
          live = null;
          retry = [];
          // A new life has told the brain nothing yet.
          acked = 0;
        });

        /** The existing supervisor keeps the unfinished swap until its writes and notice finish. */
        const finishSwap = Effect.fnUntraced(function* (prepared?: Live) {
          const s = yield* currentRecovery;

          if (!swapping(s.journal)) {
            return;
          }

          const { change } = s.journal;
          const { checkpoint: kept } = change;
          yield* adopt(change.process, s.build);
          const loaded = prepared?.loaded ?? (yield* loader.load(change.program, kept.saved.build));

          const cmds = yield* Schema.decodeUnknownEffect(Schema.Array(Dispatched))(kept.cmds).pipe(
            Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })),
          );

          // The saved swap keeps its view open; a process holds it as JSON.
          const view = yield* Schema.decodeUnknownEffect(Schema.Json)(change.view).pipe(
            Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })),
          );

          const next: Live = prepared ?? {
            loaded,
            model: kept.saved.model,
            v: kept.saved.v,
            after: kept.saved.after,
            cmds,
            pos: change.pos,
            view,
            wake: change.wake,
          };

          yield* store.save(kept);
          yield* fault("after_swap_checkpoint");

          if (change.ran.length > 0 || change.from !== kept.saved.v) {
            yield* store.record(
              `state.upgraded:${change.load}`,
              RuntimeRecord.cases["state.upgraded"].make({
                program: change.program,
                from: change.from,
                to: kept.saved.v,
                ran: change.ran,
                build: kept.saved.build,
              }),
              change.origin,
            );
            yield* fault("after_swap_upgrade");
          }

          yield* store.record(
            `code.swapped:${change.load}`,
            RuntimeRecord.cases["code.swapped"].make({
              program: change.program,
              hash: kept.saved.build,
              was: change.was,
            }),
            change.origin,
          );
          yield* fault("after_swap_record");
          const times = Arr.filter([next.wake, mailRetry, sendRetry], (at) => at !== null);
          const wake = times.length === 0 ? null : Math.min(...times);
          yield* alarm.set(wake);
          alarmAt = wake;
          yield* fault("after_swap_alarm");

          yield* watches.publish({ type: "whole", rev: next.pos, view: next.view });

          yield* fault("after_swap_publish");
          yield* complete(SupervisorMsg.cases.swap_completed.make({ load: change.load }));
          yield* fault("after_swap_supervisor");
          process = { ...process, build: kept.saved.build };
          live = next;

          if (prepared === undefined) {
            retry = Arr.filter(
              cmds,
              (cmd) =>
                cmd.mail === true || Option.exists(decodeTyped(cmd.cmd), (c) => c._tag === WRITE),
            );
          }
        });

        /** Performs the work the saved journal names, sending each completion after its write. */
        const resume = Effect.fnUntraced(function* () {
          while (supervision !== null) {
            const s: Supervision = supervision;
            const j = s.journal;
            const p = yield* coordinator;

            switch (j._tag) {
              case "swapping": {
                yield* finishSwap();
                break;
              }

              case "writing_reply": {
                yield* replies.rememberReply(j.reply);
                yield* store.activity(Activity.cases.idle.make({ process: j.attempt.process }));
                yield* complete(SupervisorMsg.cases.reply_written.make({ seq: j.attempt.seq }));
                break;
              }

              case "clearing_attempt": {
                yield* store.activity(Activity.cases.idle.make({ process: j.attempt.process }));
                yield* complete(SupervisorMsg.cases.attempt_cleared.make({ seq: j.attempt.seq }));
                break;
              }

              case "writing_dead": {
                const { failure } = j;

                const receipt = Option.getOrUndefined(
                  Arr.findFirst(
                    s.receipts,
                    (r) =>
                      r.letter === failure.letter &&
                      r.process === failure.process &&
                      r.result !== null,
                  ),
                );

                if (receipt === undefined) {
                  return yield* new LedgerError({ reason: "bad_row" });
                }

                yield* p
                  .dead(
                    failure.process,
                    DeadInput.make({
                      tries: receipt.tries,
                      limit: deliveryLimit(s),
                      m: receipt.letter,
                      build: s.build,
                      errors: receipt.errors,
                    }),
                    j.from,
                  )
                  .pipe(
                    Effect.withSpan("runner.dead", {
                      attributes: {
                        [PROCESS]: failure.process,
                        [tag("letter")]: receipt.letter,
                        [tag("attempt")]: receipt.tries,
                        [tag("build")]: s.build,
                      },
                    }),
                  );
                yield* fault("after_dead");
                yield* complete(SupervisorMsg.cases.dead_written.make({ seq: failure.seq }));
                break;
              }

              case "writing_exit": {
                // A person's restart ends the live process with shutdown; a captured failure is a crash.
                const reason =
                  j.origin._tag === "manual" ? ExitReason.cases.shutdown.make({}) : j.origin.reason;
                yield* p.exit(j.process, reason, j.from);
                yield* fault("after_exit");
                const status = yield* p.status(process.name);
                yield* complete(
                  SupervisorMsg.cases.exit_written.make({
                    process: j.process,
                    restarts: status.restarts,
                    at: status.at,
                    program: process.program,
                  }),
                );
                live = null;
                retry = [];
                break;
              }

              case "writing_down": {
                yield* p.down(j.recovery.process, j.recovery, j.from);
                yield* fault("after_down");
                yield* complete(
                  SupervisorMsg.cases.down_written.make({ process: j.recovery.process }),
                );
                break;
              }

              case "waiting_start": {
                const status = yield* p.status(s.name);
                const until = j.timing._tag === "scheduled" ? j.timing.until : undefined;

                // The successor waits its backoff: the alarm resumes it when due.
                if (until !== undefined && status.at < until) {
                  return;
                }

                const timing = {
                  [PROCESS]: j.request.after,
                  [tag("until")]: until ?? status.at,
                  [tag("lag")]: Math.max(0, status.at - (until ?? status.at)),
                };

                const restart = p.start(j.request, j.from).pipe(
                  Effect.withSpan("runner.restart", {
                    attributes: {
                      ...timing,
                      // The build being started, which a manual restart may change from the current one.
                      [tag("build")]: j.request.code.hash,
                      [tag("crashes")]: s.crashes,
                    },
                  }),
                );

                // A supervised start has a wait; an explicit Restart has none.
                const started = yield* until === undefined
                  ? restart
                  : restart.pipe(Effect.withSpan("runner.recover", { attributes: timing }));

                yield* fault("after_start");
                yield* complete(
                  SupervisorMsg.cases.started.make({
                    id: j.request.id,
                    process: started.process,
                    at: status.at,
                  }),
                );
                break;
              }

              case "checkpointing": {
                const previous = yield* rootStore.select(j.after);
                const next = yield* rootStore.select(j.process);

                yield* handOver(j.origin, previous, next, (after) => mailbox.read(s.name, after));

                yield* fault("after_checkpoint");
                const status = yield* p.status(s.name);

                const done = yield* send(
                  SupervisorMsg.cases.checkpointed.make({
                    after: j.after,
                    process: j.process,
                    restarts: status.restarts,
                    at: status.at,
                  }),
                );

                yield* adopt(j.process, done.build);
                break;
              }

              default:
                return;
            }
          }
        });

        const continueRecovery = Effect.fnUntraced(function* () {
          // A live process with nothing to recover keeps its alarm: re-arming a past program wake on
          // every call would fire it again.
          const working = recovering(supervision);
          yield* resume().pipe(
            Effect.onExit((exit) =>
              Effect.gen(function* () {
                if (exit._tag === "Success" || supervision === null || !recovering(supervision)) {
                  return;
                }

                const at = yield* Clock.currentTimeMillis;
                yield* setAlarm(at + supervision.policy.backoff.minMs);
              }),
            ),
          );

          if (working || recovering(supervision)) {
            yield* setAlarm();
          }
        });

        /** Saves one captured failure, then performs the recovery its journal names. */
        const observed = Effect.fnUntraced(function* (
          msg: SupervisorMsg,
          process: string,
          thrown?: { readonly failure: Failure; readonly content: unknown },
        ) {
          yield* complete(msg);

          if (thrown !== undefined && thrown.failure._tag !== "interrupted") {
            const { failure } = thrown;
            yield* Effect.exit(
              // The original failure text belongs only in the span's deletable content.
              Effect.fail(thrown.content).pipe(
                Effect.withSpan("runner.throw", {
                  attributes: {
                    [PROCESS]: failure.process,
                    "error.type": failure.error,
                    [tag("letter")]: failure.letter,
                    [tag("build")]: failure.build,
                    [tag("phase")]: failure._tag,
                    [tag("attempt")]: failure.seq,
                  },
                }),
              ),
            );
          }

          yield* fault("after_observation");
          yield* store.activity(Activity.cases.idle.make({ process }));
          yield* continueRecovery();
        });

        const interrupted = ExitReason.cases.crashed.make({ phase: "interrupted" });

        const ensure = Effect.fnUntraced(function* (time?: number) {
          // A first start takes `at` from a fresh read. After that, a step's first read is fresh and the
          // rest of the step answers from it.
          const status =
            supervision === null ? yield* manager.status(initial.name) : yield* lifecycle;

          if (supervision === null) {
            supervision = yield* recovery.load;

            if (supervision === null) {
              const loaded = yield* loader.load(status.state.code.program, status.state.code.hash);
              const wiring = options.policy ?? defaultPolicy;

              const policy = yield* Schema.decodeUnknownEffect(Policy)(
                loaded.declaration.policy ?? {
                  ...wiring,
                  maxDeliveries: wiring.maxDeliveries ?? defaultPolicy.maxDeliveries,
                },
              ).pipe(Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })));

              const started = supervisor.init(null, {
                policy,
                process: status.state.process,
                name: initial.name,
                build: status.state.code.hash,
                at: status.at,
              })[0];

              yield* recovery.save(started);
              supervision = started;
            }
          }

          // Another starter placed a successor while this one waited: adopt it.
          const j = supervision.journal;

          const waited = Journal.matchOrElse(
            j,
            {
              writing_down: ({ recovery }) => recovery.process,
              waiting_recovery: ({ recovery }) => recovery.process,
              waiting_start: ({ timing, request }) =>
                timing._tag === "scheduled" ? request.after : null,
            },
            () => null,
          );

          if (status.state._tag === "live" && waited !== null && status.state.process !== waited) {
            yield* send(
              SupervisorMsg.cases.adopted.make({
                process: status.state.process,
                build: status.state.code.hash,
                restarts: status.restarts,
              }),
            );
          }

          yield* continueRecovery();
          const resumed = yield* currentRecovery;
          const now = resumed.journal;

          const current = Journal.matchOrElse(
            now,
            {
              idle: ({ process }) => process,
              checking: ({ attempt }) => attempt.process,
              stepping: ({ attempt }) => attempt.process,
            },
            () => null,
          );

          if (current !== null) {
            yield* adopt(current, resumed.build);
          }

          if (!woke) {
            // One captured identity, one interruption: the saved attempt wins over the marker.
            const marker = yield* store.readActivity;

            const letter =
              attempting(now) && now.attempt.process === process.id
                ? now.attempt.letter
                : idle(now) && marker?._tag === "stepping" && marker.process === process.id
                  ? marker.letter
                  : null;

            if (letter !== null) {
              const meta = yield* from(null, yield* traceId);
              yield* observed(
                SupervisorMsg.cases.interrupted.make({
                  process: process.id,
                  letter,
                  build: process.build,
                  reason: interrupted,
                  from: meta,
                  at: status.at,
                }),
                process.id,
              );
            }

            woke = true;
          }

          const waiting = (yield* currentRecovery).journal;

          if (
            time !== undefined &&
            Journal.isAnyOf(["waiting_recovery"])(waiting) &&
            status.at >= waiting.recovery.until
          ) {
            const meta = yield* from(null, yield* traceId);
            yield* send(
              SupervisorMsg.cases.due.make({ at: status.at, program: process.program, from: meta }),
            );
            yield* continueRecovery();
          }

          const latest = yield* currentRecovery;

          if (idle(latest.journal)) {
            yield* send(SupervisorMsg.cases.healthy.make({ at: status.at }));
          }

          if (recovering(latest)) {
            yield* setAlarm();
          }
        });

        /** Abandons the attempt the journal has open, as the next step would. */
        const abandon = Effect.suspend(() => {
          const j = supervision?.journal;

          return j !== undefined && attempting(j)
            ? complete(SupervisorMsg.cases.abandoned.make({ seq: j.attempt.seq })).pipe(
                Effect.andThen(continueRecovery()),
              )
            : Effect.void;
        });

        const step = Effect.fnUntraced(function* (
          phase: Phase,
          letter: string,
          f: () => Effect.Effect<Step, RunnerFailure>,
          receipt?: Receipt,
        ) {
          if (supervision !== null) {
            // The permit excludes an active callback. Pending work here belongs to a failed live call;
            // a reopened runner has already captured its interruption in ensure.
            yield* abandon;

            const { at } = yield* (yield* coordinator).status(process.name);
            yield* complete(
              SupervisorMsg.cases.begin.make({
                process: process.id,
                letter,
                build: process.build,
                phase,
                at,
              }),
            );
          }

          yield* store
            .activity(
              Activity.cases.stepping.make({ process: process.id, letter, build: process.build }),
            )
            .pipe(
              // The step has not run: its attempt is abandoned, so a later life never takes the begun
              // attempt for an interrupted step and ends this process over a failed write.
              Effect.tapError(() => abandon),
            );

          const result = yield* Effect.gen(function* () {
            if (Option.isSome(stepFault)) {
              yield* stepFault.value.before({
                name: process.name,
                process: process.id,
                letter,
                phase,
              });
            }

            return yield* Effect.suspend(f);
          }).pipe(Effect.exit);

          const j = supervision?.journal;

          if (j !== undefined && result._tag === "Failure") {
            const failed = Cause.findError(result.cause);

            if (!attempting(j)) {
              return yield* Effect.failCause(result.cause);
            }

            const { phase: _phase, at, ...attempt } = j.attempt;
            const meta = yield* from(null, yield* traceId);

            if (Cause.hasInterrupts(result.cause)) {
              yield* observed(
                SupervisorMsg.cases.interrupted.make({
                  ...attempt,
                  reason: interrupted,
                  from: meta,
                  at,
                }),
                attempt.process,
              );

              return yield* Effect.failCause(result.cause);
            }

            // A throw is the step's own crash and keeps its class. Any other typed failure is the host's.
            const wrapped = Result.isSuccess(failed)
              ? failed.success
              : new ProgramDown({
                  reason: crashWord(phase),
                  cause: Result.getOrUndefined(Cause.findDefect(result.cause)),
                });

            if (!Schema.is(ProgramDown)(wrapped)) {
              return yield* Effect.failCause(result.cause);
            }

            if (wrapped.source !== undefined) {
              yield* complete(SupervisorMsg.cases.abandoned.make({ seq: attempt.seq }));
              yield* continueRecovery();

              return yield* wrapped;
            }

            const original = "cause" in wrapped ? wrapped.cause : wrapped;
            const error = wrapped.errorClass;
            const failure = capture(j.attempt, error);

            const msg: SupervisorMsg =
              checking(j) && receipt !== undefined
                ? SupervisorMsg.cases.check_threw.make({
                    seq: attempt.seq,
                    receipt,
                    error,
                    reason: fromFailure(failure),
                    from: meta,
                  })
                : SupervisorMsg.cases.threw.make({
                    seq: attempt.seq,
                    error,
                    reason: fromFailure(failure),
                    from: meta,
                  });

            // The original program failure wins even when its observation cannot be saved, except a
            // reserve fault: that reports the brain's stop, keeping the failed step as its cause.
            yield* observed(msg, attempt.process, { failure, content: original }).pipe(
              Effect.mapError((error) => {
                const fault = reserveFault(error);

                return fault === undefined
                  ? wrapped
                  : new QuotasError({
                      reason: new RecoveryReserveExhausted({ ...fault, cause: wrapped }),
                    });
              }),
            );

            return yield* wrapped;
          }

          if (j !== undefined && stepping(j)) {
            yield* send(SupervisorMsg.cases.finished.make({ seq: j.attempt.seq }));
          }

          return yield* result.pipe(
            Effect.onExit((exit) =>
              store
                .activity(Activity.cases.idle.make({ process: process.id }))
                .pipe(
                  Effect.catch((error) =>
                    exit._tag === "Failure" ? Effect.void : Effect.fail(error),
                  ),
                ),
            ),
          );
        });

        const stepped = Effect.fnUntraced(function* (step: Step, reason: ProgramDown["reason"]) {
          return yield* step._tag === "stepped"
            ? Effect.succeed(step)
            : Effect.fail(new ProgramDown({ reason }));
        });

        /** A throw in the program's init is supervision's, as a step's is: observed, then the wait.
         *  First it abandons any attempt a failed call of this runner left open, as `step` does, so
         *  every load starts from a journal with no stale attempt. The journal takes the init attempt,
         *  under the letter `<pid>/init`, only once init has thrown, so a load whose init returns
         *  leaves the journal's counts as they were. */
        const booted = (
          init: Effect.Effect<Step, ProgramDown>,
        ): Effect.Effect<Step, RunnerFailure> =>
          Effect.andThen(
            abandon,
            init.pipe(
              Effect.catchIf(
                (down: ProgramDown) => supervision !== null && down.source === undefined,
                Effect.fnUntraced(function* (
                  down: ProgramDown,
                ): Effect.fn.Return<never, RunnerFailure> {
                  const { at } = yield* (yield* coordinator).status(process.name);
                  const letter = `${process.id}/init`;
                  yield* complete(
                    SupervisorMsg.cases.begin.make({
                      process: process.id,
                      letter,
                      build: process.build,
                      phase: "saved",
                      at,
                    }),
                  );
                  const j = supervision?.journal;

                  // `complete` took the begin, and a begin opens only its own letter's attempt (law J14): this narrows the type.
                  if (j === undefined || !stepping(j)) {
                    return yield* new LedgerError({ reason: "bad_row", cause: down });
                  }

                  const attempt = j.attempt;
                  const error = down.errorClass;
                  const failure = capture(attempt, error);
                  const meta = yield* from(null, yield* traceId);
                  yield* observed(
                    SupervisorMsg.cases.threw.make({
                      seq: attempt.seq,
                      error,
                      reason: fromFailure(failure),
                      from: meta,
                    }),
                    attempt.process,
                    { failure, content: "cause" in down ? down.cause : down },
                  ).pipe(Effect.mapError(() => down));

                  return yield* down;
                }),
              ),
            ),
          );

        /** Loads the program and its checkpoint, climbing saved state through its upgrades. */
        const load = Effect.fnUntraced(function* () {
          const saved = yield* store.load;
          const recorded = saved?.saved.build ?? process.build;
          const loaded = yield* loader.load(process.program, recorded);
          // The Worker's loader names the hash it loaded: for a build a home never kept, the code
          // that took its place at an open, so every record from here names that code (0293).
          const build =
            "hash" in loaded && Predicate.isString(loaded.hash) ? loaded.hash : recorded;
          process = { ...process, build };

          const program = loaded.declaration;

          // The machine decides whether each load's build and limit move it; the runner only reports them.
          if (supervision !== null) {
            // The build names the loader's answer, so its Msg is checked as it is made.
            const swapped = yield* SupervisorMsg.cases.swapped
              .makeEffect({ process: process.id, build })
              .pipe(Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })));

            yield* send(swapped);

            const limited = yield* SupervisorMsg.cases.limited
              .makeEffect({ maxDeliveries: program.maxDeliveries ?? null })
              .pipe(Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })));

            yield* send(limited);
          }

          if (saved === null) {
            const boot = yield* stepped(yield* booted(loaded.execution.init(null)), "load");

            const fresh: Live = {
              loaded,
              model: boot.model,
              view: boot.view,
              wake: boot.wake,
              v: program.v,
              after: 0,
              pos: 0,
              cmds: [],
            };

            return { live: fresh, dirty: false };
          }

          const decoded = decodeDispatched(saved.cmds);

          if (Result.isFailure(decoded)) {
            return yield* new ProgramDown({
              reason: "saved_state",
              error: "ProgramDown",
              cause: decoded.failure,
            });
          }

          const cmds = decoded.success;
          const { saved: next, ran } = yield* loaded.execution.upgrade(saved.saved);
          const boot = yield* stepped(
            yield* booted(loaded.execution.init(next.model)),
            "saved_state",
          );
          const upgraded = saved.saved.v !== next.v || ran.length > 0;

          if (upgraded) {
            yield* store.record(
              `upgrade:${saved.saved.v}-${next.v}:${next.after}`,
              RuntimeRecord.cases["state.upgraded"].make({
                program: program.name,
                from: saved.saved.v,
                to: next.v,
                ran,
                build: process.build,
              }),
              yield* from(null, yield* traceId),
            );
          }

          const pos =
            next.after === 0
              ? 0
              : Option.match(yield* Stream.runHead(mailbox.read(process.name, next.after - 1)), {
                  onNone: () => 0,
                  onSome: (letter) => (letter.rev === next.after ? letter.pos : 0),
                });

          retry = Arr.filter(
            cmds,
            (cmd) =>
              cmd.mail === true ||
              cmd.state === "waiting_answer" ||
              Option.exists(decodeTyped(cmd.cmd), (c) => c._tag === WRITE),
          );

          const woke: Live = {
            loaded,
            model: boot.model,
            view: boot.view,
            wake: boot.wake,
            v: next.v,
            after: next.after,
            pos,
            cmds,
          };

          return { live: woke, dirty: upgraded || saved.turn !== null };
        });

        const checkpoint = (state: Live, turn: unknown) => ({
          saved: { v: state.v, build: process.build, model: state.model, after: state.after },
          turn,
          cmds: state.cmds,
        });

        /** Shows the installed view to every watcher and sets the alarm. */
        const publish = Effect.fnUntraced(function* (before: Live, after: Live) {
          if (after.pos !== before.pos) {
            const patch = diff(before.view, after.view);

            yield* watches.publish({
              type: "patch",
              base: before.pos,
              rev: after.pos,
              patch,
            });
          }

          yield* setAlarm();
        });

        const exits = (state: Live, job: Dispatched): boolean =>
          cmdType(job) === EXIT &&
          job.oversize === undefined &&
          state.loaded.declaration.cmds.includes(EXIT) &&
          Option.isSome(decodeExit(job.cmd));

        /**
         * Accepted letters fold; other mail takes the fresh checks and cannot fail the process.
         * Every first fold saves its Cmds, but only this call's letter returns Cmds to run.
         */
        const catchUp = Effect.fnUntraced(function* (
          state: Live,
          options: { readonly mine?: string; readonly dirty?: boolean } = {},
        ) {
          if (yield* ended) {
            // SAFETY: an ended life folds no letter, so it makes no Cmd; the literal is empty, and an
            // empty array is a ReadonlyArray of any element type.
            return { state, fresh: [] as ReadonlyArray<Dispatched>, mine: Option.none<History>() };
          }

          const letters = yield* Stream.runCollect(mailbox.read(process.name, state.after));

          if (letters.length === 0 && options.dirty !== true) {
            // SAFETY: with no letter read and nothing dirty there is nothing to fold, and this empty
            // literal holds no element, so naming its element type Dispatched cannot be wrong.
            return { state, fresh: [] as ReadonlyArray<Dispatched>, mine: Option.none<History>() };
          }

          // Read only for a fold: an empty call leaves the checkpoint unread.
          const saved = yield* store.load;

          if (saved === null) {
            yield* store.save(checkpoint(state, null));
          }

          let model = state.model;
          let view = state.view;
          let wake = state.wake;
          const fresh: Array<Dispatched> = [];
          let cmds = state.cmds;
          const placed: Array<Placed> = [];
          const prepared = Schema.decodeUnknownOption(Turn)(saved?.turn);

          // The raw inbox keeps canceled signals; the manager filters them for this process.
          const signals = new Set(
            Arr.some(letters, (letter) => inSignalSpace(letter.id))
              ? Arr.map(
                  yield* Stream.runCollect(manager.receive(process.id, state.after)),
                  (letter) => letter.id,
                )
              : [],
          );

          let mine = Option.none<History>();
          const drain: Array<Dispatched> = [];
          let alive: boolean | undefined;
          let stop = letters.length;
          let skippedNotices = 0;

          for (const [index, letter] of letters.entries()) {
            const signal = inSignalSpace(letter.id);

            if (signal && !signals.has(letter.id)) {
              continue;
            }

            const down = signal ? decodeDown(letter.m) : Option.none();

            if (
              signal &&
              !Option.exists(down, (m) => m.to._tag === "process" && m.to.process === process.id)
            ) {
              continue;
            }

            const own = inRunnerSpace(letter.id) && Str.startsWith(`${process.id}/`)(letter.id);

            const ending = Option.getOrElse(
              Arr.findFirstIndex(cmds, (job) => exits(state, job)),
              () => -1,
            );

            // Only answers to Cmds before exit may still fold. Ordinary mail waits for the next life.
            if (
              ending >= 0 &&
              !Arr.some(cmds.slice(0, ending), (job) => own && letter.id === `${job.id}/answer`)
            ) {
              stop = Math.min(stop, index);
              continue;
            }

            const accepted =
              signal ||
              own ||
              letter.id === options.mine ||
              Option.exists(prepared, (turn) => turn.id === letter.id) ||
              (yield* store.placed(letter.id)) !== null ||
              // An earlier life of this name accepted it; an old life's own mail never drives this one.
              (!inRunnerSpace(letter.id) && (yield* store.placedByAny(letter.id)) !== null);

            // A stopped life leaves its ordinary mail, in order, to the life that follows it.
            if (!accepted) {
              alive = alive ?? (yield* living);

              if (!alive) {
                stop = index;
                break;
              }
            }

            const input = Option.isSome(down) ? down.value : letter.m;
            const m =
              accepted && !own && letter.parent !== null ? stamp(input, letter.parent) : input;

            const folded = accepted
              ? yield* stepped(
                  yield* step("saved", letter.id, () => state.loaded.execution.fold(model, m)),
                  crashWord("saved"),
                )
              : yield* receive(state, model, letter.id, letter.m);

            if (folded._tag === "refused") {
              if (inNoticeSpace(letter.id)) {
                skippedNotices++;
              }

              continue;
            }

            yield* store.record(
              `step:${letter.id}`,
              RuntimeRecord.cases.stepped.make({
                input: letter.id,
                pos: letter.pos,
                build: process.build,
              }),
              yield* from(letter.parent, letter.traceId),
            );
            model = folded.model;
            view = folded.view;
            wake = folded.wake;
            placed.push({ id: letter.id, rev: letter.rev, pos: letter.pos });

            // The brain saves a monitor's answer in its own turn, so any catch-up may fold it first:
            // what its step made is still this life's to run, as if `settle` had folded it.
            const settled =
              own &&
              Arr.some(cmds, (cmd) => letter.id === `${cmd.id}/answer` && cmdType(cmd) === MONITOR);

            if (own && Str.endsWith("/answer")(letter.id)) {
              cmds = Arr.filter(
                cmds,
                (cmd) => cmd.id !== Str.slice(0, -"/answer".length)(letter.id),
              );
            }

            const owed = !accepted || settled || letter.id === options.mine;
            // Host Cmds retry by stable id after a prepared turn's checkpoint failed.
            const preparedTurn = Option.exists(prepared, (turn) => turn.id === letter.id);

            const dispatched = Arr.map(folded.cmds, (cmd, index): Dispatched => ({
              id: `${process.id}/${letter.pos}/${index}`,
              cmd,
              state: "dispatched",
              parent: letter.parent,
              traceId: letter.traceId,
              build: process.build,
              ...((owed || preparedTurn) && Option.exists(decodeTyped(cmd), (c) => HOST.has(c._tag))
                ? { mail: true as const }
                : {}),
              ...(Option.exists(decodeTyped(cmd), (c) => c._tag === SEND_CHUNKS)
                ? { chunk: chunkBytes }
                : {}),
              ...Option.getOrElse(oversized(cmd), () => ({})),
            }));

            cmds = [...cmds, ...dispatched];

            if (letter.id === options.mine) {
              mine = Option.some(letter);
              fresh.push(...dispatched);
            } else {
              drain.push(
                ...Arr.filter(dispatched, (job) => !accepted || settled || job.mail === true),
              );
            }
          }

          if (skippedNotices > 0) {
            yield* Effect.annotateCurrentSpan(tag("notices.skipped"), skippedNotices);
          }

          const last = letters.slice(0, stop).at(-1);

          const next: Live = {
            ...state,
            model,
            view,
            wake,
            after: last?.rev ?? state.after,
            pos: last?.pos ?? state.pos,
            cmds,
          };

          yield* store.save(checkpoint(next, null), placed);
          // The ack follows the save, never runs ahead of it: a crash between them leaves it behind.
          yield* ack(next.pos);
          drained = [...drained, ...drain];

          // 0528: the mail wake clears once nothing is left behind it. The permit is held, and a
          // ping or a failed send after this sets it again.
          if (stop === letters.length && nothingLeftBehind(cmds)) {
            mailRetry = null;
          }

          live = next;
          yield* publish(state, next);

          // SAFETY: `fresh` is the Array<Dispatched> declared at the top of this call; the cast only
          // drops its mutable methods, and nothing pushes to it once this call returns.
          return { state: next, fresh: fresh as ReadonlyArray<Dispatched>, mine };
        });

        const receive = Effect.fnUntraced(function* (
          state: Live,
          model: unknown,
          id: string,
          m: unknown,
        ) {
          const refused = Step.cases.refused.make({ reason: "bad_msg" });

          if (hasParent(m)) {
            return refused;
          }

          if (!inNoticeSpace(id)) {
            const port = inputPort(state, m);

            if (port === undefined || !port.write || port.personOnly) {
              return refused;
            }
          }

          return yield* (
            inNoticeSpace(id) ? Effect.succeed(true) : state.loaded.execution.admit(m)
          ).pipe(
            Effect.flatMap((admitted) =>
              admitted ? state.loaded.execution.step(model, m) : Effect.succeed(refused),
            ),
            Effect.catchIf(
              (error) => error.reason === "step" && error.source === undefined,
              () => Effect.succeed(refused),
            ),
          );
        });

        /** The live process, loaded and caught up. */
        const ready = Effect.fnUntraced(function* () {
          yield* ensure();

          if (recovering(supervision)) {
            return yield* new ProgramDown({ reason: "saved_letter" });
          }

          let state: Live;

          // A saved place ahead of the last ack is an ack that was lost: tell the brain again first.
          if (live !== null) {
            yield* ack(live.pos);
            state = (yield* catchUp(live)).state;
          } else {
            const { live: loaded, dirty } = yield* load();
            yield* ack(loaded.pos);
            state = (yield* catchUp(loaded, { dirty })).state;
          }

          live = state;
          yield* setAlarm();

          return state;
        });

        /** Takes the writes and sends an earlier life left dispatched, and the Cmds a drain of
         *  ordinary mail made, to run them once. */
        const takeRetry = () => {
          const taken = Arr.filter(
            [...retry, ...drained],
            (job) => live !== null && Arr.some(live.cmds, (cmd) => cmd.id === job.id),
          );

          retry = [];
          drained = [];

          return taken;
        };

        /** Nothing waits behind the mail wake: no host Cmd is owed, and takeRetry has nothing left to
         *  run, neither an earlier life's writes and sends nor the Cmds a drain of ordinary mail made. */
        const nothingLeftBehind = (cmds: ReadonlyArray<Dispatched>): boolean =>
          !owesHostCmd(cmds) && retry.length === 0 && drained.length === 0;

        // --- Cmds ---------------------------------------------------------------------------

        const at = Clock.currentTimeMillis;

        /** The Cmd an answer echoes. A start_child's `ok` drops its input; a start_child's, stop_child's
         *  or exit's `err` keeps only its `_tag`, since a refused operand may hold anything its program
         *  put there. A send_chunks keeps `{_tag, to, as}` and never its items, on `ok` and on `err`:
         *  operands just under the input cap plus the answer's own fields would pass the row cap, and
         *  the answer would never be saved. */
        const echo = (job: Dispatched, outcome: "ok" | "err"): Schema.Json => {
          const type = cmdType(job);

          if (type === SEND_CHUNKS) {
            return withoutItems(job.cmd);
          }

          return type !== START_CHILD && type !== STOP_CHILD && type !== EXIT
            ? job.cmd
            : outcome === "err"
              ? { _tag: type }
              : withoutInput(job.cmd);
        };

        const ok = Effect.fnUntraced(function* (job: Dispatched, value: unknown) {
          return yield* Effect.map(at, (time) => ({
            _tag: `${cmdType(job)}_ok`,
            cmd: echo(job, "ok"),
            value,
            at: time,
          }));
        });

        const err = Effect.fnUntraced(function* (
          job: Dispatched,
          reason: string,
          error: unknown = failure(reason),
        ) {
          return yield* Effect.map(at, (time) => ({
            _tag: `${cmdType(job)}_err`,
            cmd: echo(job, "err"),
            error,
            reason,
            at: time,
          }));
        });

        /** The span one Cmd runs in. */
        const cmdSpan = Effect.fn("runner.cmd")(function* <A, E>(
          job: Dispatched,
          work: Effect.Effect<A, E>,
        ) {
          yield* Effect.annotateCurrentSpan({
            [PROCESS]: process.id,
            [tag("cmd")]: cmdType(job),
            [tag("id")]: job.id,
          });

          return yield* work;
        });

        /** A checked write: the event must be declared, not reserved, and match its schema. */
        const write = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const input = decodeWriteCmd(job.cmd);

          if (Result.isFailure(input)) {
            return yield* err(job, "bad_cmd");
          }

          const { stream, write: asked } = input.success;
          const event = asked.event;
          const kind = Predicate.isString(event._tag) ? event._tag : null;
          const writes = state.loaded.declaration.writes;
          const policy = kind !== null && Rec.has(writes, kind) ? writes[kind] : undefined;

          if (kind === null || RESERVED.has(kind) || policy === undefined || !isEvent(event)) {
            return yield* err(job, "bad_cmd");
          }

          if (
            brainOnly({ stream, id: job.id, tag: kind }) ||
            stream === "gateway" ||
            Str.startsWith("gateway/")(stream) ||
            (Str.endsWith("/inbox")(stream) && stream !== `${process.name}/inbox`)
          ) {
            return yield* err(job, "forbidden");
          }

          if (!(yield* state.loaded.execution.check(kind, event))) {
            return yield* err(job, "bad_cmd");
          }

          const commit = (links: ReadonlyArray<Tracer.SpanLink>) =>
            Effect.fn("runner.write", {
              attributes: {
                [PROCESS]: process.id,
                [tag("write")]: job.id,
                [tag("stream")]: stream,
              },
              links,
            })(function* <E>(appended: Effect.Effect<Appended, E>) {
              return yield* appended;
            });

          const attempt: Effect.Effect<Appended, WriteFailure> = Effect.gen(function* () {
            if (asked._tag === "own") {
              if (policy.personOnly) {
                return yield* new SigningRefused({ reason: "person_only" });
              }

              return yield* commit([])(checked.own(job.id, stream, event));
            }

            if (checked.sign === undefined && Option.isNone(sessions)) {
              return yield* Effect.die(new Error("a caused write needs a SessionManager"));
            }

            const session = yield* checked.sign !== undefined
              ? checked.sign(job.id, asked.parent, kind)
              : Option.getOrThrow(sessions)
                  .signer(asked.parent, process.id, kind)
                  .pipe(Effect.provideService(SignRequest, { id: job.id }));

            return yield* commit([{ span: Tracer.externalSpan(session.span), attributes: {} }])(
              checked.commit(job.id, session, stream, event),
            );
          });

          // A refusal is the Cmd's answer; a storage failure is not, so the Cmd stays dispatched.
          const answer = yield* attempt.pipe(
            Effect.map((placed): Result.Result<Appended, string> => Result.succeed(placed)),
            Effect.catchIf(
              (e): e is SigningRefused | NotGranted =>
                e instanceof SigningRefused || e instanceof NotGranted,
              (e) =>
                Effect.succeed<Result.Result<Appended, string>>(
                  Result.fail(e instanceof SigningRefused ? e.reason : "not_granted"),
                ),
            ),
          );

          if (Result.isFailure(answer)) {
            return yield* err(job, answer.failure);
          }

          if (answer.success._tag === "refused") {
            return yield* err(job, answer.success.reason);
          }

          return yield* ok(job, answer.success);
        });

        /** One letter, mailed as this life under `command`, never as a sender the Cmd claims. A
         *  refusal or `full` is an answer; a storage or wake failure is not, so the Cmd stays
         *  dispatched. */
        const deliver = Effect.fnUntraced(function* (
          mailer: MailDelivery["Service"],
          job: Dispatched,
          mailing: { readonly command: string; readonly to: string; readonly m: unknown },
        ) {
          const sent = yield* mailer
            .send({
              ...mailing,
              source: { name: process.name, process: process.id },
              from: yield* from(job.parent, job.traceId),
            })
            .pipe(Effect.result);

          if (Result.isSuccess(sent)) {
            return Result.succeed(sent.success);
          }

          const { reason } = sent.failure;

          if (isRefusal(reason) || reason === "full") {
            return Result.fail(reason);
          }

          return yield* new LedgerError({
            reason: reason === "storage" ? "storage" : "unreachable",
            message: Cause.pretty(Cause.fail(sent.failure)),
          });
        });

        /** The built-in Send. A refusal is its answer, and so is `full`: the program decides whether
         *  to send again. */
        const mail = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const input = decodeSendInput(job.cmd);

          if (
            Result.isFailure(input) ||
            !state.loaded.declaration.cmds.includes(SEND) ||
            Option.isNone(delivery)
          ) {
            return yield* err(job, "bad_cmd");
          }

          const queued = yield* deliver(delivery.value, job, {
            command: job.id,
            to: input.success.to,
            m: input.success.m,
          });

          return Result.isSuccess(queued)
            ? yield* ok(job, yield* Schema.encodeEffect(Queued)(queued.success).pipe(Effect.orDie))
            : yield* err(job, queued.failure);
        });

        /**
         * The built-in chunked send: it cuts the items with the size the Cmd was dispatched with and
         * delivers part `seq` under `<cmd id>/part/<seq>`, in order. Each try starts at part 0, and a
         * saved part answers its first receipt. A full inbox answers none, so the Cmd stays owed and
         * its alarm tries again, as a blocked pipe writer waits. A refusal is the answer, the parts
         * already saved stay, and the reader's `Chunk.join` says the send is cut.
         */
        const chunks = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const input = decodeChunksInput(job.cmd);

          if (job.oversize === "too_big") {
            return Option.some(yield* err(job, "too_big"));
          }

          if (
            Result.isFailure(input) ||
            !state.loaded.declaration.cmds.includes(SEND_CHUNKS) ||
            Option.isNone(delivery)
          ) {
            return Option.some(yield* err(job, "bad_cmd"));
          }

          const { to, as, items } = input.success;
          const cut = Chunk.cut({ id: job.id, type: as, items }, job.chunk ?? chunkBytes);

          if (Result.isFailure(cut)) {
            return Option.some(yield* err(job, "too_big"));
          }

          for (const letter of cut.success) {
            const queued = yield* deliver(delivery.value, job, {
              command: `${job.id}/part/${letter.part.seq}`,
              to,
              m: letter,
            });

            if (Result.isFailure(queued)) {
              const reason = queued.failure;
              yield* Effect.annotateCurrentSpan({
                [tag("part")]: letter.part.seq,
                [tag("answer")]: reason,
              });

              return reason === "full" ? Option.none() : Option.some(yield* err(job, reason));
            }
          }

          const chunked = yield* Schema.encodeEffect(Chunked)(
            Chunked.make({ id: job.id, letters: cut.success.length }),
          ).pipe(Effect.orDie);

          return Option.some(yield* ok(job, chunked));
        });

        /** Saves a hands Cmd's waiting task on its dispatched entry, so this life owes it nothing until
         *  a wake or a due asks again. The permit is held. */
        const wait = Effect.fnUntraced(function* (
          job: Dispatched,
          waiting: NonNullable<Dispatched["hands"]>,
        ) {
          const saved =
            live === null
              ? undefined
              : Option.getOrUndefined(Arr.findFirst(live.cmds, (cmd) => cmd.id === job.id));

          if (live === null || saved === undefined || saved.hands?._tag === waiting._tag) {
            return;
          }

          const next = {
            ...live,
            cmds: Arr.map(live.cmds, (cmd) =>
              cmd.id === job.id ? { ...cmd, hands: waiting } : cmd,
            ),
          };

          yield* store.save(checkpoint(next, null));
          live = next;
          yield* setAlarm();
        });

        /** The built-in hands Cmd: the Project keeps its task under the Cmd's own id, for the person's
         *  hands. A finished task or a refusal is its answer. A waiting task answers nothing yet, and a
         *  failed ask is not an answer either: the Cmd stays dispatched, and an alarm asks again. The
         *  ask is the life that dispatched it, `origin`, even if a restart or a swap moved on since. */
        const hands = Effect.fnUntraced(function* (
          state: Live,
          job: Dispatched,
          origin: Descriptor,
        ) {
          const input = decodeHands(job.cmd);

          if (
            Option.isNone(input) ||
            !state.loaded.declaration.cmds.includes(HANDS) ||
            Option.isNone(handsTasks)
          ) {
            return Option.some(yield* err(job, "bad_cmd"));
          }

          const replied = yield* handsTasks.value
            .ask(
              {
                id: job.id,
                process: origin.id,
                name: origin.name,
                program: origin.program,
                build: origin.build,
                command: input.value.command,
                parent: job.parent,
                traceId: job.traceId,
              },
              { ...(yield* from(job.parent, job.traceId)), build: origin.build },
            )
            .pipe(Effect.result);

          // A failed ask may pass, so it is no reply and changes nothing the delivery saved. A waiting
          // Cmd is owed nothing, so this alarm is what asks it again. A refusal for good, `id_reused`
          // included, is a reply, and the program reads it.
          if (Result.isFailure(replied)) {
            yield* permit.withPermit(retryLater);

            return yield* new LedgerError({
              reason: replied.failure.reason === "storage" ? "storage" : "unreachable",
              message: Cause.pretty(Cause.fail(replied.failure)),
            });
          }

          const [before] = handsDelivery.init(job.hands ?? null, undefined);
          const [next] = applyCell(handsDelivery, before, Replied.make({ reply: replied.success }));

          if (next._tag === "result") {
            const { answer } = next;

            return Option.some(
              answer._tag === "ok"
                ? yield* ok(job, encodeResult(answer.result))
                : yield* err(job, answer.reason),
            );
          }

          if (next._tag === "waiting") {
            yield* permit.withPermit(wait(job, next));
          }

          return Option.none();
        });

        /** The built-in start_child: the loader names the program and its hash, this life is the
         *  requester and this Cmd's id is the start's. A refusal is its answer; storage is not, so the
         *  Cmd stays dispatched, and its failure carries the reason only. */
        const startChild = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          // An oversize start kept only the operands that fit, and its refusal, judged at dispatch.
          const input = job.oversize === undefined ? decodeStartChild(job.cmd) : Option.none();
          const program = Option.map(
            job.oversize === undefined ? input : decodeKept(job.cmd),
            (c) => c.program,
          );

          if (
            !state.loaded.declaration.cmds.includes(START_CHILD) ||
            Option.isNone(children) ||
            job.oversize === "bad_cmd" ||
            (Option.isNone(program) && job.oversize !== "no_program")
          ) {
            return yield* err(job, "bad_cmd");
          }

          if (Option.isNone(program)) {
            return yield* err(job, "no_program");
          }

          // By name only: the loader's second argument picks the code to load, and this life's
          // build is the requester's code, not the child's.
          const code = yield* loader.load(program.value).pipe(Effect.result);

          if (Result.isFailure(code)) {
            return code.failure.reason === "no_program"
              ? yield* err(job, "no_program")
              : yield* new LedgerError({ reason: "unreachable" });
          }

          // Operands over the row limit were never saved: the refusal order goes on without Children.start.
          if (Option.isNone(input)) {
            return yield* err(job, job.oversize ?? "bad_cmd");
          }

          const { name, input: first } = input.value;

          // The Worker's loader names its build's hash; the Node loader runs this runner's build.
          const hash =
            "hash" in code.success && Predicate.isString(code.success.hash)
              ? code.success.hash
              : process.build;

          const started = yield* children.value
            .start(
              {
                id: job.id,
                name,
                code: { program: program.value, hash },
                requester: Recipient.cases.process.make({ process: process.id }),
                ...(first === undefined ? {} : { input: first }),
              },
              yield* from(job.parent, job.traceId),
            )
            .pipe(Effect.result);

          if (Result.isSuccess(started)) {
            return yield* ok(
              job,
              yield* Schema.encodeEffect(Started)(started.success).pipe(Effect.orDie),
            );
          }

          const { reason } = started.failure;

          return reason === "storage"
            ? yield* new LedgerError({ reason: "storage" })
            : yield* err(job, reason);
        });

        /** The built-in stop_child, OTP's terminate_child: this life is the requester, and only a child
         *  its name started ends, with `shutdown`. A refusal is its answer; storage is not, so the Cmd
         *  stays dispatched. */
        const stopChild = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const input = decodeStopChild(job.cmd);

          if (
            !state.loaded.declaration.cmds.includes(STOP_CHILD) ||
            Option.isNone(children) ||
            Option.isNone(input)
          ) {
            return yield* err(job, "bad_cmd");
          }

          const stopped = yield* children.value
            .stop(
              {
                name: input.value.name,
                requester: Recipient.cases.process.make({ process: process.id }),
              },
              yield* from(job.parent, job.traceId),
            )
            .pipe(Effect.result);

          if (Result.isSuccess(stopped)) {
            return yield* ok(job, null);
          }

          const { reason } = stopped.failure;

          return reason === "storage"
            ? yield* new LedgerError({ reason: "storage" })
            : yield* err(job, reason);
        });

        /** The built-in monitor, OTP's monitor(process, Name): this life is the watcher and this Cmd's
         *  id is the ref. The brain saves the answer in the watch's own turn, so a watch answers none
         *  here; a refusal is the answer to place. Storage is not an answer, so the Cmd stays
         *  dispatched and asks again under the same ref. */
        const watch = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const input = decodeMonitor(job.cmd);

          if (
            !state.loaded.declaration.cmds.includes(MONITOR) ||
            Option.isNone(monitors) ||
            Option.isNone(input)
          ) {
            return Option.some(yield* err(job, "bad_cmd"));
          }

          const watched = yield* monitors.value
            .monitor(
              {
                id: job.id,
                name: input.value.name,
                watcher: Recipient.cases.process.make({ process: process.id }),
              },
              yield* from(job.parent, job.traceId),
            )
            .pipe(Effect.result);

          if (Result.isSuccess(watched)) {
            return Option.none();
          }

          const { reason } = watched.failure;

          return reason === "storage"
            ? yield* new LedgerError({ reason: "storage" })
            : Option.some(yield* err(job, reason));
        });

        /** The built-in demonitor, OTP's demonitor(Ref, [flush]): only this life's own watch under the
         *  ref ends, and the receive filter keeps an unread DOWN for it from folding. It refuses
         *  nothing; storage leaves the Cmd dispatched. */
        const unwatch = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const input = decodeDemonitor(job.cmd);

          if (
            !state.loaded.declaration.cmds.includes(DEMONITOR) ||
            Option.isNone(monitors) ||
            Option.isNone(input)
          ) {
            return yield* err(job, "bad_cmd");
          }

          yield* monitors.value
            .demonitor(
              {
                ref: input.value.ref,
                watcher: Recipient.cases.process.make({ process: process.id }),
              },
              yield* from(job.parent, job.traceId),
            )
            .pipe(Effect.mapError(() => new LedgerError({ reason: "storage" })));

          return yield* ok(job, null);
        });

        /** The built-in exit: this life ends with `normal`, as OTP's `{stop, normal, State}`, and
         *  answers nothing. `null` is the ended life; a malformed exit is answered `bad_cmd`. */
        const stop = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          if (!exits(state, job)) {
            return yield* err(job, "bad_cmd");
          }

          const tracer = yield* Tracer.Tracer;

          const safe = Tracer.make({
            context: tracer.context,
            span(options) {
              const span = tracer.span(options);
              const attribute = span.attribute.bind(span);
              span.attribute = (key, value) => {
                if (key !== "fab.ledger.code") {
                  attribute(key, key === "error.type" ? "LedgerError" : value);
                }
              };

              const end = span.end.bind(span);
              span.end = (time, exit) =>
                end(
                  time,
                  Exit.isSuccess(exit) ? exit : Exit.fail(new LedgerError({ reason: "storage" })),
                );

              return span;
            },
          });

          yield* manager
            .exit(
              process.id,
              ExitReason.cases.normal.make({}),
              yield* from(job.parent, job.traceId),
            )
            .pipe(
              Effect.withTracer(safe),
              Effect.mapError(() => new LedgerError({ reason: "storage" })),
              Effect.catchDefect(() => Effect.die(new Error("process.exit failed"))),
            );

          return null;
        });

        /** A handler's Cmd. Only a declared Cmd with a handler runs; its answer is checked. */
        const handle = Effect.fnUntraced(function* (state: Live, job: Dispatched) {
          const type = cmdType(job);
          const declared = state.loaded.declaration.cmds.includes(type);
          const run = state.loaded.handler(type);

          if (!declared || Option.isNone(run)) {
            return yield* err(job, "bad_cmd");
          }

          // The handler's own failure ends its span failed, with the message as deletable content.
          const exit = yield* cmdSpan(job, run.value(job.cmd)).pipe(Effect.exit);

          if (exit._tag === "Failure") {
            // An interrupted handler stays dispatched: nobody knows whether it acted.
            if (Cause.hasInterrupts(exit.cause)) {
              return yield* Effect.interrupt;
            }

            return yield* err(job, "handler_failed");
          }

          const outcome: Outcome<unknown, unknown> = exit.value;

          // The box checks the declared tag and encodes the answer; an Err
          // also carries its tag as `reason`, as the runner's own errors do.
          return yield* state.loaded.execution.reply(job.cmd, { ...outcome, at: yield* at }).pipe(
            Effect.map((m) => {
              const tag = outcome._tag === "Err" ? errTag(outcome.error) : undefined;

              return tag === undefined
                ? m
                : Option.match(decodeJsonObject(m), {
                    onNone: () => m,
                    onSome: (o) => ({ ...o, reason: tag }),
                  });
            }),
            Effect.catchIf(
              (error) => error.reason === "step" && error.source === undefined,
              () => err(job, "bad_cmd"),
            ),
          );
        });

        /** Runs one saved Cmd, saves its answer as a letter, and folds it. Answers the Cmds that
         *  answer's step made. A failure that is not an answer leaves the Cmd dispatched. */
        const dispatch = Effect.fnUntraced(function* (
          job: Dispatched,
        ): Effect.fn.Return<ReadonlyArray<Dispatched>, RunnerFailure> {
          if (
            !Str.startsWith(`${process.id}/`)(job.id) ||
            (yield* ended) ||
            recovering(supervision)
          ) {
            return [];
          }

          const origin = process;
          const originStore = store;
          const state = live;

          // Mail to one name keeps its Cmd order: it waits behind an earlier chunked send still owed.
          if (state === null || behind(state.cmds, job)) {
            return [];
          }

          const type = cmdType(job);

          // An answer saved while the program had no room is mailed as it was, and the Cmd never runs again.
          if (job.state === "waiting_answer") {
            return yield* place(job, origin, originStore, job.answer);
          }

          if (type === HANDS) {
            const answer = yield* cmdSpan(job, hands(state, job, origin));

            return Option.isNone(answer)
              ? []
              : yield* place(job, origin, originStore, answer.value);
          }

          if (type === MONITOR) {
            const refusal = yield* cmdSpan(job, watch(state, job));

            return Option.isSome(refusal)
              ? yield* place(job, origin, originStore, refusal.value)
              : yield* settle(job, origin);
          }

          const answered: Option.Option<unknown> =
            type === SEND_CHUNKS
              ? yield* cmdSpan(job, chunks(state, job))
              : Option.some(
                  yield* type === WRITE
                    ? cmdSpan(job, write(state, job))
                    : type === SEND
                      ? cmdSpan(job, mail(state, job))
                      : type === START_CHILD
                        ? cmdSpan(job, startChild(state, job))
                        : type === STOP_CHILD
                          ? cmdSpan(job, stopChild(state, job))
                          : type === DEMONITOR
                            ? cmdSpan(job, unwatch(state, job))
                            : type === EXIT
                              ? cmdSpan(job, stop(state, job))
                              : handle(state, job),
                );

          // A chunked send waiting on a full inbox has no answer yet: its owed entry's alarm tries again.
          if (Option.isNone(answered)) {
            return [];
          }

          const m = answered.value;

          if (m === null) {
            // The life ended: what it still owed, the Cmds listed after its exit included, never runs.
            return yield* permit.withPermit(
              Effect.gen(function* () {
                if (origin.id === process.id && live !== null) {
                  live = { ...live, cmds: [] };
                  yield* store.save(checkpoint(live, null));
                  yield* setAlarm();
                }

                return [];
              }),
            );
          }

          return yield* place(job, origin, originStore, m);
        });

        /** Saves one Cmd's answer as its letter and folds it, or, when the life that dispatched it
         *  ended meanwhile, records it in that life's stream. Answers the Cmds the fold made. */
        const place = (
          job: Dispatched,
          origin: Descriptor,
          originStore: ProcessStore["Service"],
          m: unknown,
        ) =>
          permit
            .withPermit(
              Effect.gen(function* () {
                const answer = `${job.id}/answer`;

                if (origin.id !== process.id || recovering(supervision)) {
                  // The answer is one this runner built or its box encoded, so one that is not JSON is a bug.
                  const json = yield* Schema.decodeUnknownEffect(Schema.Json)(m).pipe(Effect.orDie);
                  yield* originStore.record(
                    answer,
                    RuntimeRecord.cases["cmd.answered"].make({
                      m: json,
                      cmd: job.id,
                      build: origin.build,
                    }),
                    { ...(yield* from(job.parent, job.traceId)), build: origin.build },
                  );
                  const old = yield* originStore.load;

                  if (old !== null) {
                    yield* originStore.save({
                      ...old,
                      cmds: Arr.filter(
                        old.cmds,
                        (cmd) =>
                          !Predicate.isObjectOrArray(cmd) || !("id" in cmd) || cmd.id !== job.id,
                      ),
                    });
                  }

                  return [];
                }

                const current = yield* ready();

                const sent = yield* mailbox
                  .send(process.name, answer, m, yield* from(job.parent, job.traceId))
                  .pipe(
                    Effect.provideService(RunnerMail, { process: process.id, name: process.name }),
                  );

                if (sent._tag === "refused") {
                  if (sent.reason === "quota") {
                    return yield* new QuotaWaiting();
                  }

                  return yield* new LedgerError({ reason: "refused", message: sent.reason });
                }

                return (yield* catchUp(current, { mine: answer })).fresh;
              }),
            )
            .pipe(
              Effect.catchTag("QuotaWaiting", () =>
                permit.withPermit(
                  Effect.gen(function* () {
                    if (live !== null && job.state !== "waiting_answer") {
                      const answer = yield* Schema.decodeUnknownEffect(Schema.Json)(m).pipe(
                        Effect.orDie,
                      );

                      const next = {
                        ...live,
                        cmds: Arr.map(live.cmds, (cmd): Dispatched =>
                          cmd.id === job.id ? { ...cmd, state: "waiting_answer", answer } : cmd,
                        ),
                      };

                      yield* store.save(checkpoint(next, null));
                      live = next;
                    }

                    yield* waitForRoom;

                    // SAFETY: this quota-wait path folds no letter and makes no Cmd, so the answer
                    // is this empty literal, and an array with no element fits any element type.
                    return [] as ReadonlyArray<Dispatched>;
                  }),
                ),
              ),
            );

        /** Folds an answer the brain already saved as this Cmd's letter, as `place` folds the one it
         *  sends. Answers the Cmds the fold made. A life that ended meanwhile never folds it, and a
         *  recovering one folds it on its next catch-up, as it does every answer of its own. */
        const settle = (job: Dispatched, origin: Descriptor) =>
          permit.withPermit(
            Effect.gen(function* () {
              if (origin.id !== process.id || recovering(supervision)) {
                return [];
              }

              const current = live ?? (yield* ready());

              return (yield* catchUp(current, { mine: `${job.id}/answer` })).fresh;
            }),
          );

        /** Sets the alarm that tries a failed drain again. The permit is held. */
        const retryLater = Effect.gen(function* () {
          const backoff = supervision?.policy.backoff.minMs ?? defaultPolicy.backoff.minMs;
          mailRetry = (yield* Clock.currentTimeMillis) + backoff;
          yield* setAlarm();
        });

        /** A host Cmd runs once at a time while dispatched; its owed entry keeps the retry alarm. */
        const sendOnce = (
          job: Dispatched,
        ): Effect.Effect<ReadonlyArray<Dispatched>, RunnerFailure> =>
          Effect.suspend(() => {
            if (
              sending.has(job.id) ||
              live === null ||
              !Arr.some(live.cmds, (cmd) => cmd.id === job.id)
            ) {
              return Effect.succeed([]);
            }

            sending.add(job.id);

            return dispatch(job).pipe(Effect.ensuring(Effect.sync(() => sending.delete(job.id))));
          });

        /** Runs Cmds in order, each one's follow-ups before the next. */
        const runAll = Effect.fnUntraced(function* (
          jobs: ReadonlyArray<Dispatched>,
        ): Effect.fn.Return<void, RunnerFailure> {
          yield* Effect.forEach(
            jobs,
            (job) => Effect.flatMap(HOST.has(cmdType(job)) ? sendOnce(job) : dispatch(job), runAll),
            {
              concurrency: 1,
              discard: true,
            },
          );
        });

        /** One public call: its span, saved writes and recovery under the permit, its Cmds, then
         *  the flush, on success and failure. */
        const call = (name: string) => {
          const operation = Effect.fn(name)(function* <A>(
            turn: Effect.Effect<
              { readonly answer: A; readonly jobs: ReadonlyArray<Dispatched> },
              RunnerFailure
            >,
            time?: number,
          ) {
            // The process this call starts on: a successor's calls carry its own ID.
            yield* Effect.annotateCurrentSpan({
              [PROCESS]: process.id,
              [tag("name")]: process.name,
            });
            const queuedAt = yield* Clock.currentTimeMillis;

            const { answer, jobs } = yield* permit.withPermit(
              Effect.gen(function* () {
                if (name === "runner.swap") {
                  yield* Effect.annotateCurrentSpan(
                    "wait.ms",
                    (yield* Clock.currentTimeMillis) - queuedAt,
                  );
                }

                // The platform consumes the alarm before due enters this wrapper.
                if (time !== undefined) {
                  alarmAt = undefined;
                }

                yield* ensure(time);
                const { answer, jobs } = yield* turn;

                return { answer, jobs: [...takeRetry(), ...jobs] };
              }),
            );

            if (jobs.length > 0) {
              yield* commandPermit.withPermit(runAll(jobs));
            }

            return answer;
          });

          return Effect.fnUntraced(function* <A>(
            turn: Effect.Effect<
              { readonly answer: A; readonly jobs: ReadonlyArray<Dispatched> },
              RunnerFailure
            >,
            time?: number,
          ) {
            const exit = yield* Effect.exit(operation(turn, time));

            return yield* recording.flush.pipe(
              Effect.flatMap(() => exit),
              Effect.catch((error) => (exit._tag === "Failure" ? exit : Effect.fail(error))),
            );
          });
        };

        const open = call("runner.open");
        const msg = call("runner.step");
        const due = call("runner.due");
        const init = call("runner.init");
        const restart = call("runner.restart.request");

        return {
          swap: (request: {
            readonly load: string;
            readonly program: string;
            readonly hash: string;
          }) =>
            call("runner.swap")<Swapped>(
              Effect.gen(function* () {
                const saved = live === null ? yield* store.load : null;
                const was = saved?.saved.build ?? process.build;

                yield* Effect.annotateCurrentSpan({ program: request.program, hash: request.hash });

                if (was === request.hash) {
                  yield* Effect.annotateCurrentSpan("outcome", "same");

                  return { answer: Swapped.cases.same.make({}), jobs: [] };
                }

                const journal = supervision?.journal;

                if (journal !== undefined && !idle(journal)) {
                  yield* Effect.annotateCurrentSpan("outcome", "not_now");

                  return { answer: Swapped.cases.not_now.make({ state: journal._tag }), jobs: [] };
                }

                const state = yield* ready();

                if (process.build === request.hash) {
                  yield* Effect.annotateCurrentSpan("outcome", "same");

                  return { answer: Swapped.cases.same.make({}), jobs: [] };
                }

                const refuse = Effect.fnUntraced(function* (reason: "shape" | "newer" | "load") {
                  yield* store.record(
                    `code.refused:${request.load}`,
                    RuntimeRecord.cases["code.refused"].make({
                      program: request.program,
                      hash: request.hash,
                      was: process.build,
                      reason,
                    }),
                    yield* from(null, yield* traceId),
                  );
                  yield* Effect.annotateCurrentSpan({ outcome: "refused", reason });

                  return {
                    answer: Swapped.cases.refused.make({ was: process.build, reason }),
                    jobs: [],
                  };
                });

                const swapAt = yield* Clock.currentTimeMillis;
                const candidate = yield* Effect.result(loader.load(request.program, request.hash));

                if (Result.isFailure(candidate)) {
                  return yield* refuse("load");
                }

                const loaded = candidate.success;

                if (
                  loaded.declaration.name !== request.program ||
                  request.program !== process.program
                ) {
                  return yield* refuse("load");
                }

                if (loaded.declaration.v < state.v) {
                  return yield* refuse("newer");
                }

                const prepared = yield* Effect.result(
                  Effect.gen(function* () {
                    const upgraded = yield* loaded.execution.upgrade({
                      v: state.v,
                      build: process.build,
                      model: state.model,
                      after: state.after,
                    });

                    const boot = yield* stepped(
                      yield* loaded.execution.init(upgraded.saved.model),
                      "saved_state",
                    );

                    return { upgraded, boot };
                  }),
                );

                if (Result.isFailure(prepared)) {
                  return yield* refuse("shape");
                }

                const { upgraded, boot } = prepared.success;

                const next: Live = {
                  ...state,
                  loaded,
                  model: boot.model,
                  view: boot.view,
                  wake: boot.wake,
                  v: upgraded.saved.v,
                };

                const old = process.build;

                const kept = yield* Schema.decodeUnknownEffect(Checkpoint)({
                  ...checkpoint(next, null),
                  saved: { v: next.v, build: request.hash, model: next.model, after: next.after },
                }).pipe(Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })));

                // The new build's own answers (its init's wake and view, its upgrade's names and v) are
                // untrusted (0215): a change the journal cannot keep is refused as the new code's.
                const change = yield* Effect.result(
                  Schema.decodeUnknownEffect(SupervisorMsg.cases.swap_prepared.fields.change)({
                    process: process.id,
                    load: request.load,
                    program: request.program,
                    was: old,
                    checkpoint: kept,
                    from: state.v,
                    ran: upgraded.ran,
                    origin: { ...(yield* from(null, yield* traceId)), build: request.hash },
                    pos: next.pos,
                    view: next.view,
                    wake: next.wake,
                    maxDeliveries: loaded.declaration.maxDeliveries ?? null,
                  }),
                );

                if (Result.isFailure(change)) {
                  return yield* refuse("shape");
                }

                yield* complete(SupervisorMsg.cases.swap_prepared.make({ change: change.success }));
                yield* fault("after_swap_prepared");
                yield* finishSwap(next);
                yield* Effect.annotateCurrentSpan({
                  outcome: "swapped",
                  upgrades: upgraded.ran.length,
                  ms: (yield* Clock.currentTimeMillis) - swapAt,
                });

                return { answer: Swapped.cases.swapped.make({ was: old }), jobs: [] };
              }),
            ),
          mailed: permit
            .withPermit(
              Effect.gen(function* () {
                mailRetry = Math.min(mailRetry ?? Infinity, yield* Clock.currentTimeMillis);
                yield* setAlarm();
                yield* Effect.annotateCurrentSpan({
                  "fab.mail.to": process.name,
                  "fab.mail.alarm": alarmAt,
                });
              }),
            )
            .pipe(Effect.withSpan("runner.mailed")),
          open: (client: string) =>
            open(
              Effect.gen(function* () {
                const state = yield* ready();

                if (client.length === 0 || client.length > 256) {
                  return yield* new RunnerError({ reason: "bad_client" });
                }

                yield* watches.open(client, {
                  type: "whole",
                  rev: state.pos,
                  view: state.view,
                });

                return { answer: { rev: state.pos, view: state.view }, jobs: [] };
              }),
            ),
          msg: (raw: unknown) =>
            msg(
              Effect.gen(function* () {
                const input = yield* decodeDelivery(raw).pipe(
                  Effect.mapError((cause) => new RunnerError({ reason: "bad_input", cause })),
                );

                yield* Effect.annotateCurrentSpan(tag("letter"), input.id);
                // An accepted letter answers its first placing, before any receipt check. Its
                // clocks may differ on a resend; the input it asked may not.
                const placed =
                  (yield* store.placed(input.id)) ?? (yield* store.placedByAny(input.id));

                if (placed !== null) {
                  const letter = yield* Stream.runHead(mailbox.read(process.name, placed.rev - 1));
                  const asked = Formatter.formatJson(input.envelope.input);

                  if (
                    Option.exists(
                      letter,
                      (l) => l.id === input.id && Formatter.formatJson(l.m) !== asked,
                    )
                  ) {
                    return { answer: Sent.cases.refused.make({ reason: "id_reused" }), jobs: [] };
                  }

                  return yield* accept(yield* ready(), input, found(placed.rev, letter));
                }

                // A life that ended itself steps no later letter.
                if (yield* ended) {
                  return { answer: Sent.cases.refused.make({ reason: "ended" }), jobs: [] };
                }

                const receipt =
                  supervision === null
                    ? undefined
                    : Option.getOrUndefined(
                        Arr.findFirst(supervision.receipts, (r) => r.letter === input.id),
                      );

                if (receipt !== undefined) {
                  const digest =
                    receipt.digest ??
                    (yield* decodeDelivery(receipt.input).pipe(
                      Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })),
                      Effect.flatMap(inputDigest),
                    ));

                  if ((yield* inputDigest(input)) !== digest) {
                    return { answer: Sent.cases.refused.make({ reason: "id_reused" }), jobs: [] };
                  }

                  if (receipt.result !== null) {
                    return { answer: Sent.cases.refused.make({ reason: "dead" }), jobs: [] };
                  }
                }

                // A program's refusal is terminal: it answers again before any fresh check, and only
                // for the writer and input it first answered.
                const terminal = yield* replies.reply(process.name, input.id);

                if (terminal !== null) {
                  if ((yield* inputDigest(input)) !== terminal.digest) {
                    return { answer: Sent.cases.refused.make({ reason: "id_reused" }), jobs: [] };
                  }

                  const { _tag: _case, ...reason } = terminal.answer;

                  return { answer: Sent.cases.refused.make(reason), jobs: [] };
                }

                return yield* accept(yield* ready(), input);
              }),
            ),
          due: (time: number) =>
            due(
              Effect.gen(function* () {
                if ((yield* ended) || recovering(supervision)) {
                  yield* setAlarm();

                  return { answer: undefined, jobs: [] };
                }

                // Any alarm tries again every host Cmd a failure left dispatched.
                mailRetry = null;
                const state = yield* ready();
                const sends = Arr.filter(
                  state.cmds,
                  (cmd) => cmd.mail === true || cmd.state === "waiting_answer",
                );

                if (state.wake === null || state.wake > time) {
                  yield* setAlarm();

                  return { answer: undefined, jobs: sends };
                }

                const id = `${process.id}/due/${time}/${state.pos}`;
                const placed = yield* store.placed(id);

                const saved = yield* Stream.runHead(
                  mailbox
                    .read(process.name, placed === null ? state.after : placed.rev - 1)
                    .pipe(Stream.filter((letter) => letter.id === id)),
                );

                const arrivedAt = yield* Clock.currentTimeMillis;

                const sent = yield* mailbox
                  .send(
                    process.name,
                    id,
                    Option.isSome(saved) ? saved.value.m : Timer.make({ at: time, arrivedAt }),
                    yield* from(null, yield* traceId),
                  )
                  .pipe(
                    Effect.provideService(RunnerMail, { process: process.id, name: process.name }),
                  );

                if (sent._tag === "refused") {
                  if (sent.reason === "quota") {
                    return yield* new QuotaWaiting();
                  }

                  return yield* new LedgerError({ reason: "refused", message: sent.reason });
                }

                const { fresh } = yield* catchUp(state, { mine: id });

                return { answer: undefined, jobs: [...sends, ...fresh] };
              }).pipe(
                Effect.catchTag("QuotaWaiting", () =>
                  Effect.as(waitForRoom, { answer: undefined, jobs: [] }),
                ),
                // A storage failure while draining leaves the alarm that tries it again.
                Effect.onExit((exit) =>
                  exit._tag === "Failure" &&
                  Option.exists(
                    Cause.findErrorOption(exit.cause),
                    (error) =>
                      Schema.is(LedgerError)(error) || Schema.is(RecoveryStoreError)(error),
                  ) &&
                  !Cause.hasInterrupts(exit.cause)
                    ? retryLater
                    : Effect.void,
                ),
              ),
              time,
            ),
          init: () =>
            init(
              Effect.gen(function* () {
                if (!recovering(supervision)) {
                  // A program that throws in init is supervision's: once it holds the crash, the start answers.
                  yield* ready().pipe(
                    Effect.catchIf(
                      (error) => error._tag === "ProgramDown" && recovering(supervision),
                      () => Effect.void,
                    ),
                  );
                }

                return { answer: undefined, jobs: [] };
              }),
            ),
          restart: (request: { readonly id: string; readonly build: string }) =>
            restart(
              Effect.gen(function* () {
                const s = yield* currentRecovery;
                const j = s.journal;

                const flying =
                  Journal.isAnyOf(["writing_exit", "waiting_start", "checkpointing"])(j) &&
                  j.origin._tag === "manual"
                    ? j.origin.request
                    : undefined;

                const prior =
                  Option.getOrUndefined(Arr.findFirst(s.requests, (r) => r.id === request.id)) ??
                  (flying?.id === request.id ? flying : undefined);

                if (prior !== undefined) {
                  if (prior.build !== request.build) {
                    return yield* new RunnerError({ reason: "bad_input" });
                  }

                  if (!recovering(s)) {
                    yield* ready();
                  }

                  return { answer: undefined, jobs: [] };
                }

                const status = yield* (yield* coordinator).status(process.name);
                yield* send(
                  SupervisorMsg.cases.restart_requested.make({
                    ...request,
                    live: status.state._tag === "live",
                    process: status.state.process,
                    program: process.program,
                    from: yield* from(null, yield* traceId),
                  }),
                );
                yield* continueRecovery();
                yield* ready();

                return { answer: undefined, jobs: [] };
              }),
            ),
        };

        /** A fresh input's turn. The permit is held. `known` is the letter a resend's check found. */
        function accept(
          state: Live,
          input: Delivery,
          known: Option.Option<Found> = Option.none(),
        ): Effect.Effect<
          { readonly answer: Sent; readonly jobs: ReadonlyArray<Dispatched> },
          RunnerFailure
        > {
          return Effect.gen(function* () {
            if (
              brainOnly({ stream: `${process.name}/inbox`, id: input.id, tag: "send" }) ||
              hasParent(input.envelope.input)
            ) {
              return { answer: Sent.cases.refused.make({ reason: "bad_msg" }), jobs: [] };
            }

            const prior = (yield* store.placed(input.id)) ?? (yield* store.placedByAny(input.id));

            if (prior !== null) {
              const letter = yield* firstPast(prior.rev, known, (after) =>
                mailbox.read(process.name, after),
              );

              if (Option.exists(letter, otherWriter(input.id, input.envelope.by))) {
                return { answer: Sent.cases.refused.make({ reason: "id_reused" }), jobs: [] };
              }

              return {
                answer: Sent.cases.accepted.make({ rev: prior.rev, pos: prior.pos }),
                jobs: [],
              };
            }

            if ((yield* ended) || Arr.some(state.cmds, (job) => exits(state, job))) {
              return { answer: Sent.cases.refused.make({ reason: "ended" }), jobs: [] };
            }

            const port = inputPort(state, input.envelope.input);

            if (
              port === undefined ||
              !port.write ||
              (port.personOnly && input.envelope.by._tag !== "person")
            ) {
              return { answer: Sent.cases.refused.make({ reason: "bad_msg" }), jobs: [] };
            }

            const m = stamp(input.envelope.input, input.envelope.id);

            const receipt: Receipt = {
              letter: input.id,
              input: yield* Schema.decodeUnknownEffect(Schema.Json)(input).pipe(
                Effect.mapError((cause) => new LedgerError({ reason: "bad_row", cause })),
              ),
              digest: yield* inputDigest(input),
              errors: [],
              tries: 0,
              result: null,
              process: process.id,
            };

            const preparation = yield* Effect.result(
              step(
                "fresh",
                input.id,
                () =>
                  Effect.gen(function* () {
                    const j = (yield* currentRecovery).journal;

                    if (!checking(j)) {
                      return yield* new LedgerError({ reason: "bad_row" });
                    }

                    const seq = j.attempt.seq;
                    // Port and fresh checks share the same saved attempt and model.
                    const valid = yield* state.loaded.execution.admit(m);

                    // Only the host knows this process's trusted binding; a target literal cannot prove it.
                    if (valid && process.program === "fabrika/chaos") {
                      const start = Schema.decodeUnknownOption(
                        Schema.TaggedStruct("start", Chaos.Start.fields),
                      )(m);

                      if (
                        Option.isSome(start) &&
                        (start.value.target.name === process.name ||
                          start.value.target.process === process.id)
                      ) {
                        yield* complete(SupervisorMsg.cases.abandoned.make({ seq }));
                        yield* continueRecovery();

                        return Step.cases.refused.make({ reason: "bad_target" });
                      }
                    }

                    const admission = valid
                      ? yield* state.loaded.execution.fresh(state.model, m)
                      : Admission.cases.invalid.make({});

                    if (admission._tag === "admitted") {
                      yield* complete(SupervisorMsg.cases.admitted.make({ seq, receipt }));

                      return yield* state.loaded.execution.update(state.model, m);
                    }

                    const parent = Schema.decodeUnknownOption(InputId)(input.envelope.id);

                    if (admission._tag === "invalid" || Option.isNone(parent)) {
                      yield* complete(SupervisorMsg.cases.abandoned.make({ seq }));
                      yield* continueRecovery();

                      return Step.cases.refused.make(
                        admission._tag === "invalid" ? { reason: "bad_msg" } : admission,
                      );
                    }

                    yield* complete(
                      SupervisorMsg.cases.refused.make({
                        seq,
                        reply: {
                          name: process.name,
                          id: input.id,
                          parent: parent.value,
                          by: input.envelope.by.key,
                          for: input.envelope.by.for,
                          digest: yield* inputDigest(input),
                          answer: Step.cases.refused.make(admission),
                        },
                      }),
                    );
                    yield* continueRecovery();
                    const kept = yield* replies.reply(process.name, input.id);

                    if (kept === null) {
                      return yield* new LedgerError({ reason: "bad_row" });
                    }

                    return kept.answer;
                  }),
                receipt,
              ),
            );

            if (Result.isFailure(preparation)) {
              const terminal =
                supervision === null
                  ? undefined
                  : Option.getOrUndefined(
                      Arr.findFirst(supervision.receipts, (r) => r.letter === input.id),
                    )?.result;

              if (
                preparation.failure instanceof ProgramDown &&
                preparation.failure.source === undefined &&
                terminal !== null &&
                terminal !== undefined &&
                supervision !== null &&
                !Journal.isAnyOf(["writing_dead", "writing_exit"])(supervision.journal)
              ) {
                return { answer: Sent.cases.refused.make({ reason: "dead" }), jobs: [] };
              }

              return yield* Effect.fail(preparation.failure);
            }

            const prepared = preparation.success;

            if (prepared._tag === "refused") {
              const { _tag: _case, ...reason } = prepared;

              return { answer: Sent.cases.refused.make(reason), jobs: [] };
            }

            // Reading an old delivery never authorizes a new write with a legacy input ID.
            const incoming = yield* Schema.decodeUnknownEffect(Incoming)(input).pipe(
              Effect.mapError((cause) => new RunnerError({ reason: "bad_input", cause })),
            );

            yield* store.save(checkpoint(state, Turn.cases.prepared.make({ id: input.id })));
            const appended = yield* checked.append(incoming);

            if (appended._tag === "refused") {
              yield* store.save(checkpoint(state, null));

              return { answer: Sent.cases.refused.make({ reason: appended.reason }), jobs: [] };
            }

            // The inbox now holds the accepted input. Failed deliveries keep their original body.
            if (supervision !== null) {
              const receipt = Option.getOrUndefined(
                Arr.findFirst(supervision.receipts, (r) => r.letter === input.id),
              );

              if (receipt !== undefined && receipt.tries === 0) {
                yield* send(
                  SupervisorMsg.cases.compacted.make({
                    letter: input.id,
                    digest: receipt.digest ?? (yield* inputDigest(input)),
                  }),
                );
              }
            }

            const { fresh } = yield* catchUp(state, { mine: input.id, dirty: true });

            return {
              answer: Sent.cases.accepted.make({ rev: appended.rev, pos: appended.pos }),
              jobs: fresh,
            };
          });
        }
      }),
    );
}

/**
 * Error for a call the runner refuses before the program sees it.
 *
 * **Details**
 *
 * `bad_input` is a delivery that does not decode, or a restart request that reuses an `id` with
 * another build. `bad_client` is a watcher's client id that is empty or over 256 characters.
 *
 * @category errors
 */
export class RunnerError extends Schema.TaggedError<RunnerError>()("RunnerError", {
  reason: Schema.Literals(["bad_input", "bad_client"]),
  /** The failure this error translates, kept in memory for diagnosis. */
  cause: Schema.optional(Schema.Defect()),
}) {}

type RunnerFailure =
  | LedgerError
  | RecoveryStoreError
  | SessionManagerError
  | ProgramDown
  | RunnerError
  | SinkError
  | ProcessError
  | NotGranted
  | RepliesError
  | QuotasError
  | WatchersError;

/** Why a checked write did not land: a refusal, or a fault in the ledger or the session table. */
type WriteFailure = LedgerError | SessionManagerError | SigningRefused | NotGranted;

const cmdType = (job: Dispatched): string =>
  Option.match(decodeTyped(job.cmd), { onNone: () => "", onSome: (c) => c._tag });

const hasParent = (m: unknown): boolean => Predicate.isObjectOrArray(m) && "parent" in m;

const stamp = <M>(m: M, parent: string): M => (Predicate.isObjectOrArray(m) ? { ...m, parent } : m);

const inputPort = (state: Live, m: unknown) =>
  Option.match(decodeTyped(m), {
    onNone: () => undefined,
    onSome: ({ _tag: type }) => {
      const inputs = state.loaded.declaration.inputs;

      return Rec.has(inputs, type) ? inputs[type] : undefined;
    },
  });

const isEvent = (u: Readonly<Record<string, Schema.Json>>): u is Event =>
  Predicate.isString(u._tag);

/** An Err outcome's tag, when its error is tagged. */
const errTag = (error: unknown): string | undefined =>
  Predicate.isObjectOrArray(error) && "_tag" in error && Predicate.isString(error._tag)
    ? error._tag
    : undefined;
