import { Schema } from "effect";

/** One part of a process name, today's pattern: a lower-case letter or a digit, then lower-case letters, digits, `.`, `_`, `:` and `-`. */
const PART = "[a-z0-9][a-z0-9._:-]*";

/** A process name: one or more parts joined by `/`, as `tracker:1`, `ada/scout` and `ada/scout/helper`. No length cap, as today's has none. */
export const Name = Schema.String.check(
  Schema.isPattern(new RegExp(`^${PART}(?:/${PART})*$`, "u")),
).pipe(Schema.brand("@kalfa/program/ProcessName"));

export type Name = typeof Name.Type;

/** The id of one start, kept for every life of that process. */
export const Id = Schema.String.check(Schema.isUUID(4)).pipe(Schema.brand("@kalfa/program/Id"));
export type Id = typeof Id.Type;

/** One life's id: a random UUID, minted per life, with a Ledger entry id's shape. */
export const Pid = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/Pid"),
);

export type Pid = typeof Pid.Type;

/** Where a process runs. The app's layer names it; no program reads its own. */
export const Place = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/Place"),
);

export type Place = typeof Place.Type;

/** Stop the child that owns the name, optionally requiring an exact id. */
export const Target = Schema.Union([Name, Schema.Struct({ name: Name, id: Id })]);
export type Target = typeof Target.Type;
export const Observed = Schema.Union([Name, Schema.Struct({ name: Name, pid: Pid })]);
export type Observed = typeof Observed.Type;

/** A live process. Older hosted lives may lack a stable id. */
export const Where = Schema.Struct({
  id: Schema.optionalKey(Id),
  pid: Pid,
  place: Place,
  program: Schema.String,
});

export type Where = typeof Where.Type;

/** Why a start did not happen: the init's typed error or a defect, each named by its class, never its message. */
export const NotStarted = Schema.Union([
  Schema.TaggedStruct("error", { class: Schema.String }),
  Schema.TaggedStruct("defect", { class: Schema.String }),
]);

export type NotStarted = typeof NotStarted.Type;

/** What a start answers. */
export const HostedAnswer = Schema.Union([
  /** The child is ready, with this life's pid. */
  Schema.TaggedStruct("started", { pid: Pid }),
  /** The name already has a live process. */
  Schema.TaggedStruct("already_started", { pid: Pid }),
  /** The name is held with no live pid: a start still waiting for its child, or a restart owed. */
  Schema.TaggedStruct("already_present", {}),
  /** The child's init failed, so it never got a pid anyone saw. The name is free again. */
  Schema.TaggedStruct("not_started", { reason: NotStarted }),
]);

export type HostedAnswer = typeof HostedAnswer.Type;

export const StartAnswer = Schema.Union([
  /** A journal written before registration has only the original pid. */
  Schema.TaggedStruct("started", { id: Schema.optionalKey(Id), pid: Pid }),
  Schema.TaggedStruct("already_started", { id: Schema.optionalKey(Id), pid: Pid }),
  Schema.TaggedStruct("already_present", { id: Schema.optionalKey(Id) }),
  Schema.TaggedStruct("not_started", { reason: NotStarted }),
]);
export type StartAnswer = typeof StartAnswer.Type;

/**
 * Why a pid ended. `normal`: the run ended well and nobody asked; `shutdown`: it ended after someone asked it to stop; `killed`: it was stopped
 * at once; `defect`: it died, named by the error's class, never its message; `taken_over`: another place took it, which no link sees.
 */
export const ExitReason = Schema.TaggedUnion({
  normal: {},
  shutdown: {},
  killed: {},
  defect: { class: Schema.String },
  taken_over: {},
});

export type ExitReason = typeof ExitReason.Type;

/** The defect case of an exit reason: why a supervised life died, named by the error's class. The Supervisor's records carry it. */
export const Defect = ExitReason.cases.defect;

export type Defect = typeof Defect.Type;

/** What a link or a monitor answers when the name had no live process. Never an exit reason: nothing ended. */
export const NoProc = Schema.TaggedStruct("noproc", {});

/** What `exit` sends: `shutdown` asks the process to stop, `kill` stops it at once and cannot be trapped. */
export const ExitSignal = Schema.Literals(["shutdown", "kill"]);

export type ExitSignal = typeof ExitSignal.Type;

/**
 * The exit message a process that traps exits reads: the pid that ended, or the process that sent the signal, and the reason. `pid` is left
 * out when the app sent the signal: the app has no pid.
 */
export const Exit = Schema.TaggedStruct("exit", {
  pid: Schema.optionalKey(Pid),
  reason: ExitReason,
});

export type Exit = typeof Exit.Type;

/** What a link answers: the live pid it tied to, or `noproc` when the name had no live process. */
export const LinkAnswer = Schema.Union([Schema.TaggedStruct("linked", { pid: Pid }), NoProc]);

export type LinkAnswer = typeof LinkAnswer.Type;

/** The caller did not start the process it named, or nothing runs under that name. */
export class NotChild extends Schema.TaggedError<NotChild, { readonly brand: unique symbol }>()(
  "NotChild",
  {
    process: Name,
  },
) {}

/** A send to a name with no live process and no restart owed: never started, not started yet, ended, or out of restarts. */
export class NoProcess extends Schema.TaggedError<NoProcess, { readonly brand: unique symbol }>()(
  "NoProcess",
  {
    process: Name,
  },
) {}

/** A thrown value's class, never its message: an `Error`'s name, a schema-made tagged error's tag among them, else the kind of value. */
export const classOf = (thrown: unknown): string =>
  thrown instanceof Error ? thrown.name : typeof thrown;

/** One monitor's id: a random UUID, minted per monitor, with a Ledger entry id's shape. */
export const Ref = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/Ref"),
);

export type Ref = typeof Ref.Type;

/**
 * How a pid ended, as a down message and an `exited` fact carry it: every exit reason but `taken_over`, which keeps the pid, so no pid ends
 * taken over and no monitor hears it.
 */
export const Ended = Schema.Union([
  ExitReason.cases.normal,
  ExitReason.cases.shutdown,
  ExitReason.cases.killed,
  Defect,
]);

export type Ended = typeof Ended.Type;

/**
 * The message a watcher gets once when a pid it monitors ends, with the monitor's ref, the process name, the pid and its exit reason; or at
 * once, with `noproc` and no pid, when the name had no live process.
 */
export const Down = Schema.Union([
  Schema.TaggedStruct("down", {
    ref: Ref,
    process: Name,
    pid: Pid,
    reason: Ended,
    owed: Schema.optionalKey(Schema.Boolean),
  }),
  Schema.TaggedStruct("down", { ref: Ref, process: Name, reason: NoProc }),
]);

export type Down = typeof Down.Type;

/** A local send id already names a different request from the same process. */
export class SendConflict extends Schema.TaggedError<SendConflict>()("SendConflict", {
  process: Name,
}) {}
export const SendError = Schema.Union([NoProcess, SendConflict]);
export type SendError = typeof SendError.Type;

/** Why a provider gave no answer. `denied` never says whether what was asked for exists. */
export const Reason = Schema.Literals(["denied", "invalid", "unavailable"]);
export type Reason = typeof Reason.Type;

/** The `failed` case of a provider's answer, as a contract declares it: `failed: Program.refusal`. */
export const refusal = { reason: Reason };

/** The one ending a refused step leaves where others read it. It is the same for every reason. */
export const refusedEnd = { _tag: "ended", reason: { _tag: "defect", class: "Refused" } } as const;

/** What the journal keeps for whoever asked. A typed error of another kind has no reason to give. */
export const Private = Schema.Struct({
  reason: Schema.optionalKey(Reason),
  /** The milliseconds `ask` tried for, when the provider was still unavailable at its limit. */
  waited: Schema.optionalKey(Schema.Finite),
  /** What a `refused` entry on the output stream names, for a host that writes one. */
  tag: Schema.optionalKey(Schema.String),
});
export type Private = typeof Private.Type;
