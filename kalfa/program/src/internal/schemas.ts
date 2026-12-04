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

/** How a process ended: it finished, it was asked to stop and did, it was stopped hard, or it died on a defect, named by its class. */
export const Normal = Schema.TaggedStruct("normal", {});

export const Shutdown = Schema.TaggedStruct("shutdown", {});

export const Killed = Schema.TaggedStruct("killed", {});

export const Defect = Schema.TaggedStruct("defect", { class: Schema.String });

/** Another place took the process over: the pid is kept, so only the Supervisor's records say it. */
export const TakenOver = Schema.TaggedStruct("taken_over", {});

/** The answer for a pid that is gone already: never how a pid ended. */
export const NoProc = Schema.TaggedStruct("noproc", {});

/** An exit reason: the shape every process ticket shares, from the comment on issue 2138. */
export const ExitReason = Schema.Union([Normal, Shutdown, Killed, Defect, TakenOver, NoProc]);

export type ExitReason = typeof ExitReason.Type;

/** A thrown value's class, never its message: an `Error`'s name, a schema-made tagged error's tag among them, else the kind of value. */
export const classOf = (thrown: unknown): string => (thrown instanceof Error ? thrown.name : typeof thrown);
