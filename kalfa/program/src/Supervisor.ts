/**
 * The Supervisor: the service that records each restart and each stop of a supervised process.
 *
 * **Details**
 *
 * It decides nothing: the restart policy, a `Schedule` given to `Program.supervise`, decides when a process starts again and when it stops for
 * good. It is a plain service with no default, so a supervised program run without one does not compile, and the app picks where the records
 * go. `@kalfa/program/memory` keeps them in memory, for a test or a short-lived app.
 */
import { Context, type Effect, Schema } from "effect";
import { Defect as ExitDefect, Pid } from "./internal/schemas.ts";

/**
 * Schema for why a supervised process stopped: a defect, named by its class, never its message. It is the `defect` case of the process's exit
 * reason.
 *
 * @category models
 */
export const Defect = ExitDefect;

/**
 * Schema for a restart: the restart policy started the process again on its own journal, after a wait.
 *
 * @category models
 */
export const Restart = Schema.TaggedStruct("restart", {
  /** The program's name. */
  program: Schema.String,
  /** The process name, or the program's name for a raw run call. */
  process: Schema.String,
  /** The pid of the life that died. */
  pid: Pid,
  /** This restart's number since the policy last counted from zero: 1, 2, and on. */
  restarts: Schema.Int,
  reason: Defect,
  /** The Schedule's delay before the new life, in milliseconds. */
  wait: Schema.Int,
  /** When the life stopped, by the app's clock. */
  at: Schema.DateTimeUtc,
});

/**
 * Schema for a stop: the restart policy ran out, so the process stops and waits for a person.
 *
 * @category models
 */
export const Stop = Schema.TaggedStruct("stop", {
  /** The program's name. */
  program: Schema.String,
  /** The process name, or the program's name for a raw run call. */
  process: Schema.String,
  /** The pid of the life that died. */
  pid: Pid,
  /** How many restarts came before it since the policy last counted from zero. */
  restarts: Schema.Int,
  reason: Defect,
  /** When the life stopped, by the app's clock. */
  at: Schema.DateTimeUtc,
});

/**
 * Schema for one record of the Supervisor: a restart or a stop.
 *
 * @category models
 */
export const Entry = Schema.Union([Restart, Stop]);

/**
 * One record of the Supervisor, the type of {@link Entry}.
 *
 * @category models
 */
export type Entry = typeof Entry.Type;

/**
 * Service that records each restart and each stop of a supervised process. It decides nothing, and has no default: the app picks it.
 *
 * @category services
 */
export class Supervisor extends Context.Service<
  Supervisor,
  {
    /** Keeps one record. */
    readonly record: (entry: Entry) => Effect.Effect<void>;
  }
>()("@kalfa/program/Supervisor") {
  /** Schema for why a supervised process stopped: a defect, named by its class. */
  static readonly Defect = Defect;
  /** Schema for a restart record. */
  static readonly Restart = Restart;
  /** Schema for a stop record. */
  static readonly Stop = Stop;
  /** Schema for one record: a restart or a stop. */
  static readonly Entry = Entry;
}
