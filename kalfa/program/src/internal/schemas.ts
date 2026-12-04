import { Schema } from "effect";

/** One part of a process name, today's pattern: a lower-case letter or a digit, then lower-case letters, digits, `.`, `_`, `:` and `-`. */
const PART = "[a-z0-9][a-z0-9._:-]*";

/** A process name: one or more parts joined by `/`, as `tracker:1`, `ada/scout` and `ada/scout/helper`. No length cap, as today's has none. */
export const Name = Schema.String.check(Schema.isPattern(new RegExp(`^${PART}(?:/${PART})*$`, "u"))).pipe(
  Schema.brand("@kalfa/program/ProcessName"),
);

export type Name = typeof Name.Type;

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

/** What `whereis` answers for a name with a live process: its pid, its place and its program's name. */
export const Where = Schema.Struct({ pid: Pid, place: Place, program: Schema.String });

export type Where = typeof Where.Type;

/** Why a start did not happen: the init's typed error or a defect, each named by its class, never its message. */
export const NotStarted = Schema.Union([
  Schema.TaggedStruct("error", { class: Schema.String }),
  Schema.TaggedStruct("defect", { class: Schema.String }),
]);

export type NotStarted = typeof NotStarted.Type;

/** What a start answers. */
export const StartAnswer = Schema.Union([
  /** The child is ready, with this life's pid. */
  Schema.TaggedStruct("started", { pid: Pid }),
  /** The name already has a live process. */
  Schema.TaggedStruct("already_started", { pid: Pid }),
  /** The name is held with no live pid: a start still waiting for its child, or a restart owed. */
  Schema.TaggedStruct("already_present", {}),
  /** The child's init failed, so it never got a pid anyone saw. The name is free again. */
  Schema.TaggedStruct("not_started", { reason: NotStarted }),
]);

export type StartAnswer = typeof StartAnswer.Type;

/** The caller did not start the process it named, or nothing runs under that name. */
export class NotChild extends Schema.TaggedError<NotChild, { readonly brand: unique symbol }>()("NotChild", {
  process: Name,
}) {}

/** A thrown value's class, never its message: an `Error`'s name, a schema-made tagged error's tag among them, else the kind of value. */
export const classOf = (thrown: unknown): string => (thrown instanceof Error ? thrown.name : typeof thrown);

/**
 * Why a pid ended: it ended well with nobody asking (`normal`), it ended well after a terminate asked (`shutdown`), it was interrupted, its
 * shutdown time past or its scope closed (`killed`), it died (`defect`, named by the error's class, never its message), or the same process
 * was opened again elsewhere (`taken_over`, seen only in the Supervisor's records).
 */
export const ExitReason = Schema.TaggedUnion({
  normal: {},
  shutdown: {},
  killed: {},
  defect: { class: Schema.String },
  taken_over: {},
});

export type ExitReason = typeof ExitReason.Type;

/** A death on a defect, named by the error's class, never its message: the Supervisor's records carry it. */
export const Defect = ExitReason.cases.defect;

export type Defect = typeof Defect.Type;

/** What a monitor answers when the name had no live process. Never an exit reason. */
export const NoProc = Schema.TaggedStruct("noproc", {});

/** One monitor's id: a random UUID, minted per monitor, with a Ledger entry id's shape. */
export const Ref = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_.:-]{1,255}$/u)).pipe(
  Schema.brand("@kalfa/program/Ref"),
);

export type Ref = typeof Ref.Type;

/** What a down message for an ended pid carries: every exit reason but `taken_over`, which keeps the pid and so reaches no monitor. */
const Ended = Schema.Union([ExitReason.cases.normal, ExitReason.cases.shutdown, ExitReason.cases.killed, Defect]);

export type Ended = typeof Ended.Type;

/**
 * The message a watcher gets once when a pid it monitors ends, with the monitor's ref, the process name, the pid and its exit reason; or at
 * once, with `noproc` and no pid, when the name had no live process.
 */
export const Down = Schema.Union([
  Schema.TaggedStruct("down", { ref: Ref, process: Name, pid: Pid, reason: Ended }),
  Schema.TaggedStruct("down", { ref: Ref, process: Name, reason: NoProc }),
]);

export type Down = typeof Down.Type;
